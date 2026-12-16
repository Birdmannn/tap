import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createCipheriv,scrypt} from 'node:crypto'
import {readOperatorKey} from './operatorKeys.ts'

test('operator keys accept private local plaintext and native authenticated encryption without exporting decrypted files',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'tap-capital-key-')),key=join(dir,'key'),password=join(dir,'password'),plain=Buffer.alloc(32,1),salt=Buffer.alloc(16,2),nonce=Buffer.alloc(12,3)
  try{
    await writeFile(key,plain.toString('hex'),{mode:0o600});assert.equal(await readOperatorKey(key),`0x${plain.toString('hex')}`)
    await chmod(key,0o644);await assert.rejects(readOperatorKey(key),/private permissions/);await chmod(key,0o600)
    const derived=await new Promise<Buffer>((resolve,reject)=>scrypt('local-test-only',salt,32,{N:131072,r:8,p:1,maxmem:256*1024*1024},(error,key)=>error?reject(error):resolve(key)))
    const cipher=createCipheriv('aes-256-gcm',derived,nonce),encrypted=Buffer.concat([Buffer.from([0]),salt,nonce,cipher.update(plain),cipher.final(),cipher.getAuthTag()]);derived.fill(0)
    await writeFile(key,encrypted,{mode:0o600});await writeFile(password,'local-test-only\n',{mode:0o600})
    assert.equal(await readOperatorKey(key,password),`0x${plain.toString('hex')}`)
    await writeFile(password,'wrong-password',{mode:0o600});await assert.rejects(readOperatorKey(key,password),/Unable to unlock/)
    encrypted[0]=1;await writeFile(key,encrypted,{mode:0o600});await assert.rejects(readOperatorKey(key,password),/Configure the native/)
  }finally{plain.fill(0);await rm(dir,{recursive:true,force:true})}
})
