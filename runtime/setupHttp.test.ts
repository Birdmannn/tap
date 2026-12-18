import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {ccc} from '@ckb-ccc/core'
import {setupHandler} from './setupHttp.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import {NodeReadAuthorizationError} from './nodeBalance.ts'
import type {NodeBalances} from './nodeBalance.ts'
import type {SalaryAdvances} from './advanceService.ts'
import {PaymentLedger} from './ledger.ts'
import {TreasurySetup as Setup} from './treasurySetup.ts'
import {FiberClient} from './fiber.ts'

test('shared wallet HTTP exposes ready setup and credited salary without personal-node RPC or approval',async()=>{
 const origin='http://127.0.0.1:5173',treasury=`0x${'22'.repeat(32)}` as ccc.Hex
 const client=new ccc.ClientPublicTestnet(),address=await ccc.Address.fromKnownScript(client,ccc.KnownScript.JoyId,`0x0000${'11'.repeat(20)}`),owner=address.script.hash()
 const ledger=new PaymentLedger(':memory:'),fiber=new FiberClient('http://127.0.0.1:1',undefined,async()=>{throw new Error('Personal node RPC should not be called')})
 const setup=new Setup(client,{network:'testnet',codeHash:treasury,outPoint:{txHash:treasury,index:0}},fiber,ledger)
 ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(treasury,owner,'')
 ledger.observe({treasury,owner,recipient:{mode:'tap'},entitled:ccc.fixedPointFrom('5'),released:0n,anchor:'confirmed',blockHash:treasury,chainTime:160n})
 const handler=setupHandler(setup,{} as NodeBalances,{} as SalaryAdvances,origin),server=createServer((req,res)=>{void handler(req,res)})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`
 try{
  const statuses=await fetch(`${base}/v1/wallet/setups?owner=${address.toString()}`,{headers:{Origin:origin}})
  assert.equal(statuses.status,200)
  assert.deepEqual((await statuses.json() as {setups:unknown[]}).setups,[{treasury,owner,recipient:{mode:'tap'},status:'ready',ready:true,message:'treasury ready'}])
  const personal=`0x${'33'.repeat(32)}`
  ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(personal,owner,'0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798')
  const response=await fetch(`${base}/v1/wallet/balance?owner=${address.toString()}&source=tap`,{headers:{Origin:origin}})
  assert.equal(response.status,200)
  const balance=await response.json() as {source:string;amount:string;asset:string}
  assert.equal(balance.source,'tap');assert.equal(balance.amount,String(ccc.fixedPointFrom('5')));assert.equal(balance.asset,'ckb')
 }finally{server.close();server.closeAllConnections();await once(server,'close');ledger.close()}
})

test('setup HTTP checks origin, accepts only a contract identity, and never exposes node balance without read approval',async()=>{
 const origin='http://127.0.0.1:5173',treasury=`0x${'22'.repeat(32)}`,ensured:string[]=[]
 const client=new ccc.ClientPublicTestnet()
 const setup={client,ensure:async(hash:string)=>{ensured.push(hash);return{treasury:hash,ready:false,status:'queued'}}} as unknown as TreasurySetup
 const revoked:string[]=[]
 const balances={balance:async(_owner:string,_publicKey:string,token:string)=>{assert.equal(token,'');throw new Error('Connect your node to authorize balance reading.')},revoke:(token:string)=>{if(!/^[0-9a-f]{64}$/.test(token))throw new NodeReadAuthorizationError('Invalid read session.');revoked.push(token)}} as unknown as NodeBalances
 const handler=setupHandler(setup,balances,{} as SalaryAdvances,origin),server=createServer((req,res)=>{void handler(req,res)})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`,url=`${base}/v1/treasuries/${treasury}/setup`
 try{
  assert.equal((await fetch(url,{method:'POST'})).status,403)
  const post=(body:unknown)=>fetch(url,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await post({rpcUrl:'http://127.0.0.1:1',fundingAmount:'999999'})).status,400)
  assert.equal(ensured.length,0)
  assert.equal((await post({})).status,200);assert.deepEqual(ensured,[treasury])
  const owner=(await ccc.Address.fromKnownScript(client,ccc.KnownScript.JoyId,`0x0000${'11'.repeat(20)}`)).toString()
  const balance=await fetch(`${base}/v1/wallet/balance?owner=${owner}&source=node`,{headers:{Origin:origin}})
  assert.equal(balance.status,400);assert.match((await balance.json() as {error:string}).error,/authorize/)
  const revokeUrl=`${base}/v1/node-balance/revoke`,token='55'.repeat(32)
  assert.equal((await fetch(revokeUrl,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:'{}'})).status,403)
  assert.deepEqual(revoked,[])
  assert.equal((await fetch(revokeUrl,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{}'})).status,401)
  assert.equal((await fetch(revokeUrl,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:'{}'})).status,200)
  assert.deepEqual(revoked,[token])
 }finally{server.close();server.closeAllConnections();await once(server,'close')}
})
