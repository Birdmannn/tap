import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {AccessError,authenticate,authorize,parseRequest} from './auth.mjs'

const upstream='http://127.0.0.1:8237'
export function createGateway(loadConfig,send=fetch){
  const server=createServer((req,res)=>{void(async()=>{
    let token,request
    const reply=(status,body)=>{
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(status===401?{'WWW-Authenticate':'Bearer'}:{})})
      res.end(JSON.stringify(body))
    }
    try{
      if(req.url!=='/'||req.method!=='POST')throw new AccessError(405,'Use POST to the configured RPC URL.')
      if(req.headers.origin)throw new AccessError(403,'Use this credential from your project backend.')
      const config=await loadConfig()
      token=authenticate(req.headers.authorization,config)
      if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new AccessError(415,'Use Content-Type: application/json.')
      let size=0;const received=[]
      for await(const chunk of req){
        size+=chunk.length
        if(size>65536)throw new AccessError(413,'RPC request is too large.')
        received.push(chunk)
      }
      const raw=Buffer.concat(received).toString('utf8')
      request=parseRequest(raw)
      authorize(token,request.method,config.nodePublicKey)
      // No automatic retries: an interrupted send may already have succeeded.
      const response=await send(upstream,{method:'POST',headers:{'Content-Type':'application/json'},body:raw,redirect:'error',signal:AbortSignal.timeout(25000)})
      if(!response.ok)throw new AccessError(502,'The node did not respond successfully. Check payment status before retrying a send.')
      let length=0;const chunks=[]
      for await(const chunk of response.body){
        length+=chunk.length
        if(length>2_000_000)throw new AccessError(502,'Node response is too large. Use pagination.')
        chunks.push(Buffer.from(chunk))
      }
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if(body.jsonrpc!=='2.0'||body.id!==request.id||(!Object.hasOwn(body,'result')&&!body.error))throw new AccessError(502,'The node returned an invalid response.')
      reply(200,body)
    }catch(error){
      const status=error instanceof AccessError?error.status:502
      reply(status,{jsonrpc:'2.0',id:request?.id??null,error:{code:status===401||status===403?-32999:status===400?-32600:-32000,message:error instanceof AccessError?error.message:'Node connection failed. Check payment status before retrying a send.'}})
      req.resume()
    }finally{token?.free()}
  })()})
  server.requestTimeout=30000;server.headersTimeout=10000;server.maxHeadersCount=30
  return server
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const file=process.env.TAP_SHARED_RPC_CONFIG||'/etc/tap-recipient-rpc/access.json'
  const loadConfig=async()=>JSON.parse(await readFile(file,'utf8'))
  const config=await loadConfig()
  const response=await fetch(upstream,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'node_info',params:[]}),signal:AbortSignal.timeout(10000)})
  const info=await response.json()
  if(`0x${info.result?.pubkey?.replace(/^0x/,'')}`!==config.nodePublicKey||info.result?.chain_hash!=='0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606')throw new Error('Recipient node identity or testnet network did not match.')
  const server=createGateway(loadConfig)
  server.listen(8239,'127.0.0.1',()=>console.log('Authenticated recipient-node RPC gateway: 127.0.0.1:8239'))
  const shutdown=()=>{server.close(()=>process.exit(0));server.closeIdleConnections()}
  process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown)
}
