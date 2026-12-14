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

async function main() {
  const client=new ccc.ClientPublicTestnet({url:process.env.TAP_CKB_RPC_URL || 'https://testnet.ckb.dev/',fallbacks:[]})
  const fiber=new FiberClient(process.env.TAP_FIBER_RPC_URL || 'http://127.0.0.1:8227',process.env.TAP_FIBER_RPC_TOKEN)
  await verifyNode(client,fiber)
  let deposits: TreasuryDeposits | undefined
  let payments: ReturnType<typeof paymentHandler> | undefined
  let setups: ReturnType<typeof setupHandler> | undefined
  let setupTimer: ReturnType<typeof setInterval> | undefined
  if (process.env.TAP_RESERVE_DEPLOYMENT_FILE) {
    const deployment=JSON.parse(await readFile(process.env.TAP_RESERVE_DEPLOYMENT_FILE,'utf8')) as ReserveDeployment
    await verifyReserveDeployment(client,deployment)
    const key=process.env.TAP_OPERATOR_FEE_PRIVATE_KEY || (await readFile(process.env.TAP_OPERATOR_FEE_KEY_FILE || '.tap-runtime/fee.key','utf8')).trim()
    await mkdir('.tap-runtime',{recursive:true,mode:0o700})
    const ledger=new PaymentLedger('.tap-runtime/payments.sqlite',ccc.fixedPointFrom(process.env.TAP_ADVANCE_LIMIT_CKB || '1000'));await chmod('.tap-runtime/payments.sqlite',0o600)
    deposits=new TreasuryDeposits(new ccc.SignerCkbPrivateKey(client,key),deployment,fiber,ledger)
    const advances=new SalaryAdvances(client,deployment,fiber,ledger),origin=process.env.TAP_ORIGIN || 'http://127.0.0.1:5173'
    payments=paymentHandler(new SalaryPayments(ledger,fiber,origin,advances),advances,origin)
    const setup=new TreasurySetup(client,deployment,fiber,ledger,await recipientConnections(),ccc.fixedPointFrom(process.env.TAP_CHANNEL_FUNDING_CKB||'1000'),Number(process.env.TAP_CHANNEL_LIMIT||'4'))
    setups=setupHandler(setup,new NodeBalances(setup,origin),advances,origin)
    setupTimer=setInterval(()=>{void setup.once().catch(error=>console.error(error instanceof Error?error.message:'Channel setup needs attention.'))},2000)
    setupTimer.unref()
  }
  const port=Number(process.env.TAP_DEPOSIT_API_PORT || '8229')
  if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Use an unprivileged deposit API port.')
  const handler=depositHandler(fiber,deposits,process.env.TAP_ORIGIN || 'http://127.0.0.1:5173')
  const server=createServer((req,res)=>{
    if(setups && (/^\/v1\/treasuries\/0x[0-9a-f]{64}\/setup/.test(req.url??'') || /^\/v1\/(wallet\/(balance|setups)|node-balance\/)/.test(req.url??'')))void setups(req,res)
    else if(payments && /^\/v1\/(payments\/|treasuries\/0x[0-9a-f]{64}\/balance)/.test(req.url??''))void payments(req,res)
    else void handler(req,res)
  })
  server.requestTimeout=15_000;server.headersTimeout=10_000
  server.listen(port,'127.0.0.1',()=>console.log(`Tap testnet API: http://127.0.0.1:${port} (${deposits?'testnet deposits enabled':'node info only; reserve deployment not configured'})`))
  const shutdown=()=>{clearInterval(setupTimer);server.close(()=>{deposits?.ledger.close();process.exit(0)})}
  process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown)
}
main().catch(error=>{console.error(error instanceof Error ? error.message : 'Receive API startup failed.');process.exitCode=1})
