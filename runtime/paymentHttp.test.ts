import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { paymentHandler } from './paymentHttp.ts'
import { SalaryPayments } from './service.ts'
import { PaymentLedger } from './ledger.ts'
import { FiberClient } from './fiber.ts'
import type { SalaryAdvances } from './advanceService.ts'
import { ccc } from '@ckb-ccc/core'

test('payment HTTP refuses missing consent and wrong origins before any Fiber payment',async()=>{
 const ledger=new PaymentLedger(':memory:'),fiber=new FiberClient('http://127.0.0.1:1'),client=new ccc.ClientPublicTestnet(),origin='http://127.0.0.1:5173'
 const advances={client,balance:async()=>({earned:500n,spendable:400n,reimbursed:0n,operatorExposure:100n})} as unknown as SalaryAdvances
 const handler=paymentHandler(new SalaryPayments(ledger,fiber,origin,advances),advances,origin),server=createServer((req,res)=>{void handler(req,res)})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`
 try{
  const url=base+'/v1/payments/pay'
  assert.equal((await fetch(url,{method:'POST'})).status,403)
  const send=(body:unknown)=>fetch(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await send({nonce:'bad'})).status,400)
  assert.equal((await send({nonce:'11'.repeat(32),signature:{signature:'{}',identity:'{}'}})).status,400)
  const owner=(await ccc.Address.fromKnownScript(client,ccc.KnownScript.JoyId,`0x0000${'11'.repeat(20)}`)).toString()
  const balance=await fetch(base+`/v1/treasuries/0x${'22'.repeat(32)}/balance?owner=${owner}`,{headers:{Origin:origin}})
  assert.deepEqual(await balance.json(),{earned:'500',spendable:'400',reimbursed:'0',operatorExposure:'100'})
 }finally{server.close();server.closeAllConnections();await once(server,'close');ledger.close()}
})
