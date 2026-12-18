import {randomBytes} from 'node:crypto'
import {spawn,spawnSync} from 'node:child_process'
import {access,chmod,mkdir,open,readFile,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:net'
import {ccc} from '@ckb-ccc/core'

const project=resolve(fileURLToPath(new URL('..',import.meta.url)))
const root=resolve(project,'.fiber/recipient-testnet'),binary=resolve(project,'.cache/fiber/releases/v0.10.1/fnn')
const detailsPath=resolve(project,'.tap-runtime/recipient-node.json'),rpc='http://127.0.0.1:8237'
const ckbRpc=process.env.TAP_RECIPIENT_CKB_RPC_URL||'http://127.0.0.1:8249'
const exists=path=>access(path).then(()=>true,()=>false)
const key=()=>{
  let value
  do{value=randomBytes(32)}while(BigInt(`0x${value.toString('hex')}`)===0n||BigInt(`0x${value.toString('hex')}`)>=0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n)
  return value.toString('hex')
}
async function call(url,method,params){
  const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:params?[params]:[]}),signal:AbortSignal.timeout(10000)})
  const result=await response.json()
  if(!response.ok||result.error||!result.result)throw new Error(`${method} failed (${result.error?.code??response.status}).`)
  return result.result
}
async function prepare(){
  if(!await exists(binary)){
    const result=spawnSync(process.execPath,['scripts/fiber-local.mjs','prepare'],{cwd:project,stdio:'inherit'})
    if(result.status!==0)throw new Error('Prepare the pinned official Fiber binary first.')
  }
  await mkdir(root,{recursive:true,mode:0o700});await chmod(root,0o700)
  await mkdir(`${root}/ckb`,{recursive:true,mode:0o700})
  if(await exists(`${root}/fiber/store`) && (!await exists(`${root}/ckb/key`) || !await exists(`${root}/fiber/sk`) || !await exists(`${root}/.password`)))throw new Error('Existing channel state has missing keys/password. Restore its backup; keys will not be regenerated.')
  if((await exists(`${root}/ckb/key`)||await exists(`${root}/fiber/sk`))&&!await exists(`${root}/.password`))throw new Error('Restore the original password before using the existing node. Keys will not be replaced.')
  if(!await exists(`${root}/.password`))await writeFile(`${root}/.password`,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})
  if(!await exists(`${root}/ckb/key`))await writeFile(`${root}/ckb/key`,key(),{flag:'wx',mode:0o600})
  if(!await exists(`${root}/config.yml`)){
    const template=await readFile(resolve(project,'.cache/fiber/releases/v0.10.1/config/testnet/config.yml'),'utf8')
    const config=template.replace('fiber:\n','fiber:\n  announced_node_name: "Tap recipient test"\n  store_sync_writes: true\n  auto_accept_channel_ckb_funding_amount: 0\n').replace('"/ip4/0.0.0.0/tcp/8228"','"/ip4/127.0.0.1/tcp/8238"').replace('announce_listening_addr: true','announce_listening_addr: false').replace('"127.0.0.1:8227"','"127.0.0.1:8237"').replace('"https://testnet.ckbapp.dev/"',JSON.stringify(ckbRpc))
    await writeFile(`${root}/config.yml`,config,{flag:'wx',mode:0o600})
  }
  const config=await readFile(`${root}/config.yml`,'utf8')
  await writeFile(`${root}/config.yml`,config.replace(/^(\s*rpc_url:\s*).*$/m,`$1${JSON.stringify(ckbRpc)}`),{mode:0o600})
}
async function available(port){
  await new Promise((resolve,reject)=>{
    const server=createServer();server.once('error',reject);server.listen(port,'127.0.0.1',()=>server.close(resolve))
  })
}
async function status(){
  const pid=Number(await readFile(`${root}/node.pid`,'utf8'))
  const processInfo=spawnSync('ps',['-p',String(pid),'-o','command='],{encoding:'utf8'})
  if(!processInfo.stdout.includes(binary)||!processInfo.stdout.includes(root))throw new Error('Recipient process identity could not be verified.')
  const info=await call(rpc,'node_info'),client=new ccc.ClientPublicTestnet({url:ckbRpc,fallbacks:[]})
  const genesis=await client.getHeaderByNumberNoCache(0)
  if(info.chain_hash!==genesis?.hash)throw new Error('Recipient is not on CKB testnet.')
  const lock=info.default_funding_lock_script
  const script=ccc.Script.from({codeHash:lock.code_hash,hashType:lock.hash_type,args:lock.args})
  const channels=await call(rpc,'list_channels',{}),peers=await call(rpc,'list_peers')
  let prior={};try{prior=JSON.parse(await readFile(detailsPath,'utf8'))}catch{}
  if(prior.nodePublicKey && prior.nodePublicKey!==`0x${info.pubkey.replace(/^0x/,'')}`)throw new Error('Recipient node identity changed; existing details will not be overwritten.')
  let tapPeers=[],tapInfo;try{tapInfo=await call('http://127.0.0.1:8227','node_info');tapPeers=(await call('http://127.0.0.1:8227','list_peers')).peers}catch{}
  const tapPeer=peers.peers.find(peer=>peer.pubkey.replace(/^0x/,'')===tapInfo?.pubkey.replace(/^0x/,''))
  let testPayment=null;try{testPayment=JSON.parse(await readFile(resolve(project,'.tap-runtime/recipient-payment-test.json'),'utf8'))}catch{}
  if(testPayment?.recipientNodePublicKey!==`0x${info.pubkey.replace(/^0x/,'')}`)testPayment=null
  const ownAddress=tapPeers.find(peer=>peer.pubkey.replace(/^0x/,'')===info.pubkey.replace(/^0x/,''))?.address
  let capacity=0n
  for await(const cell of client.findCellsOnChain({script,scriptType:'lock',scriptSearchMode:'exact',withData:true}))if(!cell.cellOutput.type && cell.outputData==='0x')capacity+=cell.cellOutput.capacity
  const data={...prior,schema:'tap.recipient-node.v1',updatedAt:new Date().toISOString(),name:'Tap recipient test',processId:pid,workingDirectory:project,network:'testnet',version:info.version,nodePublicKey:`0x${info.pubkey.replace(/^0x/,'')}`,fundingAddress:ccc.Address.fromScript(script,client).toString(),privateKeyMaterialIncluded:false,treasuryRecipient:{mode:'node',publicKey:`0x${info.pubkey.replace(/^0x/,'')}`},fundingBalanceCkb:ccc.fixedPointToString(capacity),peerId:ownAddress?.split('/p2p/')[1]??prior.peerId??null,p2pAddress:ownAddress??prior.p2pAddress??null,rpcUrl:rpc,p2pListenAddress:'/ip4/127.0.0.1/tcp/8238',validation:{testnetGenesisVerified:true,directKeysendVerified:testPayment?.verified===true,testPayment},tapPeer:tapPeer?{nodePublicKey:`0x${tapPeer.pubkey}`,peerId:tapPeer.address.split('/p2p/')[1],p2pAddress:`/ip4/127.0.0.1/tcp/8228/p2p/${tapPeer.address.split('/p2p/')[1]}`}:(prior.tapPeer??null),ckbRpcUrl:ckbRpc,tapRpcUrl:'http://127.0.0.1:8227',paths:{directory:root,config:`${root}/config.yml`,passwordFile:`${root}/.password`,ckbKeyFile:`${root}/ckb/key`,fiberKeyFile:`${root}/fiber/sk`,backups:`${root}/fiber/backups`,database:`${root}/fiber/store`,log:`${root}/node.log`,pid:`${root}/node.pid`},commands:{start:'node scripts/fiber-recipient.mjs start',status:'node scripts/fiber-recipient.mjs status',stop:'node scripts/fiber-recipient.mjs stop'},backup:'Back up the entire node directory, password and current channel database together. Key files alone do not recover channel state.',nodeInfo:info,channels:channels.channels,channelSummaries:channels.channels.map(channel=>({channelId:channel.channel_id,state:channel.state.state_name,remoteNodePublicKey:`0x${channel.pubkey.replace(/^0x/,'')}`,localBalanceCkb:ccc.fixedPointToString(BigInt(channel.local_balance)),remoteBalanceCkb:ccc.fixedPointToString(BigInt(channel.remote_balance)),isPublic:channel.is_public})),peers:peers.peers}
  await mkdir(resolve(project,'.tap-runtime'),{recursive:true,mode:0o700})
  await writeFile(detailsPath,JSON.stringify(data,null,2)+'\n',{mode:0o600});await chmod(detailsPath,0o600)
  console.log(JSON.stringify({detailsFile:detailsPath,nodePublicKey:data.nodePublicKey,fundingAddress:data.fundingAddress,channels:data.channels.length,peers:data.peers.length},null,2))
}
const action=process.argv[2]??'status'
if(!['prepare','start','status','stop'].includes(action))throw new Error('Use prepare, start, status, or stop.')
if(['prepare','start'].includes(action)&&await exists(resolve(project,'.tap-runtime/migrated-to-aws.json')))throw new Error('This recipient node was migrated to AWS. Do not start the stale local channel database; use the deployed node. See DEPLOYMENT.md.')
if(action==='prepare'){await prepare();console.log(`Prepared recipient node in ${root}.`)}
else if(action==='start'){
  await prepare()
  if(ckbRpc==='http://127.0.0.1:8249'){
    // Share Tap's transport so acceptance uses the same cached genesis and
    // redundant read RPCs. Existing node keys and channel databases stay put.
    let listening=false
    try{await available(8249)}catch{listening=true}
    if(!listening){
      await mkdir(resolve(project,'.tap-runtime'),{recursive:true,mode:0o700})
      const log=await open(resolve(project,'.tap-runtime/ckb-rpc.log'),'a',0o600)
      const transport=spawn(process.execPath,['scripts/fiber-ckb-rpc.mjs'],{cwd:project,detached:true,stdio:['ignore',log.fd,log.fd],env:process.env})
      transport.unref();await log.close();await writeFile(resolve(project,'.tap-runtime/ckb-rpc.pid'),String(transport.pid),{mode:0o600})
      for(let attempt=0;attempt<50;attempt++){
        try{await fetch(ckbRpc,{method:'GET',signal:AbortSignal.timeout(1000)});break}catch{if(attempt===49)throw new Error('Start the local CKB RPC transport before the recipient node.');await new Promise(resolve=>setTimeout(resolve,1000))}
      }
    }
  }
  let running;try{running=await call(rpc,'node_info')}catch{}
  if(running){console.log('Recipient RPC is already running; refreshing its details.');await status()}
  else{
    await available(8237);await available(8238)
    const log=await open(`${root}/node.log`,'a',0o600)
    const child=spawn(binary,['-d',root,'-c',`${root}/config.yml`,'--rpc-listening-addr','127.0.0.1:8237','--fiber-listening-addr','/ip4/127.0.0.1/tcp/8238','--fiber-announce-listening-addr','false'],{cwd:project,detached:true,stdio:['ignore',log.fd,log.fd],env:{...process.env,FIBER_SECRET_KEY_PASSWORD:(await readFile(`${root}/.password`,'utf8')).trim(),CKB_RPC_URL:ckbRpc}})
    child.unref();await writeFile(`${root}/node.pid`,String(child.pid),{mode:0o600});await log.close()
    for(let attempt=0;attempt<30;attempt++){
      await new Promise(resolve=>setTimeout(resolve,1000))
      try{await call(rpc,'node_info');await status();break}catch(error){if(attempt===29)throw error}
    }
  }
}else if(action==='stop'){
  const pid=Number(await readFile(`${root}/node.pid`,'utf8'))
  const check=spawnSync('ps',['-p',String(pid),'-o','command='],{encoding:'utf8'})
  if(!check.stdout.includes(binary)||!check.stdout.includes(root))throw new Error('PID no longer belongs to this recipient node; stop refused.')
  process.kill(pid,'SIGTERM');console.log(`Stopped recipient node ${pid}.`)
}else await status()
