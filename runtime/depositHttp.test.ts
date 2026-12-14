import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { PaymentLedger } from './ledger.ts'
import { depositHandler } from './depositHttp.ts'
import type { FiberClient } from './fiber.ts'
import type { TreasuryDeposits } from './treasuryDeposits.ts'

const publicKey='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
test('receive-only HTTP API validates origins, assets and amounts, and exposes only public invoice fields',async()=>{
  const ledger=new PaymentLedger(':memory:')
  ledger.db.exec('CREATE TABLE treasury_deposits(id TEXT PRIMARY KEY,treasury TEXT,invoice TEXT,amount TEXT,status TEXT)')
  let creations=0,cancellations=0
  const deposits={ledger,create:async(id:string,treasury:string,amount:bigint)=>{
    creations++
    ledger.db.prepare("INSERT INTO treasury_deposits VALUES(?,?,?,?,'open')").run(id,treasury,'fibt1fixture',String(amount))
    return {id,invoice:'fibt1fixture',status:'open'}
  },cancel:async(id:string)=>{
    cancellations++
    const row=ledger.db.prepare('SELECT * FROM treasury_deposits WHERE id=?').get(id)!
    ledger.db.prepare("UPDATE treasury_deposits SET status='cancelled' WHERE id=?").run(id)
    return {id,invoice:row.invoice,amount:row.amount,asset:'ckb',status:'cancelled'}
  }} as unknown as TreasuryDeposits
  const fiber={call:async()=>({pubkey:publicKey})} as unknown as FiberClient
  const origin='http://127.0.0.1:5173',handler=depositHandler(fiber,deposits,origin)
  const server=createServer((req,res)=>{void handler(req,res)})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const port=(server.address() as {port:number}).port,base=`http://127.0.0.1:${port}`
  const hash=`0x${'11'.repeat(32)}`,path=`/v1/treasuries/${hash}/deposit-invoices`
  const send=(body:unknown)=>fetch(base+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)})
  try{
    assert.equal((await fetch(base+'/v1/fiber')).status,403)
    const info=await fetch(base+'/v1/fiber',{headers:{Origin:origin}})
    assert.equal(info.headers.get('Access-Control-Allow-Origin'),origin)
    assert.deepEqual(await info.json(),{network:'testnet',nodePublicKey:publicKey,assets:[{id:'ckb',symbol:'CKB'}],depositsEnabled:true})
    const request={requestId:'request_fixture_0001',asset:'ckb',amount:'10000000000'}
    assert.equal((await send({...request,asset:'usdt'})).status,400)
    assert.equal((await send({...request,amount:'1e10'})).status,400)
    assert.equal(creations,0)
    const created=await send(request)
    assert.equal(created.status,200)
    const expected={id:request.requestId,invoice:'fibt1fixture',status:'open',amount:request.amount,asset:'ckb'}
    assert.deepEqual(await created.json(),expected)
    assert.equal((await send({...request,requestId:'request_fixture_0002'})).status,409)
    assert.equal(creations,1)
    const status=await fetch(base+`/v1/deposit-invoices/${request.requestId}`,{headers:{Origin:origin}})
    assert.deepEqual(await status.json(),expected)
    const cancelPath=base+`/v1/deposit-invoices/${request.requestId}/cancel`
    assert.equal((await fetch(cancelPath,{method:'POST',headers:{Origin:'https://example.invalid','Content-Type':'application/json'},body:'{}'})).status,403)
    assert.equal(cancellations,0)
    const cancelled=await fetch(cancelPath,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'})
    assert.equal(cancelled.status,200)
    assert.deepEqual(await cancelled.json(),{...expected,status:'cancelled'})
    assert.equal(cancellations,1)
    assert.equal((await send({...request,requestId:'request_fixture_0002',amount:'20000000000'})).status,200)
    assert.equal((await fetch(base+'/v1/send',{method:'POST',headers:{Origin:origin}})).status,404)
  }finally{server.close();server.closeAllConnections();await once(server,'close');ledger.close()}
})
test('an uncommissioned receive API shows the node but cannot issue deposit invoices',async()=>{
  const handler=depositHandler({call:async()=>({pubkey:publicKey})} as unknown as FiberClient,undefined,'http://127.0.0.1:5173')
  const server=createServer((req,res)=>{void handler(req,res)})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`
  try{
    const response=await fetch(base+'/v1/fiber',{headers:{Origin:'http://127.0.0.1:5173'}})
    assert.equal((await response.json()).depositsEnabled,false)
    assert.equal((await fetch(base+`/v1/treasuries/0x${'11'.repeat(32)}/deposit-invoices`,{method:'POST',headers:{Origin:'http://127.0.0.1:5173'}})).status,503)
  }finally{server.close();server.closeAllConnections();await once(server,'close')}
})
