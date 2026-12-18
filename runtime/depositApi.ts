import { createServer } from 'node:http'
import { chmod, mkdir, readFile } from 'node:fs/promises'
import { ccc } from '@ckb-ccc/core'
import { FiberClient } from './fiber.ts'
import { PaymentLedger } from './ledger.ts'
import { TreasuryDeposits } from './treasuryDeposits.ts'
import { depositHandler } from './depositHttp.ts'
import { verifyNode } from './worker.ts'
import { verifyReserveDeployment } from '../src/enforcedTreasury.ts'
import type { ReserveDeployment } from '../src/enforcedTreasury.ts'
import { SalaryAdvances } from './advanceService.ts'
import { SalaryPayments } from './service.ts'
import { paymentHandler } from './paymentHttp.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {NodeBalances} from './nodeBalance.ts'
import {setupHandler} from './setupHttp.ts'
import {recipientConnections} from './recipientConnections.ts'
import {WalletTransfers} from './walletTransfers.ts'
import {walletHandler} from './walletHttp.ts'
import {WalletWithdrawals} from './walletWithdrawals.ts'
import {WalletIntake} from './walletIntake.ts'
import {networkCheck} from './networkCheck.ts'
import {PersonalNodeFunding} from './nodeFunding.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'
import {ChannelMigration} from './channelMigration.ts'
import {SalaryDelivery} from './salaryDelivery.ts'
import {configuredCapital} from './operatorKeys.ts'

async function main() {
  const client=new ccc.ClientPublicTestnet({url:process.env.TAP_CKB_RPC_URL || 'https://testnet.ckb.dev/',fallbacks:[]})
  const fiber=new FiberClient(process.env.TAP_FIBER_RPC_URL || 'http://127.0.0.1:8227',process.env.TAP_FIBER_RPC_TOKEN)
  await networkCheck(()=>verifyNode(client,fiber))
  let deposits: TreasuryDeposits | undefined
  let payments: ReturnType<typeof paymentHandler> | undefined
  let setups: ReturnType<typeof setupHandler> | undefined
  let setupTimer: ReturnType<typeof setInterval> | undefined
  let walletTimer:ReturnType<typeof setInterval>|undefined
  let fundingTimer:ReturnType<typeof setInterval>|undefined
  let salaryTimer:ReturnType<typeof setInterval>|undefined
  let migrationTimer:ReturnType<typeof setInterval>|undefined
  let deliveryTimer:ReturnType<typeof setInterval>|undefined
  let capitalTimer:ReturnType<typeof setInterval>|undefined
  let wallet:ReturnType<typeof walletHandler>|undefined
  if (process.env.TAP_RESERVE_DEPLOYMENT_FILE) {
    const deployment=JSON.parse(await readFile(process.env.TAP_RESERVE_DEPLOYMENT_FILE,'utf8')) as ReserveDeployment
    await networkCheck(()=>verifyReserveDeployment(client,deployment))
    const key=process.env.TAP_OPERATOR_FEE_PRIVATE_KEY || (await readFile(process.env.TAP_OPERATOR_FEE_KEY_FILE || '.tap-runtime/fee.key','utf8')).trim()
    await mkdir('.tap-runtime',{recursive:true,mode:0o700})
    const ledger=new PaymentLedger('.tap-runtime/payments.sqlite',ccc.fixedPointFrom(process.env.TAP_ADVANCE_LIMIT_CKB || '1000'));await chmod('.tap-runtime/payments.sqlite',0o600)
    let salaryChecking=false
    salaryTimer=setInterval(()=>{if(salaryChecking)return;salaryChecking=true;void ledger.recoverSubmittedSalary(fiber).catch(()=>{}).finally(()=>{salaryChecking=false})},3000);salaryTimer.unref()
    deposits=new TreasuryDeposits(new ccc.SignerCkbPrivateKey(client,key),deployment,fiber,ledger)
    const advances=new SalaryAdvances(client,deployment,fiber,ledger),origin=process.env.TAP_ORIGIN || 'http://127.0.0.1:5173'
    const delivery=new SalaryDelivery(advances,fiber,ledger)
    deliveryTimer=setInterval(()=>{void delivery.once().catch(error=>console.error(error instanceof Error?error.message:'salary delivery will retry'))},3000);deliveryTimer.unref()
    payments=paymentHandler(new SalaryPayments(ledger,fiber,origin,advances),advances,origin)
    const setup=new TreasurySetup(client,deployment,fiber,ledger,await recipientConnections(),ccc.fixedPointFrom(process.env.TAP_CHANNEL_FUNDING_CKB||'1000'),Number(process.env.TAP_CHANNEL_LIMIT||'16'))
    const balances=new NodeBalances(setup,origin),transfers=new WalletTransfers(setup,balances,advances,origin)
    const payoutKey=process.env.TAP_WITHDRAWAL_KEY_FILE?await readFile(process.env.TAP_WITHDRAWAL_KEY_FILE,'utf8').then(value=>value.trim()):undefined
    const payoutSigner=payoutKey?new ccc.SignerCkbPrivateKey(client,payoutKey):undefined
    if(payoutSigner&&await networkCheck(async()=>(await payoutSigner.getRecommendedAddressObj()).script.eq((await deposits!.signer.getRecommendedAddressObj()).script)))throw new Error('The withdrawal wallet must be separate from the treasury maintenance wallet.')
    const withdrawals=new WalletWithdrawals(transfers,payoutSigner)
    try{
      const capital=await configuredCapital(setup)
      if(capital){capitalTimer=setInterval(()=>{void capital.once().catch(()=>{})},10000);capitalTimer.unref()}
    }catch(error){ledger.db.prepare('INSERT INTO operator_capital_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,checked_at=excluded.checked_at').run(JSON.stringify({message:error instanceof Error?error.message:'operator cash management is unavailable'}),Date.now())}
    const intake=process.env.TAP_WALLET_INTAKE_KEY_FILE?new WalletIntake(setup,(await readFile(process.env.TAP_WALLET_INTAKE_KEY_FILE,'utf8')).trim()):undefined
    transfers.intake=intake
    const funding=new PersonalNodeFunding(setup,liquidityPolicy())
    const migrations=new ChannelMigration(setup,liquidityPolicy())
    migrationTimer=setInterval(()=>{void migrations.progress().catch(()=>{})},3000);migrationTimer.unref()
    transfers.funding=funding
    fundingTimer=setInterval(()=>{void funding.once().catch(()=>{})},5000);fundingTimer.unref()
    setups=setupHandler(setup,balances,advances,origin)
    wallet=walletHandler(transfers,origin,withdrawals)
    let walletRunning=false
    walletTimer=setInterval(()=>{if(walletRunning)return;walletRunning=true;void(async()=>{try{await transfers.once();await withdrawals.once();await intake?.once()}finally{walletRunning=false}})().catch(()=>{})},2000);walletTimer.unref()
    setupTimer=setInterval(()=>{void setup.once().catch(error=>console.error(error instanceof Error?error.message:'Channel setup needs attention.'))},2000)
    setupTimer.unref()
  }
  const port=Number(process.env.TAP_DEPOSIT_API_PORT || '8229')
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Use an unprivileged deposit API port.')
  const handler=depositHandler(fiber,deposits,process.env.TAP_ORIGIN || 'http://127.0.0.1:5173')
  const server=createServer((req,res)=>{
    if(wallet&&/^\/v1\/wallet\/(receive|invoices\/|transfers\/)/.test(req.url??''))void wallet(req,res)
    else if(setups && (/^\/v1\/treasuries\/0x[0-9a-f]{64}\/(setup|history)/.test(req.url??'') || /^\/v1\/(wallet\/(balance|setups|treasuries)|node-balance\/)/.test(req.url??'')))void setups(req,res)
    else if(payments && /^\/v1\/(payments\/|treasuries\/0x[0-9a-f]{64}\/balance)/.test(req.url??''))void payments(req,res)
    else void handler(req,res)
  })
  server.requestTimeout=15_000;server.headersTimeout=10_000
  server.listen(port,'127.0.0.1',()=>console.log(`Tap testnet API: http://127.0.0.1:${port} (${deposits?'testnet deposits enabled':'node info only; reserve deployment not configured'})`))
  const shutdown=()=>{clearInterval(setupTimer);clearInterval(walletTimer);clearInterval(fundingTimer);clearInterval(salaryTimer);clearInterval(migrationTimer);clearInterval(deliveryTimer);clearInterval(capitalTimer);server.close(()=>{deposits?.ledger.close();process.exit(0)})}
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown)
}
main().catch(error=>{console.error(error instanceof Error ? error.message : 'Receive API startup failed.');process.exitCode=1})
