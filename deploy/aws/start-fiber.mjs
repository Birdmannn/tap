import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'

const name=process.argv[2]
if(!['tap-testnet','recipient-testnet'].includes(name))throw new Error('Unknown managed Fiber node.')
const directory=`/var/lib/tap/nodes/${name}`
const password=(await readFile(`${directory}/.password`,'utf8')).trim()
if(!password)throw new Error('Missing Fiber password; existing keys must not be replaced.')
const recipient=name==='recipient-testnet'
const child=spawn('/opt/tap/bin/fnn',[
  '-d',directory,'-c',`${directory}/config.yml`,
  '--rpc-listening-addr',`127.0.0.1:${recipient?8237:8227}`,
  '--fiber-listening-addr',`/ip4/${recipient?'127.0.0.1':'0.0.0.0'}/tcp/${recipient?8238:8228}`,
  '--fiber-announce-listening-addr',String(!recipient),
],{stdio:'inherit',env:{...process.env,FIBER_SECRET_KEY_PASSWORD:password}})
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal))
child.once('error',error=>{console.error(error.message);process.exitCode=1})
child.once('exit',(code,signal)=>{process.exitCode=code??(signal?1:0)})
