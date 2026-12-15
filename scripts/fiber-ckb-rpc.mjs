// Loopback-only testnet transport for native FNN. Retry transient upstream
// gateway failures without modifying transaction bytes or invoking node keys.
import {createServer} from 'node:http'
import {request as requestHttps,Agent} from 'node:https'
import {pathToFileURL} from 'node:url'
const endpoints=['https://testnet.ckb.dev/','https://testnet.ckbapp.dev/']
const port=8249
const agent=new Agent({keepAlive:true,maxSockets:64})
function upstream(endpoint,raw){
  return new Promise((resolve,reject)=>{
    // Prefer IPv4 explicitly: the local network intermittently stalls native
    // TLS/undici address selection even while the public RPC is responsive.
    const request=requestHttps(endpoint,{method:'POST',family:4,agent,headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(raw)}},response=>{
      let text='',size=0
      response.on('data',chunk=>{size+=chunk.length;if(size>64_000_000){request.destroy(new Error('Upstream response too large.'));return}text+=chunk})
      response.once('error',reject)
      response.once('end',()=>{if(response.statusCode!==200){reject(new Error('Upstream unavailable.'));return}try{resolve(JSON.parse(text))}catch(error){reject(error)}})
    })
    const timeout=setTimeout(()=>request.destroy(new Error('Upstream timed out.')),7500)
    request.once('error',reject);request.once('close',()=>clearTimeout(timeout));request.end(raw)
  })
}
export function createFiberCkbRpc(send=upstream,report=message=>console.error(message)){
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
    }catch{report(`CKB testnet transport deadline: ${request.method}`);reply({jsonrpc:'2.0',id:request.id,error:{code:-32000,message:'CKB testnet RPC unavailable within the native node deadline.'}})}
  }catch(error){reply({jsonrpc:'2.0',id:request?.id??null,error:{code:-32600,message:error instanceof Error?error.message:'Invalid request.'}})}
})()})
server.requestTimeout=60_000;server.headersTimeout=10_000
return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
const server=createFiberCkbRpc()
server.listen(port,'127.0.0.1',()=>console.log(`Fiber CKB testnet transport: http://127.0.0.1:${port}`))
const shutdown=()=>{server.close(()=>process.exit(0));server.closeAllConnections();agent.destroy()}
process.once('SIGTERM',shutdown)
process.once('SIGINT',shutdown)
}
