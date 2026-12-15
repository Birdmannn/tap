import {readFile} from 'node:fs/promises'
import type {RecipientConnection} from './treasurySetup.ts'

// This is an operator-controlled file. Browser-supplied RPC URLs/tokens are never used.
export async function recipientConnections(file=process.env.TAP_RECIPIENT_CONNECTIONS_FILE):Promise<RecipientConnection[]>{
  if(!file)return []
  const data=JSON.parse(await readFile(file,'utf8')) as {nodes:(RecipientConnection&{tokenFile?:string;walletTokenFile?:string})[]}
  if(!Array.isArray(data.nodes)||data.nodes.length>100)throw new Error('Configure at most 100 approved recipient connections.')
  return Promise.all(data.nodes.map(async entry=>{
    if(typeof entry.publicKey!=='string'||typeof entry.rpcUrl!=='string')throw new Error('A recipient connection needs its public key and approved RPC URL.')
    return {...entry,...(entry.tokenFile?{token:(await readFile(entry.tokenFile,'utf8')).trim()}:{}),...(entry.walletTokenFile?{walletToken:(await readFile(entry.walletTokenFile,'utf8')).trim()}:{})}
  }))
}
