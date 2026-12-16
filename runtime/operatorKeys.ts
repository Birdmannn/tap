import {createDecipheriv,scrypt} from 'node:crypto'
import {readFile,stat} from 'node:fs/promises'
import {ccc} from '@ckb-ccc/core'
import type {TreasurySetup} from './treasurySetup.ts'
import {OperatorCapital} from './operatorCapital.ts'
import {capitalPolicy} from './capitalPolicy.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'

// FNN v0.10.1 utils/encrypt_decrypt_file.rs: version 0, 16-byte salt,
// 12-byte nonce, AES-256-GCM ciphertext/tag; Rust scrypt recommended (17,8,1).
// Unlock only configured local operator keys. Never export plaintext to disk.
export async function readOperatorKey(file:string,passwordFile?:string){
  if((await stat(file)).mode&0o077)throw new Error('Operator key files must have private permissions.')
  const bytes=await readFile(file),text=bytes.toString('utf8').trim()
  if(/^(0x)?[0-9a-f]{64}$/i.test(text))return ccc.hexFrom(ccc.bytesFrom(text.startsWith('0x')?text:`0x${text}`))
  if(bytes.length===32)return ccc.hexFrom(bytes)
  if(bytes.length!==77||bytes[0]!==0||!passwordFile)throw new Error('Configure the native operator key and its password file.')
  if((await stat(passwordFile)).mode&0o077)throw new Error('Operator password files must have private permissions.')
  const password=(await readFile(passwordFile,'utf8')).trim(),salt=bytes.subarray(1,17),nonce=bytes.subarray(17,29)
  let derived:Buffer|undefined,plain:Buffer|undefined
  try{
    derived=await new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,32,{N:131072,r:8,p:1,maxmem:256*1024*1024},(error,key)=>error?reject(error):resolve(key)))
    const decipher=createDecipheriv('aes-256-gcm',derived,nonce);decipher.setAuthTag(bytes.subarray(bytes.length-16))
    plain=Buffer.concat([decipher.update(bytes.subarray(29,bytes.length-16)),decipher.final()])
    if(plain.length!==32)throw new Error('Invalid operator key size.')
    return ccc.hexFrom(plain)
  }catch{throw new Error('Unable to unlock the configured operator funding key.')}
  finally{derived?.fill(0);plain?.fill(0)}
}

export async function configuredCapital(setup:TreasurySetup,env:Record<string,string|undefined>=process.env){
  if(!env.TAP_CAPITAL_FUNDING_KEY_FILE||!env.TAP_WITHDRAWAL_KEY_FILE)return
  const [funding,payout]=await Promise.all([readOperatorKey(env.TAP_CAPITAL_FUNDING_KEY_FILE,env.TAP_CAPITAL_FUNDING_PASSWORD_FILE),readOperatorKey(env.TAP_WITHDRAWAL_KEY_FILE)])
  const liquidity=liquidityPolicy(env),policy={...capitalPolicy(env),fundingLow:liquidity.walletReserve,fundingTarget:liquidity.walletLow}
  return new OperatorCapital(setup,new ccc.SignerCkbPrivateKey(setup.client,funding),new ccc.SignerCkbPrivateKey(setup.client,payout),policy)
}
