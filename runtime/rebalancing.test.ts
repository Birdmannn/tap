import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import {FiberClient,channelSpendable} from './fiber.ts'
import type {FiberChannel,FiberRouterHop,FiberPayment} from './fiber.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'
import {ChannelRebalancer,rebalancePolicy} from './rebalancing.ts'

const ckb=ccc.fixedPointFrom,self='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',a='0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',b='0x03c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',hash=`0x${'11'.repeat(32)}` as ccc.Hex
const channel=(peer:string,index:number,local:string,remote:string):FiberChannel=>({pubkey:peer,channel_id:`0x${index.toString(16).padStart(64,'0')}`,channel_outpoint:`0x${index.toString(16).padStart(64,'0')}00000000`,state:{state_name:'ChannelReady'},enabled:true,local_balance:ccc.numToHex(ckb(local)),offered_tlc_balance:'0x0',remote_balance:ccc.numToHex(ckb(remote)),received_tlc_balance:'0x0'})
function fixture(samePeer=false){
  const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
  const channels=samePeer?[channel(a,1,'400','600'),channel(a,2,'900','900')]:[channel(a,1,'3000','1000'),channel(b,2,'100','900')]
  let sends=0,noRoute=false,lost=false,feeRate=1000n,submitting=false,forceFailure=false,missing=false,badTarget=false
  const methods:string[]=[],payments:(FiberPayment&{custom_records?:Record<string,string>})[]=[]
  const fiber=new FiberClient('http://127.0.0.1:8227',undefined,async(_url,options)=>{
    const {id,method,params}=JSON.parse(options!.body as string),p=params?.[0];methods.push(method);let result:unknown
    if(method==='node_info')result={pubkey:self,chain_hash:hash}
    else if(method==='list_channels')result={channels}
    else if(method==='graph_channels')result={channels:[{channel_outpoint:`0x${'33'.repeat(36)}`,node1:a,node2:b,chain_hash:hash,udt_type_script:null,update_info_of_node1:{enabled:true},update_info_of_node2:{enabled:true}}],last_cursor:'0x'}
    else if(method==='build_router'){
      assert.equal(p.final_tlc_expiry_delta,undefined,'native explicit-route expiry defaults must be preserved')
      if(noRoute)throw new Error('No route')
      const amount=BigInt(p.amount),fee=amount*feeRate/1_000_000n
      result={router_hops:p.hops_info.map((hop:{pubkey:string;channel_outpoint:string},i:number)=>({target:badTarget&&i===p.hops_info.length-1?a:hop.pubkey,channel_outpoint:hop.channel_outpoint,amount_received:ccc.numToHex(amount+fee*BigInt(p.hops_info.length-1-i)),incoming_tlc_expiry:ccc.numToHex(100000n*BigInt(p.hops_info.length-i))}))}
    }else if(method==='send_payment_with_router'){
      const route=p.router as FiberRouterHop[],fee=BigInt(route[0].amount_received)-BigInt(route.at(-1)!.amount_received)
      if(p.dry_run)result={payment_hash:hash,status:'Created',fee:ccc.numToHex(fee)}
      else{
        assert.equal(ledger.db.prepare("SELECT state FROM rebalance_jobs WHERE state='submitting'").get()!.state,'submitting','durable intent precedes native sending')
        sends++;const payment={payment_hash:`0x${sends.toString(16).padStart(64,'0')}`,status:forceFailure?'Failed':submitting?'Inflight':'Success',fee:forceFailure?'0x0':ccc.numToHex(fee),custom_records:p.custom_records} as typeof payments[number];payments.push(payment)
        if(!forceFailure&&!submitting){const donor=channels.find(c=>c.channel_outpoint===route[0].channel_outpoint)!,target=channels.find(c=>c.channel_outpoint===route.at(-1)!.channel_outpoint)!;donor.local_balance=ccc.numToHex(BigInt(donor.local_balance)-BigInt(route[0].amount_received));target.local_balance=ccc.numToHex(BigInt(target.local_balance)+BigInt(route.at(-1)!.amount_received))}
        result=payment;if(lost)throw new Error('Lost native reply')
      }
    }else if(method==='list_payments')result={payments:missing?[]:payments}
    else if(method==='get_payment'){result=missing?undefined:payments.find(row=>row.payment_hash===p.payment_hash);if(!result)throw new Error('Missing payment')}
    else throw new Error('Unexpected RPC '+method)
    return new Response(JSON.stringify({jsonrpc:'2.0',id,result}))
  })
  const setup=new TreasurySetup(client,{network:'testnet',codeHash:hash,outPoint:{txHash:hash,index:0}},fiber,ledger),liquidity=liquidityPolicy({}),policy=rebalancePolicy({}),manager=new ChannelRebalancer(setup,liquidity,policy)
  const peers=samePeer?[{publicKey:a,available:ckb('1300'),low:ckb('1000'),target:ckb('1800'),channels:2}]:[{publicKey:a,available:ckb('3000'),low:ckb('1000'),target:ckb('1800'),channels:1},{publicKey:b,available:ckb('100'),low:ckb('1000'),target:ckb('1800'),channels:1}]
  return {ledger,fiber,setup,channels,liquidity,policy,manager,peers,methods,payments,get sends(){return sends},noRoute:()=>{noRoute=true},lose:()=>{lost=true},overcharge:()=>{feeRate=10000n},pending:()=>{submitting=true},fail:()=>{forceFailure=true},missing:()=>{missing=true},badTarget:()=>{badTarget=true}}
}

test('a circular rebalance moves operator liquidity and charges only its bounded routing fee',async()=>{
  const f=fixture(true)
  try{
    const before=f.channels.reduce((sum,c)=>sum+channelSpendable(c),0n)
    const result=await f.manager.once(f.channels,f.peers)
    assert.equal(result.handled,true);assert.equal(f.sends,1)
    assert.equal(channelSpendable(f.channels[1]),ckb('1000'))
    assert.equal(before-f.channels.reduce((sum,c)=>sum+channelSpendable(c),0n),ckb('0.1'))
    assert.equal(f.ledger.db.prepare('SELECT state FROM rebalance_jobs').get()!.state,'succeeded')
    for(const table of ['payments','salary_deliveries','releases'])assert.equal(f.ledger.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()!.n,0,'rebalancing is not customer salary or a reimbursable payout')
  }finally{f.ledger.close()}
})
test('cross-peer rebalancing discovers a circular route while keeping donor target liquidity',async()=>{
  const f=fixture()
  try{
    assert.equal((await f.manager.once(f.channels,f.peers)).handled,true)
    assert.equal(f.sends,1);assert(f.methods.includes('graph_channels'))
    assert.equal(channelSpendable(f.channels[1]),ckb('200'));assert(channelSpendable(f.channels[0])>=f.peers[0].target)
    const route=JSON.parse(f.ledger.db.prepare('SELECT route FROM rebalance_jobs').get()!.route as string) as FiberRouterHop[]
    assert.equal(route.at(-1)!.target,self)
  }finally{f.ledger.close()}
})
test('concurrent managers, restarts and lost replies recover the same payment without duplicate sends',async()=>{
  const f=fixture(true);f.lose()
  try{
    const second=new ChannelRebalancer(f.setup,f.liquidity,f.policy)
    await Promise.all([f.manager.once(f.channels,f.peers),second.once(f.channels,f.peers)])
    assert.equal(f.sends,1)
    await second.once(f.channels,f.peers)
    assert.equal(f.sends,1);assert.equal(f.ledger.db.prepare('SELECT state FROM rebalance_jobs').get()!.state,'succeeded')
  }finally{f.ledger.close()}
})
test('unresolved native payments remain blocking even when rebalancing is disabled',async()=>{
  const f=fixture(true);f.lose();f.missing()
  try{
    await f.manager.once(f.channels,f.peers);assert.equal(f.sends,1)
    f.policy.enabled=false
    assert.equal((await new ChannelRebalancer(f.setup,f.liquidity,f.policy).once(f.channels,f.peers)).handled,true)
    assert.equal(f.ledger.db.prepare('SELECT state FROM rebalance_jobs').get()!.state,'unknown');assert.equal(f.sends,1)
  }finally{f.ledger.close()}
})
test('unavailable, expensive, noncircular and pending-asset routes never spend operator funds',async()=>{
  for(const reason of ['route','fee','target','udt','pending','inbound','capital','donor']){
    const f=fixture(true)
    try{
      if(reason==='route')f.noRoute()
      if(reason==='fee')f.overcharge()
      if(reason==='target')f.badTarget()
      if(reason==='udt')f.channels[0].funding_udt_type_script={}
      if(reason==='pending')f.channels[0].state.state_name='AwaitingChannelReady'
      if(reason==='inbound')f.channels[1].received_tlc_balance=f.channels[1].remote_balance
      if(reason==='capital')f.liquidity.nodeLow=ckb('2000')
      if(reason==='donor')f.policy.channelReserve=ckb('500')
      const result=await f.manager.once(f.channels,f.peers)
      assert.equal(result.handled,false,reason);assert.equal(f.sends,0,reason)
    }finally{f.ledger.close()}
  }
})
test('daily fee and attempt budgets, cooldown and pending channel funding cap rebalancing',async()=>{
  for(const reason of ['fee','attempt','cooldown','funding']){
    const f=fixture(true)
    try{
      if(reason==='fee')f.policy.dailyFee=0n
      if(reason==='attempt')f.policy.dailyAttempts=0
      if(reason==='cooldown')f.ledger.db.prepare('INSERT INTO rebalance_attempts VALUES(?,?,?)').run(f.channels[1].channel_id,Date.now(),'prior attempt')
      if(reason==='funding')f.ledger.db.prepare("INSERT INTO recipient_channels VALUES(?,'opening',NULL,NULL,'1','',?)").run(a,Date.now())
      assert.equal((await f.manager.once(f.channels,f.peers)).handled,false,reason);assert.equal(f.sends,0,reason)
    }finally{f.ledger.close()}
  }
})
test('terminal native failure releases the active slot but observes cooldown',async()=>{
  const f=fixture(true);f.fail()
  try{await f.manager.once(f.channels,f.peers);assert.equal(f.sends,1);assert.equal(f.ledger.db.prepare('SELECT state FROM rebalance_jobs').get()!.state,'failed');assert.equal((await f.manager.once(f.channels,f.peers)).handled,false);assert.equal(f.sends,1)}finally{f.ledger.close()}
})
test('rebalancing policy rejects malformed and unbounded values',()=>{
  for(const env of [{TAP_REBALANCE_ENABLED:'yes'},{TAP_REBALANCE_MIN_CKB:'0'},{TAP_REBALANCE_MAX_CKB:'0.1'},{TAP_REBALANCE_MAX_FEE_PPM:'10001'},{TAP_REBALANCE_DAILY_FEE_CKB:'0.01'},{TAP_REBALANCE_MAX_HOPS:'12'}])assert.throws(()=>rebalancePolicy(env))
})
