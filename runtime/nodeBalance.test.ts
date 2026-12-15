import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {ccc} from '@ckb-ccc/core'
import {NodeBalances,NODE_READ_IDLE_MS,NodeReadAuthorizationError} from './nodeBalance.ts'
import {TreasurySetup} from './treasurySetup.ts'
import {FiberClient} from './fiber.ts'
import {PaymentLedger} from './ledger.ts'
import {joyidProof} from './fixtures/joyid.ts'

const publicKey='0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',hash=`0x${'33'.repeat(32)}` as ccc.Hex

test('a node read session needs exact JoyID consent, binds one owner, and tracks all ready channel balances live',async()=>{
 let local=1000n,failRead=false,duringRead:(()=>void)|undefined;const methods:string[]=[]
 const server=createServer((req,res)=>{void(async()=>{
  let raw='';for await(const chunk of req)raw+=chunk
  const {id,method}=JSON.parse(raw);methods.push(method)
  assert(['node_info','list_channels'].includes(method),'node balance reading cannot send or accept payments')
  if(method==='list_channels'&&failRead){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32000,message:'offline'}}));return}
  if(method==='list_channels')duringRead?.()
  const result=method==='node_info'?{pubkey:publicKey.slice(2),chain_hash:hash}:{channels:[{state:{state_name:'ChannelReady'},enabled:true,local_balance:ccc.numToHex(local),offered_tlc_balance:'0x64'},{state:{state_name:'AwaitingChannelReady'},enabled:true,local_balance:'0xffff',offered_tlc_balance:'0x0'}]}
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({jsonrpc:'2.0',id,result}))
 })()})
 server.listen(0,'127.0.0.1');await once(server,'listening')
 const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet()
 client.getHeaderByNumberNoCache=async()=>({hash}) as ccc.ClientBlockHeader
 const fiber=new FiberClient(`http://127.0.0.1:${(server.address() as {port:number}).port}`)
 const setup=new TreasurySetup(client,{network:'testnet',codeHash:hash,outPoint:{txHash:hash,index:0}},fiber,ledger,[{publicKey,rpcUrl:`http://127.0.0.1:${(server.address() as {port:number}).port}`,allowLocalOwnerEnrollment:true}])
 const balances=new NodeBalances(setup,'https://tap.example'),identity=await joyidProof('initial'),owner=(await ccc.Address.fromString(identity.address,client)).script.hash()
 ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(hash,owner,publicKey)
 try{
  await assert.rejects(balances.balance(owner,publicKey,''),/authorize/)
  assert.equal(methods.length,0)
  const quote=await balances.quote(identity.address,hash),signed=await joyidProof(quote.message),wrong=await joyidProof('read another node')
  await assert.rejects(balances.connect(quote.nonce,wrong.signature,wrong.registry),/exact intent/)
  failRead=true
  await assert.rejects(balances.connect(quote.nonce,signed.signature,signed.registry),/list_channels/)
  assert.equal(ledger.db.prepare('SELECT COUNT(*) AS count FROM node_balance_checks').get()!.count,0)
  assert.equal(ledger.db.prepare('SELECT used FROM node_read_intents WHERE nonce=?').get(quote.nonce)!.used,0)
  failRead=false
  const approved=await balances.connect(quote.nonce,signed.signature,signed.registry)
  assert(approved.expiresAt>Date.now()+NODE_READ_IDLE_MS-1000)
  assert.equal(ledger.db.prepare('SELECT COUNT(*) AS count FROM node_balance_checks WHERE public_key=? AND owner=?').get(publicKey,owner)!.count,1)
  assert.notEqual(ledger.db.prepare('SELECT hash FROM node_read_sessions').get()!.hash,approved.token)
  assert.equal((await balances.balance(owner,publicKey,approved.token)).amount,'900')
  const shortExpiry=Date.now()+60_000
  ledger.db.prepare('UPDATE node_read_sessions SET expires=?').run(shortExpiry)
  failRead=true
  await assert.rejects(balances.balance(owner,publicKey,approved.token),/list_channels/)
  assert.equal(ledger.db.prepare('SELECT expires FROM node_read_sessions').get()!.expires,shortExpiry,'failed RPC cannot renew a read grant')
  failRead=false
  const renewed=await new NodeBalances(setup,'https://tap.example').balance(owner,publicKey,approved.token)
  assert(renewed.sessionExpiresAt>Date.now()+NODE_READ_IDLE_MS-1000,'a successful read silently extends a live grant after service restart')
  local=1500n
  assert.equal((await balances.balance(owner,publicKey,approved.token)).amount,'1400')
  await assert.rejects(balances.balance('another-owner',publicKey,approved.token),/authorize/)
  await assert.rejects(balances.connect(quote.nonce,signed.signature,signed.registry),/expired/)
  const otherAddress=await ccc.Address.fromKnownScript(client,ccc.KnownScript.JoyId,`0x0000${'22'.repeat(20)}`)
  ledger.db.prepare('INSERT INTO treasury_setups VALUES(?,?,?)').run(`0x${'44'.repeat(32)}`,otherAddress.script.hash(),publicKey)
  await assert.rejects(balances.quote(otherAddress.toString(),`0x${'44'.repeat(32)}`),/not authorized/)
  const quote2=await balances.quote(identity.address,hash),signed2=await joyidProof(quote2.message),approved2=await balances.connect(quote2.nonce,signed2.signature,signed2.registry)
  balances.revoke(approved.token);balances.revoke(approved.token)
  await assert.rejects(balances.balance(owner,publicKey,approved.token),NodeReadAuthorizationError)
  assert.equal((await balances.balance(owner,publicKey,approved2.token)).amount,'1400','logout revokes only that browser session')
  duringRead=()=>balances.revoke(approved2.token)
  await assert.rejects(balances.balance(owner,publicKey,approved2.token),NodeReadAuthorizationError)
  assert.equal(ledger.db.prepare('SELECT COUNT(*) AS count FROM node_read_sessions').get()!.count,0,'in-flight reads cannot resurrect a logged-out grant')
  duringRead=undefined
  const quote3=await balances.quote(identity.address,hash),signed3=await joyidProof(quote3.message),approved3=await balances.connect(quote3.nonce,signed3.signature,signed3.registry)
  ledger.db.prepare('UPDATE node_read_sessions SET expires=0').run()
  await assert.rejects(balances.balance(owner,publicKey,approved3.token),NodeReadAuthorizationError)
  assert.equal(ledger.db.prepare('SELECT COUNT(*) AS count FROM node_balance_checks').get()!.count,1,'read logout/expiry never stops the salary destination')
 }finally{ledger.close();server.close();server.closeAllConnections();await once(server,'close')}
})
