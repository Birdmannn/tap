import {test} from 'node:test'
import assert from 'node:assert/strict'
import {ccc} from '@ckb-ccc/core'
import {PaymentLedger} from './ledger.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {FiberClient,channelSpendable} from './fiber.ts'
import type {FiberChannel,FiberPayment,FiberRouterHop} from './fiber.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'
import {ChannelMigration} from './channelMigration.ts'
import {migrationPolicy} from './migrationPolicy.ts'
import {migrationSpendingBlocked,salaryChannels} from './migrationGuards.ts'
import {SalaryDelivery} from './salaryDelivery.ts'

const ckb=ccc.fixedPointFrom,self='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',peerKey='0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',owner=`0x${'11'.repeat(32)}`,hash=`0x${'22'.repeat(32)}` as ccc.Hex,temp=`0x${'33'.repeat(32)}`,newId=`0x${'44'.repeat(32)}`,oldId=`0x${'55'.repeat(32)}`,newHash=`0x${'66'.repeat(32)}`
function fixture(){
  const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]}),policy=liquidityPolicy({}),limits=migrationPolicy({})
  const operator=ccc.Script.from({codeHash:hash,hashType:'type',args:'0x11'}),recipient=ccc.Script.from({codeHash:hash,hashType:'type',args:'0x22'})
  const old:FiberChannel={channel_id:oldId,pubkey:peerKey,state:{state_name:'ChannelReady'},enabled:true,local_balance:'0x0',remote_balance:ccc.numToHex(ckb('1000')),offered_tlc_balance:'0x0',received_tlc_balance:'0x0',pending_tlcs:[],tlc_fee_proportional_millionths:'0x3e8',is_acceptor:false,channel_outpoint:`${hash}00000000`}
  const own=[old],remote:FiberChannel[]=[{...old,pubkey:self,is_acceptor:true,local_balance:old.remote_balance!,remote_balance:'0x0'}]
  const payments:(FiberPayment&{custom_records?:Record<string,string>})[]=[]
  const rejectedDonors=new Set<string>()
  let opens=0,accepts=0,sends=0,closes=0,lostOpen=false,lostAccept=false,lostPayment=false,lostClose=false,noRoute=false,forceFailed=false,badRoute=false,proof=true,depth=5n,canonical=true,payoutPrincipal=false,forgedSuccess=false,routeMaximum=ckb('10000')
  const closeTx=()=>ccc.Transaction.from({inputs:[{previousOutput:{txHash:hash,index:0}}],outputs:[{lock:operator,capacity:ckb('1099.99999')},{lock:recipient,capacity:ckb(payoutPrincipal?'101':'100')}],outputsData:['0x','0x']})
  const fetcher=(personal:boolean):typeof fetch=>async(_url,options)=>{
    const {id,method,params}=JSON.parse(options!.body as string),p=params?.[0];let result:unknown
    if(method==='node_info')result={pubkey:personal?peerKey:self,chain_hash:hash,features:['CHANNEL_V2_OPTIONAL'],default_funding_lock_script:{code_hash:hash,hash_type:'type',args:personal?'0x22':'0x11'}}
    else if(method==='list_channels')result={channels:personal?remote:own}
    else if(method==='open_channel'){
      opens++;assert.equal(personal,false)
      assert.ok(ledger.db.prepare("SELECT 1 FROM channel_migrations WHERE phase='opening'").get())
      const balance=BigInt(p.funding_amount)-ckb('100')
      own.push({...old,channel_id:temp,channel_outpoint:null,state:{state_name:'NegotiatingFunding'},enabled:false,local_balance:ccc.numToHex(balance),remote_balance:'0x0'})
      remote.push({...remote[0],channel_id:temp,channel_outpoint:null,state:{state_name:'NegotiatingFunding'},enabled:false,local_balance:'0x0',remote_balance:ccc.numToHex(balance)})
      result={temporary_channel_id:temp};if(lostOpen)throw Error('lost open response')
    }else if(method==='accept_channel'){
      accepts++;assert.equal(personal,true);assert.equal(BigInt(p.funding_amount),ckb('100'));assert.equal(p.temporary_channel_id,temp)
      assert.ok(ledger.db.prepare("SELECT 1 FROM channel_migrations WHERE accept_state='submitting'").get())
      for(const c of [own[1],remote[1]]){c.channel_id=newId;c.state={state_name:'AwaitingChannelReady'};c.channel_outpoint=`${newHash}00000000`}
      result={channel_id:newId};if(lostAccept)throw Error('lost accept response')
    }else if(method==='build_router'){
      if(noRoute)throw Error('route unavailable')
      if(rejectedDonors.has(p.hops_info[0].channel_outpoint))throw Error('Fiber RPC rejected build_router (-32000).')
      if(p.hops_info.length===1)result={router_hops:[{target:peerKey,channel_outpoint:p.hops_info[0].channel_outpoint,amount_received:p.amount,incoming_tlc_expiry:'0x2932e00'}]}
      else{
      const amount=BigInt(p.amount),fee=(amount+999n)/1000n
      if(amount>routeMaximum)throw Error('Fiber RPC rejected build_router (-32000).')
      result={router_hops:[{target:badRoute?self:peerKey,channel_outpoint:p.hops_info[0].channel_outpoint,amount_received:ccc.numToHex(amount+fee),incoming_tlc_expiry:'0x5265c00'},{target:self,channel_outpoint:old.channel_outpoint,amount_received:ccc.numToHex(amount),incoming_tlc_expiry:'0x2932e00'}]}
      }
    }else if(method==='send_payment_with_router'){
      const route=p.router as FiberRouterHop[],amount=BigInt(route.at(-1)!.amount_received),fee=BigInt(route[0].amount_received)-amount
      if(p.dry_run)result={status:'Created',payment_hash:hash,fee:ccc.numToHex(fee)}
      else{
        if(route.length===2){sends++;assert.equal(ledger.db.prepare('SELECT status FROM channel_migration_payments ORDER BY created_at DESC LIMIT 1').get()?.status,'submitting')}
        const payment={payment_hash:`0x${(101+payments.length).toString(16).padStart(64,'0')}`,fee:forceFailed?'0x0':ccc.numToHex(fee),status:forceFailed?'Failed':'Success',custom_records:p.custom_records} as typeof payments[number]
        payments.push(payment)
        if(!forceFailed&&!forgedSuccess){
          if(route.length===2){old.local_balance=ccc.numToHex(BigInt(old.local_balance)+amount);old.remote_balance=ccc.numToHex(BigInt(old.remote_balance!)-amount)}
          const donor=own.find(c=>c.channel_outpoint===route[0].channel_outpoint)!
          donor.local_balance=ccc.numToHex(BigInt(donor.local_balance)-amount-fee);donor.remote_balance=ccc.numToHex(BigInt(donor.remote_balance!)+amount+fee)
          for(let i=0;i<own.length;i++){remote[i].local_balance=own[i].remote_balance!;remote[i].remote_balance=own[i].local_balance}
        }
        result=payment;if(lostPayment)throw Error('lost payment response')
      }
    }else if(method==='get_payment')result=payments.find(r=>r.payment_hash===p.payment_hash)
    else if(method==='list_payments')result={payments}
    else if(method==='shutdown_channel'){
      closes++;assert.equal(p.channel_id,oldId);assert.equal(p.force,false)
      assert.equal(BigInt(old.remote_balance!),0n,'no user principal may remain before closure')
      assert.ok(ledger.db.prepare("SELECT 1 FROM channel_migrations WHERE phase='closing'").get())
      for(const c of [old,remote[0]])c.state={state_name:'ShuttingDown'}
      result=null;if(lostClose)throw Error('lost close response')
    }else throw Error('Unexpected '+method)
    return new Response(JSON.stringify({jsonrpc:'2.0',id,result}))
  }
  const fiber=new FiberClient('http://127.0.0.1:8227',undefined,fetcher(false)),node=new FiberClient('http://127.0.0.1:8237',undefined,fetcher(true))
  const profile={publicKey:peerKey,rpcUrl:'http://127.0.0.1:8237',allowLocalOwnerEnrollment:true,allowWalletOperations:true,acceptTapChannels:true,acceptanceFundingCkb:'200'}
  const setup=new TreasurySetup(client,{network:'testnet',codeHash:hash,outPoint:{txHash:hash,index:0}},fiber,ledger,[profile])
  ledger.db.exec('CREATE TABLE node_read_owners(public_key TEXT PRIMARY KEY,owner TEXT)');ledger.db.prepare('INSERT INTO node_read_owners VALUES(?,?)').run(peerKey,owner)
  ledger.db.prepare("INSERT INTO liquidity_channel_jobs(id,public_key,state,amount,channel_id,before_ids,created_at) VALUES('old-job',?,'ready','100000000000',?,'[]',0)").run(peerKey,oldId)
  client.getHeaderByNumberNoCache=async(n)=>({hash:BigInt(n)===0n||canonical?hash:newHash,number:100n}) as ccc.ClientBlockHeader
  client.getHeaderByHash=async()=>({hash,number:100n}) as ccc.ClientBlockHeader
  client.getTipHeader=async()=>({number:100n+depth}) as ccc.ClientBlockHeader
  client.getTransactionNoCache=async()=>({status:'committed',blockHash:hash,transaction:closeTx()}) as ccc.ClientTransactionResponse
  const manager=()=>{const m=new ChannelMigration(setup,policy,limits,()=>node);m.recipientWallet=async()=>({amount:ckb('10000'),confirming:false});m.confirmedChannel=async()=>proof;return m}
  const m=manager(),phase=()=>ledger.db.prepare('SELECT phase FROM channel_migrations ORDER BY created_at DESC LIMIT 1').get()?.phase
  const readyNew=()=>{for(const c of [own[1],remote[1]]){c.state={state_name:'ChannelReady'};c.enabled=true}}
  const settle=()=>{const tx=closeTx();for(const c of [old,remote[0]]){c.state={state_name:'Closed',state_flags:'COOPERATIVE'};c.shutdown_transaction_hash=tx.hash()}}
  const until=async(target:string,reader=m)=>{for(let i=0;i<40&&phase()!==target;i++)await reader.progress();assert.equal(phase(),target)}
  const prepare=async()=>{assert.match(await m.start(peerKey,own,ckb('9000')),/funding a larger/);await m.progress();readyNew();await until('migrating');await m.progress()}
  const addDonor=(amount:string)=>{
    const id=`0x${(200+own.length).toString(16).padStart(64,'0')}`,channel={...old,channel_id:id,channel_outpoint:`${id}00000000`,local_balance:ccc.numToHex(ckb(amount)),remote_balance:'0x0'}
    own.push(channel);remote.push({...channel,pubkey:self,is_acceptor:true,local_balance:'0x0',remote_balance:channel.local_balance})
    ledger.db.prepare("INSERT INTO liquidity_channel_jobs(id,public_key,state,amount,channel_id,before_ids,created_at) VALUES(?,?,'ready',?,?,'[]',0)").run(id,peerKey,String(ckb(amount)+ckb('100')),id)
    return channel
  }
  return {ledger,client,setup,profile,policy,limits,m,manager,phase,own,remote,old,node,fiber,payments,readyNew,settle,until,prepare,addDonor,rejectedDonors,get opens(){return opens},get accepts(){return accepts},get sends(){return sends},get closes(){return closes},loseOpen:()=>{lostOpen=true},loseAccept:()=>{lostAccept=true},losePayment:()=>{lostPayment=true},loseClose:()=>{lostClose=true},noRoute:()=>{noRoute=true},badRoute:()=>{badRoute=true},fail:()=>{forceFailed=true},proof:(v:boolean)=>{proof=v},depth:(n:bigint)=>{depth=n},canonical:(v:boolean)=>{canonical=v},payoutPrincipal:()=>{payoutPrincipal=true},forged:()=>{forgedSuccess=true},routeMaximum:(n:bigint)=>{routeMaximum=n}}
}

test('prefunded donors reconcile an installment-exhausted channel while pinned salary continues through migration and closure',async()=>{
  const f=fixture()
  try{
    f.old.local_balance=ccc.numToHex(ckb('9'));f.remote[0].remote_balance=f.old.local_balance
    f.addDonor('2000');f.addDonor('3000')
    assert.match(await f.m.start(peerKey,f.own,0n,ckb('10')),/prefunded/)
    assert.equal(f.opens,0);assert.equal(f.accepts,0);assert.equal(f.phase(),'migrating')
    assert.equal(f.ledger.db.prepare('SELECT reuse,amount FROM channel_migrations').get()?.amount,'0')
    await f.m.progress()
    const salary=async(entitled:string)=>{
      f.ledger.observe({treasury:'scheduled',owner,entitled:ckb(entitled),released:0n,recipient:{mode:'node',publicKey:peerKey},anchor:'anchor',blockHash:hash,chainTime:100n})
      const selected=salaryChannels(f.ledger.db,f.own,peerKey).find(c=>c.available>=ckb('10'))!
      assert.notEqual(selected.channel.channel_id,oldId)
      const job=f.ledger.reserveEarnedSalary('scheduled',owner,ckb('10'),ckb('10'),{channel:selected.channel,channels:f.own})
      assert.equal((await f.ledger.dispatchSalary(f.fiber,job.id as string))?.status,'succeeded')
    }
    await salary('10');await f.until('settling')
    assert.equal(f.old.remote_balance,'0x0');assert.equal(f.closes,1)
    await salary('20');f.settle();await f.until('done')
    assert.equal(await f.node.outboundCKB(),ckb('1021'))
    assert.equal(f.ledger.db.prepare("SELECT count(*) AS n FROM salary_deliveries WHERE status='succeeded'").get()?.n,2)
    assert.equal(f.ledger.balance('scheduled',owner),0n)
    assert.equal(f.ledger.db.prepare("SELECT state FROM liquidity_channel_jobs WHERE id=?").get(f.own[1].channel_id)?.state,'ready','donor funding allocations stay active')
  }finally{f.ledger.close()}
})
test('a definite route rejection switches to another prefunded donor without closing early or opening another channel',async()=>{
  const f=fixture()
  try{
    const blocked=f.addDonor('2000'),next=f.addDonor('3000');f.rejectedDonors.add(blocked.channel_outpoint!)
    await f.m.start(peerKey,f.own,0n,ckb('10'));await f.m.progress();await f.until('settling')
    const route=JSON.parse(f.ledger.db.prepare('SELECT route FROM channel_migration_payments').get()!.route as string) as FiberRouterHop[]
    assert.equal(route[0].channel_outpoint,next.channel_outpoint);assert.equal(f.opens,0);assert.equal(f.sends,1)
    assert.equal(f.old.remote_balance,'0x0');f.settle();await f.until('done')
  }finally{f.ledger.close()}
})
test('several prefunded channels can carry separate migration parts without reserving their capital twice',async()=>{
  const f=fixture()
  try{
    f.old.remote_balance=ccc.numToHex(ckb('2500'));f.remote[0].local_balance=f.old.remote_balance
    f.addDonor('1000');f.addDonor('2000')
    await f.m.start(peerKey,f.own,0n,ckb('10'));await f.m.progress();await f.until('settling')
    const parts=f.ledger.db.prepare('SELECT amount,fee,route,status FROM channel_migration_payments').all()
    assert.equal(parts.reduce((n,p)=>n+BigInt(p.amount as string),0n),ckb('2500'))
    assert.equal(new Set(parts.map(p=>(JSON.parse(p.route as string) as FiberRouterHop[])[0].channel_outpoint)).size,2)
    const fees=parts.reduce((n,p)=>n+BigInt(p.fee as string),0n)
    assert.equal(await f.node.outboundCKB(),ckb('2500')+fees)
    assert.equal(f.opens,0);assert.equal(f.old.remote_balance,'0x0')
    f.settle();await f.until('done')
  }finally{f.ledger.close()}
})
test('exhaustion means the next installment cannot fit, rather than a fixed dust threshold',async()=>{
  const f=fixture()
  try{
    f.old.local_balance=ccc.numToHex(ckb('10'));f.remote[0].remote_balance=f.old.local_balance
    assert.match(await f.m.start(peerKey,f.own,ckb('9000'),ckb('10')),/no depleted/)
    assert.equal(f.opens,0)
    f.old.local_balance=ccc.numToHex(ckb('9.99999999'));f.remote[0].remote_balance=f.old.local_balance
    assert.match(await f.m.start(peerKey,f.own,ckb('9000'),ckb('10')),/funding a larger/)
  }finally{f.ledger.close()}
})
test('a lost pinned salary response recovers the same payment during migration without another send',async()=>{
  const f=fixture()
  try{
    await f.prepare();f.losePayment()
    f.ledger.observe({treasury:'scheduled',owner,entitled:ckb('10'),released:0n,recipient:{mode:'node',publicKey:peerKey},anchor:'anchor',blockHash:hash,chainTime:100n})
    const selected=salaryChannels(f.ledger.db,f.own,peerKey).find(c=>c.available>=ckb('10'))!
    const job=f.ledger.reserveEarnedSalary('scheduled',owner,ckb('10'),ckb('10'),{channel:selected.channel,channels:f.own})
    assert.equal((await f.ledger.dispatchSalary(f.fiber,job.id as string))?.status,'unknown')
    assert.equal(f.payments.length,1)
    assert.equal((await f.ledger.dispatchSalary(f.fiber,job.id as string))?.status,'succeeded')
    assert.equal(f.payments.length,1);assert.equal(f.ledger.balance('scheduled',owner),0n)
    assert.equal(await f.node.outboundCKB(),ckb('1010'))
  }finally{f.ledger.close()}
})
test('a direct channel holding exactly one installment pays it in full without a fictitious forwarding-fee deduction',async()=>{
  const f=fixture()
  try{
    const channel=f.addDonor('10')
    f.ledger.observe({treasury:'scheduled',owner,entitled:ckb('20'),released:0n,recipient:{mode:'node',publicKey:peerKey},anchor:'anchor',blockHash:hash,chainTime:100n})
    const job=f.ledger.reserveEarnedSalary('scheduled',owner,ckb('10'),ckb('10'),{channel,channels:f.own})
    assert.equal(job.amount,String(ckb('10')))
    assert.equal((await f.ledger.dispatchSalary(f.fiber,job.id as string))?.status,'succeeded')
    assert.equal(channel.local_balance,'0x0');assert.equal(channel.remote_balance,ccc.numToHex(ckb('10')))
    assert.equal(f.ledger.balance('scheduled',owner),ckb('10'))
  }finally{f.ledger.close()}
})
test('independent concurrent salary schedulers keep paying during migration and settlement without duplicate delivery',async()=>{
  const f=fixture()
  try{
    await f.prepare()
    f.ledger.db.prepare('INSERT INTO registered VALUES(?)').run('scheduled')
    f.ledger.db.prepare('INSERT INTO node_balance_checks VALUES(?,?,?)').run(peerKey,owner,Date.now())
    let entitled=ckb('10')
    const advances={refresh:async()=>{
      const earned={treasury:'scheduled',owner,entitled,released:0n,recipient:{mode:'node' as const,publicKey:peerKey},anchor:'anchor',blockHash:hash,chainTime:100n,paymentUnit:ckb('10')}
      f.ledger.observe(earned);return earned
    }}
    const api=new SalaryDelivery(advances,f.fiber,f.ledger),worker=new SalaryDelivery(advances,f.fiber,f.ledger)
    await Promise.all([api.once(),api.once(),worker.once()])
    assert.equal(f.phase(),'migrating');assert.equal(f.payments.length,1)
    await f.until('settling');entitled=ckb('20')
    await Promise.all([api.once(),worker.once()])
    assert.equal(f.phase(),'settling')
    assert.equal(f.ledger.db.prepare("SELECT count(*) AS n FROM salary_deliveries WHERE status='succeeded'").get()?.n,2)
    assert.equal(f.ledger.balance('scheduled',owner),0n)
    f.settle();await f.until('done');assert.equal(await f.node.outboundCKB(),ckb('1021'))
  }finally{f.ledger.close()}
})
test('an unresolved payment pinned to a different closed channel cannot block healthy-channel migration or be sent again',async()=>{
  const f=fixture()
  try{
    f.addDonor('2000');f.addDonor('3000')
    const closedId=`0x${'88'.repeat(32)}`
    f.ledger.db.prepare("INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,status,sponsored) VALUES('stalled','other',?,?,'1000000000','0',?,'pending',1)").run(owner,peerKey,hash)
    f.ledger.db.prepare('INSERT INTO salary_routes(id,channel_id,outpoint) VALUES(?,?,?)').run('stalled',closedId,`${closedId}00000000`)
    assert.match(await f.m.start(peerKey,f.own,0n,ckb('10')),/prefunded/)
    await f.m.progress();await f.until('settling');f.settle();await f.until('done')
    assert.equal(f.ledger.db.prepare("SELECT status,hash FROM salary_deliveries WHERE id='stalled'").get()?.status,'pending')
    assert.equal(f.payments.length,1,'only the separate circular migration was sent')
  }finally{f.ledger.close()}
})

test('replacement funding, circular migration and confirmed close preserve user spendable balance without salary credit',async()=>{
  const f=fixture()
  try{
    const before=await f.node.outboundCKB();await f.prepare()
    assert.equal(f.opens,1);assert.equal(f.accepts,1)
    assert.equal(f.ledger.db.prepare('SELECT amount FROM channel_migrations').get()?.amount,String(ckb('2010')))
    assert.equal(migrationSpendingBlocked(f.ledger.db,peerKey),true)
    await f.m.progress();assert.equal(f.sends,1);assert.equal(await f.node.outboundCKB(),before+ckb('1'))
    assert.equal(f.old.remote_balance,'0x0');assert.equal(f.closes,0)
    await f.until('settling');assert.equal(f.closes,1)
    f.settle();f.depth(4n);await f.m.progress();assert.equal(f.phase(),'confirming')
    assert.equal(migrationSpendingBlocked(f.ledger.db,peerKey),false,'normal sends resume once both nodes close the verified-empty old channel')
    f.depth(5n);f.canonical(false);await f.m.progress();assert.equal(f.phase(),'confirming')
    f.canonical(true);await f.until('done')
    assert.equal(await f.node.outboundCKB(),before+ckb('1'))
    assert.equal(channelSpendable(f.own[1]),ckb('909'))
    assert.equal(f.ledger.db.prepare('SELECT state FROM liquidity_channel_jobs').get()?.state,'migrated')
    assert.equal(migrationSpendingBlocked(f.ledger.db,peerKey),false)
    for(const table of ['salary_deliveries','payments','releases','wallet_receipts'])assert.equal(f.ledger.db.prepare('SELECT count(*) as n FROM '+table).get()?.n,0,table)
  }finally{f.ledger.close()}
})
test('lost opens, accepts, migration sends and close replies recover after restart without duplicate financial writes',async()=>{
  const f=fixture();f.loseOpen();f.loseAccept();f.losePayment();f.loseClose()
  try{
    await f.m.start(peerKey,f.own,ckb('9000'));assert.equal(f.phase(),'opening')
    const restarted=f.manager();await restarted.progress();f.readyNew();await f.until('migrating',restarted)
    await restarted.progress();await restarted.progress();await restarted.progress()
    assert.equal(f.opens,1);assert.equal(f.accepts,1);assert.equal(f.sends,1)
    await f.until('closing',restarted);assert.equal(f.closes,1)
    f.settle();await f.until('done',restarted)
    assert.equal(f.opens,1);assert.equal(f.accepts,1);assert.equal(f.sends,1);assert.equal(f.closes,1)
  }finally{f.ledger.close()}
})
test('partial and fee-bounded migration moves the full user balance in recorded parts',async()=>{
  const f=fixture();f.limits.chunk=ckb('400')
  try{
    await f.prepare();await f.until('settling');assert.equal(f.sends,3)
    assert.equal(await f.node.outboundCKB(),ckb('1001'));assert.equal(f.old.remote_balance,'0x0')
    assert.equal(f.ledger.db.prepare('SELECT count(*) as n FROM channel_migration_payments').get()?.n,3)
    f.settle();await f.until('done')
  }finally{f.ledger.close()}
})
test('a depleted replacement can migrate again and retires only its prior capital allocation',async()=>{
  const f=fixture()
  try{
    // Seed a previously verified replacement as the current managed channel.
    await f.m.start(peerKey,f.own,ckb('9000'))
    const previous=f.ledger.db.prepare('SELECT id FROM channel_migrations').get()!.id as string
    f.ledger.db.prepare("UPDATE channel_migrations SET phase='done',new_id=?,created_at=0 WHERE id=?").run(oldId,previous)
    f.ledger.db.exec("UPDATE liquidity_channel_jobs SET state='migrated'")
    f.own.splice(1);f.remote.splice(1)
    await f.prepare()
    const current=f.ledger.db.prepare('SELECT old_kind,old_job,amount FROM channel_migrations WHERE phase=\'migrating\'').get()!
    assert.equal(current.old_kind,'migration');assert.equal(current.old_job,previous)
    assert.equal(current.amount,String(ckb('2010')))
    assert.equal(f.ledger.db.prepare('SELECT retired FROM channel_migrations WHERE id=?').get(previous)?.retired,0)
    await f.until('settling');f.settle();await f.until('done')
    assert.equal(f.ledger.db.prepare('SELECT retired FROM channel_migrations WHERE id=?').get(previous)?.retired,1)
    assert.equal(f.ledger.db.prepare('SELECT count(*) AS n FROM channel_migrations WHERE retired=0').get()?.n,1)
    assert.equal(await f.node.outboundCKB(),ckb('1001'))
  }finally{f.ledger.close()}
})
test('an explicit native-validated route can drain the full old balance despite conservative pathfinder limits',async()=>{
  const f=fixture();f.routeMaximum(ckb('100'))
  try{
    await f.prepare();await f.until('settling')
    assert.equal(f.sends,1)
    assert.equal(f.ledger.db.prepare("SELECT count(*) as n FROM channel_migration_payments WHERE status='succeeded'").get()?.n,1)
    assert.equal(f.old.remote_balance,'0x0');assert.equal(await f.node.outboundCKB(),ckb('1001'))
  }finally{f.ledger.close()}
})
test('one-shannon remainders include the native rounded-up fee and can still be migrated exactly',async()=>{
  const f=fixture()
  try{
    f.old.remote_balance='0x1';f.remote[0].local_balance='0x1'
    await f.prepare();await f.until('settling')
    assert.equal(f.old.remote_balance,'0x0');assert.equal(await f.node.outboundCKB(),2n)
    assert.equal(f.ledger.db.prepare('SELECT amount,fee FROM channel_migration_payments').get()?.fee,'1')
    f.settle();await f.until('done')
  }finally{f.ledger.close()}
})
test('salary delivered during replacement preparation does not strand a safe migration',async()=>{
  const f=fixture()
  try{
    await f.prepare()
    f.own[1].local_balance=ccc.numToHex(BigInt(f.own[1].local_balance)-ckb('20'))
    f.own[1].remote_balance=ccc.numToHex(ckb('20'));f.remote[1].local_balance=f.own[1].remote_balance;f.remote[1].remote_balance=f.own[1].local_balance
    await f.until('settling');f.settle();await f.until('done')
    assert.equal(await f.node.outboundCKB(),ckb('1021'))
    assert.equal(channelSpendable(f.own[1]),ckb('889'))
  }finally{f.ledger.close()}
})
test('unavailable or tampered routes and unsuccessful payments never authorize an old-channel close',async()=>{
  for(const mode of ['missing','tampered','failed','forged','pending-tlc','user-spent']){
    const f=fixture()
    try{
      await f.prepare()
      if(mode==='missing')f.noRoute()
      if(mode==='tampered')f.badRoute()
      if(mode==='failed')f.fail()
      if(mode==='forged')f.forged()
      if(mode==='pending-tlc')f.old.pending_tlcs=[{}]
      if(mode==='user-spent')f.remote[0].local_balance=ccc.numToHex(ckb('900'))
      for(let i=0;i<3;i++)await f.m.progress()
      assert.equal(f.closes,0,mode);assert.equal(f.phase(),'migrating')
      if(['missing','tampered','pending-tlc','user-spent'].includes(mode))assert.equal(f.sends,0,mode)
    }finally{f.ledger.close()}
  }
})
test('missing owner permission, insufficient capital, hard channel cap, reserve and funding proof block migration',async()=>{
  for(const mode of ['owner','permission','capital','cap','budget','proof','reserve','fee-rate','fee-budget']){
    const f=fixture()
    try{
      if(mode==='owner')f.ledger.db.exec('DELETE FROM node_read_owners')
      if(mode==='permission')f.profile.allowWalletOperations=false
      if(mode==='cap')f.policy.maxChannels=1
      if(mode==='budget')f.policy.fundingBudget=ckb('1000')
      if(mode==='proof')f.proof(false)
      if(mode==='reserve')f.m.recipientWallet=async()=>({amount:0n,confirming:true})
      if(mode==='fee-rate')f.remote[0].tlc_fee_proportional_millionths='0x7d1'
      if(mode==='fee-budget')f.limits.fee=0n
      await f.m.start(peerKey,f.own,mode==='capital'?0n:ckb('9000'))
      assert.equal(f.opens,0,mode);assert.equal(f.closes,0,mode)
    }finally{f.ledger.close()}
  }
})
test('a full peer may use one temporary replacement slot while the global cap remains fixed',async()=>{
  const f=fixture()
  try{
    f.policy.maxPeerChannels=2;f.policy.maxChannels=3
    f.own.push({...f.old,channel_id:`0x${'77'.repeat(32)}`,local_balance:ccc.numToHex(ckb('500'))})
    assert.match(await f.m.start(peerKey,f.own,ckb('9000')),/funding a larger/)
    assert.equal(f.opens,1);assert.equal(f.own.length,3)
    assert.equal(f.policy.maxPeerChannels,2);assert.equal(f.policy.maxChannels,3)
  }finally{f.ledger.close()}
})
test('new salary remains queued while migration verifies the spendable balance',async()=>{
  const f=fixture()
  try{
    await f.prepare()
    f.ledger.observe({treasury:'scheduled',owner,entitled:ckb('10'),released:0n,recipient:{mode:'node',publicKey:peerKey},anchor:'anchor',blockHash:hash,chainTime:100n})
    assert.throws(()=>f.ledger.reserveEarnedSalary('scheduled',owner,ckb('10')),/channel migration/)
    assert.equal(f.ledger.balance('scheduled',owner),ckb('10'))
    assert.equal(f.ledger.db.prepare('SELECT count(*) as n FROM salary_deliveries').get()?.n,0)
    await f.until('settling');f.settle();await f.until('done')
    assert.equal(f.ledger.reserveEarnedSalary('scheduled',owner,ckb('10')).amount,String(ckb('10')))
  }finally{f.ledger.close()}
})
test('a closure returning any user principal on-chain cannot complete a migration',async()=>{
  const f=fixture()
  try{
    await f.prepare();await f.until('settling');f.payoutPrincipal();f.settle()
    await f.m.progress();await f.m.progress();assert.equal(f.phase(),'confirming')
    assert.match(f.ledger.db.prepare('SELECT error FROM channel_migrations').get()?.error as string,/only storage reserve/)
  }finally{f.ledger.close()}
})
test('concurrent managers reserve a single replacement before RPC and one migration payment',async()=>{
  const f=fixture(),second=f.manager()
  try{
    await Promise.all([f.m.start(peerKey,f.own,ckb('9000')),second.start(peerKey,f.own,ckb('9000'))]);assert.equal(f.opens,1)
    await f.m.progress();f.readyNew();await f.until('migrating');await f.m.progress()
    await Promise.all([f.m.progress(),second.progress()]);assert.equal(f.sends,1)
  }finally{f.ledger.close()}
})
test('canonical funding checks validate storage reserves and never accept a shallow or spent funding cell',async()=>{
  const f=fixture(),m=new ChannelMigration(f.setup,f.policy,f.limits)
  const funding=ccc.Transaction.from({outputs:[{lock:{codeHash:hash,hashType:'type',args:'0x'},capacity:ckb('1200')}],outputsData:['0x']})
  f.client.getTransactionNoCache=async()=>({status:'committed',blockHash:hash,transaction:funding}) as ccc.ClientTransactionResponse
  f.client.getCellLiveNoCache=async()=>ccc.Cell.from({outPoint:{txHash:hash,index:0},cellOutput:funding.outputs[0],outputData:'0x'})
  try{
    assert.equal(await m.confirmedChannel(f.old),true)
    f.depth(4n);assert.equal(await m.confirmedChannel(f.old),false)
    f.depth(5n);f.client.getCellLiveNoCache=async()=>undefined;assert.equal(await m.confirmedChannel(f.old),false)
    funding.outputs[0].capacity--
    await assert.rejects(m.confirmedChannel(f.old),/storage reserves/)
  }finally{f.ledger.close()}
})
test('migration policy rejects unbounded or malformed capital and fee settings',()=>{
  for(const settings of [{TAP_CHANNEL_MIGRATION_ENABLED:'yes'},{TAP_MIGRATION_MAX_CHANNEL_CKB:'0'},{TAP_MIGRATION_CHUNK_CKB:'0'},{TAP_MIGRATION_MAX_FEE_CKB:'1001'},{TAP_MIGRATION_DAILY_FEE_CKB:'1'},{TAP_MIGRATION_MAX_CHANNEL_CKB:'1e9'}])assert.throws(()=>migrationPolicy(settings))
})
