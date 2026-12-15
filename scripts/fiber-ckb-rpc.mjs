// Loopback-only testnet transport for native FNN. Retry transient upstream
// gateway failures without modifying transaction bytes or invoking node keys.
import {createServer} from 'node:http'
import {request as requestHttps,Agent} from 'node:https'
import {createGunzip} from 'node:zlib'
import {createHash} from 'node:crypto'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
const endpoints=['https://testnet.ckb.dev/','https://testnet.ckbapp.dev/']
const port=8249
const agent=new Agent({keepAlive:true,maxSockets:64})
const genesisHash='0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606'
const genesisDigest='6571f8dc91aea922f9745c60c5f4c68b7ae8c6febd55a4129a3cd9906961ea1b'
export function verifiedTestnetGenesis(block){
  if(block?.header?.hash!==genesisHash||block.header.number!=='0x0'||createHash('sha256').update(JSON.stringify(block)).digest('hex')!==genesisDigest)throw new Error('Cached CKB testnet genesis does not match the pinned block.')
  return block
}
export async function readRpcResponse(response){
  if(response.statusCode!==200){response.resume();throw new Error('Upstream unavailable.')}
  const stream=response.headers['content-encoding']==='gzip'?response.pipe(createGunzip()):response
  const relayError=error=>stream.destroy(error)
  if(stream!==response)response.once('error',relayError)
  // Bound decoded data as well as the network deadline.
  let size=0
  const chunks=[]
  try{
    for await(const chunk of stream){
      size+=chunk.length
      if(size>64_000_000){response.destroy();throw new Error('Upstream response too large.')}
      chunks.push(Buffer.from(chunk))
    }
  }finally{if(stream!==response)response.removeListener('error',relayError)}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
function upstream(endpoint,raw,deadline=7500){
  return new Promise((resolve,reject)=>{
    // Let Node race available address families: forcing IPv4 can stall this
    // transport even while the same public RPC remains reachable over IPv6.
    const request=requestHttps(endpoint,{method:'POST',autoSelectFamily:true,agent,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(raw),'Accept-Encoding':'gzip'}},response=>{
      response.once('error',reject)
      void readRpcResponse(response).then(resolve,reject)
    })
    const timeout=setTimeout(()=>request.destroy(new Error('Upstream timed out.')),deadline)
    request.once('error',reject);request.once('close',()=>clearTimeout(timeout));request.end(raw)
  })
}
export function createFiberCkbRpc(send=upstream,report=message=>console.error(message),genesis){
if(genesis)verifiedTestnetGenesis(genesis)
const immutableHeaders=new Map()
const server=createServer((req,res)=>{void(async()=>{
  res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store')
  const reply=value=>{if(!res.destroyed)res.end(JSON.stringify(value))}
  let request
  try{
    if(req.method!=='POST'){res.writeHead(405);res.end();return}
    let raw='',size=0
    for await(const chunk of req){size+=chunk.length;if(size>2_000_000)throw new Error('RPC request too large.');raw+=chunk}
    request=JSON.parse(raw)
    if(Array.isArray(request)||request.jsonrpc!=='2.0'||typeof request.method!=='string'||!(/^(get_|estimate_|dry_run_)/.test(request.method)||['send_transaction','tx_pool_info'].includes(request.method)))throw new Error('Unsupported testnet RPC method.')
    // FNN loads genesis dependencies during channel funding. This 2.3 MB
    // immutable block can take longer to download than its 10-second timeout.
    // Only the pinned testnet block and the full JSON response form are cached.
    if(genesis&&request.params?.length===1&&((request.method==='get_block_by_number'&&request.params[0]==='0x0')||(request.method==='get_block'&&request.params[0]===genesisHash))){reply({jsonrpc:'2.0',id:request.id,result:genesis});return}
    const cacheKey=request.method==='get_header'?JSON.stringify(request.params):undefined
    const cached=cacheKey?immutableHeaders.get(cacheKey):undefined
    if(cached){reply({...cached,id:request.id});return}
    try{
      // FNN has a fixed ten-second CKB RPC timeout. Query the redundant public
      // read transports together, validating each reply within that deadline.
      // Writes use one upstream only: a competing duplicate rejection must
      // never win a race against the original transaction's successful reply.
      const sources=request.method==='send_transaction'?[endpoints[0]]:endpoints
      const body=await Promise.any(sources.map(async endpoint=>{
        const body=await send(endpoint,raw)
        if(body.jsonrpc!=='2.0'||body.id!==request.id||(!('result'in body)&&!body.error))throw new Error('Invalid upstream response.')
        return body
      }))
      if(cacheKey&&body.result){if(immutableHeaders.size>=2048)immutableHeaders.delete(immutableHeaders.keys().next().value);immutableHeaders.set(cacheKey,body)}
      reply(body)
    }catch(error){
      const reasons=error instanceof AggregateError?error.errors:[error]
      const height=request.method==='get_block_by_number'&&/^0x[0-9a-f]+$/i.test(request.params?.[0])?` height=${request.params[0]}`:''
      report(`CKB testnet transport deadline: ${request.method}${height}; ${reasons.map(reason=>reason instanceof Error?reason.message:'transport failed').join('; ')}`)
      reply({jsonrpc:'2.0',id:request.id,error:{code:-32000,message:'CKB testnet RPC unavailable within the native node deadline.'}})
    }
  }catch(error){reply({jsonrpc:'2.0',id:request?.id??null,error:{code:-32600,message:error instanceof Error?error.message:'Invalid request.'}})}
})()})
server.requestTimeout=60_000;server.headersTimeout=10_000
return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
const cacheFile='.tap-runtime/testnet-genesis.json'
let genesis
try{genesis=verifiedTestnetGenesis(JSON.parse(await readFile(cacheFile,'utf8')))}catch{
  // Warm before serving native funding requests; the longer download deadline
  // is used here only, not for mutable RPC reads or transaction submission.
  const raw=JSON.stringify({jsonrpc:'2.0',id:0,method:'get_block_by_number',params:['0x0']})
  while(!genesis){
    try{genesis=await Promise.any(endpoints.map(async endpoint=>verifiedTestnetGenesis((await upstream(endpoint,raw,45000)).result)))}
    catch{console.error('CKB genesis download unavailable; retrying in five seconds.');await new Promise(resolve=>setTimeout(resolve,5000))}
  }
  await mkdir('.tap-runtime',{recursive:true,mode:0o700})
  await writeFile(cacheFile,JSON.stringify(genesis)+'\n',{mode:0o600})
}
const server=createFiberCkbRpc(upstream,undefined,genesis)
server.listen(port,'127.0.0.1',()=>console.log(`Fiber CKB testnet transport: http://127.0.0.1:${port}`))
const shutdown=()=>{server.close(()=>process.exit(0));server.closeAllConnections();agent.destroy()}
process.once('SIGTERM',shutdown)
process.once('SIGINT',shutdown)
}
