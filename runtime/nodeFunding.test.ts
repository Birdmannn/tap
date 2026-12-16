import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PersonalNodeFunding} from './nodeFunding.ts'
import {PaymentLedger} from './ledger.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {FiberClient} from './fiber.ts'
import type {FiberChannel} from './fiber.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'

const ckb=ccc.fixedPointFrom,self='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',tap='0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',owner=`0x${'11'.repeat(32)}`,hash=`0x${'22'.repeat(32)}` as ccc.Hex,temporary=`0x${'33'.repeat(32)}`,final=`0x${'44'.repeat(32)}`
function fixture(){
  const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]})
  client.getHeaderByNumberNoCache=async()=>({hash}) as ccc.ClientBlockHeader
  const own:FiberChannel[]=[],remote:FiberChannel[]=[]
  let opens=0,accepts=0,lost=false,lostAccept=false,wallet=ckb('5000'),confirming=false,badIdentity=false,automatic=false
  const lock=(personal:boolean)=>({code_hash:hash,hash_type:'type',args:`0x${(personal?'11':'22').repeat(20)}`})
  const fetcher=(personal:boolean):typeof fetch=>async(_url,options)=>{
    const {id,method,params}=JSON.parse(options!.body as string),p=params?.[0];let result:unknown
    if(method==='node_info')result={pubkey:personal?(badIdentity?tap:self):tap,chain_hash:hash,default_funding_lock_script:lock(personal),auto_accept_channel_ckb_funding_amount:!personal&&automatic?ccc.numToHex(ckb('100')):'0x0',open_channel_auto_accept_min_ckb_funding_amount:ccc.numToHex(ckb('100'))}
    else if(method==='list_channels')result={channels:personal?own:remote}
    else if(method==='list_peers')result={peers:[{pubkey:personal?tap:self}]}
    else if(method==='open_channel'){
      assert.equal(personal,true);opens++
      assert.equal(ledger.db.prepare("SELECT state FROM node_funding_jobs WHERE state='opening'").get()?.state,'opening')
      assert.equal(p.pubkey,tap);assert.equal(p.public,false);assert.equal(BigInt(p.funding_amount),ckb('4799'))
      own.push({channel_id:temporary,pubkey:tap,state:{state_name:'NegotiatingFunding'},enabled:false,is_acceptor:false,local_balance:p.funding_amount,offered_tlc_balance:'0x0'})
      remote.push({channel_id:temporary,pubkey:self,state:{state_name:'NegotiatingFunding'},enabled:false,is_acceptor:true,local_balance:'0x0',offered_tlc_balance:'0x0'})
      wallet=ckb('201');result={temporary_channel_id:temporary};if(lost)throw new Error('lost open reply')
    }else if(method==='accept_channel'){
      assert.equal(personal,false);accepts++;assert.equal(p.temporary_channel_id,temporary)
      assert.equal(ledger.db.prepare('SELECT accept_state FROM node_funding_jobs').get()?.accept_state,'submitting')
      own[0].channel_id=final;remote[0].channel_id=final;own[0].state.state_name='AwaitingChannelReady';remote[0].state.state_name='AwaitingChannelReady'
      result={channel_id:final};if(lostAccept)throw new Error('lost accept reply')
    }else throw new Error('Unexpected '+method)
    return new Response(JSON.stringify({jsonrpc:'2.0',id,result}))
  }
  const fiber=new FiberClient('http://127.0.0.1:8227',undefined,fetcher(false)),node=new FiberClient('http://127.0.0.1:8237',undefined,fetcher(true))
  const profile={publicKey:self,rpcUrl:'http://127.0.0.1:8237',allowLocalOwnerEnrollment:true,allowWalletOperations:true,autoFundChannels:true}
  const setup=new TreasurySetup(client,{network:'testnet',codeHash:hash,outPoint:{txHash:hash,index:0}},fiber,ledger,[profile]),policy=liquidityPolicy({})
  ledger.db.exec('CREATE TABLE node_read_owners(public_key TEXT PRIMARY KEY,owner TEXT)');ledger.db.prepare('INSERT INTO node_read_owners VALUES(?,?)').run(self,owner)
  const manager=()=>{const m=new PersonalNodeFunding(setup,policy,()=>node);m.confirmedWallet=async f=>({amount:f===fiber?ckb('10000'):wallet,confirming:f!==fiber&&confirming});return m}
  const ready=()=>{for(const c of [...own,...remote]){c.state.state_name='ChannelReady';c.enabled=true;c.channel_outpoint=`${hash}00000000`}}
  return {ledger,client,setup,profile,policy,fiber,node,own,remote,manager,ready,get opens(){return opens},get accepts(){return accepts},lose:()=>{lost=true},loseAccept:()=>{lostAccept=true},confirm:(v:boolean)=>{confirming=v},wallet:(v:bigint)=>{wallet=v},bad:()=>{badIdentity=true},automatic:()=>{automatic=true}}
}

test('confirmed personal deposits fund one channel and become spendable only at readiness',async()=>{
  const f=fixture(),m=f.manager()
  try{
    await m.once(true);assert.equal(f.opens,1);assert.equal(await f.node.outboundCKB(),0n)
    const progress=m.status(owner,self)
    assert.equal(progress.status,'funding');assert.equal(progress.attemptId,f.ledger.db.prepare('SELECT id FROM node_funding_jobs').get()?.id)
    assert.ok(progress.etaSeconds!==undefined&&progress.etaSeconds>290&&progress.etaSeconds<=300)
    f.ledger.db.prepare('UPDATE node_funding_jobs SET created_at=?').run(Date.now()-360_000)
    assert.equal(m.status(owner,self).etaSeconds,0,'a delayed channel never advertises a negative ETA')
    await m.once(true);assert.equal(f.accepts,1);assert.equal(f.opens,1)
    f.ready();await m.once(true)
    assert.equal(f.ledger.db.prepare('SELECT state FROM node_funding_jobs').get()?.state,'ready')
    assert.equal(m.status(owner,self).attemptId,undefined,'completed channels no longer trigger a funding-start toast')
    assert.equal(await f.node.outboundCKB(),ckb('4799'))
    await m.once(true);assert.equal(f.opens,1,'reserved wallet funds are not funded repeatedly')
  }finally{f.ledger.close()}
})
test('operator permission and owner enrollment are required; a read grant alone cannot fund channels',async()=>{
  const f=fixture(),m=f.manager()
  try{
    f.profile.autoFundChannels=false;await m.once(true);assert.equal(f.opens,0)
    f.profile.autoFundChannels=true;f.profile.allowWalletOperations=false;await m.once(true);assert.equal(f.opens,0)
    f.profile.allowWalletOperations=true;f.ledger.db.exec('DELETE FROM node_read_owners');await m.once(true);assert.equal(f.opens,0)
  }finally{f.ledger.close()}
})
test('a force-closed channel with unsettled TLCs holds new personal funding without changing its wallet balance',async()=>{
  const f=fixture(),m=f.manager()
  try{
    f.remote.push({channel_id:hash,pubkey:self,state:{state_name:'Closed',state_flags:'UNCOOPERATIVE_LOCAL|WAITING_ONCHAIN_SETTLEMENT'},enabled:false,local_balance:'0x0',offered_tlc_balance:'0x0',pending_tlcs:[{}]})
    await m.once(true);assert.equal(f.opens,0);assert.equal(m.status(owner,self).status,'waiting')
    assert.match(m.status(owner,self).message,/forced settlement.*reconciliation/)
    assert.equal(f.ledger.db.prepare('SELECT count(*) AS n FROM node_funding_jobs').get()?.n,0)
  }finally{f.ledger.close()}
})
test('six-confirmation waiting, identity mismatches and channel limits cannot create funding jobs',async()=>{
  const f=fixture(),m=f.manager()
  try{
    f.confirm(true);await m.once(true);assert.equal(m.status(owner,self).status,'confirming');assert.equal(f.opens,0)
    f.confirm(false);f.policy.maxPeerChannels=1
    f.remote.push({channel_id:hash,pubkey:self,state:{state_name:'ChannelReady'},enabled:true,local_balance:'0x0',offered_tlc_balance:'0x0'})
    await m.once(true);assert.equal(m.status(owner,self).status,'limited');assert.equal(f.opens,0)
    f.remote.length=0;f.bad();await m.once(true);assert.equal(f.opens,0)
    assert.equal(f.ledger.db.prepare('SELECT count(*) AS n FROM node_funding_jobs').get()?.n,0)
  }finally{f.ledger.close()}
})
test('concurrent cycles, restart and lost open/accept replies reconcile one channel without duplicate writes',async()=>{
  const f=fixture(),a=f.manager(),b=f.manager();f.lose();f.loseAccept()
  try{
    await Promise.all([a.once(true),b.once(true)]);assert.equal(f.opens,1)
    await b.once(true);assert.equal(f.accepts,1,'lost open reply recovers the inbound temporary channel')
    await b.once(true);assert.equal(f.accepts,1,'lost acceptance is never sent again')
    f.ready();await b.once(true)
    assert.equal(f.ledger.db.prepare('SELECT state FROM node_funding_jobs').get()?.state,'ready')
    assert.equal(f.opens,1)
  }finally{f.ledger.close()}
})
test('uncertain missing native history blocks another opening; proved unfunded aborts permit bounded retry',async()=>{
  const f=fixture(),m=f.manager();f.lose()
  try{
    await m.once(true);const own=f.own.pop()!,remote=f.remote.pop()!
    await m.once(true);assert.equal(f.opens,1)
    f.own.push(own);f.remote.push(remote)
    for(const c of [own,remote])c.state={state_name:'Closed',state_flags:'FUNDING_ABORTED'}
    await m.once(true);assert.equal(f.ledger.db.prepare('SELECT state FROM node_funding_jobs').get()?.state,'failed')
    await m.once(true);assert.equal(f.opens,1)
    f.ledger.db.prepare('UPDATE node_funding_jobs SET created_at=0').run();f.wallet(ckb('5000'))
    await m.once(true);assert.equal(f.opens,2)
  }finally{f.ledger.close()}
})
test('native automatic acceptance is recorded and never competes with a second accept RPC',async()=>{
  const f=fixture(),m=f.manager();f.automatic()
  try{
    await m.once(true);await m.once(true)
    assert.equal(f.ledger.db.prepare('SELECT accept_state FROM node_funding_jobs').get()?.accept_state,'automatic')
    assert.equal(f.accepts,0);assert.equal(f.opens,1)
  }finally{f.ledger.close()}
})
test('personal funding shares the operator capital budget and serializes against other channel jobs',async()=>{
  const f=fixture(),m=f.manager()
  try{
    f.ledger.db.prepare("INSERT INTO liquidity_channel_jobs(id,public_key,state,amount,before_ids,created_at) VALUES('other',?,'unknown','100000000000','[]',?)").run(self,Date.now())
    await m.once(true);assert.equal(f.opens,0)
    f.ledger.db.prepare("UPDATE liquidity_channel_jobs SET state='ready',amount=? WHERE id='other'").run(String(f.policy.fundingBudget))
    await m.once(true);assert.equal(f.opens,0,'operator acceptance cannot exceed the shared capital budget')
    f.ledger.db.prepare("UPDATE liquidity_channel_jobs SET state='failed' WHERE id='other'").run()
    await m.once(true);assert.equal(f.opens,1,'proved unfunded failures do not consume capital')
  }finally{f.ledger.close()}
})
test('wallet reserves and permission changes during an RPC are rechecked before opening',async()=>{
  const f=fixture(),m=f.manager()
  try{
    f.wallet(ckb('400'));await m.once(true);assert.equal(f.opens,0)
    f.wallet(ckb('5000'))
    const confirmed=m.confirmedWallet.bind(m)
    m.confirmedWallet=async node=>{const result=await confirmed(node);f.ledger.db.exec('DELETE FROM node_read_owners');return result}
    await m.once(true);assert.equal(f.opens,0)
    assert.equal(f.ledger.db.prepare('SELECT count(*) AS n FROM node_funding_jobs').get()?.n,0)
  }finally{f.ledger.close()}
})
test('funding wallet proofs reject younger, noncanonical and mismatched cells',async()=>{
  const f=fixture(),m=new PersonalNodeFunding(f.setup,f.policy),lock=await f.node.fundingLock()
  const cell=ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:{lock,capacity:ckb('5000')},outputData:'0x'})
  const tx=ccc.Transaction.from({outputs:[cell.cellOutput],outputsData:['0x']})
  let depth=5n,canonical=true
  f.client.findCellsOnChain=async function*(){yield cell}
  f.client.getTipHeader=async()=>({number:100n}) as ccc.ClientBlockHeader
  f.client.getTransactionNoCache=async()=>({status:'committed',blockHash:hash,transaction:tx}) as ccc.ClientTransactionResponse
  f.client.getHeaderByHash=async()=>({hash,number:100n-depth}) as ccc.ClientBlockHeader
  f.client.getHeaderByNumberNoCache=async()=>({hash:canonical?hash:temporary}) as ccc.ClientBlockHeader
  f.client.getCellLiveNoCache=async()=>cell
  try{
    assert.deepEqual(await m.confirmedWallet(f.node),{amount:ckb('5000'),confirming:false})
    depth=4n;assert.equal((await m.confirmedWallet(f.node)).confirming,true)
    depth=5n;canonical=false;assert.equal((await m.confirmedWallet(f.node)).confirming,true)
    canonical=true;tx.outputs[0]=ccc.CellOutput.from({...cell.cellOutput,capacity:cell.cellOutput.capacity-1n})
    await assert.rejects(m.confirmedWallet(f.node),/committed transaction/)
  }finally{f.ledger.close()}
})
