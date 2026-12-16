import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import {FiberClient,channelSpendable} from './fiber.ts'
import type {FiberChannel} from './fiber.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {LiquidityManager} from './liquidity.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'
import {initialReserve,encodeReserve,reserveScripts,reserveCapacity} from '../src/enforcedTreasury.ts'

const key='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',owner=`0x${'11'.repeat(32)}` as ccc.Hex,hash=`0x${'22'.repeat(32)}` as ccc.Hex
const deployment={network:'testnet' as const,codeHash:hash,outPoint:{txHash:hash,index:0}},ckb=ccc.fixedPointFrom
function fixture(){
  const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
  const state=initialReserve({name:'Liquidity',initialDeposit:String(ckb('10000')),payment:String(ckb('10')),interval:60,startMode:'cap',startAt:0,savings:null,wait:{seconds:2592000,rate:'100'},destroyAt:null,recipient:{mode:'node',publicKey:key}},owner,hash,ckb('515'))
  const cell=ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:{...reserveScripts(deployment,owner,hash),capacity:reserveCapacity(state)},outputData:encodeReserve(state)}),treasury=cell.cellOutput.type!.hash()
  client.findCellsOnChain=async function*(){yield cell}
  const channels:FiberChannel[]=[{pubkey:key,channel_id:hash,state:{state_name:'ChannelReady'},enabled:true,local_balance:ccc.numToHex(ckb('900')),offered_tlc_balance:'0x0',is_acceptor:false}]
  let opens=0,lost=false,connected=true,wallet=ckb('9000')
  const fundingAmounts:bigint[]=[]
  const peerKeys=[key]
  const fiber=new FiberClient('http://127.0.0.1:8227',undefined,async(_url,options)=>{
    const {id,method,params}=JSON.parse(options!.body as string);let result:unknown
    if(method==='list_channels')result={channels}
    else if(method==='list_peers')result={peers:connected?peerKeys.map(pubkey=>({pubkey})):[]}
    else if(method==='connect_peer')result=null
    else if(method==='open_channel'){
      opens++
      assert.equal(ledger.db.prepare("SELECT state FROM liquidity_channel_jobs WHERE state='opening'").get()?.state,'opening','intent is durable before the side effect')
      assert.equal(params[0].pubkey,key);fundingAmounts.push(BigInt(params[0].funding_amount));assert.equal(params[0].public,false)
      const temporary=`0x${(100+opens).toString(16).padStart(64,'0')}`
      channels.push({pubkey:key,channel_id:temporary,state:{state_name:'NegotiatingFunding'},enabled:true,local_balance:ccc.numToHex(BigInt(params[0].funding_amount)-ckb('100')),offered_tlc_balance:'0x0',is_acceptor:false})
      if(lost)throw new Error('Lost opening reply')
      result={temporary_channel_id:temporary}
    }else throw new Error('Unexpected RPC '+method)
    return new Response(JSON.stringify({jsonrpc:'2.0',id,result}))
  })
  const setup=new TreasurySetup(client,deployment,fiber,ledger),policy=liquidityPolicy({}),manager=new LiquidityManager(setup,policy)
  policy.prefundChannels=0
  manager.walletBalance=async()=>wallet
  ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(treasury,owner,key)
  ledger.observe({treasury,owner,recipient:{mode:'node',publicKey:key},entitled:0n,released:0n,anchor:'a',blockHash:hash,chainTime:100n})
  ledger.db.prepare('INSERT INTO node_balance_checks VALUES(?,?,?)').run(key,owner,Date.now())
  return{ledger,client,fiber,setup,policy,manager,channels,state,cell,treasury,peerKeys,fundingAmounts,get opens(){return opens},lose:()=>{lost=true},wallet:(value:bigint)=>{wallet=value},offline:()=>{connected=false}}
}
test('prefunding builds increasing capacities before demand, stops at the peer target and keeps the global spare slot',async()=>{
  const f=fixture();f.policy.prefundChannels=12;f.policy.maxPeerChannels=3;f.policy.maxChannels=4
  try{
    await f.manager.once(true);assert.deepEqual(f.fundingAmounts,[ckb('2000')])
    await f.manager.once(true);assert.equal(f.opens,1,'pending funding is observed rather than duplicated')
    f.channels[1].state.state_name='ChannelReady';await f.manager.once(true)
    assert.deepEqual(f.fundingAmounts,[ckb('2000'),ckb('3000')])
    f.channels[2].state.state_name='ChannelReady';await f.manager.once(true)
    assert.equal(f.opens,2);assert.equal(f.channels.length,3)
    assert.equal(f.manager.nextFunding(key,f.channels),ckb('4000'))
  }finally{f.ledger.close()}
})
test('prefunding cannot bypass operator cash or the pool allocation budget when existing liquidity is healthy',async()=>{
  for(const limit of ['cash','budget']){
    const f=fixture();f.policy.prefundChannels=12
    try{
      if(limit==='cash')f.wallet(ckb('2000'));else f.policy.fundingBudget=ckb('1000')
      await f.manager.once(true);assert.equal(f.opens,0,limit)
      assert.equal(f.ledger.db.prepare('SELECT count(*) AS n FROM liquidity_channel_jobs').get()?.n,0)
    }finally{f.ledger.close()}
  }
})
test('native forced settlements with unresolved TLCs stop new funding without disabling ready salary channels',async()=>{
  const f=fixture();f.policy.prefundChannels=12
  try{
    f.channels.push({...f.channels[0],channel_id:`0x${'77'.repeat(32)}`,state:{state_name:'Closed',state_flags:'UNCOOPERATIVE_LOCAL|WAITING_ONCHAIN_SETTLEMENT'},pending_tlcs:[{}]})
    await f.manager.once(true);assert.equal(f.opens,0)
    assert.equal(channelSpendable(f.channels[0]),ckb('900'))
    assert.match(JSON.parse(f.ledger.db.prepare('SELECT snapshot FROM liquidity_status').get()!.snapshot as string).message,/forced settlement.*reconciliation/)
  }finally{f.ledger.close()}
})
test('low recipient capacity opens an additional channel, waits for readiness, and stops at its target',async()=>{
  const f=fixture()
  try{
    await f.manager.once(true);assert.equal(f.opens,1)
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()!.state,'pending')
    assert.equal(await f.fiber.outboundCKB(),ckb('900'),'pending funds are never spendable')
    await f.manager.once(true);assert.equal(f.opens,1)
    f.channels[1].state.state_name='ChannelReady'
    await f.manager.once(true)
    assert.equal(await f.fiber.outboundCKB(),ckb('1800'))
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()!.state,'ready')
    assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM liquidity_goals').get()!.n,0)
    assert.equal(f.opens,1)
  }finally{f.ledger.close()}
})
test('a canonically retired channel reserves its replacement slot through funding and readiness',async()=>{
  const f=fixture();f.policy.maxPeerChannels=1;f.policy.fundingBudget=ckb('1000')
  try{
    f.channels[0].state={state_name:'Closed',state_flags:'COOPERATIVE'}
    f.ledger.db.prepare("INSERT INTO liquidity_channel_jobs(id,public_key,state,amount,channel_id,before_ids,created_at) VALUES('old',?,'recycled',?,?,'[]',0)").run(key,String(ckb('1000')),hash)
    f.ledger.db.prepare("INSERT INTO channel_recycling(channel_id,job_id,public_key,funding_outpoint,operator_lock,recipient_lock,remote_balance,state,created_at) VALUES(?,'old',?,'outpoint','{}','{}','0','settled',0)").run(hash,key)
    await f.manager.once(true);assert.equal(f.opens,1,'confirmed retired capital is available for the replacement')
    const row=f.ledger.db.prepare('SELECT state,replacement_id FROM channel_recycling').get()!
    assert.equal(row.state,'replacing');assert.equal(typeof row.replacement_id,'string')
    await f.manager.once(true);assert.equal(f.opens,1)
    f.channels[1].state.state_name='ChannelReady';await f.manager.once(true)
    assert.equal(f.ledger.db.prepare('SELECT state FROM channel_recycling').get()?.state,'done')
    assert.equal(f.channels.filter(c=>c.state.state_name!=='Closed').length,1,'peer limit stays unchanged')
  }finally{f.ledger.close()}
})
test('retiring a ready channel never retries its original funding acceptance',async()=>{
  const f=fixture()
  try{
    await f.manager.once(true);f.channels[1].state.state_name='ChannelReady';await f.manager.once(true)
    f.channels[1].state.state_name='ShuttingDown'
    f.setup.acceptLocal=async()=>{throw new Error('Closed channel acceptance must not be requested')}
    await f.manager.once(true)
    assert.equal(f.opens,1)
    assert.match(JSON.parse(f.ledger.db.prepare('SELECT snapshot FROM liquidity_status').get()!.snapshot as string).message,/funding|reconciliation|healthy/)
  }finally{f.ledger.close()}
})
test('a transient RPC timeout leaves funding untouched and replenishment resumes when connectivity returns',async()=>{
 const f=fixture(),call=f.fiber.call.bind(f.fiber)
 try{
  f.fiber.call=async()=>{throw new Error('RPC timeout: network offline')}
  await assert.rejects(f.manager.once(true),/network offline/)
  assert.equal(f.opens,0)
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM liquidity_channel_jobs').get()!.n,0)
  f.fiber.call=call
  await f.manager.once(true);assert.equal(f.opens,1)
  assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()!.state,'pending')
 }finally{f.ledger.close()}
})
test('concurrent replenishment, restart and a lost open response cannot allocate another channel',async()=>{
  const f=fixture();f.lose()
  const second=new LiquidityManager(f.setup,f.policy);second.walletBalance=f.manager.walletBalance
  try{
    await Promise.all([f.manager.once(true),second.once(true)])
    assert.equal(f.opens,1)
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()!.state,'unknown')
    await second.once(true);assert.equal(f.opens,1)
    f.channels[1].state.state_name='ChannelReady';await second.once(true)
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()!.state,'ready')
    f.channels.splice(1);await second.once(true)
    assert.equal(f.opens,1,'missing native channel history blocks new funding')
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()!.state,'unknown')
  }finally{f.ledger.close()}
})
test('a native pre-funding abort releases the active slot and applies retry backoff',async()=>{
  const f=fixture()
  try{
    await f.manager.once(true)
    f.channels[1].state={state_name:'Closed',state_flags:'FUNDING_ABORTED'}
    f.channels[1].failure_detail='CKB RPC unavailable'
    await f.manager.once(true)
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()!.state,'failed')
    assert.equal(f.opens,1)
    f.ledger.db.prepare('UPDATE liquidity_channel_jobs SET created_at=0').run()
    await f.manager.once(true)
    assert.equal(f.opens,2)
  }finally{f.ledger.close()}
})
test('explicit reconciliation verifies an unfunded native abort and cannot reset unknown or funded jobs',async()=>{
  const f=fixture()
  try{
    await f.manager.once(true)
    const id=f.ledger.db.prepare('SELECT id FROM liquidity_channel_jobs').get()!.id as string
    await assert.rejects(f.manager.retryFailed(id),/verified pre-funding/)
    f.channels[1].state={state_name:'Closed',state_flags:'FUNDING_ABORTED'}
    await f.manager.once(true)
    f.channels[1].channel_outpoint=hash
    await assert.rejects(f.manager.retryFailed(id),/does not prove/)
    f.channels[1].channel_outpoint=null
    await f.manager.retryFailed(id)
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()!.state,'reconciled')
    assert.equal(f.ledger.db.prepare('SELECT amount FROM liquidity_channel_jobs').get()!.amount,String(ckb('1000')))
    await f.manager.once(true);assert.equal(f.opens,2)
  }finally{f.ledger.close()}
})
test('three recent unfunded aborts back off, but historical RPC failures cannot permanently stop replenishment',async()=>{
  const f=fixture()
  try{
    for(let index=0;index<3;index++){
      const id=`failed-${index}`,channelId=`0x${(200+index).toString(16).padStart(64,'0')}`
      f.channels.push({pubkey:key,channel_id:channelId,state:{state_name:'Closed',state_flags:'FUNDING_ABORTED'},enabled:true,local_balance:'0x0',offered_tlc_balance:'0x0',channel_outpoint:null})
      f.ledger.db.prepare("INSERT INTO liquidity_channel_jobs VALUES(?,?,'failed',?,NULL,?,'[]',?,'RPC deadline')").run(id,key,String(ckb('1000')),channelId,Date.now()-600_000)
    }
    await f.manager.once(true);assert.equal(f.opens,0,'three failures within the hour block further attempts')
    f.ledger.db.prepare('UPDATE liquidity_channel_jobs SET created_at=?').run(Date.now()-3600_001)
    await f.manager.once(true);assert.equal(f.opens,1,'verified old failures no longer latch the worker off')
    await f.manager.once(true);assert.equal(f.opens,1,'pending funding remains a durable guard')
    assert.equal(f.ledger.db.prepare("SELECT COUNT(*) AS n FROM liquidity_channel_jobs WHERE state='failed'").get()!.n,3,'failure history is retained')
  }finally{f.ledger.close()}
})
test('repeated unfunded outages cannot exhaust capital budget while funded channels still consume it',async()=>{
 const f=fixture();f.policy.fundingBudget=ckb('1000')
 try{
  await f.manager.once(true);assert.equal(f.opens,1)
  f.channels[1].state={state_name:'Closed',state_flags:'FUNDING_ABORTED'}
  f.channels[1].channel_outpoint=null
  await f.manager.once(true)
  f.ledger.db.prepare('UPDATE liquidity_channel_jobs SET created_at=0').run()
  await f.manager.once(true);assert.equal(f.opens,2,'verified unspent capital is available after backoff')
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM liquidity_channel_jobs').get()!.n,2)
  f.channels[2].state={state_name:'ChannelReady'}
  f.channels[2].local_balance=ccc.numToHex(ckb('100'))
  await f.manager.once(true);assert.equal(f.opens,2,'real funding remains constrained by the original budget')
  f.channels[2].state={state_name:'Closed',state_flags:'COOPERATIVE'}
  f.channels[2].channel_outpoint=hash
  await f.manager.once(true);assert.equal(f.opens,2,'a funded channel closing does not release its lifetime capital budget')
 }finally{f.ledger.close()}
})
test('wallet reserve, global/per-peer channel caps, and lifetime funding budget bound replenishment',async()=>{
  for(const constraint of ['wallet','global','peer','budget']){
    const f=fixture()
    try{
      if(constraint==='wallet')f.wallet(ckb('1200'))
      if(constraint==='global')f.policy.maxChannels=1
      if(constraint==='peer')f.policy.maxPeerChannels=1
      if(constraint==='budget')f.policy.fundingBudget=0n
      await f.manager.once(true);assert.equal(f.opens,0,constraint)
      assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM liquidity_channel_jobs').get()!.n,0)
    }finally{f.ledger.close()}
  }
})
test('hysteresis continues to the target, pending requests count once, and an exhausted budget stops funding',async()=>{
  const f=fixture();f.policy.peerTarget=ckb('3000');f.policy.fundingBudget=ckb('1000')
  try{
    await f.manager.once(true);f.channels[1].state.state_name='ChannelReady'
    await f.manager.once(true)
    assert.equal(f.opens,1)
    assert.equal(f.ledger.db.prepare('SELECT target FROM liquidity_goals').get()!.target,String(ckb('3000')))
    assert.match(JSON.parse(f.ledger.db.prepare('SELECT snapshot FROM liquidity_status').get()!.snapshot as string).message,/budget/)
  }finally{f.ledger.close()}
})
test('stale/frozen treasury proofs and missing owner approval cannot authorize funded channels',async()=>{
  for(const constraint of ['stale','frozen','approval']){
    const f=fixture()
    try{
      if(constraint==='stale')f.ledger.db.prepare('UPDATE earning_accounts SET verified_at=0').run()
      if(constraint==='frozen')f.ledger.db.prepare('UPDATE earning_accounts SET frozen=1').run()
      if(constraint==='approval')f.ledger.db.prepare('DELETE FROM node_balance_checks').run()
      await f.manager.once(true);assert.equal(f.opens,0,constraint)
    }finally{f.ledger.close()}
  }
})
test('peer connection acknowledgment cannot allocate channel funding before the handshake',async()=>{
  const f=fixture();f.offline()
  try{await f.manager.once(true);assert.equal(f.opens,0);assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM liquidity_channel_jobs').get()!.n,0)}finally{f.ledger.close()}
})
test('the aggregate node target is replenished even when the recipient is above its own low threshold',async()=>{
  const f=fixture();f.channels[0].local_balance=ccc.numToHex(ckb('1500'));f.policy.nodeLow=ckb('2000');f.policy.nodeTarget=ckb('3000')
  try{await f.manager.once(true);assert.equal(f.opens,1);assert.equal(f.ledger.db.prepare('SELECT target FROM liquidity_goals').get()!.target,String(ckb('3000')))}finally{f.ledger.close()}
})
test('initial treasury setup and replenishment cannot concurrently fund channels from the same node wallet',async()=>{
  const f=fixture(),secondKey='0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5'
  try{
    await f.manager.once(true);assert.equal(f.opens,1)
    f.peerKeys.push(secondKey)
    f.ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(`0x${'44'.repeat(32)}`,owner,secondKey)
    await f.setup.once()
    assert.equal(f.opens,1)
    assert.equal(f.ledger.db.prepare('SELECT 1 FROM recipient_channels WHERE public_key=?').get(secondKey),undefined)
    assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM liquidity_channel_jobs').get()!.n,1)
  }finally{f.ledger.close()}
})
test('a durably reserved initial open blocks replenishment even before it appears in native channels',async()=>{
  const f=fixture()
  try{
    f.ledger.db.prepare("INSERT INTO recipient_channels VALUES(?,'opening',NULL,NULL,?,'',?)").run(key,String(ckb('1000')),Date.now())
    await f.manager.once(true);assert.equal(f.opens,0)
  }finally{f.ledger.close()}
})
test('funding wallet liquidity includes only canonical six-confirmation plain CKB',async()=>{
  const f=fixture(),lock=ccc.Script.from({codeHash:owner,hashType:'type',args:`0x${'33'.repeat(20)}`})
  const header=(height:bigint)=>({hash:ccc.numToHex(height).padEnd(66,'0'),number:height}) as ccc.ClientBlockHeader
  const cells=[100n,104n].map((height,index)=>ccc.Cell.from({outPoint:{txHash:header(height).hash,index:0},cellOutput:{lock,capacity:ckb(index?'999':'100')},outputData:'0x'}))
  f.client.findCellsOnChain=async function*(){yield* cells;yield ccc.Cell.from({...cells[0],outputData:'0x01'})}
  f.client.getTipHeader=async()=>header(105n)
  f.client.getTransactionNoCache=async hash=>({status:'committed',blockHash:hash}) as ccc.ClientTransactionResponse
  f.client.getHeaderByHash=async hash=>hash===header(100n).hash?header(100n):header(104n)
  f.client.getHeaderByNumberNoCache=async height=>header(BigInt(height))
  f.fiber.fundingLock=async()=>lock
  const manager=new LiquidityManager(f.setup,f.policy)
  try{assert.equal(await manager.walletBalance(),ckb('100'));assert.equal(channelSpendable({...f.channels[0],offered_tlc_balance:ccc.numToHex(ckb('800'))}),ckb('100'))}finally{f.ledger.close()}
})
test('funding wallet confirmation checks run with bounded concurrency as cells accumulate',async()=>{
 const f=fixture(),lock=ccc.Script.from({codeHash:owner,hashType:'type',args:`0x${'33'.repeat(20)}`})
 const cells=Array.from({length:9},(_,index)=>ccc.Cell.from({outPoint:{txHash:`0x${(index+1).toString(16).padStart(64,'0')}`,index:0},cellOutput:{lock,capacity:ckb('100')},outputData:'0x'}))
 let running=0,peak=0
 f.client.findCellsOnChain=async function*(){yield* cells}
 f.client.getTipHeader=async()=>({number:105n}) as ccc.ClientBlockHeader
 f.client.getTransactionNoCache=async()=>{
  running++;peak=Math.max(peak,running)
  await new Promise(resolve=>setTimeout(resolve,1));running--
  return{status:'committed',blockHash:hash} as ccc.ClientTransactionResponse
 }
 f.client.getHeaderByHash=async()=>({number:100n,hash}) as ccc.ClientBlockHeader
 f.client.getHeaderByNumberNoCache=f.client.getHeaderByHash
 f.fiber.fundingLock=async()=>lock
 try{assert.equal(await new LiquidityManager(f.setup,f.policy).walletBalance(),ckb('900'));assert.equal(peak,4)}finally{f.ledger.close()}
})
test('rebalancing runs before new funding and uncertain rebalances block both initial and refill allocations',async()=>{
  const f=fixture()
  try{
    let calls=0
    f.manager.rebalancer.once=async()=>{calls++;return {handled:true,message:'channel rebalancing in progress'}}
    await f.manager.once(true)
    assert.equal(calls,1);assert.equal(f.opens,0)
    assert.equal(JSON.parse(f.ledger.db.prepare('SELECT snapshot FROM liquidity_status').get()!.snapshot as string).message,'channel rebalancing in progress')
    f.ledger.db.prepare("INSERT INTO rebalance_jobs(id,source,destination,public_key,amount,max_fee,expected_fee,route,state,created_at) VALUES('unknown','a','b',?,'1','0','0','[]','unknown',?)").run(key,Date.now())
    f.manager.rebalancer.once=async()=>({handled:false,message:'simultaneous manager'})
    await f.manager.once(true);assert.equal(f.opens,0,'funding admission rechecks the shared durable rebalance guard')
    const other='0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5'
    f.peerKeys.push(other);f.ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(`0x${'44'.repeat(32)}`,owner,other)
    await f.setup.once();assert.equal(f.opens,0,'initial setup also observes unresolved rebalancing')
  }finally{f.ledger.close()}
})
