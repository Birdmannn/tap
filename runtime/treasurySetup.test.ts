import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import {FiberClient} from './fiber.ts'
import {TreasurySetup} from './treasurySetup.ts'
const key='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',treasury=`0x${'11'.repeat(32)}`,owner=`0x${'22'.repeat(32)}`
const deployment={network:'testnet' as const,codeHash:`0x${'33'.repeat(32)}` as ccc.Hex,outPoint:{txHash:`0x${'44'.repeat(32)}` as ccc.Hex,index:0}}
function fixture(){
 const ledger=new PaymentLedger(':memory:');let opens=0,lose=false,connected=true
 const channels:{pubkey:string;channel_id:string;state:{state_name:string};enabled:boolean}[]=[]
 const fiber=new FiberClient('http://127.0.0.1:8227',undefined,async(_url,options)=>{
  const {id,method,params}=JSON.parse(options!.body as string)
  let result:unknown
  if(method==='list_channels')result={channels}
  else if(method==='list_peers')result={peers:connected?[{pubkey:key}]:[]}
  else if(method==='connect_peer')result=null
  else if(method==='open_channel'){
   assert.equal(ledger.db.prepare('SELECT state FROM recipient_channels WHERE public_key=?').get(key)!.state,'opening')
   assert.equal(params[0].pubkey,key);assert.equal(params[0].public,false);opens++
   channels.push({pubkey:key,channel_id:`0x${'55'.repeat(32)}`,state:{state_name:'NegotiatingFunding'},enabled:true})
   if(lose)throw new Error('Lost reply after acceptance')
   result={temporary_channel_id:`0x${'66'.repeat(32)}`}
  }else throw new Error('Unexpected RPC '+method)
  return new Response(JSON.stringify({jsonrpc:'2.0',id,result}))
 })
 const setup=new TreasurySetup(new ccc.ClientPublicTestnet(),deployment,fiber,ledger)
 ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(treasury,owner,key)
 return {setup,ledger,channels,get opens(){return opens},lose:()=>{lose=true},offline:()=>{connected=false},online:()=>{connected=true}}
}
test('confirmed treasury setup waits for the native ready state and reuses the existing recipient channel',async()=>{
 const f=fixture()
 try{
  f.channels.push({pubkey:key,channel_id:`0x${'55'.repeat(32)}`,state:{state_name:'AwaitingChannelReady'},enabled:true})
  assert.equal((await f.setup.status(treasury)).ready,false)
  await f.setup.once();assert.equal(f.opens,0)
  f.channels[0].state.state_name='ChannelReady'
  assert.equal((await f.setup.status(treasury)).ready,false,'channel alone is not completed setup')
  assert.equal((await f.setup.status(treasury)).status,'balance-approval')
  f.ledger.db.prepare('INSERT OR REPLACE INTO node_balance_checks VALUES(?,?,?)').run(key,owner,Date.now())
  assert.equal((await f.setup.status(treasury)).ready,true)
  await f.setup.once();assert.equal(f.opens,0)
  f.channels[0].enabled=false
  assert.equal((await f.setup.status(treasury)).ready,false)
 }finally{f.ledger.close()}
})
test('shared-wallet setup is ready without a personal node, channel or balance-read approval',async()=>{
 const f=fixture()
 try{
  f.ledger.db.prepare("UPDATE treasury_setups SET public_key=''").run()
  f.setup.fiber.call=async()=>{throw new Error('Shared setup must not request a personal channel')}
  const status=await f.setup.status(treasury)
  assert.equal(status.ready,true);assert.equal(status.status,'ready')
  assert.deepEqual(status.recipient,{mode:'tap'})
  await f.setup.once();assert.equal(f.opens,0)
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM node_balance_checks').get()!.n,0)
 }finally{f.ledger.close()}
})
test('an ambiguous channel open is persisted first and recovered without another open after restart',async()=>{
 const f=fixture();f.lose()
 try{
  await f.setup.once();assert.equal(f.opens,1)
  assert.equal(f.ledger.db.prepare('SELECT state FROM recipient_channels').get()!.state,'unknown')
  const restarted=new TreasurySetup(f.setup.client,deployment,f.setup.fiber,f.ledger)
  await restarted.once();assert.equal(f.opens,1)
  assert.equal((await restarted.status(treasury)).ready,false)
  f.channels[0].state.state_name='ChannelReady'
  assert.equal((await restarted.status(treasury)).ready,false)
  f.ledger.db.prepare('INSERT INTO node_balance_checks VALUES(?,?,?)').run(key,owner,Date.now())
  assert.equal((await restarted.status(treasury)).ready,true)
  f.channels.splice(0)
  await restarted.once();assert.equal(f.opens,1,'missing native history must not cause another funded channel')
 }finally{f.ledger.close()}
})
test('concurrent setup runners and multiple treasuries to the same node allocate only one channel',async()=>{
 const f=fixture()
 try{
  f.ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(`0x${'77'.repeat(32)}`,owner,key)
  const other=new TreasurySetup(f.setup.client,deployment,f.setup.fiber,f.ledger)
  await Promise.all([f.setup.once(),other.once()]);assert.equal(f.opens,1)
 }finally{f.ledger.close()}
})
test('remote balance connections cannot opt into first-owner enrollment',()=>{
 const f=fixture()
 try{assert.throws(()=>new TreasurySetup(f.setup.client,deployment,f.setup.fiber,f.ledger,[{publicKey:key,rpcUrl:'https://node.example',token:'server-side',allowLocalOwnerEnrollment:true}]),/configured owner/)}finally{f.ledger.close()}
})

test('dial acknowledgment does not open a channel until the peer handshake is observed',async()=>{
 const f=fixture();f.offline()
 try{
  await f.setup.once();assert.equal(f.opens,0)
  assert.equal(f.ledger.db.prepare('SELECT state FROM recipient_channels').get()!.state,'connecting')
  f.online();f.ledger.db.prepare('UPDATE recipient_channels SET updated_at=0').run()
  await f.setup.once();assert.equal(f.opens,1)
 }finally{f.ledger.close()}
})

test('approved local acceptance accepts only the saved Tap request once, including after a lost reply',async()=>{
 const {createServer}=await import('node:http'),{once}=await import('node:events')
 const f=fixture(),temporary=`0x${'66'.repeat(32)}`,tapKey='0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',chain=`0x${'99'.repeat(32)}`
 let accepted=0,wrongPeer=true,incomingId=temporary,expectedFunding=1000n*100_000_000n
 const server=createServer((req,res)=>{void(async()=>{
  let raw='';for await(const chunk of req)raw+=chunk
  const {id,method,params}=JSON.parse(raw)
  let result:unknown
  if(method==='node_info')result={pubkey:key,chain_hash:chain}
  else if(method==='list_channels')result={channels:[{channel_id:incomingId,pubkey:wrongPeer?key:tapKey,is_acceptor:true,state:{state_name:'NegotiatingFunding'}}]}
  else if(method==='accept_channel'){
   accepted++;assert.equal(params[0].temporary_channel_id,incomingId);assert.equal(BigInt(params[0].funding_amount),expectedFunding)
   res.destroy();return
  }else throw new Error('Unexpected method')
  res.end(JSON.stringify({jsonrpc:'2.0',id,result}))
 })()})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const original=f.setup.fiber.call.bind(f.setup.fiber)
 f.setup.fiber.call=async function<T>(method:string,params?:object):Promise<T>{if(method==='node_info')return {pubkey:tapKey,chain_hash:chain} as T;return original<T>(method,params)}
 const setup=new TreasurySetup(f.setup.client,deployment,f.setup.fiber,f.ledger,[{publicKey:key,rpcUrl:`http://127.0.0.1:${(server.address() as {port:number}).port}`,acceptTapChannels:true,acceptanceFundingCkb:'1000'}])
 try{
  await setup.once();assert.equal(f.opens,1)
  await setup.once();assert.equal(accepted,0,'another peer cannot trigger local test funding')
  wrongPeer=false
  await setup.once();assert.equal(accepted,1)
  await setup.once();assert.equal(accepted,1)
  assert.equal(f.ledger.db.prepare('SELECT state FROM recipient_acceptances').get()!.state,'unknown')
  incomingId=`0x${'77'.repeat(32)}`;expectedFunding=200n*100_000_000n
  await assert.rejects(setup.acceptLocal(key,incomingId,expectedFunding),/saved replenishment/)
  f.ledger.db.prepare("INSERT INTO liquidity_channel_jobs VALUES('refill',?,'pending',?,?,NULL,'[]',?,'')").run(key,String(1000n*100_000_000n),incomingId,Date.now())
  await setup.acceptLocal(key,incomingId,expectedFunding)
  assert.equal(accepted,2)
  await setup.acceptLocal(key,incomingId,expectedFunding);assert.equal(accepted,2,'uncertain acceptance is not repeated')
 }finally{f.ledger.close();server.close();server.closeAllConnections();await once(server,'close')}
})
