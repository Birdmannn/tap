import {readFile} from 'node:fs/promises'

const path=process.argv[2]
if(!path)throw new Error('Usage: node example-client.mjs /private/friend-node-access.json')
const connection=JSON.parse(await readFile(path,'utf8'))
if(Date.parse(connection.expiresAt)<=Date.now())throw new Error('Ask the node owner to renew this connection credential.')
const response=await fetch(connection.rpcUrl,{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
  headers:{'Content-Type':'application/json',Authorization:`Bearer ${connection.authentication.token}`},
  body:JSON.stringify(connection.exampleRequest),
})
const data=await response.json()
if(!response.ok||data.error)throw new Error(data.error?.message??`RPC returned HTTP ${response.status}`)
console.log(JSON.stringify({network:connection.network,publicKey:data.result.pubkey,channels:data.result.channel_count},null,2))
