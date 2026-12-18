// Run once as root after a verified, offline state transfer. Never generate keys.
import {readFile,writeFile,access} from 'node:fs/promises'
import {DatabaseSync} from 'node:sqlite'
const base='/var/lib/tap'
for(const name of ['tap-testnet','recipient-testnet']){
  const directory=`${base}/nodes/${name}`
  for(const file of ['.password','ckb/key','fiber/sk','fiber/store/CURRENT'])await access(`${directory}/${file}`)
  const path=`${directory}/config.yml`
  let config=await readFile(path,'utf8')
  if(!config.includes('chain: testnet'))throw new Error('Only testnet migration is supported.')
  config=config.replace(/^(\s*rpc_url:\s*).*$/m,'$1"http://127.0.0.1:8249"')
  if(/^  store_sync_writes:/m.test(config))config=config.replace(/^  store_sync_writes:.*$/m,'  store_sync_writes: true')
  else config=config.replace('fiber:\n','fiber:\n  store_sync_writes: true\n')
  if(name==='tap-testnet')config=config.replace(/  announced_addrs:[\s\S]*?\n  chain:/,'  announced_addrs:\n    - "/ip4/51.21.14.251/tcp/8228"\n  chain:')
  await writeFile(path,config,{mode:0o600})
}
const envPath=`${base}/runtime/runtime.env`
let env=await readFile(envPath,'utf8')
for(const [key,value]of Object.entries({
  TAP_CKB_RPC_URL:'http://127.0.0.1:8249',
  TAP_FIBER_RPC_URL:'http://127.0.0.1:8227',
  TAP_ORIGIN:'https://app.thetaprotocol.xyz',
  TAP_RESERVE_DEPLOYMENT_FILE:'./contracts/deployment.testnet.json',
  TAP_RECIPIENT_CONNECTIONS_FILE:'./.tap-runtime/recipient-connections.json',
})){
  const pattern=new RegExp(`^${key}=.*$`,'m')
  env=pattern.test(env)?env.replace(pattern,`${key}=${value}`):`${env}\n${key}=${value}\n`
}
if(env.includes('/Users/'))throw new Error('Migrate local-only absolute paths before starting the runtime.')
await writeFile(envPath,env,{mode:0o600})
const path=`${base}/runtime/recipient-connections.json`
const connections=JSON.parse(await readFile(path,'utf8'))
for(const connection of connections.nodes){
  if(connection.rpcUrl!=='http://127.0.0.1:8237')throw new Error('Review non-local recipient adapters before migration.')
  const peer=connection.p2pAddress?.match(/\/p2p\/([^/]+)$/)?.[1]
  if(!peer)throw new Error('Missing recipient peer identity.')
  connection.p2pAddress=`/ip4/127.0.0.1/tcp/8238/p2p/${peer}`
}
await writeFile(path,JSON.stringify(connections,null,2)+'\n',{mode:0o600})
const db=new DatabaseSync(`${base}/runtime/payments.sqlite`)
const integrity=db.prepare('PRAGMA integrity_check').get()
if(integrity.integrity_check!=='ok')throw new Error('Migrated payment ledger failed its integrity check.')
const baseline=JSON.parse(await readFile(`${base}/runtime/migration-baseline.json`,'utf8'))
for(const [table,count]of Object.entries(baseline.tables)){
  if(!/^[a-zA-Z0-9_]+$/.test(table))throw new Error('Unexpected ledger table name.')
  if(db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n!==count)throw new Error(`Migrated ledger differs: ${table}`)
}
db.close()
console.log('Existing node keys and both stores present; all ledger table counts and integrity verified.')
