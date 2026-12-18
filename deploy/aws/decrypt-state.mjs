// Decrypt to a private temporary file only after authenticating the whole payload.
// SSM receives paths and public keys, never wallet keys or the plaintext archive.
import {readFile,writeFile,rename,unlink,chmod} from 'node:fs/promises'
import {constants,privateDecrypt,createDecipheriv} from 'node:crypto'
const [envelopePath,privatePath,destination]=process.argv.slice(2)
if(!envelopePath||!privatePath||!destination)throw new Error('Expected envelope, host private key and output paths.')
const data=JSON.parse(await readFile(envelopePath,'utf8'))
if(data.version!==1)throw new Error('Unknown state envelope version.')
const key=privateDecrypt({key:await readFile(privatePath,'utf8'),padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(data.key,'base64'))
const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(data.iv,'base64'))
decipher.setAuthTag(Buffer.from(data.tag,'base64'))
const plaintext=Buffer.concat([decipher.update(Buffer.from(data.ciphertext,'base64')),decipher.final()])
const temporary=`${destination}.partial`
try{
  await writeFile(temporary,plaintext,{flag:'wx',mode:0o600})
  await rename(temporary,destination)
  await chmod(destination,0o600)
}catch(error){await unlink(temporary).catch(()=>{});throw error}
finally{key.fill(0);plaintext.fill(0)}
console.log('State envelope authentication passed; private archive written.')
