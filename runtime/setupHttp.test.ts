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
