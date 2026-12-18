import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {ccc} from '@ckb-ccc/core'
import {WalletTransfers} from './walletTransfers.ts'
import {PaymentLedger} from './ledger.ts'
import {FiberClient} from './fiber.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {NodeBalances} from './nodeBalance.ts'
import type {SalaryAdvances} from './advanceService.ts'
import {joyidProof} from './fixtures/joyid.ts'
import {WalletWithdrawals} from './walletWithdrawals.ts'
import {SalaryDelivery} from './salaryDelivery.ts'
import {projectEarnings} from './earnings.ts'
import {initialReserve} from '../src/enforcedTreasury.ts'

const key='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',target='0x0379be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',hash=`0x${'33'.repeat(32)}` as ccc.Hex,ckb=ccc.fixedPointFrom
async function fixture(t:Parameters<Parameters<typeof test>[1]>[0]){
  let sends=0,lost=false,paid=false,failed=false,wrongInvoice=false,fragmented=false,noRoute=false
  const sendRequests:{max_parts:string;dry_run?:boolean;amount:string}[]=[]
  const invoices=new Map<string,{invoice_address:string;invoice:{currency:string;amount:string;data:{payment_hash:string;timestamp:string;attrs:Record<string,unknown>[]}};status:string}>()
  const payments=new Map<string,{payment_hash:string;status:string;fee:string;custom_records?:Record<string,string>}>()
  const server=createServer((req,res)=>{void(async()=>{
    let raw='';for await(const chunk of req)raw+=chunk
    const {id,method,params}=JSON.parse(raw),p=params[0];let result:unknown
    try{
      if(method==='node_info')result={pubkey:key.slice(2),chain_hash:hash,default_funding_lock_script:{code_hash:hash,hash_type:'type',args:'0x'}}
      else if(method==='list_channels')result={channels:Array.from({length:fragmented?3:1},(_,index)=>({channel_id:`0x${String(index+1).padStart(64,'0')}`,state:{state_name:'ChannelReady'},enabled:true,local_balance:ccc.numToHex(ckb(fragmented?'2000':'10000')),offered_tlc_balance:'0x0'}))}
      else if(method==='new_invoice'){
        const paymentHash=ccc.hashCkb(p.payment_preimage)
        result={invoice_address:`fibt1${paymentHash.slice(2)}`,invoice:{currency:'Fibt',amount:wrongInvoice?'0x1':p.amount,data:{payment_hash:paymentHash,timestamp:ccc.numToHex(Date.now()),attrs:[{expiry_time:'0xe10'},...(p.allow_mpp?[{feature:['BASIC_MPP_OPTIONAL']},{payment_secret:`0x${'66'.repeat(32)}`}]:[])]}},status:'Open'}
        invoices.set(paymentHash,result as ReturnType<typeof invoices.get> extends infer R?Exclude<R,undefined>:never)
      }else if(method==='get_invoice'||method==='cancel_invoice'){
        const invoice=invoices.get(p.payment_hash);if(!invoice)throw new Error('missing')
        if(paid)invoice.status='Paid'
        if(method==='cancel_invoice'&&invoice.status==='Open')invoice.status='Cancelled'
        result=invoice
      }else if(method==='parse_invoice')result={invoice:[...invoices.values()].find(value=>value.invoice_address===p.invoice)?.invoice??{currency:'Fibt',amount:ccc.numToHex(ckb('5')),data:{payment_hash:hash,timestamp:ccc.numToHex(Date.now()),attrs:[{expiry_time:'0xe10'}]}}}
      else if(method==='send_payment'){
        sendRequests.push({max_parts:p.max_parts,dry_run:p.dry_run,amount:p.amount})
        if(p.dry_run){result={payment_hash:p.payment_hash,status:noRoute?'Failed':'Created',fee:'0x0'};res.end(JSON.stringify({jsonrpc:'2.0',id,result}));return}
        if(fragmented&&BigInt(p.amount)>ckb('2000'))assert.equal(p.max_parts,'0xc','a large withdrawal must use multiple channels')
        sends++
        const paymentHash=p.keysend?`0x${String(sends).padStart(64,'0')}`:p.payment_hash
        result={payment_hash:paymentHash,status:failed?'Failed':'Success',fee:'0x0',custom_records:p.custom_records,...(failed?{failed_error:'Failed to build route, Insufficient balance'}:{})};payments.set(paymentHash,result as typeof payments extends Map<string,infer V>?V:never)
        if(lost){res.destroy();return}
      }else if(method==='get_payment'){result=payments.get(p.payment_hash);if(!result)throw new Error('not found')}
      else if(method==='list_payments')result={payments:[...payments.values()]}
      else throw new Error('unexpected '+method)
      res.end(JSON.stringify({jsonrpc:'2.0',id,result}))
    }catch{res.end(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32000}}))}
  })()})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const ledger=new PaymentLedger(':memory:',ckb('1000')),client=new ccc.ClientPublicTestnet(),identity=await joyidProof('identity'),owner=(await ccc.Address.fromString(identity.address,client)).script.hash()
  client.getHeaderByNumberNoCache=async()=>({hash}) as ccc.ClientBlockHeader
  const node=new FiberClient(`http://127.0.0.1:${(server.address() as {port:number}).port}`)
  const setup=new TreasurySetup(client,{network:'testnet',codeHash:hash,outPoint:{txHash:hash,index:0}},node,ledger,[{publicKey:key,rpcUrl:`http://127.0.0.1:${(server.address() as {port:number}).port}`,allowLocalOwnerEnrollment:true,allowWalletOperations:true}])
  const balances=new NodeBalances(setup,'https://tap.example')
  ledger.db.prepare('INSERT INTO node_read_owners VALUES(?,?)').run(key,owner)
  const advances={balance:async(treasury:string,who:string)=>({spendable:ledger.balance(treasury,who)})} as SalaryAdvances
  const service=new WalletTransfers(setup,balances,advances,'https://tap.example')
  t.after(()=>{ledger.close();server.close();server.closeAllConnections()})
  const sign=async(message:string)=>joyidProof(message)
  const quote=(source='tap',kind:'keysend'|'invoice'='keysend',amount='5',fee='0')=>service.quote({owner:identity.address,source,kind,destination:kind==='keysend'?target:'fibt1invoice',amount:String(ckb(amount)),maxFee:String(ckb(fee))})
  const pay=async(q:Awaited<ReturnType<typeof quote>>)=>{const signed=await sign(q.message);return service.pay(q.nonce,signed.signature,signed.registry)}
  const credit=async(amount='20')=>{
    const invoice=await service.createInvoice(identity.address,'tap','shared-invoice-123456',String(ckb(amount)),'');paid=true;await service.invoiceStatus(invoice.id);return invoice
  }
  return {ledger,client,setup,service,balances,owner,address:identity.address,key,sign,quote,pay,credit,sendRequests,get sends(){return sends},lost:()=>{lost=true},paid:()=>{paid=true},fail:()=>{failed=true},wrongInvoice:()=>{wrongInvoice=true},fragment:()=>{fragmented=true},noRoute:()=>{noRoute=true}}
}

test('unique shared invoices credit the exact owner only once and never credit salary treasuries',async t=>{
  const f=await fixture(t),request=await f.service.createInvoice(f.address,'tap','shared-invoice-123456',String(ckb('20')),'')
  assert.equal(f.ledger.walletCredit(f.owner),0n)
  await assert.rejects(f.service.createInvoice(f.address,'tap',request.id,String(ckb('21')),''),/different details/)
  f.paid();await f.service.once();await f.service.once()
  assert.equal(f.ledger.walletCredit(f.owner),ckb('20'));assert.equal(f.ledger.walletCredit('different-owner'),0n)
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM releases').get()!.n,0)
  assert.equal((await f.service.invoiceStatus(request.id,true)).status,'paid')
})
test('personal sends require enabled spending and exact JoyID consent; read permission is not spending consent',async t=>{
  const f=await fixture(t)
  f.setup.connections[0].allowWalletOperations=false
  await assert.rejects(f.quote(f.key),/balance reading only/)
  f.setup.connections[0].allowWalletOperations=true
  const quote=await f.quote(f.key),wrong=await f.sign('another payment')
  await assert.rejects(f.service.pay(quote.nonce,wrong.signature,wrong.registry),/exact intent/)
  assert.equal(f.sends,0)
  const paid=await f.pay(quote)
  assert.equal(paid.status,'succeeded');assert.equal(f.sends,1)
  assert.equal((await f.pay(quote)).hash,paid.hash);assert.equal(f.sends,1)
})
test('lost keysend replies recover by durable reference without sending again, including concurrent signed retries',async t=>{
  const f=await fixture(t);await f.credit();f.lost()
  const quote=await f.quote(),signed=await f.sign(quote.message)
  await f.service.pay(quote.nonce,signed.signature,signed.registry)
  await Promise.all([f.service.pay(quote.nonce,signed.signature,signed.registry),f.service.pay(quote.nonce,signed.signature,signed.registry)])
  assert.equal(f.sends,1)
  assert.equal(f.ledger.walletCredit(f.owner),ckb('15'))
  assert.equal(f.ledger.db.prepare('SELECT status FROM wallet_transfers').get()!.status,'succeeded')
})
test('shared spend reservations reject overdrafts and only successful treasury portions qualify for reimbursement',async t=>{
  const f=await fixture(t);await f.credit('3')
  f.ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(hash,f.owner,'')
  f.ledger.observe({treasury:hash,owner:f.owner,recipient:{mode:'tap'},entitled:ckb('10'),released:0n,anchor:'a',blockHash:hash,chainTime:100n})
  const quote=await f.quote('tap','keysend','8','1'),paid=await f.pay(quote)
  assert.equal(paid.status,'succeeded');assert.equal(f.ledger.walletCredit(f.owner),0n)
  assert.equal(f.ledger.balance(hash,f.owner),ckb('5'),'unused max fee is returned')
  assert.equal(f.ledger.deliverySummary(hash,f.owner).principal,ckb('5'))
  assert.equal(f.ledger.exposure(),ckb('5'))
  await assert.rejects(f.quote('tap','keysend','6'),/Insufficient/)
})
test('no-node salary accrues on schedule, spends with JoyID, and pays the final remainder without a personal channel',async t=>{
  const f=await fixture(t)
  const state=initialReserve({name:'Shared salary',initialDeposit:String(ckb('9')),payment:String(ckb('5')),interval:60,startMode:'cap',startAt:0,savings:null,wait:{seconds:60,rate:'100'},destroyAt:null,recipient:{mode:'tap'}},f.owner,hash,ckb('1000'))
  Object.assign(state.flow,{balance:ckb('9'),firstDeposit:100n,funded:100n,activated:100n,settled:100n,lastEvent:100n})
  f.ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(hash,f.owner,'')
  f.ledger.db.prepare('INSERT INTO registered VALUES(?)').run(hash)
  let now=159n
  const delivery=new SalaryDelivery({refresh:async treasury=>{
    const proof={treasury,owner:f.owner,recipient:{mode:'tap' as const},entitled:projectEarnings(state,now).entitled,released:0n,anchor:'confirmed',blockHash:hash,chainTime:now}
    f.ledger.observe(proof);return proof
  }},f.setup.fiber,f.ledger)
  await delivery.once()
  assert.equal(f.ledger.balance(hash,f.owner),0n)
  await assert.rejects(f.quote(),/Insufficient spendable/)
  now=160n;await delivery.once();await delivery.once()
  assert.equal(f.ledger.balance(hash,f.owner),ckb('5'))
  assert.equal(f.ledger.deliverySummary(hash,f.owner).unreimbursed,0n,'crediting shared salary is not an external payment')
  assert.equal(f.sends,0,'Tap must not send the salary to its own Fiber node')
  const first=await f.pay(await f.quote('tap','keysend','4'))
  assert.equal(first.status,'succeeded');assert.equal(f.ledger.balance(hash,f.owner),ckb('1'))
  now=219n;await delivery.once();assert.equal(f.ledger.balance(hash,f.owner),ckb('1'))
  now=220n;await delivery.once();assert.equal(f.ledger.balance(hash,f.owner),ckb('5'),'the final 4 CKB accrues at the next interval')
  const lastQuote=await f.quote('tap','keysend','5')
  await f.pay(lastQuote);await f.pay(lastQuote)
  await delivery.once()
  assert.equal(f.sends,2);assert.equal(f.ledger.balance(hash,f.owner),0n)
  assert.equal(f.ledger.deliverySummary(hash,f.owner).principal,ckb('9'))
  assert.equal(f.ledger.exposure(),ckb('9'))
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM salary_deliveries').get()!.n,0)
  assert.equal(f.ledger.db.prepare('SELECT COUNT(*) AS n FROM node_balance_checks').get()!.n,0)
  f.ledger.credit({id:'weekly',treasury:hash,owner:f.owner,recipient:{mode:'tap'},amount:ckb('9')})
  assert.equal(f.ledger.balance(hash,f.owner),0n,'reimbursement must not pay shared salary twice')
  assert.equal(f.ledger.exposure(),0n)
})
test('failed payments release the whole shared debit and invoice resets do not invent credits',async t=>{
  const f=await fixture(t)
  const invoice=await f.service.createInvoice(f.address,'tap','cancel-invoice-12345',String(ckb('20')),'')
  assert.equal((await f.service.invoiceStatus(invoice.id,true)).status,'cancelled');assert.equal(f.ledger.walletCredit(f.owner),0n)
  await f.credit();f.fail();assert.equal((await f.pay(await f.quote())).status,'failed')
  assert.equal(f.ledger.walletCredit(f.owner),ckb('20'))
})
test('shared invoice payments are idempotent and cannot bypass another invoice reservation',async t=>{
  const f=await fixture(t);await f.credit()
  const quote=await f.quote('tap','invoice'),result=await f.pay(quote)
  assert.equal(result.hash,hash);assert.equal(result.status,'succeeded')
  assert.equal((await f.pay(quote)).status,'succeeded');assert.equal(f.sends,1)
  const another=await f.quote('tap','invoice')
  await assert.rejects(f.pay(another),/already|UNIQUE/)
})

async function payoutFixture(t:Parameters<Parameters<typeof test>[1]>[0]){
  const f=await fixture(t),client=f.client,signer=new ccc.SignerCkbPrivateKey(client,`0x${'44'.repeat(32)}`),lock=(await signer.getRecommendedAddressObj()).script
  const funding=ccc.Cell.from({outPoint:{txHash:`0x${'55'.repeat(32)}`,index:0},cellOutput:{lock,capacity:ckb('10000')},outputData:'0x'})
  // One real funding cell, rather than yielding the same mock outpoint once
  // per address supported by the signer and inventing extra capacity.
  signer.findCells=async function*(){yield funding}
  client.findCells=async function*(){yield funding};client.getCell=async()=>funding;client.getCellLiveNoCache=async()=>funding
  client.getFeeRate=async()=>1000n;client.getCellDeps=async(...infos)=>infos.flat().map(info=>ccc.CellDepInfo.from(info).cellDep)
  client.getTipHeader=async()=>({number:105n}) as ccc.ClientBlockHeader
  client.getHeaderByHash=async()=>({hash,number:100n}) as ccc.ClientBlockHeader
  client.getHeaderByNumberNoCache=async()=>({hash,number:100n}) as ccc.ClientBlockHeader
  let sent:ccc.Transaction|undefined,broadcasts=0,committed=false,lost=false
  client.getTransactionNoCache=async(txHash)=>txHash===funding.outPoint.txHash?{status:'committed',blockHash:hash} as ccc.ClientTransactionResponse:sent?{transaction:sent,status:committed?'committed':'pending',blockHash:hash} as ccc.ClientTransactionResponse:undefined
  client.sendTransaction=async(value)=>{broadcasts++;sent=ccc.Transaction.from(value);if(lost)throw new Error('Lost broadcast reply');return sent.hash()}
  const withdrawals=new WalletWithdrawals(f.service,signer)
  return {...f,withdrawals,signer,get sends(){return f.sends},get broadcasts(){return broadcasts},get sent(){return sent},commit:()=>{committed=true},loseBroadcast:()=>{lost=true}}
}

test('shared withdrawal reserves a dedicated signed payout before debit, never self-pays over Fiber and completes after six confirmations',async t=>{
  const f=await payoutFixture(t);await f.credit('1000')
  const quote=await f.withdrawals.quote(f.address,'tap',f.address,String(ckb('100')),'0'),intent=JSON.parse(quote.message)
  const row=f.ledger.db.prepare('SELECT * FROM wallet_withdrawals').get()!
  assert.equal(row.tx_hash,intent.withdrawal.transactionHash);assert.ok(row.raw)
  assert.equal(f.ledger.walletCredit(f.owner),ckb('1000'));assert.equal(f.broadcasts,0)
  const paid=await f.pay(quote);assert.equal(paid.status,'pending');assert.equal(f.sends,0)
  assert.equal(f.ledger.walletCredit(f.owner),ckb('900'))
  await f.withdrawals.once();assert.equal(f.broadcasts,1)
  const destination=await ccc.Address.fromString(f.address,f.client)
  assert(f.sent!.outputs[0].lock.eq(destination.script));assert.equal(f.sent!.outputs[0].capacity,ckb('100'))
  await f.withdrawals.once();assert.equal(f.broadcasts,1)
  f.commit();await f.withdrawals.once()
  assert.equal(f.ledger.db.prepare('SELECT status FROM wallet_withdrawals').get()!.status,'done')
  const final=await f.pay(quote);assert.equal(final.status,'succeeded');assert.equal(final.transactionHash,f.sent!.hash())
  assert.equal(f.ledger.walletCredit(f.owner),ckb('900'));assert.equal(f.sends,0)
})
test('personal withdrawal sends Fiber to Tap once and keeps the exact payout obligation after an uncertain chain broadcast',async t=>{
  const f=await payoutFixture(t),quote=await f.withdrawals.quote(f.address,f.key,f.address,String(ckb('100')),'0')
  const paid=await f.pay(quote);assert.equal(f.sends,1);assert.equal(paid.status,'onchain-pending')
  await f.withdrawals.once();assert.equal(f.broadcasts,0,'sender-reported success alone does not prove Tap received the invoice')
  f.paid();f.loseBroadcast();await f.withdrawals.once()
  const saved=f.ledger.db.prepare('SELECT tx_hash,raw,status FROM wallet_withdrawals').get()!
  assert.equal(saved.status,'unknown');assert.equal(f.broadcasts,1)
  await f.withdrawals.once();assert.equal(f.broadcasts,1)
  assert.equal(f.ledger.db.prepare('SELECT raw FROM wallet_withdrawals').get()!.raw,saved.raw)
  f.commit();await f.withdrawals.once();assert.equal((await f.pay(quote)).status,'succeeded');assert.equal(f.sends,1)
})
test('insufficient operator payout capital is identified before an invoice or user payment is created',async t=>{
  const f=await payoutFixture(t)
  await assert.rejects(f.withdrawals.quote(f.address,f.key,f.address,String(ckb('14000')),String(ckb('1000'))),/tap needs at least 4000 more ckb in its on-chain payout wallet\. your node has not been charged\./)
  const row=f.ledger.db.prepare('SELECT status,invoice,payment_id,error FROM wallet_withdrawals').get()!
  assert.equal(row.status,'cancelled');assert.equal(row.invoice,null);assert.equal(row.payment_id,null)
  assert.match(row.error as string,/on-chain payout wallet/)
  assert.equal(f.sends,0);assert.equal(f.broadcasts,0);assert.equal(f.sendRequests.length,0)
  assert.equal(f.ledger.db.prepare('SELECT count(*) AS n FROM wallet_transfers').get()?.n,0)
})
test('an active operator cash transfer reserves wallet inputs before another withdrawal quote can be prepared',async t=>{
  const f=await payoutFixture(t)
  f.ledger.db.prepare("INSERT INTO operator_capital_jobs(id,direction,amount,fee_limit,source_lock,target_lock,state,created_at,updated_at) VALUES('capital','funding-to-payout','1000','100','{}','{}','preparing',0,0)").run()
  await assert.rejects(f.withdrawals.quote(f.address,f.key,f.address,String(ckb('100')),'0'),/balancing its payout funds/)
  assert.equal(f.sends,0);assert.equal(f.broadcasts,0)
  assert.equal(f.ledger.db.prepare('SELECT count(*) AS n FROM wallet_withdrawals').get()?.n,0)
})

test('5000 CKB personal withdrawal combines channel balances and pays on-chain only after Tap receives the full invoice',async t=>{
 const f=await payoutFixture(t);f.fragment()
 const quote=await f.withdrawals.quote(f.address,f.key,f.address,String(ckb('5000')),String(ckb('200')))
 assert.equal(f.sends,0,'a route preview cannot transfer user funds')
 assert.equal(f.sendRequests[0].max_parts,'0xc');assert.equal(f.sendRequests[0].dry_run,true)
 const paid=await f.pay(quote)
 assert.equal(paid.status,'onchain-pending');assert.equal(paid.withdrawal,true)
 assert.equal(paid.transactionHash,undefined,'a signed but unbroadcast payout is not a transaction in progress')
 assert.equal(f.sends,1);assert.equal(f.sendRequests.at(-1)!.max_parts,'0xc')
 await f.withdrawals.once();assert.equal(f.broadcasts,0,'sender success cannot replace Tap confirming receipt of the full invoice')
 f.paid();await f.withdrawals.once();assert.equal(f.broadcasts,1)
 assert.equal(f.sent!.outputs[0].capacity,ckb('5000'))
 f.commit();await f.withdrawals.once()
 const final=await f.pay(quote);assert.equal(final.status,'succeeded');assert.equal(final.transactionHash,f.sent!.hash())
})
test('multipart route failure stops before approval and releases only a confirmed cancelled quote',async t=>{
 const f=await payoutFixture(t);f.fragment();f.noRoute()
 await assert.rejects(f.withdrawals.quote(f.address,f.key,f.address,String(ckb('5000')),'0'),/No Fiber route/)
 assert.equal(f.sends,0);assert.equal(f.broadcasts,0)
 assert.equal(f.ledger.db.prepare('SELECT status FROM wallet_withdrawals').get()!.status,'cancelled')
})
test('failed withdrawal reports a useful error and hides its unbroadcast payout hash',async t=>{
 const f=await payoutFixture(t),quote=await f.withdrawals.quote(f.address,f.key,f.address,String(ckb('100')),'0');f.fail()
 const failed=await f.pay(quote)
 assert.equal(failed.status,'failed');assert.equal(failed.fee,'0')
 assert.match(failed.failureReason!,/channel liquidity/);assert.equal(failed.transactionHash,undefined)
 f.ledger.db.prepare("UPDATE wallet_transfers SET failure_reason='' WHERE id=?").run(quote.nonce)
 const restored=await f.pay(quote)
 assert.match(restored.failureReason!,/channel liquidity/);assert.equal(f.sends,1,'recovering a failure explanation cannot send another payment')
 assert.equal(f.broadcasts,0)
})
test('a lost multipart payment reply recovers the original hash without sending a second payment',async t=>{
 const f=await payoutFixture(t);f.fragment()
 const quote=await f.withdrawals.quote(f.address,f.key,f.address,String(ckb('5000')),'0');f.lost()
 const first=await f.pay(quote);assert.equal(first.status,'unknown');assert.equal(first.transactionHash,undefined)
 await f.service.once()
 const next=await f.pay(quote);assert.equal(next.status,'onchain-pending');assert.equal(f.sends,1)
 f.paid();await f.withdrawals.once();assert.equal(f.broadcasts,1)
})
test('unfunded configuration and output dust are rejected before the user can pay; expired quotes cannot debit after cancellation',async t=>{
  const f=await payoutFixture(t)
  await assert.rejects(new WalletWithdrawals(f.service).quote(f.address,f.key,f.address,String(ckb('100')),'0'),/funded payout wallet/)
  await assert.rejects(f.withdrawals.quote(f.address,f.key,f.address,'1','0'),/at least/)
  const quote=await f.withdrawals.quote(f.address,f.key,f.address,String(ckb('100')),'0')
  f.ledger.db.prepare('UPDATE wallet_withdrawals SET expires=0').run();await f.withdrawals.once()
  assert.equal(f.ledger.db.prepare('SELECT status FROM wallet_withdrawals').get()!.status,'cancelled')
  await assert.rejects(f.pay(quote),/expired/);assert.equal(f.sends,0);assert.equal(f.broadcasts,0)
})
