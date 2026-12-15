import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ccc } from '@ckb-ccc/core'
import { TreasuryDeposits } from './treasuryDeposits.ts'
import { PaymentLedger } from './ledger.ts'
import { FiberClient } from './fiber.ts'
import { initialReserve, reserveScripts } from '../src/enforcedTreasury.ts'
import { parseAmount } from '../src/treasury.ts'

async function fixture() {
  const client = new ccc.ClientPublicTestnet({ url:'http://127.0.0.1:1', fallbacks:[] }), signer = new ccc.SignerCkbPrivateKey(client, `0x${'33'.repeat(32)}`)
  const fee = (await signer.getRecommendedAddressObj()).script, payee = (await new ccc.SignerCkbPrivateKey(client, `0x${'44'.repeat(32)}`).getRecommendedAddressObj()).script
  const hash = `0x${'11'.repeat(32)}` as ccc.Hex, deployment = { network:'testnet' as const, codeHash:hash, outPoint:{txHash:hash,index:0} }
  const scripts = reserveScripts(deployment,hash,hash), state = initialReserve({ name:'Deposits', initialDeposit:String(parseAmount('1000')),payment:String(parseAmount('100')),interval:60,startMode:'cap',startAt:0,savings:null,wait:{seconds:60,rate:'100'},destroyAt:null },hash,payee.hash(),parseAmount('1000'))
  const cell = ccc.Cell.from({ outPoint:{txHash:hash,index:1},cellOutput:{...scripts,capacity:parseAmount('1000')},outputData:'0x' })
  const funding = ccc.Cell.from({ outPoint:{txHash:hash,index:2},cellOutput:{lock:fee,capacity:parseAmount('10000')},outputData:'0x' })
  client.findCells = async function* () { yield funding }
  client.getCell = async () => funding
  client.getFeeRate = async () => 1000n
  client.getCellDeps = async (...infos) => infos.flat().map(info => ccc.CellDepInfo.from(info).cellDep)
  const ledger = new PaymentLedger(':memory:')
  let status = 'Open', lostInvoice = false, lostFunding = false, lostCancel = false, applyCancel = true, payDuringCancel = false, committed = false, signed: ccc.Transaction | undefined
  const calls: string[] = [], invoices = new Map<string, {invoice_address:string;invoice:{currency:string;amount:string;data:{payment_hash:string;timestamp:string;attrs:Record<string,unknown>[]}}}>()
  const fiber = new FiberClient('http://127.0.0.1:8227',undefined, (async (_url,request) => {
    const req=JSON.parse(request!.body as string), p=req.params[0]; calls.push(req.method)
    let result: unknown
    if (req.method==='node_info') result={default_funding_lock_script:{code_hash:payee.codeHash,hash_type:payee.hashType,args:payee.args}}
    else if (req.method==='new_invoice') {
      const payment_hash=ccc.hashCkb(p.payment_preimage), invoice={invoice_address:`fibt1${payment_hash.slice(2)}`,invoice:{currency:'Fibt',amount:p.amount,data:{payment_hash,timestamp:'0x1',attrs:[]}}}
      invoices.set(payment_hash,invoice); if (lostInvoice) throw new Error('Lost invoice creation response'); result=invoice
    } else if (req.method==='get_invoice') { const invoice=invoices.get(p.payment_hash); if (!invoice) throw new Error('Unknown invoice'); result={...invoice,status} }
    else if(req.method==='cancel_invoice'){
      if(payDuringCancel){status='Paid';throw new Error('Already paid')}
      if(applyCancel)status='Cancelled'
      if(lostCancel)throw new Error('Lost cancellation reply')
      result={...invoices.get(p.payment_hash),status}
    }
    else throw new Error(`Unexpected method ${req.method}`)
    return new Response(JSON.stringify({jsonrpc:'2.0',id:req.id,result}))
  }) as typeof fetch)
  client.sendTransaction = async tx => { calls.push('broadcast'); signed=ccc.Transaction.from(tx); if(lostFunding)throw new Error('Lost funding response');return signed.hash() }
  client.getTransactionNoCache = async () => signed ? {transaction:signed,status:committed?'committed':'pending',blockHash:hash} as ccc.ClientTransactionResponse : undefined
  client.getHeaderByHash = async () => ({hash,number:100n}) as ccc.ClientBlockHeader
  client.getHeaderByNumberNoCache=async () => ({hash,number:100n}) as ccc.ClientBlockHeader
  client.getTipHeader=async () => ({hash,number:105n}) as ccc.ClientBlockHeader
  const deposits=new TreasuryDeposits(signer,deployment,fiber,ledger)
  deposits.treasury=async () => ({cell,state}) // Identity verification has its own canonical-chain builder tests.
  return {deposits,ledger,calls,state,treasury:cell.cellOutput.type!.hash(), setStatus:(v:string)=>{status=v}, loseInvoice:()=>{lostInvoice=true},loseFunding:()=>{lostFunding=true},cancelReply:(lost:boolean,apply=true)=>{lostCancel=lost;applyCancel=apply},payDuringCancel:()=>{payDuringCancel=true},commit:()=>{committed=true}, getSigned:()=>signed}
}

test('paid Fiber deposits fund the reserve once and never become a spendable salary credit',async()=>{
  const f=await fixture(), id='deposit_request_0001', amount=parseAmount('100')
  try {
    const invoice=await f.deposits.create(id,f.treasury,amount)
    assert.deepEqual(await f.deposits.create(id,f.treasury,amount),invoice)
    await assert.rejects(f.deposits.create(id,f.treasury,amount+1n),/another deposit/)
    await f.deposits.once(); assert.equal(f.calls.filter(c=>c==='broadcast').length,0)
    f.setStatus('Received');await f.deposits.once();assert.equal(f.calls.filter(c=>c==='broadcast').length,0)
    f.setStatus('Paid');await f.deposits.once()
    assert.equal(f.getSigned()!.outputs[0].capacity,amount)
    assert.equal(f.getSigned()!.outputs[0].lock.args,f.treasury)
    await f.deposits.once();assert.equal(f.calls.filter(c=>c==='broadcast').length,1)
    assert.equal(f.ledger.balance(f.treasury,f.state.owner),0n)
    f.commit();await f.deposits.once()
    assert.equal(f.ledger.db.prepare('SELECT status FROM treasury_deposits WHERE id=?').get(id)?.status,'funded')
    assert.equal(f.ledger.balance(f.treasury,f.state.owner),0n)
  } finally {f.ledger.close()}
})
test('lost invoice responses reuse the saved hash and dust requests never issue invoices',async()=>{
  const f=await fixture(),id='deposit_request_0002',amount=parseAmount('100')
  try{
    await assert.rejects(f.deposits.create(id,f.treasury,1n),/minimum/)
    f.loseInvoice();await assert.rejects(f.deposits.create(id,f.treasury,amount),/Lost invoice/)
    const recovered=await f.deposits.create(id,f.treasury,amount)
    assert.ok(recovered.invoice.startsWith('fibt1'))
    assert.equal(f.calls.filter(c=>c==='new_invoice').length,1)
  }finally{f.ledger.close()}
})
test('an uncertain funding broadcast keeps its original signed bytes and is not rebuilt',async()=>{
  const f=await fixture(),id='deposit_request_0003',amount=parseAmount('100')
  try{
    await f.deposits.create(id,f.treasury,amount);f.setStatus('Paid');f.loseFunding();await f.deposits.once()
    const before=f.ledger.db.prepare('SELECT raw,tx_hash,status FROM treasury_deposits WHERE id=?').get(id)!
    assert.equal(before.status,'unknown');await f.deposits.once()
    assert.deepEqual(f.ledger.db.prepare('SELECT raw,tx_hash,status FROM treasury_deposits WHERE id=?').get(id),before)
    assert.equal(f.calls.filter(c=>c==='broadcast').length,1)
  }finally{f.ledger.close()}
})
test('a deposit submission lost during an outage is automatically rebroadcast as the same signed transaction',async()=>{
 const f=await fixture(),id='deposit_request_retry_after_outage',amount=parseAmount('100')
 try{
  await f.deposits.create(id,f.treasury,amount);f.setStatus('Paid');f.loseFunding();await f.deposits.once()
  const before=f.ledger.db.prepare('SELECT raw,tx_hash FROM treasury_deposits WHERE id=?').get(id)!
  const client=f.deposits.signer.client,originalStatus=client.getTransactionNoCache
  client.getTransactionNoCache=async()=>undefined
  let retries=0
  client.sendTransaction=async value=>{retries++;const signed=ccc.Transaction.from(value);assert.equal(signed.stringify(),before.raw);return signed.hash()}
  await f.deposits.once();assert.equal(retries,0,'an outage does not cause an immediate duplicate request')
  f.ledger.db.prepare('UPDATE transaction_attempts SET attempted_at=0').run()
  await f.deposits.once();assert.equal(retries,1)
  assert.deepEqual(f.ledger.db.prepare('SELECT raw,tx_hash FROM treasury_deposits WHERE id=?').get(id),before)
  client.getTransactionNoCache=originalStatus;f.commit();await f.deposits.once()
  assert.equal(f.ledger.db.prepare('SELECT status FROM treasury_deposits WHERE id=?').get(id)!.status,'funded')
  assert.equal(f.ledger.balance(f.treasury,f.state.owner),0n,'funding a deposit is not a spendable salary credit')
 }finally{f.ledger.close()}
})
test('expired invoices are cancelled on the node before allowing a replacement deposit invoice',async()=>{
  const f=await fixture(),amount=parseAmount('100')
  try{
    await f.deposits.create('deposit_request_0004',f.treasury,amount)
    await assert.rejects(f.deposits.create('deposit_request_0005',f.treasury,amount),/UNIQUE/)
    f.setStatus('Expired');await f.deposits.once()
    assert.equal(f.ledger.db.prepare('SELECT status FROM treasury_deposits WHERE id=?').get('deposit_request_0004')?.status,'cancelled')
    const replacement=await f.deposits.create('deposit_request_0005',f.treasury,amount)
    assert.ok(replacement.invoice.startsWith('fibt1'))
    assert.equal(f.calls.filter(c=>c==='cancel_invoice').length,1)
    assert.equal(f.calls.filter(c=>c==='broadcast').length,0)
  }finally{f.ledger.close()}
})

test('reset confirms native cancellation, is idempotent, and permits a fresh invoice with a different amount',async()=>{
  const f=await fixture(),id='deposit_request_reset_01',amount=parseAmount('100')
  try{
    const original=await f.deposits.create(id,f.treasury,amount)
    const cancelled=await f.deposits.cancel(id)
    assert.deepEqual(cancelled,{...original,amount:String(amount),asset:'ckb',status:'cancelled'})
    assert.deepEqual(await f.deposits.cancel(id),cancelled)
    assert.equal(f.calls.filter(c=>c==='cancel_invoice').length,1)
    const calls=f.calls.length;await f.deposits.once();assert.equal(f.calls.length,calls)
    await f.deposits.create('deposit_request_reset_02',f.treasury,amount*2n)
    assert.equal(f.calls.filter(c=>c==='new_invoice').length,2)
    assert.equal(f.calls.filter(c=>c==='broadcast').length,0)
  }finally{f.ledger.close()}
})

test('an uncertain reset retains the active invoice, while a lost successful reply reconciles the same hash',async()=>{
  const f=await fixture(),id='deposit_request_reset_03',amount=parseAmount('100')
  try{
    await f.deposits.create(id,f.treasury,amount)
    f.cancelReply(true,false)
    await assert.rejects(f.deposits.cancel(id),/not confirmed/)
    assert.equal(f.ledger.db.prepare('SELECT status FROM treasury_deposits WHERE id=?').get(id)?.status,'open')
    await assert.rejects(f.deposits.create('deposit_request_reset_04',f.treasury,amount),/UNIQUE/)
    f.cancelReply(true,true)
    assert.equal((await f.deposits.cancel(id)).status,'cancelled')
    assert.equal(f.calls.filter(c=>c==='new_invoice').length,1)
  }finally{f.ledger.close()}
})

test('payment racing a reset and a saved funding transaction cannot be cancelled or forgotten',async()=>{
  for(const race of [false,true]){
    const f=await fixture(),id='deposit_request_reset_05',amount=parseAmount('100')
    try{
      await f.deposits.create(id,f.treasury,amount)
      if(race)f.payDuringCancel();else f.setStatus('Paid')
      await assert.rejects(f.deposits.cancel(id),/cannot be reset|not confirmed/)
      assert.equal(f.ledger.db.prepare('SELECT status FROM treasury_deposits WHERE id=?').get(id)?.status,'open')
      await f.deposits.once()
      const before=f.ledger.db.prepare('SELECT * FROM treasury_deposits WHERE id=?').get(id)
      await assert.rejects(f.deposits.cancel(id),/cannot be reset/)
      assert.deepEqual(f.ledger.db.prepare('SELECT * FROM treasury_deposits WHERE id=?').get(id),before)
      assert.equal(f.calls.filter(c=>c==='broadcast').length,1)
    }finally{f.ledger.close()}
  }
})
