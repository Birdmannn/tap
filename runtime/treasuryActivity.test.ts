import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {initialReserve,encodeReserve,reserveScripts,reserveCapacity} from '../src/enforcedTreasury.ts'
import {PaymentLedger} from './ledger.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import {walletTreasuryActivity} from './treasuryActivity.ts'

const ckb=ccc.fixedPointFrom,owner=`0x${'11'.repeat(32)}` as ccc.Hex,hash=`0x${'22'.repeat(32)}` as ccc.Hex
function fixture(){
  const ledger=new PaymentLedger(':memory:')
  const deployment={network:'testnet' as const,codeHash:hash,outPoint:{txHash:hash,index:0}}
  const state=initialReserve({name:'Live',initialDeposit:String(ckb('10000')),payment:String(ckb('10')),interval:60,startMode:'cap',startAt:0,savings:null,wait:{seconds:2592000,rate:'100'},destroyAt:null,recipient:{mode:'tap'}},owner,hash,ckb('515'))
  Object.assign(state.flow,{balance:ckb('100000'),firstDeposit:900n,funded:1000n,activated:1000n,settled:1000n,lastEvent:1000n})
  let now=1120n
  const cell=()=>ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:{...reserveScripts(deployment,owner,hash),capacity:reserveCapacity(state)},outputData:encodeReserve(state)})
  const treasury=cell().cellOutput.type!.hash()
  ledger.db.exec('CREATE TABLE treasury_setups(treasury TEXT,owner TEXT)')
  ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?)').run(treasury,owner)
  const client={getTipHeader:async()=>({timestamp:now*1000n,number:100n,parentHash:hash}),getHeaderByHash:async()=>({timestamp:now*1000n,number:100n,parentHash:hash}),findCellsOnChain:async function*(){yield cell()}} as unknown as ccc.Client
  const setup={client,deployment,ledger} as TreasurySetup
  const payout=(status:string,amount:string,id:number)=>ledger.db.prepare('INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,fee,status,sponsored,succeeded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(String(id),treasury,owner,'',String(ckb(amount)),'0',`0x${String(id).padStart(64,'0')}`,'0',status,1,Date.now())
  return {ledger,state,setup,payout,now:(value:bigint)=>{now=value}}
}
test('activity combines live deposits, projected salary, and only successful payouts',async()=>{
  const f=fixture()
  try{
    f.payout('succeeded','20',1);f.payout('pending','10',2);f.payout('failed','10',3)
    const [activity]=await walletTreasuryActivity(f.setup,owner)
    assert.equal(activity.totalDeposited,String(ckb('100000')))
    assert.equal(activity.totalSiphoned,String(ckb('20')))
    assert.equal(activity.remaining,String(ckb('99980')))
    assert.equal(activity.remainingSalary,String(ckb('99980')),'on-chain balance still holds the advanced salary until reimbursement')
    assert.equal(activity.payment,String(ckb('10')));assert.equal(activity.interval,60);assert.equal(activity.active,true)
    f.state.flow.balance+=ckb('100000')
    assert.equal((await walletTreasuryActivity(f.setup,owner))[0].remainingSalary,String(ckb('199980')),'top-ups increase the live remaining budget')
    assert.deepEqual(await walletTreasuryActivity(f.setup,`0x${'33'.repeat(32)}`),[])
  }finally{f.ledger.close()}
})
test('reimbursement is not a second payout and future starts remain inactive',async()=>{
  const f=fixture()
  try{
    f.payout('succeeded','20',1)
    Object.assign(f.state.flow,{balance:ckb('99980'),released:ckb('20'),settled:1120n,lastEvent:1120n})
    const [activity]=await walletTreasuryActivity(f.setup,owner)
    assert.equal(activity.totalDeposited,String(ckb('100000')));assert.equal(activity.totalSiphoned,String(ckb('20')))
    f.state.plan.startMode='time';f.state.plan.startAt=2000;f.state.flow.activated=0n
    const [waiting]=await walletTreasuryActivity(f.setup,owner)
    assert.equal(waiting.active,false);assert.equal(waiting.payment,'0')
  }finally{f.ledger.close()}
})
test('the final partial salary and savings rate use the actual remaining budget',async()=>{
  const f=fixture()
  try{
    f.now(1000n);f.state.flow.balance=ckb('4')
    assert.equal((await walletTreasuryActivity(f.setup,owner))[0].payment,String(ckb('4')))
    f.state.flow.balance=ckb('20000');f.state.plan.savings={mode:'dynamic',curve:'linear',minimum:String(ckb('1'))}
    assert.equal((await walletTreasuryActivity(f.setup,owner))[0].payment,String(ckb('20')))
  }finally{f.ledger.close()}
})
