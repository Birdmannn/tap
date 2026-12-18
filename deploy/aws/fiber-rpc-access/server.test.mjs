import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {KeyPair,SignatureAlgorithm,biscuit,Biscuit,block} from '@biscuit-auth/biscuit-wasm'
import {createGateway} from './server.mjs'

const keyPair=new KeyPair(SignatureAlgorithm.Ed25519),privateKey=keyPair.getPrivateKey(),publicKey=keyPair.getPublicKey()
const node='0x02265053420f695549d18e331fcddee7ff74c37a2e592e758867756e4047bedf83'
function credential({expires=new Date(Date.now()+3600000),target=node,write=true}={}){
  const builder=biscuit`read("node"); read("channels"); read("payments"); read("invoices"); check if node(${target}); check if time($now), $now < ${expires};`
  if(write)builder.addCode('write("invoices"); write("payments");')
  const token=builder.build(privateKey)
  try{return {token:token.toBase64(),id:token.getRevocationIdentifiers()[0]}}finally{token.free()}
}
async function fixture(t,grant=credential()){
  const config={publicKey:publicKey.toString(),nodePublicKey:node,enabledCredentials:[grant.id]}
  const calls=[]
  const server=createGateway(async()=>config,async(url,options)=>{
    calls.push({url,options});const request=JSON.parse(options.body)
    return new Response(JSON.stringify({jsonrpc:'2.0',id:request.id,result:{accepted:true}}))
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}))
  const url=`http://127.0.0.1:${server.address().port}/`
  const send=async(body,token=grant.token,headers={})=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{}) ,...headers},body:JSON.stringify(body)})
  return {config,calls,send,grant}
}
const request=(method,params=[])=>({jsonrpc:'2.0',id:23,method,params})

test('missing and invalid credentials never reach the node',async t=>{
  const f=await fixture(t)
  assert.equal((await f.send(request('node_info'),'')).status,401)
  assert.equal((await f.send(request('node_info'),'invalid')).status,401)
  assert.equal(f.calls.length,0)
})
test('signed credentials can create invoices and send payments without altering the request',async t=>{
  const f=await fixture(t)
  for(const body of [request('node_info'),request('new_invoice',[{amount:'0x1',currency:'Fibt'}]),request('send_payment',[{invoice:'fixture-invoice',dry_run:true}])]){
    const response=await f.send(body)
    assert.equal(response.status,200,await response.text())
    assert.deepEqual(JSON.parse(f.calls.at(-1).options.body),body)
    assert.equal(f.calls.at(-1).url,'http://127.0.0.1:8237')
    assert.equal(f.calls.at(-1).options.headers.Authorization,undefined)
  }
})
test('administration methods, batches and prototype names are blocked before forwarding',async t=>{
  const f=await fixture(t)
  for(const method of ['shutdown_channel','open_channel','backup','connect_peer','__proto__','constructor'])assert.equal((await f.send(request(method))).status,403)
  assert.equal((await f.send([request('node_info'),request('send_payment')])).status,400)
  assert.equal((await f.send({jsonrpc:'2.0',method:'send_payment'})).status,400)
  assert.equal(f.calls.length,0)
})
test('expiry, wrong node and missing permissions cannot authorize spending',async t=>{
  for(const options of [{expires:new Date(Date.now()-1000)},{target:'different-node'},{write:false}]){
    await t.test(JSON.stringify(options),async child=>{
      const f=await fixture(child,credential(options))
      assert.equal((await f.send(request('send_payment'))).status,403)
      assert.equal(f.calls.length,0)
    })
  }
})
test('revocation takes effect on the next request without restarting the gateway',async t=>{
  const f=await fixture(t)
  assert.equal((await f.send(request('node_info'))).status,200)
  f.config.enabledCredentials=[]
  assert.equal((await f.send(request('node_info'))).status,403)
  assert.equal(f.calls.length,1)
})
test('attenuating a read-only credential cannot grant payment writes',async t=>{
  const grant=credential({write:false}),f=await fixture(t,grant)
  const original=Biscuit.fromBase64(grant.token,publicKey),extra=block`write("payments");`
  const appended=original.appendBlock(extra)
  try{assert.equal((await f.send(request('send_payment'),appended.toBase64())).status,403);assert.equal(f.calls.length,0)}finally{appended.free();original.free();extra.free()}
})
test('an uncertain payment submission is never automatically retried',async t=>{
  const grant=credential(),config={publicKey:publicKey.toString(),nodePublicKey:node,enabledCredentials:[grant.id]}
  let calls=0
  const server=createGateway(async()=>config,async()=>{calls++;throw new Error('response lost')})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}))
  const response=await fetch(`http://127.0.0.1:${server.address().port}/`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${grant.token}`},body:JSON.stringify(request('send_payment'))})
  assert.equal(response.status,502);assert.equal(calls,1)
})
test('credentials stay server-side and oversized requests never reach the node',async t=>{
  const f=await fixture(t)
  assert.equal((await f.send(request('node_info'),f.grant.token,{Origin:'https://other-project.example'})).status,403)
  assert.equal((await f.send(request('new_invoice',[{description:'x'.repeat(66000)}]))).status,413)
  assert.equal(f.calls.length,0)
})
