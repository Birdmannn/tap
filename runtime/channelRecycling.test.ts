import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {FiberClient} from './fiber.ts'
import type {FiberChannel} from './fiber.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'
import {ChannelRecycling} from './channelRecycling.ts'

const ckb=ccc.fixedPointFrom,hash=`0x${'11'.repeat(32)}` as ccc.Hex,shutdown=`0x${'22'.repeat(32)}` as ccc.Hex,id=`0x${'33'.repeat(32)}`,peer='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',self='0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5'
function fixture(){
  const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
  const operator=ccc.Script.from({codeHash:hash,hashType:'type',args:'0x11'}),recipient=ccc.Script.from({codeHash:hash,hashType:'type',args:'0x22'})
  const channel:FiberChannel={channel_id:id,pubkey:peer,state:{state_name:'ChannelReady'},enabled:true,local_balance:'0x0',remote_balance:ccc.numToHex(ckb('1000')),offered_tlc_balance:'0x0',received_tlc_balance:'0x0',pending_tlcs:[],is_acceptor:false,channel_outpoint:`${hash}00000000`}
  const remote={...channel,pubkey:self,is_acceptor:true,local_balance:channel.remote_balance!,remote_balance:'0x0'}
  let closes=0,lost=false,committed=true,depth=5n,canonical=true,wrongRecipient=false
  const fiber=new FiberClient('http://127.0.0.1:8227'),profile={publicKey:peer,rpcUrl:'http://127.0.0.1:8237',allowWalletOperations:true,acceptTapChannels:true}
  const setup=new TreasurySetup(client,{network:'testnet',codeHash:hash,outPoint:{txHash:hash,index:0}},fiber,ledger,[profile]),policy=liquidityPolicy({}),manager=new ChannelRecycling(setup,policy,true)
  ledger.db.prepare("INSERT INTO liquidity_channel_jobs(id,public_key,state,amount,channel_id,before_ids,created_at) VALUES('funded',?,'ready',?,?,'[]',0)").run(peer,String(ckb('1000')),id)
  client.getHeaderByNumberNoCache=async(n)=>({hash:BigInt(n)===0n||canonical?hash:shutdown,number:100n}) as ccc.ClientBlockHeader
  client.getHeaderByHash=async()=>({hash,number:100n}) as ccc.ClientBlockHeader
  client.getTipHeader=async()=>({number:100n+depth}) as ccc.ClientBlockHeader
  const tx=()=>ccc.Transaction.from({inputs:[{previousOutput:{txHash:hash,index:0}}],outputs:[{lock:operator,capacity:ckb('99.9999')},{lock:wrongRecipient?operator:recipient,capacity:ckb('1100')}],outputsData:['0x','0x']})
  client.getTransactionNoCache=async()=>({status:committed?'committed':'pending',blockHash:hash,transaction:tx()}) as ccc.ClientTransactionResponse
  fiber.call=async<T>(method:string,p?:object):Promise<T>=>{
    if(method==='node_info')return {pubkey:self,chain_hash:hash} as T
    if(method==='list_channels')return {channels:[channel]} as T
    if(method==='shutdown_channel'){
      closes++;assert.equal(ledger.db.prepare('SELECT state FROM channel_recycling').get()?.state,'submitting')
      assert.deepEqual(p,{channel_id:id,force:false,fee_rate:'0x3e8'})
      channel.state={state_name:'ShuttingDown'};if(lost)throw Error('lost close reply');return null as T
    }
    throw Error('Unexpected RPC '+method)
  }
  fiber.fundingLock=async()=>operator
  // Approved recipient RPC uses a local fetch adapter, without real networking.
  const native=globalThis.fetch
  globalThis.fetch=async(url,options)=>{
    if(String(url)!==profile.rpcUrl)return native(url,options)
    const {id:rpcId,method}=JSON.parse(options!.body as string)
    const result=method==='node_info'?{pubkey:peer,chain_hash:hash,default_funding_lock_script:{code_hash:recipient.codeHash,hash_type:recipient.hashType,args:recipient.args}}:method==='list_channels'?{channels:[remote]}:undefined
    if(!result)throw Error('Unexpected recipient RPC '+method)
    return new Response(JSON.stringify({jsonrpc:'2.0',id:rpcId,result}))
  }
  const close=()=>{channel.state={state_name:'Closed',state_flags:'COOPERATIVE'};channel.shutdown_transaction_hash=shutdown;ledger.db.prepare("UPDATE liquidity_channel_jobs SET state='closed' WHERE id='funded'").run()}
  return{ledger,setup,profile,policy,manager,channel,remote,close,tx,restore:()=>{globalThis.fetch=native;ledger.close()},get closes(){return closes},lose:()=>{lost=true},depth:(n:bigint)=>{depth=n},canonical:(v:boolean)=>{canonical=v},committed:(v:boolean)=>{committed=v},wrong:()=>{wrongRecipient=true}}
}
test('one exhausted recorded operator channel is retired cooperatively and released only after canonical settlement',async()=>{
  const f=fixture()
  try{
    assert.match(await f.manager.start(peer,[f.channel],ckb('9000')),/retiring/);assert.equal(f.closes,1)
    assert.match((await f.manager.reconcile([f.channel]))!,/existing cooperative/)
    f.close();f.depth(4n);assert.match((await f.manager.reconcile([f.channel]))!,/six canonical/)
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()?.state,'closed')
    f.depth(5n);f.canonical(false);assert.match((await f.manager.reconcile([f.channel]))!,/six canonical/)
    f.canonical(true);await f.manager.reconcile([f.channel])
    assert.equal(f.ledger.db.prepare('SELECT state FROM channel_recycling').get()?.state,'settled')
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()?.state,'recycled')
    await f.manager.start(peer,[f.channel],ckb('9000'));assert.equal(f.closes,1)
    f.ledger.db.prepare("INSERT INTO liquidity_channel_jobs(id,public_key,state,amount,before_ids,created_at) VALUES('replacement',?,'ready','100000000000','[]',?)").run(peer,Date.now())
    f.ledger.db.prepare("UPDATE channel_recycling SET state='replacing',replacement_id='replacement'").run()
    await f.manager.reconcile([f.channel]);assert.equal(f.ledger.db.prepare('SELECT state FROM channel_recycling').get()?.state,'done')
  }finally{f.restore()}
})
test('lost shutdown replies and restarts observe the original channel without another close',async()=>{
  const f=fixture();f.lose()
  try{
    await f.manager.start(peer,[f.channel],ckb('9000'))
    const restarted=new ChannelRecycling(f.setup,f.policy,true)
    await restarted.start(peer,[f.channel],ckb('9000'));assert.equal(f.closes,1)
    assert.match((await restarted.reconcile([]))!,/missing native history/)
    f.close();await restarted.reconcile([f.channel]);assert.equal(f.closes,1)
    assert.equal(f.ledger.db.prepare('SELECT state FROM channel_recycling').get()?.state,'settled')
  }finally{f.restore()}
})
test('automatic closures are disabled by default while existing settlement recovery remains available',async()=>{
  const f=fixture()
  try{
    const disabled=new ChannelRecycling(f.setup,f.policy)
    assert.match(await disabled.start(peer,[f.channel],ckb('9000')),/closure is disabled/)
    assert.equal(f.closes,0)
    await f.manager.start(peer,[f.channel],ckb('9000'));f.close()
    await disabled.reconcile([f.channel])
    assert.equal(f.ledger.db.prepare('SELECT state FROM channel_recycling').get()?.state,'settled')
    assert.equal(f.closes,1,'disabling new closures never resends an existing one')
  }finally{f.restore()}
})
test('small operator remnants can be recycled after installment fee headroom fragments liquidity',async()=>{
  const f=fixture()
  try{
    f.channel.local_balance=ccc.numToHex(ckb('10'));f.remote.remote_balance=f.channel.local_balance
    assert.match(await f.manager.start(peer,[f.channel],ckb('9000')),/retiring/)
    assert.equal(f.closes,1)
  }finally{f.restore()}
})
test('personal-funded, useful, busy, unapproved and unrecorded channels cannot be retired',async()=>{
  for(const mode of ['personal','useful','tlc','unapproved','unrecorded','capital','busy']){
    const f=fixture()
    try{
      if(mode==='personal')f.channel.is_acceptor=true
      if(mode==='useful')f.channel.local_balance=ccc.numToHex(ckb('51'))
      if(mode==='tlc')f.channel.pending_tlcs=[{}]
      if(mode==='unapproved')f.profile.acceptTapChannels=false
      if(mode==='unrecorded')f.ledger.db.exec('DELETE FROM liquidity_channel_jobs')
      if(mode==='busy')f.ledger.db.prepare("INSERT INTO wallet_transfers(id,owner,owner_address,source,kind,destination,amount,max_fee,status) VALUES('busy','owner','address','tap','invoice','invoice','1','0','unknown')").run()
      await f.manager.start(peer,[f.channel],mode==='capital'?0n:ckb('9000'));assert.equal(f.closes,0,mode)
    }finally{f.restore()}
  }
})
test('a close with the wrong recipient output or funding input cannot release its funding budget',async()=>{
  const f=fixture()
  try{
    await f.manager.start(peer,[f.channel],ckb('9000'));f.close();f.wrong()
    await assert.rejects(f.manager.reconcile([f.channel]),/recipient payout/)
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()?.state,'closed')
  }finally{f.restore()}
})
