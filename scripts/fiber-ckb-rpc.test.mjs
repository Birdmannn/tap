import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {gzipSync} from 'node:zlib'
import {createFiberCkbRpc,readRpcResponse,verifiedTestnetGenesis} from './fiber-ckb-rpc.mjs'

async function fixture(t,send){
  const server=createFiberCkbRpc(send,()=>{})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}))
  return async(method,params=[],id=1)=>{
    const raw=JSON.stringify({jsonrpc:'2.0',id,method,params})
    const response=await fetch(`http://127.0.0.1:${server.address().port}`,{method:'POST',headers:{'Content-Type':'application/json'},body:raw})
    return response.json()
  }
}
const reply=(raw,result)=>({jsonrpc:'2.0',id:JSON.parse(raw).id,result})

test('CKB transport preserves signed transaction bytes and submits to exactly one upstream',async t=>{
  const seen=[]
  const rpc=await fixture(t,async(endpoint,raw)=>{seen.push({endpoint,raw});return reply(raw,'0xhash')})
  const params=[{witnesses:['0x001122'],version:'0x0'},'passthrough']
  assert.equal((await rpc('send_transaction',params)).result,'0xhash')
  assert.equal(seen.length,1)
  assert.deepEqual(JSON.parse(seen[0].raw),{jsonrpc:'2.0',id:1,method:'send_transaction',params})
})
test('CKB transport rejects wrong response IDs and falls back for reads',async t=>{
  let calls=0
  const rpc=await fixture(t,async(endpoint,raw)=>{calls++;return endpoint.includes('ckbapp')?reply(raw,'0x123'):{...reply(raw,'wrong'),id:999}})
  assert.equal((await rpc('get_tip_block_number')).result,'0x123')
  assert.equal(calls,2)
})
test('CKB transport caches hash-addressed headers and never caches mutable tip',async t=>{
  let calls=0
  const rpc=await fixture(t,async(_endpoint,raw)=>{calls++;return reply(raw,{number:'0x1'})})
  await rpc('get_header',['0xabc'])
  const afterFirst=calls
  assert.equal((await rpc('get_header',['0xabc'],2)).id,2)
  assert.equal(calls,afterFirst)
  await rpc('get_tip_block_number')
  await rpc('get_tip_block_number')
  assert.equal(calls,afterFirst+4)
})
test('CKB transport preserves upstream rejection and does not retry an uncertain write',async t=>{
  let calls=0
  const rpc=await fixture(t,async(_endpoint,raw)=>{calls++;if(calls===1)return {jsonrpc:'2.0',id:JSON.parse(raw).id,error:{code:-1107,message:'rejected'}};throw new Error('lost reply')})
  assert.equal((await rpc('send_transaction')).error.code,-1107)
  assert.equal((await rpc('send_transaction')).error.code,-32000)
  assert.equal(calls,2)
})
test('CKB transport rejects unsupported methods before contacting an upstream',async t=>{
  let calls=0
  const rpc=await fixture(t,async()=>{calls++;throw new Error('unexpected')})
  assert.equal((await rpc('remove_transaction')).error.code,-32600)
  assert.equal(calls,0)
})
test('CKB transport decodes compressed large RPC responses without changing their JSON values',async()=>{
  const value={jsonrpc:'2.0',id:8,result:{transactions:['ab'.repeat(1_000_000)]}}
  for(const compressed of [false,true]){
    const bytes=Buffer.from(JSON.stringify(value)),response=Readable.from([compressed?gzipSync(bytes):bytes])
    response.statusCode=200;response.headers=compressed?{'content-encoding':'gzip'}:{}
    assert.deepEqual(await readRpcResponse(response),value)
  }
})
test('CKB transport rejects corrupt compressed payloads',async()=>{
  const response=Readable.from([Buffer.from('not a gzip stream')]);response.statusCode=200;response.headers={'content-encoding':'gzip'}
  await assert.rejects(readRpcResponse(response))
})
test('genesis caching refuses a wrong network or mutated block content',()=>{
  assert.throws(()=>verifiedTestnetGenesis({header:{number:'0x0',hash:'0xwrong'}}),/pinned block/)
  assert.throws(()=>verifiedTestnetGenesis({header:{number:'0x0',hash:'0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606'},transactions:[]}),/pinned block/)
})
