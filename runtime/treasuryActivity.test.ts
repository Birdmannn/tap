import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {initialReserve,encodeReserve,reserveScripts,reserveCapacity} from '../src/enforcedTreasury.ts'
import {PaymentLedger} from './ledger.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import {walletTreasuryActivity,TreasuryActivityReader,activityChainTime} from './treasuryActivity.ts'

const ckb=ccc.fixedPointFrom,owner=`0x${'11'.repeat(32)}` as ccc.Hex,hash=`0x${'22'.repeat(32)}` as ccc.Hex
function fixture(shared=false){
  const ledger=new PaymentLedger(':memory:')
  const deployment={network:'testnet' as const,codeHash:hash,outPoint:{txHash:hash,index:0}}
  const state=initialReserve({name:'Live',initialDeposit:String(ckb('10000')),payment:String(ckb('10')),interval:60,startMode:'cap',startAt:0,savings:null,wait:{seconds:2592000,rate:'100'},destroyAt:null,recipient:shared?{mode:'tap'}:{mode:'node',publicKey:'0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'}},owner,hash,ckb('515'))
  Object.assign(state.flow,{balance:ckb('100000'),firstDeposit:900n,funded:1000n,activated:1000n,settled:1000n,lastEvent:1000n})
  let now=1120n
  const cell=()=>ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:{...reserveScripts(deployment,owner,hash),capacity:reserveCapacity(state)},outputData:encodeReserve(state)})
  const treasury=cell().cellOutput.type!.hash()
  ledger.db.exec('CREATE TABLE treasury_setups(treasury TEXT,owner TEXT)')
  ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?)').run(treasury,owner)
  const client={getTipHeader:async()=>({timestamp:now*1000n,number:100n,parentHash:hash}),getHeaderByHash:async()=>({timestamp:now*1000n,number:100n,parentHash:hash}),findCellsOnChain:async function*(){yield cell()}} as unknown as ccc.Client
  const setup={client,deployment,ledger} as TreasurySetup
  const payout=(status:string,amount:string,id:number)=>ledger.db.prepare('INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,fee,status,sponsored,succeeded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(String(id),treasury,owner,'',String(ckb(amount)),'0',`0x${String(id).padStart(64,'0')}`,'0',status,1,Date.now())
  return {ledger,state,setup,treasury,payout,now:(value:bigint)=>{now=value}}
}
test('shared-wallet activity counts verified salary credits before spending without creating reimbursable payouts',async()=>{
  const f=fixture(true)
  try{
    const observe=(entitled:string)=>f.ledger.observe({treasury:f.treasury,owner,recipient:{mode:'tap'},entitled:ckb(entitled),released:0n,anchor:'confirmed',blockHash:hash,chainTime:1120n})
    assert.equal((await walletTreasuryActivity(f.setup,owner))[0].totalSiphoned,'0','unverified projections do not become credited salary')
    observe('20')
    const [credited]=await walletTreasuryActivity(f.setup,owner)
    assert.equal(credited.totalSiphoned,String(ckb('20')))
    assert.equal(credited.remaining,String(ckb('99980')))
    assert.equal(credited.remainingSalary,String(ckb('99980')))
    assert.equal(credited.active,true)
    assert.equal(f.ledger.balance(f.treasury,owner),ckb('20'))
    assert.equal(f.ledger.deliverySummary(f.treasury,owner).unreimbursed,0n)
    f.payout('succeeded','10',1)
    const [spent]=await walletTreasuryActivity(f.setup,owner)
    assert.equal(spent.totalSiphoned,String(ckb('20')),'spending credited salary must not count it twice')
    assert.equal(f.ledger.balance(f.treasury,owner),ckb('10'))
    assert.equal(f.ledger.deliverySummary(f.treasury,owner).unreimbursed,ckb('10'),'only the successful external payment is reimbursable')
    f.now(11200n);observe('100000')
    const [depleted]=await walletTreasuryActivity(f.setup,owner)
    assert.equal(depleted.totalSiphoned,String(ckb('100000')))
    assert.equal(depleted.remaining,'0');assert.equal(depleted.remainingSalary,'0');assert.equal(depleted.active,false)
  }finally{f.ledger.close()}
})
test('shared-wallet activity rejects mismatched or frozen earning proofs',async()=>{
  const f=fixture(true)
  try{
    f.ledger.observe({treasury:f.treasury,owner:`0x${'33'.repeat(32)}`,recipient:{mode:'tap'},entitled:ckb('20'),released:0n,anchor:'confirmed',blockHash:hash,chainTime:1120n})
    assert.equal((await walletTreasuryActivity(f.setup,owner))[0].totalSiphoned,'0')
    f.ledger.db.prepare('UPDATE earning_accounts SET owner=?,frozen=1').run(owner)
    assert.equal((await walletTreasuryActivity(f.setup,owner))[0].totalSiphoned,'0')
    f.ledger.db.prepare('UPDATE earning_accounts SET frozen=0,entitled=?').run(String(ckb('100001')))
    await assert.rejects(walletTreasuryActivity(f.setup,owner),/exceeds treasury deposits/)
  }finally{f.ledger.close()}
})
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

test('slow chain reads are single-flight and do not block durable snapshots or new payouts',async()=>{
  const f=fixture()
  try{
    const reader=new TreasuryActivityReader(f.setup,0,0)
    assert.equal((await reader.read(owner)).activities[0].totalSiphoned,'0')
    let reads=0,release!:()=>void
    const getTip=f.setup.client.getTipHeader.bind(f.setup.client)
    const hold=new Promise<void>(resolve=>{release=resolve})
    f.setup.client.getTipHeader=async()=>{reads++;await hold;return getTip()}
    f.payout('succeeded','30',1)
    const first=await reader.read(owner)
    assert.equal(first.activities[0].totalSiphoned,String(ckb('30')))
    assert.equal(first.activities[0].remaining,String(ckb('99970')))
    assert.equal(first.activities[0].remainingSalary,String(ckb('99970')))
    assert.equal((await reader.read(owner)).activities[0].active,true)
    assert.equal(reads,1,'repeated polls reuse the in-flight scan')
    const restarted=new TreasuryActivityReader(f.setup,0,0)
    assert.equal((await restarted.read(owner)).activities[0].totalSiphoned,String(ckb('30')),'a fresh API reader loads its persisted chain observation')
    release();await new Promise(resolve=>setImmediate(resolve))
    f.setup.client.getTipHeader=async()=>{throw new Error('offline')}
    await reader.read(owner);await new Promise(resolve=>setImmediate(resolve))
    f.payout('succeeded','10',2)
    const offline=await reader.read(owner)
    assert.equal(offline.activities[0].totalSiphoned,String(ckb('40')))
    assert.match(offline.warning!,/payout totals are still updating/)
    await new Promise(resolve=>setImmediate(resolve))
    f.state.flow.balance+=ckb('100000');f.setup.client.getTipHeader=getTip
    await reader.read(owner);await new Promise(resolve=>setImmediate(resolve))
    const recovered=await reader.read(owner)
    assert.equal(recovered.activities[0].totalDeposited,String(ckb('200000')))
    assert.equal(recovered.warning,undefined)
    await new Promise(resolve=>setImmediate(resolve))
  }finally{f.ledger.close()}
})

test('cold chain timeouts return a bounded retry message and later recover without another scan',async()=>{
  const f=fixture()
  try{
    let release!:()=>void,reads=0
    const getTip=f.setup.client.getTipHeader.bind(f.setup.client),hold=new Promise<void>(resolve=>{release=resolve})
    f.setup.client.getTipHeader=async()=>{reads++;await hold;return getTip()}
    const reader=new TreasuryActivityReader(f.setup,0)
    await assert.rejects(reader.read(owner),/retry automatically/)
    await assert.rejects(reader.read(owner),/retry automatically/)
    assert.equal(reads,1)
    release();await new Promise(resolve=>setImmediate(resolve))
    assert.equal((await reader.read(owner)).activities[0].payment,String(ckb('10')))
    assert.deepEqual(await reader.read(`0x${'33'.repeat(32)}`),{activities:[]})
  }finally{f.ledger.close()}
})

test('display chain time uses one canonical median RPC instead of downloading 37 ancestors',async()=>{
  const f=fixture(),client=new ccc.ClientPublicTestnet()
  try{
    client.getTipHeader=async()=>({...await f.setup.client.getTipHeader(),hash})
    let calls=0
    client.requestor.request=(async(method:string,params:unknown[])=>{calls++;assert.equal(method,'get_block_median_time');assert.deepEqual(params,[hash]);return '0x111700'}) as typeof client.requestor.request
    assert.equal(await activityChainTime(client),1120n);assert.equal(calls,1)
    for(const invalid of [null,'0xabcdefabcdef','bad']){
      client.requestor.request=(async()=>invalid) as typeof client.requestor.request
      await assert.rejects(activityChainTime(client),/canonical treasury chain time/)
    }
  }finally{f.ledger.close()}
})
