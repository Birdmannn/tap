import {ccc} from '@ckb-ccc/core'
import type {ReserveState} from '../src/enforcedTreasury.ts'
import type {PaymentLedger} from './ledger.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'
import {paymentForBalance} from '../src/treasuryFlow.ts'
import {configuredCapitalPolicy} from './capitalPolicy.ts'

export interface LiquidityPolicy {
  walletLow:bigint; walletReserve:bigint; walletFeeBuffer:bigint
  nodeLow:bigint; nodeTarget:bigint; peerLow:bigint; peerTarget:bigint; routingPeer?:string
  lowSeconds:number; targetSeconds:number; maxChannels:number; maxPeerChannels:number
  prefundChannels:number
  channelFunding:bigint; fundingBudget:bigint; acceptanceFunding:bigint
  settlementSeconds:number; exposurePercent:number; checkSeconds:number
}
export function liquidityPolicy(env:Record<string,string|undefined>=process.env):LiquidityPolicy {
  const money=(key:string,fallback:string)=>{
    const raw=env[key]??fallback
    if(!/^\d+(?:\.\d{1,8})?$/.test(raw))throw new Error(`Invalid ${key}.`)
    const value=ccc.fixedPointFrom(raw)
    if(value<0n||value>(1n<<64n)-1n)throw new Error(`Invalid ${key}.`)
    return value
  }
  const integer=(key:string,fallback:number,min:number,max:number)=>{
    const raw=env[key]??String(fallback),value=Number(raw)
    if(!/^\d+$/.test(raw)||!Number.isSafeInteger(value)||value<min||value>max)throw new Error(`Invalid ${key}.`)
    return value
  }
  const p={
    walletLow:money('TAP_LIQUIDITY_WALLET_LOW_CKB','2000'),walletReserve:money('TAP_LIQUIDITY_WALLET_RESERVE_CKB','200'),walletFeeBuffer:money('TAP_LIQUIDITY_FEE_BUFFER_CKB','1'),
    nodeLow:money('TAP_LIQUIDITY_NODE_LOW_CKB','1000'),nodeTarget:money('TAP_LIQUIDITY_NODE_TARGET_CKB','1800'),peerLow:money('TAP_LIQUIDITY_PEER_LOW_CKB','1000'),peerTarget:money('TAP_LIQUIDITY_PEER_TARGET_CKB','1800'),
    routingPeer:env.TAP_LIQUIDITY_ROUTING_PEER?nodePublicKey(env.TAP_LIQUIDITY_ROUTING_PEER):undefined,
    lowSeconds:integer('TAP_LIQUIDITY_LOW_SECONDS',1800,60,604800),targetSeconds:integer('TAP_LIQUIDITY_TARGET_SECONDS',7200,60,604800),
    maxChannels:integer('TAP_LIQUIDITY_CHANNEL_LIMIT',16,1,100),maxPeerChannels:integer('TAP_LIQUIDITY_PEER_CHANNEL_LIMIT',12,1,100),
    prefundChannels:integer('TAP_LIQUIDITY_PREFUND_CHANNELS',12,0,100),
    channelFunding:money('TAP_LIQUIDITY_CHANNEL_FUNDING_CKB','1000'),fundingBudget:money('TAP_LIQUIDITY_FUNDING_BUDGET_CKB','20000'),acceptanceFunding:money('TAP_LIQUIDITY_ACCEPTANCE_CKB','200'),
    settlementSeconds:integer('TAP_REIMBURSEMENT_SECONDS',604800,60,2592000),exposurePercent:integer('TAP_REIMBURSEMENT_EXPOSURE_PERCENT',75,1,95),checkSeconds:integer('TAP_LIQUIDITY_CHECK_SECONDS',5,1,60),
  }
  const capital=configuredCapitalPolicy(env)
  if(capital){
    p.walletReserve=p.walletReserve>capital.fundingLow?p.walletReserve:capital.fundingLow
    p.walletLow=p.walletLow>capital.fundingTarget?p.walletLow:capital.fundingTarget
  }
  if(p.peerTarget<=p.peerLow||p.nodeTarget<=p.nodeLow||p.targetSeconds<=p.lowSeconds||p.walletLow<=p.walletReserve||p.channelFunding<ccc.fixedPointFrom('200')||p.fundingBudget<p.channelFunding||p.acceptanceFunding<ccc.fixedPointFrom('200')||p.acceptanceFunding>ccc.fixedPointFrom('1000')||p.maxPeerChannels>p.maxChannels)throw new Error('Liquidity targets and funding limits are inconsistent.')
  return p
}
export function forecast(state:ReserveState,seconds:number) {
  // Start-rate forecasts overestimate reductions from savings. Dynamic raises
  // are handled by refreshing this forecast after each observed top-up.
  const current=paymentForBalance(state.plan,state.flow.balance)
  const rate=current>BigInt(state.plan.payment)?current:BigInt(state.plan.payment)
  const normal=Boolean(state.flow.funded)
  const demand=normal?rate*((BigInt(seconds)+BigInt(state.plan.interval)-1n)/BigInt(state.plan.interval)):0n
  const bounded=demand>state.flow.balance?state.flow.balance:demand
  return bounded+state.flow.credit
}
export function reimbursementAmount(ledger:PaymentLedger,state:ReserveState,treasury:string,minimum:bigint,pressure:boolean,policy:LiquidityPolicy,now=Date.now()) {
  const summary=ledger.deliverySummary(treasury,state.owner,state.flow.released)
  const amount=summary.unreimbursed<state.flow.credit?summary.unreimbursed:state.flow.credit
  if(amount<=0n)return 0n
  const weekly=summary.oldest!==undefined&&now-summary.oldest>=policy.settlementSeconds*1000
  const exposed=ledger.exposure()*100n>=ledger.advanceLimit*BigInt(policy.exposurePercent)
  if(!weekly&&!pressure&&!exposed&&state.flow.balance>0n)return 0n
  // Only the final remainder gets an operator-sponsored cell minimum.
  return amount>=minimum||state.flow.balance===0n?amount:0n
}
