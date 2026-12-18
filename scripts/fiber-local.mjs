import { createHash, randomBytes } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile, chmod, access, open } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ccc } from '@ckb-ccc/core'
import {createConnection} from 'node:net'

const version = 'v0.10.1', digest = '8562ae74db9182412f1bc5032f490a061b63aae22d9ce9038d0bfed340f518c8'
const root = resolve('.fiber/tap-testnet'), cache = resolve(`.cache/fiber/releases/${version}`), binary = `${cache}/fnn`
const exists = async path => access(path).then(() => true, () => false)
const secret = () => {
  let bytes
  do { bytes = randomBytes(32) } while (BigInt(`0x${bytes.toString('hex')}`) === 0n || BigInt(`0x${bytes.toString('hex')}`) >= 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n)
  return bytes.toString('hex')
}
async function prepare() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('This local helper pins macOS arm64; configure an external official Fiber node on other platforms.')
  await mkdir(cache, { recursive: true })
  if (!await exists(binary)) {
    const archive = `${cache}/release.tar.gz`
    if (!await exists(archive)) {
      const response = await fetch(`https://github.com/nervosnetwork/fiber/releases/download/${version}/fnn_${version}-aarch64-darwin-portable.tar.gz`, { signal: AbortSignal.timeout(120_000) })
      if (!response.ok) throw new Error(`Official Fiber download failed (${response.status}).`)
      await writeFile(archive, Buffer.from(await response.arrayBuffer()))
    }
    if (createHash('sha256').update(await readFile(archive)).digest('hex') !== digest) throw new Error('Fiber release checksum mismatch.')
    const extracted = spawnSync('tar', ['-xzf', archive, '-C', cache, 'fnn', 'config/testnet/config.yml'], { stdio: 'inherit' })
    if (extracted.status !== 0) throw new Error('Cannot extract the verified Fiber release.')
    await chmod(binary, 0o700)
  }
  await mkdir(`${root}/ckb`, { recursive: true, mode: 0o700 }); await chmod(root, 0o700)
  if (await exists(`${root}/ckb/key`) && !await exists(`${root}/.password`)) throw new Error('Existing node key has no password file. Restore its password; this helper will not replace it.')
  if (!await exists(`${root}/.password`)) await writeFile(`${root}/.password`, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
  if (!await exists(`${root}/ckb/key`)) await writeFile(`${root}/ckb/key`, secret(), { flag: 'wx', mode: 0o600 })
  if (!await exists(`${root}/config.yml`)) {
    const template=await readFile(`${cache}/config/testnet/config.yml`,'utf8')
    await writeFile(`${root}/config.yml`,template.replace('"https://testnet.ckbapp.dev/"','"https://testnet.ckb.dev/"'),{flag:'wx',mode:0o600})
  }
  await mkdir('.tap-runtime', { recursive: true, mode: 0o700 })
  if (!await exists('.tap-runtime/fee.key')) await writeFile('.tap-runtime/fee.key', `0x${secret()}`, { flag: 'wx', mode: 0o600 })
}
const action = process.argv[2] ?? 'prepare'
if(['prepare','start'].includes(action)&&await exists(resolve('.tap-runtime/migrated-to-aws.json')))throw new Error('This node was migrated to AWS. Do not start the stale local channel database; use the deployed node. See DEPLOYMENT.md.')
await prepare()
if (action === 'start') {
  if((await readFile(`${root}/config.yml`,'utf8')).includes('rpc_url: "http://127.0.0.1:8249"')){
    const listening=await new Promise(resolve=>{
      const socket=createConnection({host:'127.0.0.1',port:8249})
      socket.setTimeout(500)
      socket.once('connect',()=>{socket.destroy();resolve(true)})
      socket.once('error',()=>resolve(false));socket.once('timeout',()=>{socket.destroy();resolve(false)})
    })
    if(!listening){
      const transportLog=await open('.tap-runtime/ckb-rpc.log','a',0o600)
      const transport=spawn(process.execPath,['scripts/fiber-ckb-rpc.mjs'],{detached:true,stdio:['ignore',transportLog.fd,transportLog.fd],env:process.env})
      transport.unref();await writeFile('.tap-runtime/ckb-rpc.pid',String(transport.pid),{mode:0o600});await transportLog.close()
      await new Promise(resolve=>setTimeout(resolve,200))
    }
  }
  let already = false
  try { const r = await fetch('http://127.0.0.1:8227', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}', signal: AbortSignal.timeout(1000) }); already = r.ok } catch {}
  if (already) throw new Error('A node already uses localhost:8227. Inspect it before starting another.')
  const log = await open(`${root}/node.log`, 'a', 0o600)
  const child = spawn(binary, ['-d', root, '-c', `${root}/config.yml`, '--rpc-listening-addr', '127.0.0.1:8227', '--fiber-listening-addr', '/ip4/127.0.0.1/tcp/8228', '--fiber-announce-listening-addr', 'false'], {
    detached: true, stdio: ['ignore', log.fd, log.fd], env: { ...process.env, FIBER_SECRET_KEY_PASSWORD: (await readFile(`${root}/.password`, 'utf8')).trim(), CKB_RPC_URL: process.env.TAP_CKB_RPC_URL || 'https://testnet.ckb.dev/' },
  })
  child.unref(); await writeFile(`${root}/node.pid`, String(child.pid), { mode: 0o600 }); await log.close()
  console.log(`Started ${version} testnet node (pid ${child.pid}); log: .fiber/tap-testnet/node.log`)
} else if (action === 'status') {
  const response = await fetch('http://127.0.0.1:8227', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}', signal: AbortSignal.timeout(5000) })
  const { result: info } = await response.json(), lock = info.default_funding_lock_script
  const client = new ccc.ClientPublicTestnet(), fee = new ccc.SignerCkbPrivateKey(client, (await readFile('.tap-runtime/fee.key', 'utf8')).trim())
  const publicInfo = { version: info.version, network: 'testnet', fundingAddress: ccc.Address.fromScript(ccc.Script.from({ codeHash: lock.code_hash, hashType: lock.hash_type, args: lock.args }), client).toString(), feeAddress: await fee.getInternalAddress(), channels: info.channel_count, rpc: 'http://127.0.0.1:8227' }
  await writeFile('.tap-runtime/public-node.json', JSON.stringify(publicInfo, null, 2) + '\n', { mode: 0o600 })
  console.log(JSON.stringify(publicInfo, null, 2))
} else if (action !== 'prepare') throw new Error('Use prepare, start, or status.')
else console.log(`Prepared verified ${version} binary and isolated unfunded testnet node. Keys/password stay in ignored local files.`)
