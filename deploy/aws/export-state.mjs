// Run locally only after both nodes, API and worker are fully stopped.
// This exports existing state; it never creates wallet/node keys.
import {readFile,writeFile,mkdir,cp,copyFile,chmod} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {resolve,join} from 'node:path'
import {DatabaseSync,backup} from 'node:sqlite'
import {constants,randomBytes,createCipheriv,publicEncrypt,createHash} from 'node:crypto'

const project=resolve('.')
const [publicKeyFile,baselineFile]=process.argv.slice(2)
if(!publicKeyFile||!baselineFile)throw new Error('Expected destination public key and channel baseline paths.')
const processes=spawnSync('ps',['-axo','command='],{encoding:'utf8'})
if(processes.status!==0)throw new Error('Cannot verify that local services are stopped.')
for(const line of processes.stdout.split('\n')){
  const executable=line.trim().split(/\s+/)[0]
  const node=executable==='node'||executable.endsWith('/node')
  const fiber=executable.endsWith('/fnn')&&line.includes(`${project}/.fiber/`)
  if(fiber||(node&&(line.includes('runtime/depositApi.ts')||line.includes('runtime/cli.ts watch'))))throw new Error('Stop local nodes, API and worker before exporting state.')
}
process.umask(0o077)
const destination=resolve('.tap-runtime/aws-migration-state')
await mkdir(destination,{mode:0o700}) // Do not silently overwrite an earlier snapshot.
await mkdir(join(destination,'nodes'),{mode:0o700})
await mkdir(join(destination,'runtime'),{mode:0o700})
for(const name of ['tap-testnet','recipient-testnet']){
  // Original, frozen directories retain their history locally. Transfer current
  // channel stores and keys; old automatic backups are not active channel state.
  await cp(resolve('.fiber',name),join(destination,'nodes',name),{recursive:true,filter:path=>!path.endsWith('/node.log')&&!path.endsWith('/node.pid')&&!path.endsWith('/fiber/backups')})
}
for(const name of ['fee.key','withdrawal.key','wallet-intake.key','recipient-connections.json','testnet-genesis.json','public-node.json','recipient-node.json']){
  await copyFile(resolve('.tap-runtime',name),join(destination,'runtime',name))
  await chmod(join(destination,'runtime',name),0o600)
}
await copyFile('.env.runtime.local',join(destination,'runtime/runtime.env'))
const baseline=JSON.parse(await readFile(baselineFile,'utf8'))
const db=new DatabaseSync('.tap-runtime/payments.sqlite')
if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw new Error('Source ledger integrity check failed.')
baseline.tables={}
for(const row of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()){
  if(!/^[a-zA-Z0-9_]+$/.test(row.name))throw new Error('Unexpected ledger table name.')
  baseline.tables[row.name]=db.prepare(`SELECT COUNT(*) AS n FROM "${row.name}"`).get().n
}
await backup(db,join(destination,'runtime/payments.sqlite'));db.close()
await writeFile(join(destination,'runtime/migration-baseline.json'),JSON.stringify(baseline,null,2)+'\n',{mode:0o600})
const archive=resolve('.tap-runtime/aws-migration-state.tar.gz')
const packed=spawnSync('tar',['-czf',archive,'-C',destination,'.'],{stdio:'pipe'})
if(packed.status!==0)throw new Error('Could not package the stopped migration snapshot.')
const plaintext=await readFile(archive),key=randomBytes(32),iv=randomBytes(12)
try{
  const cipher=createCipheriv('aes-256-gcm',key,iv)
  const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()])
  const envelope={version:1,key:publicEncrypt({key:await readFile(publicKeyFile,'utf8'),padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},key).toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')}
  const file=resolve('.tap-runtime/aws-state.envelope.json')
  await writeFile(file,JSON.stringify(envelope),{flag:'wx',mode:0o600})
  console.log(JSON.stringify({envelope:file,plaintextBytes:plaintext.length,plaintextSha256:createHash('sha256').update(plaintext).digest('hex'),ledgerTables:Object.keys(baseline.tables).length}))
}finally{key.fill(0);plaintext.fill(0)}
