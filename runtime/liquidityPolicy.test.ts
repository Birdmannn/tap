import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import {liquidityPolicy,forecast,reimbursementAmount} from './liquidityPolicy.ts'
import {initialReserve,transitionReserve} from '../src/enforcedTreasury.ts'

const ckb=ccc.fixedPointFrom,owner=`0x${'11'.repeat(32)}` as ccc.Hex,hash=`0x${'22'.repeat(32)}` as ccc.Hex
const plan={name:'Weekly',initialDeposit:String(ckb('1000')),payment:String(ckb('10')),interval:60,startMode:'cap' as const,startAt:0,savings:null,wait:{seconds:60,rate:'100'},destroyAt:null}
function state(){const value=initialReserve(plan,owner,hash,ckb('515'));value.flow.balance=ckb('900');value.flow.credit=ckb('100');value.flow.funded=1n;return value}
function paid(ledger:PaymentLedger,amount:string,status='succeeded',time=1000,index=1){
  const id=`0x${index.toString(16).padStart(64,'0')}`
  ledger.db.prepare('INSERT INTO payments(hash,treasury,owner,invoice,amount,max_fee,fee,status,succeeded_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id,'t',owner,'invoice',String(ckb(amount)),'0','0',status,status==='succeeded'?time:0)
}
test('weekly reimbursement includes only successful payouts and never exceeds earned credit',()=>{
  const ledger=new PaymentLedger(':memory:'),policy=liquidityPolicy({}),s=state(),now=1000+604800000
  try{
    paid(ledger,'70');paid(ledger,'20','pending',1000,2);paid(ledger,'10','failed',1000,3);paid(ledger,'5','unknown',1000,4)
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),false,policy,now-1),0n)
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),false,policy,now),ckb('70'))
    s.flow.credit=ckb('65')
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),true,policy,now),ckb('65'))
    const after=transitionReserve(s,{kind:'claim',amount:ckb('65')},100n)
    assert.equal(after.flow.credit,0n);assert.equal(after.flow.released,ckb('65'))
  }finally{ledger.close()}
})
test('low liquidity and advance exposure trigger early settlement, but pending payments cannot back it',()=>{
  const ledger=new PaymentLedger(':memory:',ckb('100')),policy=liquidityPolicy({}),s=state()
  try{
    ledger.observe({treasury:'t',owner,entitled:ckb('100'),released:0n,recipient:{mode:'tap'},anchor:'a',blockHash:hash,chainTime:100n})
    paid(ledger,'70','pending')
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),true,policy,2000),0n)
    ledger.db.prepare("UPDATE payments SET status='succeeded',succeeded_at=1000").run()
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),false,policy,2000),0n)
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),true,policy,2000),ckb('70'))
    paid(ledger,'10','pending',1000,2)
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),false,policy,2000),ckb('70'))
  }finally{ledger.close()}
})
test('repaid payouts cannot be reimbursed twice and do not age a new weekly batch',()=>{
  const ledger=new PaymentLedger(':memory:'),policy=liquidityPolicy({}),s=state(),now=604801000
  try{
    paid(ledger,'70');paid(ledger,'20','succeeded',now,2)
    s.flow.released=ckb('70');s.flow.credit=ckb('30')
    assert.equal(ledger.deliverySummary('t',owner,s.flow.released).oldest,now)
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),false,policy,now),0n)
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),true,policy,now),0n,'subminimum batches wait')
    s.flow.balance=0n
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),false,policy,now),ckb('20'),'only a delivered final remainder is sponsored')
    s.flow.released=ckb('90')
    assert.equal(reimbursementAmount(ledger,s,'t',ckb('61'),true,policy,now),0n)
  }finally{ledger.close()}
})
test('duplicate native payment hashes stop reimbursement even across payment tables',()=>{
  const ledger=new PaymentLedger(':memory:')
  try{
    paid(ledger,'70')
    ledger.db.prepare("INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,fee,status,sponsored,succeeded_at) VALUES('duplicate','t',?,'key',?,'0',?,'0','succeeded',1,1000)").run(owner,String(ckb('70')),`0x${'1'.padStart(64,'0')}`)
    assert.throws(()=>ledger.deliverySummary('t',owner),/reconciliation/)
  }finally{ledger.close()}
})
test('sponsored routing fees remain operator costs and never become reimbursable principal',()=>{
  const ledger=new PaymentLedger(':memory:')
  try{
    ledger.db.prepare("INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,fee,status,sponsored,succeeded_at) VALUES('salary','t',?,'key',?,'100',?,'2','succeeded',1,1000)").run(owner,String(ckb('70')),hash)
    assert.equal(ledger.deliverySummary('t',owner).delivered,ckb('70'))
  }finally{ledger.close()}
})
test('look-ahead forecasts grow with deposits, sum delivery intervals, and stop at remaining funds',()=>{
  const s=state();s.flow.balance=ckb('10000');s.flow.credit=0n
  assert.equal(forecast(s,1800),ckb('300'))
  assert.equal(forecast(s,7200),ckb('1200'))
  s.plan.savings={mode:'dynamic',curve:'linear',minimum:String(ckb('1'))}
  assert.equal(forecast(s,1800),ckb('3000'))
  assert.equal(forecast(s,7200),ckb('10000'))
  s.flow.funded=0n
  assert.equal(forecast(s,7200),0n)
})
test('invalid or unbounded automatic-funding policy fails before a worker can run',()=>{
  for(const env of [{TAP_LIQUIDITY_PREFUND_CHANNELS:'101'},{TAP_LIQUIDITY_PEER_TARGET_CKB:'100'},{TAP_LIQUIDITY_CHANNEL_LIMIT:'0'},{TAP_LIQUIDITY_CHANNEL_FUNDING_CKB:'1'},{TAP_LIQUIDITY_ACCEPTANCE_CKB:'2000'},{TAP_LIQUIDITY_WALLET_RESERVE_CKB:'9000'},{TAP_REIMBURSEMENT_EXPOSURE_PERCENT:'100'},{TAP_LIQUIDITY_FUNDING_BUDGET_CKB:'1e10'}])assert.throws(()=>liquidityPolicy(env))
})
test('configured operator cash management protects the same funding-wallet floor across channel and cash workers',()=>{
  const p=liquidityPolicy({TAP_CAPITAL_FUNDING_KEY_FILE:'/private/funding.key',TAP_WITHDRAWAL_KEY_FILE:'/private/payout.key'})
  assert.equal(p.walletReserve,ckb('20000'));assert.equal(p.walletLow,ckb('30000'))
  const disabled=liquidityPolicy({TAP_CAPITAL_FUNDING_KEY_FILE:'/private/funding.key',TAP_WITHDRAWAL_KEY_FILE:'/private/payout.key',TAP_CAPITAL_ENABLED:'false'})
  assert.equal(disabled.walletReserve,ckb('200'))
})
