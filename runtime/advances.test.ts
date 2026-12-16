import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ccc } from '@ckb-ccc/core'
import { PaymentLedger } from './ledger.ts'
import { FiberClient } from './fiber.ts'
import { projectEarnings,verifyEarnings } from './earnings.ts'
import type { VerifiedEarnings } from './earnings.ts'
import { initialReserve,transitionReserve,encodeReserve,reserveScripts,reserveCapacity } from '../src/enforcedTreasury.ts'
import { parseAmount } from '../src/treasury.ts'
import type { FundingPlan } from '../src/treasury.ts'
import {salaryCapacity} from './salaryCapacity.ts'

const ckb=parseAmount, publicKey='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const owner=`0x${'11'.repeat(32)}` as ccc.Hex, hash=`0x${'22'.repeat(32)}` as ccc.Hex
const plan:FundingPlan={name:'Five per minute',initialDeposit:String(ckb('9')),payment:String(ckb('5')),interval:60,startMode:'cap',startAt:0,savings:null,wait:{seconds:60,rate:'100'},destroyAt:null}
function funded(){const s=initialReserve(plan,owner,hash,ckb('1000'));const cell=ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:{capacity:ckb('9'),lock:{codeHash:hash,hashType:'data1',args:'0x'}},outputData:'0x'});cell.cellOutput.capacity=ckb('9');return transitionReserve(s,{kind:'deposit',cell,confirmedAt:100n},100n)}
const proof=(entitled:bigint,released=0n,recipient:VerifiedEarnings['recipient']={mode:'tap'}):VerifiedEarnings=>({treasury:'t',owner:'a',entitled,released,recipient,anchor:'anchor',blockHash:hash,chainTime:160n})
function node(result:{fee?:string;fail?:boolean}={}){
 const calls:string[]=[];let i=0
 const fiber=new FiberClient('http://127.0.0.1:8227',undefined,(async(_url,request)=>{
  const body=JSON.parse(request!.body as string);calls.push(body.method)
  if(result.fail)throw new Error('Lost response')
  return new Response(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{payment_hash:`0x${(++i).toString(16).padStart(64,'0')}`,status:'Success',fee:result.fee??'0x0'}}))
 }) as typeof fetch)
 return {fiber,calls}
}
test('submitted salary recovery updates native outcomes without chain access or dispatching reserved payments',async()=>{
 const ledger=new PaymentLedger(':memory:'),f=node()
 try{
  ledger.db.prepare("INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,status,sponsored) VALUES('sent','t','a',?,'100','0',?,'pending',1)").run(publicKey,`0x${'1'.padStart(64,'0')}`)
  ledger.db.prepare("INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,status,sponsored) VALUES('not-sent','t','a',?,'100','0','reserved',1)").run(publicKey)
  await ledger.recoverSubmittedSalary(f.fiber)
  assert.deepEqual(f.calls,['get_payment'])
  assert.equal(ledger.db.prepare("SELECT status FROM salary_deliveries WHERE id='sent'").get()?.status,'succeeded')
  assert.equal(ledger.db.prepare("SELECT status FROM salary_deliveries WHERE id='not-sent'").get()?.status,'reserved')
  await ledger.recoverSubmittedSalary(f.fiber);assert.deepEqual(f.calls,['get_payment'])
 }finally{ledger.close()}
})
test('5 CKB per minute earns 5 then the remaining 4, without advancing the next interval',()=>{
 const state=funded()
 assert.equal(projectEarnings(state,159n).entitled,0n)
 assert.equal(projectEarnings(state,160n).entitled,ckb('5'))
 assert.equal(projectEarnings(state,219n).entitled,ckb('5'))
 const last=projectEarnings(state,220n)
 assert.equal(last.entitled,ckb('9'));assert.equal(last.projected.flow.balance,0n)
 assert.equal(projectEarnings(state,999999n).entitled,ckb('9'))
})
test('before the funding minimum is met, only confirmed fallback credit is advanceable',()=>{
 const state=funded();state.flow.funded=0n;state.flow.activated=0n;state.flow.settled=0n
 assert.equal(projectEarnings(state,10000n).entitled,0n)
 state.flow.credit=1n
 assert.equal(projectEarnings(state,10000n).entitled,1n)
})
test('a partial 4 CKB withdrawal works before reimbursement and reimbursement cannot credit it twice',()=>{
 const ledger=new PaymentLedger(':memory:')
 try{
  ledger.observe(proof(ckb('5')))
  ledger.reserve('a','t',hash,'invoice',ckb('4'),0n)
  assert.equal(ledger.balance('t','a'),ckb('1'))
  assert.equal(ledger.exposure(),ckb('4'))
  ledger.credit({id:'release',treasury:'t',owner:'a',amount:ckb('5')})
  ledger.credit({id:'release',treasury:'t',owner:'a',amount:ckb('5')})
  assert.equal(ledger.balance('t','a'),ckb('1'));assert.equal(ledger.exposure(),0n)
  assert.throws(()=>ledger.reserve('a','t',owner,'second',ckb('2'),0n),/Insufficient/)
 }finally{ledger.close()}
})
test('automatic node delivery sends the full 5 then 4 CKB; operator fees do not leave user dust',async()=>{
 const ledger=new PaymentLedger(':memory:'),f=node({fee:'0x2'}),recipient={mode:'node' as const,publicKey}
 try{
  ledger.observe(proof(ckb('5'),0n,recipient))
  const first=ledger.reserveEarnedSalary('t','a');assert.equal(first.amount,String(ckb('5')))
  await ledger.dispatchSalary(f.fiber,first.id as string)
  assert.equal(ledger.balance('t','a'),0n)
  ledger.observe({...proof(ckb('9'),0n,recipient),chainTime:220n})
  const last=ledger.reserveEarnedSalary('t','a');assert.equal(last.amount,String(ckb('4')))
  await ledger.dispatchSalary(f.fiber,last.id as string)
  assert.equal(ledger.balance('t','a'),0n)
  ledger.credit({id:'r',treasury:'t',owner:'a',amount:ckb('9'),recipient})
  assert.equal(ledger.balance('t','a'),0n)
  assert.equal(ledger.exposure(),4n) // only the operator's sponsored fees remain.
  await ledger.dispatchSalary(f.fiber,last.id as string)
  assert.deepEqual(f.calls,['send_payment','send_payment'])
 }finally{ledger.close()}
})
test('large earned backlogs are paid in bounded batches instead of stalling above the advance limit',async()=>{
 const ledger=new PaymentLedger(':memory:',ckb('1000')),f=node(),recipient={mode:'node' as const,publicKey}
 try{
  ledger.observe(proof(ckb('2000'),0n,recipient))
  const first=ledger.reserveEarnedSalary('t','a',ckb('300'))
  assert.equal(first.amount,String(ckb('300')))
  await ledger.dispatchSalary(f.fiber,first.id as string)
  const next=ledger.reserveEarnedSalary('t','a')
  assert.ok(BigInt(next.amount as string)>ckb('600')&&BigInt(next.amount as string)<ckb('700'))
  await ledger.dispatchSalary(f.fiber,next.id as string)
  assert.ok(ledger.exposure()<=ckb('1000'))
  const delivered=ledger.deliverySummary('t','a').delivered
  ledger.credit({id:'weekly',treasury:'t',owner:'a',amount:delivered,recipient})
  const resumed=ledger.reserveEarnedSalary('t','a')
  assert.ok(BigInt(resumed.amount as string)>ckb('900'))
  assert.notEqual(resumed.id,next.id)
 }finally{ledger.close()}
})

test('fixed salary batches preserve installments and recover an exact final remainder after channel replenishment',async()=>{
 const ledger=new PaymentLedger(':memory:',ckb('10000')),f=node(),recipient={mode:'node' as const,publicKey}
 try{
  ledger.observe(proof(ckb('1000'),0n,recipient))
  const batch=ledger.reserveEarnedSalary('t','a',salaryCapacity(ckb('999')),ckb('10'))
  assert.equal(batch.amount,String(ckb('990')))
  await ledger.dispatchSalary(f.fiber,batch.id as string)
  assert.throws(()=>ledger.reserveEarnedSalary('t','a',salaryCapacity(ckb('9')),ckb('10')),/liquidity limit/)
  assert.equal(ledger.balance('t','a'),ckb('10'))
  const restored=ledger.reserveEarnedSalary('t','a',salaryCapacity(ckb('1000')),ckb('10'))
  assert.equal(restored.amount,String(ckb('10')))
  await ledger.dispatchSalary(f.fiber,restored.id as string)
  ledger.observe(proof(ckb('1004'),0n,recipient))
  const final=ledger.reserveEarnedSalary('t','a',salaryCapacity(ckb('5')),ckb('10'))
  assert.equal(final.amount,String(ckb('4')),'the final treasury remainder is not rounded away')
  await ledger.dispatchSalary(f.fiber,final.id as string)
  ledger.observe(proof(ckb('1004')+3n,0n,recipient))
  const dust=ledger.reserveEarnedSalary('t','a',salaryCapacity(3n),ckb('10'))
  assert.equal(dust.amount,'3','existing shannon remainders remain payable exactly')
  await ledger.dispatchSalary(f.fiber,dust.id as string)
  assert.equal(ledger.balance('t','a'),0n)
 }finally{ledger.close()}
})

test('salary fee capacity is maximal and never leaves shannons because of a rounding approximation',()=>{
 for(let budget=0n;budget<=10010n;budget++){
  const amount=salaryCapacity(budget)
  assert.ok(amount+amount/1000n<=budget)
  assert.ok(amount+1n+(amount+1n)/1000n>budget)
 }
 assert.equal(salaryCapacity(1n),1n)
 assert.equal(salaryCapacity(3n),3n)
})
test('advance cap and owner boundaries survive concurrent database connections and restart',()=>{
 const dir=mkdtempSync(join(tmpdir(),'tap-advances-')),file=join(dir,'ledger.sqlite'),a=new PaymentLedger(file,ckb('5')),b=new PaymentLedger(file,ckb('5'))
 try{
  a.observe(proof(ckb('5')));b.observe({...proof(ckb('5')),treasury:'other'})
  a.reserve('a','t',hash,'first',ckb('4'),0n)
  assert.throws(()=>b.reserve('a','other',owner,'second',ckb('2'),0n),/liquidity limit/)
  assert.throws(()=>b.reserve('b','t',owner,'wrong owner',1n,0n),/Insufficient/)
  assert.equal(b.exposure(),ckb('4'))
  a.close();const reopened=new PaymentLedger(file,ckb('5'));assert.equal(reopened.balance('t','a'),ckb('1'));reopened.close()
 }finally{try{a.close()}catch{}b.close();rmSync(dir,{recursive:true,force:true})}
})
test('missing release history, reorg reductions and stale proofs stop new advances',()=>{
 const ledger=new PaymentLedger(':memory:')
 try{
  ledger.observe(proof(ckb('5')))
  assert.throws(()=>ledger.observe({...proof(ckb('4')),chainTime:161n}),/history changed/)
  assert.equal(ledger.balance('t','a'),0n)
  ledger.observe({...proof(ckb('5')),chainTime:162n})
  ledger.db.prepare('UPDATE earning_accounts SET verified_at=0').run()
  assert.throws(()=>ledger.reserve('a','t',hash,'invoice',1n,0n),/Refresh/)
  assert.throws(()=>ledger.observe({...proof(ckb('5'),ckb('1')),chainTime:163n}),/receipts are missing/)
  assert.equal(ledger.balance('t','a'),0n)
 }finally{ledger.close()}
})
test('a final remainder retries only after a verified zero-fee terminal failure and backoff',async()=>{
 const ledger=new PaymentLedger(':memory:'),recipient={mode:'node' as const,publicKey}
 let succeeds=false
 const fiber=new FiberClient('http://127.0.0.1:8227',undefined,(async(_url,request)=>{const body=JSON.parse(request!.body as string);return new Response(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{payment_hash:succeeds?hash:owner,status:succeeds?'Success':'Failed',fee:'0x0'}}))}) as typeof fetch)
 try{
  ledger.observe(proof(ckb('4'),0n,recipient));const first=ledger.reserveEarnedSalary('t','a')
  await ledger.dispatchSalary(fiber,first.id as string)
  assert.equal(ledger.balance('t','a'),ckb('4'))
  assert.throws(()=>ledger.reserveEarnedSalary('t','a'),/backoff/)
  ledger.db.prepare('UPDATE salary_deliveries SET updated_at=0 WHERE id=?').run(first.id)
  const retry=ledger.reserveEarnedSalary('t','a');assert.notEqual(retry.id,first.id)
  succeeds=true;await ledger.dispatchSalary(fiber,retry.id as string)
  assert.equal(ledger.balance('t','a'),0n)
 }finally{ledger.close()}
})
test('confirmed earning proofs follow recent state ancestry and reject noncanonical history',async()=>{
 const client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
 const beneficiary=ccc.Script.from({codeHash:owner,hashType:'data1',args:'0x'}),state=funded();state.beneficiary=beneficiary.hash()
 const deployment={network:'testnet' as const,codeHash:ccc.hashCkb('0x1234'),outPoint:{txHash:owner,index:0}}
 const scripts=reserveScripts(deployment,owner,hash)
 const old=ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:{...scripts,capacity:reserveCapacity(state)},outputData:encodeReserve(state)})
 const live=ccc.Cell.from({...old,outPoint:{txHash:owner,index:0}})
 const header=(height:bigint)=>({number:height,hash:`0x${height.toString(16).padStart(64,'0')}`,timestamp:160000n,parentHash:hash}) as ccc.ClientBlockHeader
 client.getCellLiveNoCache=async()=>ccc.Cell.from({outPoint:deployment.outPoint,cellOutput:{lock:beneficiary,capacity:ckb('100')},outputData:'0x1234'})
 client.getTipHeader=async()=>header(105n)
 client.getHeaderByHash=async h=>BigInt(h as string)===105n?header(105n):header(100n)
 let canonical=true
 client.getHeaderByNumberNoCache=async n=>canonical?header(BigInt(n)):header(0n)
 client.getCell=async()=>old
 client.getTransactionNoCache=async h=>({status:'committed',blockHash:header(h===owner?105n:100n).hash,transaction:ccc.Transaction.from({inputs:[ccc.CellInput.from(old)],outputs:[old.cellOutput],outputsData:[old.outputData]})}) as ccc.ClientTransactionResponse
 const earned=await verifyEarnings(client,deployment,live,beneficiary)
 assert.equal(earned.entitled,ckb('5'));assert.equal(earned.anchor,`${hash}:0`)
 canonical=false;await assert.rejects(verifyEarnings(client,deployment,live,beneficiary),/canonical/)
})
