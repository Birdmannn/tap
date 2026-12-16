import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import {FiberClient} from './fiber.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {OperatorCapital} from './operatorCapital.ts'
import {capitalPolicy} from './capitalPolicy.ts'
import {capitalActive} from './capitalTables.ts'

const ckb=ccc.fixedPointFrom,genesis='0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606' as ccc.Hex,block=`0x${'22'.repeat(32)}` as ccc.Hex
async function fixture(fundingAmount='100000',payoutAmount='10000'){
  const client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]}),ledger=new PaymentLedger(':memory:')
  const funding=new ccc.SignerCkbPrivateKey(client,`0x${'33'.repeat(32)}`),payout=new ccc.SignerCkbPrivateKey(client,`0x${'44'.repeat(32)}`),fundingLock=(await funding.getRecommendedAddressObj()).script,payoutLock=(await payout.getRecommendedAddressObj()).script
  const cells=new Map<string,ccc.Cell>(),history=new Map<string,ccc.Transaction>(),sent=new Map<string,ccc.Transaction>(),committed=new Set<string>()
  const add=(tx:ccc.Transaction)=>{history.set(tx.hash(),tx);tx.outputs.forEach((output,index)=>{const c=ccc.Cell.from({outPoint:{txHash:tx.hash(),index},cellOutput:output,outputData:tx.outputsData[index]});cells.set(`${c.outPoint.txHash}:${c.outPoint.index}`,c)})}
  add(ccc.Transaction.from({outputs:[{lock:fundingLock,capacity:ckb(fundingAmount)}],outputsData:['0x']}));add(ccc.Transaction.from({outputs:[{lock:payoutLock,capacity:ckb(payoutAmount)}],outputsData:['0x']}))
  let broadcasts=0,lost=false,depth=5n,canonical=true,live=true,wrongLock=false,invisible=false,wrongGenesis=false
  client.findCellsOnChain=async function*(query){for(const c of cells.values())if(c.cellOutput.lock.eq(ccc.Script.from(query.script)))yield c}
  client.getCell=async point=>cells.get(`${ccc.OutPoint.from(point).txHash}:${ccc.OutPoint.from(point).index}`)
  client.getCellLiveNoCache=async point=>live?cells.get(`${ccc.OutPoint.from(point).txHash}:${ccc.OutPoint.from(point).index}`):undefined
  client.getTransactionNoCache=async hash=>{if(invisible&&sent.has(hash))return;const tx=sent.get(hash)??history.get(hash);return tx?{transaction:tx,status:sent.has(hash)&&!committed.has(hash)?'pending':'committed',blockHash:block} as ccc.ClientTransactionResponse:undefined}
  client.getHeaderByNumberNoCache=async n=>({number:BigInt(n),hash:BigInt(n)===0n?(wrongGenesis?block:genesis):canonical?block:genesis}) as ccc.ClientBlockHeader
  client.getHeaderByHash=async()=>({number:100n,hash:block}) as ccc.ClientBlockHeader
  client.getTipHeader=async()=>({number:100n+depth}) as ccc.ClientBlockHeader
  client.getFeeRate=async()=>1000n;client.getCellDeps=async(...infos)=>infos.flat().map(info=>ccc.CellDepInfo.from(info).cellDep)
  client.sendTransaction=async raw=>{broadcasts++;const tx=ccc.Transaction.from(raw),reserved=ledger.db.prepare("SELECT hash,raw FROM operator_capital_jobs WHERE state='submitting'").get()!;assert.equal(reserved.hash,tx.hash());assert.ok(reserved.raw);sent.set(tx.hash(),tx);if(lost)throw Error('lost broadcast response');return tx.hash()}
  const fiber=new FiberClient('http://127.0.0.1:8227',undefined,async(_url,request)=>{const {id,method}=JSON.parse(request!.body as string);assert.equal(method,'node_info');return new Response(JSON.stringify({jsonrpc:'2.0',id,result:{chain_hash:wrongGenesis?block:genesis,default_funding_lock_script:{code_hash:fundingLock.codeHash,hash_type:fundingLock.hashType,args:wrongLock?'0x':fundingLock.args}}}))})
  const setup=new TreasurySetup(client,{network:'testnet',codeHash:genesis,outPoint:{txHash:genesis,index:0}},fiber,ledger),policy=capitalPolicy({});policy.cooldown=0
  ledger.db.exec('CREATE TABLE wallet_withdrawals(id TEXT PRIMARY KEY,status TEXT NOT NULL)')
  const manager=()=>new OperatorCapital(setup,funding,payout,policy),m=manager()
  const commit=()=>{for(const tx of sent.values())if(!committed.has(tx.hash())){for(const i of tx.inputs)cells.delete(`${i.previousOutput.txHash}:${i.previousOutput.index}`);add(tx);committed.add(tx.hash())}}
  const balance=(lock:ccc.Script)=>[...cells.values()].filter(c=>c.cellOutput.lock.eq(lock)).reduce((n,c)=>n+c.cellOutput.capacity,0n)
  return {client,ledger,setup,funding,payout,fundingLock,payoutLock,policy,m,manager,cells,history,sent,commit,balance,get broadcasts(){return broadcasts},lose:()=>{lost=true},hide:(v:boolean)=>{invisible=v},depth:(n:bigint)=>{depth=n},canonical:(v:boolean)=>{canonical=v},live:(v:boolean)=>{live=v},wrong:()=>{wrongLock=true},wrongGenesis:()=>{wrongGenesis=true}}
}

test('low payout cash is replenished in confirmed bounded chunks until its durable target, without customer credit or ping-pong',async()=>{
  const f=await fixture()
  try{
    await f.m.once();assert.equal(f.broadcasts,1,f.ledger.db.prepare('SELECT snapshot FROM operator_capital_status').get()?.snapshot as string);assert.equal(capitalActive(f.ledger.db),true)
    let job=f.ledger.db.prepare('SELECT amount,state,raw FROM operator_capital_jobs').get()!
    assert.equal(job.amount,String(ckb('10000')));assert.ok(job.raw);assert.equal(job.state,'pending')
    assert.equal(f.balance(f.payoutLock),ckb('10000'),'an unconfirmed transfer cannot become payout cash')
    f.commit();f.depth(4n);await f.m.once();assert.equal(capitalActive(f.ledger.db),true)
    f.depth(5n);f.canonical(false);await f.m.once();assert.equal(capitalActive(f.ledger.db),true)
    f.canonical(true);await f.m.once();assert.equal(capitalActive(f.ledger.db),false)
    await f.m.once();assert.equal(f.broadcasts,2,'the target persists even after rising above the low threshold')
    job=f.ledger.db.prepare('SELECT amount FROM operator_capital_jobs ORDER BY rowid DESC LIMIT 1').get()!
    assert.equal(job.amount,String(ckb('5000')))
    f.commit();await f.m.once();await f.m.once()
    assert.equal(f.balance(f.payoutLock),ckb('25000'));assert.equal(f.broadcasts,2)
    assert.ok(f.balance(f.fundingLock)>=f.policy.fundingLow)
    for(const table of ['salary_deliveries','payments','wallet_transfers','releases'])assert.equal(f.ledger.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n,0)
  }finally{f.ledger.close()}
})
test('excess payout cash returns to channel funding while retaining the payout buffer',async()=>{
  const f=await fixture('10000','50000')
  try{
    await f.m.once();const job=f.ledger.db.prepare('SELECT direction,amount FROM operator_capital_jobs').get()!
    assert.equal(job.direction,'payout-to-funding');assert.equal(job.amount,String(ckb('10000')))
    f.commit();await f.m.once();assert.equal(f.balance(f.fundingLock),ckb('20000'));assert.ok(f.balance(f.payoutLock)>=f.policy.payoutTarget)
  }finally{f.ledger.close()}
})
test('lost broadcasts, concurrent workers and restart reuse the saved transfer without a second send',async()=>{
  const f=await fixture();f.lose()
  try{
    const second=f.manager();await Promise.all([f.m.once(),second.once()])
    assert.equal(f.broadcasts,1);assert.equal(f.ledger.db.prepare('SELECT count(*) AS n FROM operator_capital_jobs').get()?.n,1)
    assert.equal(f.ledger.db.prepare('SELECT state FROM operator_capital_jobs').get()?.state,'unknown')
    const raw=f.ledger.db.prepare('SELECT raw FROM operator_capital_jobs').get()?.raw
    await second.once();assert.equal(f.broadcasts,1)
    f.commit();f.policy.enabled=false;await second.once()
    assert.equal(capitalActive(f.ledger.db),false);assert.equal(f.ledger.db.prepare('SELECT raw FROM operator_capital_jobs').get()?.raw,raw)
  }finally{f.ledger.close()}
})
test('reserved withdrawals and pending native channel funding cannot share inputs with a capital transfer',async()=>{
  for(const kind of ['withdrawal','channel']){
    const f=await fixture(kind==='withdrawal'?'10000':'100000',kind==='withdrawal'?'50000':'10000')
    try{
      if(kind==='withdrawal')f.ledger.db.prepare("INSERT INTO wallet_withdrawals VALUES('saved','ready')").run()
      else f.ledger.db.prepare("INSERT INTO liquidity_channel_jobs(id,public_key,state,amount,before_ids,created_at) VALUES('channel','peer','pending','100','[]',0)").run()
      await f.m.once();assert.equal(f.broadcasts,0,kind);assert.equal(capitalActive(f.ledger.db),false)
    }finally{f.ledger.close()}
  }
})
test('a top-up can add cash while an existing payout is reserved because it spends only funding-wallet inputs',async()=>{
  const f=await fixture()
  try{
    f.ledger.db.prepare("INSERT INTO wallet_withdrawals VALUES('saved','ready')").run()
    await f.m.once();assert.equal(f.broadcasts,1)
    const tx=[...f.sent.values()][0],originalPayoutCells=[...f.cells.values()].filter(c=>c.cellOutput.lock.eq(f.payoutLock))
    assert.ok(tx.inputs.every(i=>originalPayoutCells.every(c=>!i.previousOutput.eq(c.outPoint))))
  }finally{f.ledger.close()}
})
test('missing receipts permit only a throttled rebroadcast of identical signed bytes across concurrent recoveries',async()=>{
  const f=await fixture()
  try{
    await f.m.once();const saved=f.ledger.db.prepare('SELECT hash,raw FROM operator_capital_jobs').get()!
    f.hide(true);await f.m.once();assert.equal(f.broadcasts,1)
    f.ledger.db.prepare('UPDATE operator_capital_jobs SET last_attempt=0').run()
    await Promise.all([f.m.once(),f.manager().once()]);assert.equal(f.broadcasts,2)
    const row=f.ledger.db.prepare('SELECT hash,raw FROM operator_capital_jobs').get()!
    assert.equal(row.hash,saved.hash);assert.equal(row.raw,saved.raw);assert.equal(f.sent.size,1)
    f.hide(false);f.commit();await f.m.once();assert.equal(f.balance(f.payoutLock),ckb('20000'))
  }finally{f.ledger.close()}
})
test('an abandoned pre-sign lease can expire without sending, then a new bounded intent can proceed',async()=>{
  const f=await fixture()
  try{
    f.ledger.db.prepare("INSERT INTO operator_capital_jobs(id,direction,amount,fee_limit,source_lock,target_lock,state,created_at,updated_at) VALUES('abandoned','funding-to-payout','1000','100','{}','{}','preparing',0,0)").run()
    await f.m.once();assert.equal(f.ledger.db.prepare("SELECT state FROM operator_capital_jobs WHERE id='abandoned'").get()?.state,'failed');assert.equal(f.broadcasts,0)
    await f.m.once();assert.equal(f.broadcasts,1)
  }finally{f.ledger.close()}
})
test('a transfer confirmed today still consumes the daily budget when its original submission is older',async()=>{
  const f=await fixture()
  try{
    await f.m.once();f.commit();await f.m.once()
    f.ledger.db.prepare('UPDATE operator_capital_jobs SET created_at=?').run(Date.now()-2*86400_000)
    f.policy.daily=ckb('10000');await f.m.once()
    assert.equal(f.broadcasts,1);assert.equal(capitalActive(f.ledger.db),false)
    assert.match(JSON.parse(f.ledger.db.prepare('SELECT snapshot FROM operator_capital_status').get()!.snapshot as string).message,/daily transfer capacity/)
  }finally{f.ledger.close()}
})
test('donor floors, rolling daily limits, excessive fees and changed native identity cannot move operator funds',async()=>{
  for(const kind of ['floor','daily','fee','identity','genesis']){
    const f=await fixture(kind==='floor'?'20000':'100000')
    try{
      if(kind==='daily')f.policy.daily=0n
      if(kind==='fee')f.policy.fee=1n
      if(kind==='identity')f.wrong()
      if(kind==='genesis')f.wrongGenesis()
      await f.m.once();assert.equal(f.broadcasts,0,kind);assert.equal(f.balance(f.payoutLock),ckb('10000'))
    }finally{f.ledger.close()}
  }
})
test('wallet scans exclude shallow, noncanonical, spent and token cells from available operator cash',async()=>{
  const f=await fixture()
  try{
    assert.equal((await f.m.wallet(f.fundingLock)).balance,ckb('100000'))
    f.depth(4n);assert.equal((await f.m.wallet(f.fundingLock)).balance,0n)
    f.depth(5n);f.canonical(false);assert.equal((await f.m.wallet(f.fundingLock)).balance,0n)
    f.canonical(true);f.live(false);assert.equal((await f.m.wallet(f.fundingLock)).balance,0n)
    f.live(true);const cell=[...f.cells.values()].find(c=>c.cellOutput.lock.eq(f.fundingLock))!
    cell.cellOutput.type=ccc.Script.from({codeHash:genesis,hashType:'type',args:'0x'});assert.equal((await f.m.wallet(f.fundingLock)).balance,0n)
  }finally{f.ledger.close()}
})
test('a changed saved transaction cannot be broadcast or counted as confirmed cash',async()=>{
  const f=await fixture()
  try{
    await f.m.once();const row=f.ledger.db.prepare('SELECT raw FROM operator_capital_jobs').get()!,tx=ccc.Transaction.from(JSON.parse(row.raw as string));tx.outputs[0].capacity++
    f.ledger.db.prepare('UPDATE operator_capital_jobs SET raw=?').run(tx.stringify())
    await f.m.once();assert.equal(f.broadcasts,1);assert.equal(capitalActive(f.ledger.db),true)
    assert.match(JSON.parse(f.ledger.db.prepare('SELECT snapshot FROM operator_capital_status').get()!.snapshot as string).message,/does not match/)
  }finally{f.ledger.close()}
})
test('overlapping indexer pages cannot duplicate operator cash or bypass its source reserve',async()=>{
  const f=await fixture()
  try{
    f.client.findCellsOnChain=async function*(){for(const c of f.cells.values())if(c.cellOutput.lock.eq(f.fundingLock)){yield c;yield c}}
    assert.equal((await f.m.wallet(f.fundingLock)).balance,ckb('100000'))
  }finally{f.ledger.close()}
})
test('capital settings reject invalid ordering, unbounded values and tiny transfer limits',()=>{
  for(const env of [{TAP_CAPITAL_ENABLED:'yes'},{TAP_CAPITAL_PAYOUT_TARGET_CKB:'15000'},{TAP_CAPITAL_FUNDING_TARGET_CKB:'20000'},{TAP_CAPITAL_MAX_TRANSFER_CKB:'1'},{TAP_CAPITAL_MAX_FEE_CKB:'10'},{TAP_CAPITAL_DAILY_LIMIT_CKB:'1e10'}])assert.throws(()=>capitalPolicy(env))
})
