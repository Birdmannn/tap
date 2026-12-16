import { mkdir, readFile, chmod } from 'node:fs/promises'
import { ccc } from '@ckb-ccc/core'
import { FiberClient } from './fiber.ts'
import { PaymentLedger } from './ledger.ts'
import { SalaryPayments } from './service.ts'
import { ReleaseWorker, verifyNode } from './worker.ts'
import { verifyReserveDeployment } from '../src/enforcedTreasury.ts'
import { verifyReleasedSalary } from './releases.ts'
import { TreasuryDeposits } from './treasuryDeposits.ts'
import { SalaryAdvances } from './advanceService.ts'
import type { ReserveDeployment } from '../src/enforcedTreasury.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {recipientConnections} from './recipientConnections.ts'
import {LiquidityManager} from './liquidity.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'
import {configuredCapital} from './operatorKeys.ts'

async function main() {
  const command = process.argv[2] ?? 'doctor', deploymentFile = process.env.TAP_RESERVE_DEPLOYMENT_FILE
  if (!deploymentFile) throw new Error('Set TAP_RESERVE_DEPLOYMENT_FILE to a real testnet deployment manifest.')
  const deployment = JSON.parse(await readFile(deploymentFile, 'utf8')) as ReserveDeployment
  const client = new ccc.ClientPublicTestnet({ url: process.env.TAP_CKB_RPC_URL || 'https://testnet.ckb.dev/', fallbacks: [] })
  const fiber = new FiberClient(process.env.TAP_FIBER_RPC_URL || 'http://127.0.0.1:8227', process.env.TAP_FIBER_RPC_TOKEN)
  await verifyReserveDeployment(client, deployment)
  const { funding, info } = await verifyNode(client, fiber)
  if (command === 'doctor') {
    console.log(JSON.stringify({ network: 'testnet', contractVerified: true, codeHash: deployment.codeHash, fundingAddress: ccc.Address.fromScript(funding, client).toString(), channels: info.channel_count ?? 'unknown' }, null, 2)); return
  }
  await mkdir('.tap-runtime', { recursive: true, mode: 0o700 })
  const ledger = new PaymentLedger('.tap-runtime/payments.sqlite',ccc.fixedPointFrom(process.env.TAP_ADVANCE_LIMIT_CKB || '1000')); await chmod('.tap-runtime/payments.sqlite', 0o600)
  try {
    const advances=new SalaryAdvances(client,deployment,fiber,ledger)
    const service = new SalaryPayments(ledger, fiber, process.env.TAP_ORIGIN || 'http://localhost:5173',advances)
    if(command==='balance'){
      const owner=await ccc.Address.fromString(process.argv[3],client)
      console.log(JSON.stringify(await advances.balance(process.argv[4],owner.script.hash()),(_,value)=>typeof value==='bigint'?String(value):value,2));return
    }
    if (command === 'register') {
      let treasury = process.argv[3]
      if (treasury.startsWith('ckt1')) {
        const address = await ccc.Address.fromString(treasury, client)
        if (address.script.codeHash !== deployment.codeHash || address.script.hashType !== 'data1') throw new Error('Register an enforced Tap treasury address.')
        treasury = address.script.args
      }
      if (!/^0x[0-9a-f]{64}$/i.test(treasury)) throw new Error('Register a real treasury type-script hash.')
      ledger.db.prepare('INSERT OR IGNORE INTO registered VALUES(?)').run(treasury); return
    }
    if (command === 'import-release') { ledger.credit(await verifyReleasedSalary(client, deployment, process.argv[3] as ccc.Hex, funding)); return }
    if (command === 'quote') {
      const [, , , owner, treasury, invoice, maxFee] = process.argv
      console.log(JSON.stringify(await service.quote(owner, treasury, invoice, BigInt(maxFee)), null, 2)); return
    }
    if (command === 'pay') {
      const nonce = process.argv[3], signature = JSON.parse(await readFile(process.argv[4], 'utf8')) as ccc.Signature
      console.log(JSON.stringify(await service.pay(nonce, signature), null, 2)); return
    }
    const key = process.env.TAP_OPERATOR_FEE_PRIVATE_KEY || await readFile(process.env.TAP_OPERATOR_FEE_KEY_FILE || '.tap-runtime/fee.key', 'utf8').then(value => value.trim(), () => '')
    if (!key) throw new Error('A funded, separate operator fee wallet is required for reserve maintenance.')
    const policy=liquidityPolicy()
    const setup=new TreasurySetup(client,deployment,fiber,ledger,await recipientConnections(),ccc.fixedPointFrom(process.env.TAP_CHANNEL_FUNDING_CKB||'1000'),Number(process.env.TAP_CHANNEL_LIMIT||'16'))
    const liquidity=new LiquidityManager(setup,policy)
    if(command==='capital'||command==='capital-once'){
      if(command==='capital-once'){const capital=await configuredCapital(setup);if(!capital)throw new Error('Configure the operator funding and payout keys for cash management.');await capital.once()}
      const saved=ledger.db.prepare('SELECT snapshot FROM operator_capital_status').get()
      console.log(JSON.stringify({status:saved?JSON.parse(saved.snapshot as string):null,jobs:ledger.db.prepare('SELECT id,direction,amount,hash,state,error,created_at,updated_at FROM operator_capital_jobs ORDER BY created_at DESC LIMIT 5').all().map(row=>({...row,amountCkb:ccc.fixedPointToString(BigInt(row.amount as string))}))},null,2));return
    }
    if(command==='liquidity') {console.log(JSON.stringify({...await liquidity.inspect(),rebalancing:ledger.db.prepare('SELECT id,source,destination,amount,state,hash,fee,created_at,error FROM rebalance_jobs ORDER BY created_at DESC LIMIT 5').all(),migrations:ledger.db.prepare('SELECT id,public_key,old_id,new_id,donor_ids,reuse,amount,phase,close_hash,retired,error,updated_at FROM channel_migrations ORDER BY created_at DESC LIMIT 5').all()},(_,value)=>typeof value==='bigint'?String(value):value,2));return}
    if(command==='liquidity-once') {await liquidity.once(true);console.log(ledger.db.prepare('SELECT snapshot FROM liquidity_status WHERE id=1').get()?.snapshot);return}
    if(command==='liquidity-retry'){await liquidity.retryFailed(process.argv[3]);console.log('Verified unfunded channel failure reconciled; failure history retained.');return}
    if(command==='rebalance'){
      const {channels}=await fiber.call<{channels:import('./fiber.ts').FiberChannel[]}>('list_channels',{})
      const source=channels.find(c=>c.channel_id===process.argv[3]),destination=channels.find(c=>c.channel_id===process.argv[4]),raw=process.argv[5]
      if(!source||!destination||!raw||!/^\d+(?:\.\d{1,8})?$/.test(raw))throw new Error('Use rebalance <donor-channel-id> <receiving-channel-id> <amount-ckb>.')
      console.log(JSON.stringify(await liquidity.rebalancer.move(source,destination,ccc.fixedPointFrom(raw),channels)));return
    }
    const worker = new ReleaseWorker(new ccc.SignerCkbPrivateKey(client, key), deployment, fiber, ledger,liquidity,policy,command==='watch')
    const deposits = new TreasuryDeposits(worker.signer, deployment, fiber, ledger)
    if (command === 'deposit-invoice') { console.log(JSON.stringify(await deposits.create(process.argv[3], process.argv[4], BigInt(process.argv[5])), null, 2)); return }
    if (command === 'deposit-status') {
      const row = ledger.db.prepare('SELECT id,treasury,amount,invoice,status,tx_hash FROM treasury_deposits WHERE id=?').get(process.argv[3])
      if (!row) throw new Error('Unknown deposit request.')
      console.log(JSON.stringify(row, null, 2)); return
    }
    if (command === 'deposit-rebroadcast') { console.log(await deposits.rebroadcast(process.argv[3])); return }
    if (command === 'rebroadcast') { console.log(await worker.rebroadcast(process.argv[3] as ccc.Hex)); return }
    if (command !== 'once' && command !== 'watch') throw new Error('Use doctor, capital, capital-once, liquidity, liquidity-once, liquidity-retry <job-id>, rebalance <donor-channel> <receiving-channel> <CKB>, register, balance, import-release, once, watch, quote, pay, rebroadcast, deposit-invoice, deposit-status, or deposit-rebroadcast.')
    let lastLiquidityNotice=''
    do {
      try { await worker.once() } catch (error) {
        if (command !== 'watch') throw error
        console.error(error instanceof Error ? error.message : 'Operator cycle failed; retrying without rebuilding pending transactions.')
      }
      const status=ledger.db.prepare('SELECT snapshot FROM liquidity_status WHERE id=1').get()
      if(status){const snapshot=JSON.parse(status.snapshot as string) as {message:string;pressure:boolean};if(snapshot.message!==lastLiquidityNotice){if(snapshot.pressure)console.error(`Tap liquidity: ${snapshot.message}`);lastLiquidityNotice=snapshot.message}}
      if (command === 'watch') await new Promise(resolve => setTimeout(resolve, 1000))
    } while (command === 'watch')
  } finally { ledger.close() }
}
async function run(){
  do{
    try{await main();return}
    catch(error){
      console.error(error instanceof Error?error.message:'Tap runtime failed.')
      if(process.argv[2]!=='watch'){process.exitCode=1;return}
      // Genesis/deployment RPC can fail before the normal worker loop starts.
      // Stay alive, reopen the same durable ledger and retry verification.
      console.error('Tap worker startup deferred; retrying verification in five seconds.')
      await new Promise(resolve=>setTimeout(resolve,5000))
    }
  }while(process.argv[2]==='watch')
}
void run()
