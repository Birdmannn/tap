import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
const baseline=JSON.parse(await readFile('/var/lib/tap/runtime/migration-baseline.json','utf8'))
const connections=JSON.parse(await readFile('/var/lib/tap/runtime/recipient-connections.json','utf8'))
async function rpc(port,method,parameters){
  const response=await fetch(`http://127.0.0.1:${port}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params:parameters?[parameters]:[]}),signal:AbortSignal.timeout(5000)})
  const body=await response.json()
  if(body.error)throw new Error(`${method}: ${body.error.message}`)
  return body.result
}
const reports=[]
for(const [name,port]of [['tap-testnet',8227],['recipient-testnet',8237]]){
  let info
  for(let attempt=0;attempt<40;attempt++){
    try{info=await rpc(port,'node_info');break}catch(error){if(attempt===39)throw error;await new Promise(resolve=>setTimeout(resolve,1000))}
  }
  const expected=baseline.nodes[name]
  assert.equal(info.pubkey,expected.publicKey,'Node public key changed during migration.')
  for(const field of ['code_hash','hash_type','args'])assert.equal(info.default_funding_lock_script[field],expected.fundingLock[field],'Funding identity changed.')
  const {channels}=await rpc(port,'list_channels',{})
  assert.equal(channels.length,expected.channels.length,'Channel count changed during migration.')
  for(const channel of expected.channels){
    const restored=channels.find(item=>item.channel_id===channel.channel_id)
    assert.ok(restored,'Existing channel missing after migration.')
    for(const field of ['local_balance','remote_balance','latest_commitment_transaction_hash'])assert.equal(restored[field],channel[field],`Existing channel ${field} changed before payouts resumed.`)
    assert.equal(restored.state.state_name,'ChannelReady','Existing channel is not ready.')
    assert.equal(restored.pending_tlcs.length,0,'Unexpected payment in flight before migration validation.')
  }
  reports.push({name,publicKey:info.pubkey,channels:channels.length,balancesAndCommitmentsPreserved:true})
}
const recipient=baseline.nodes['recipient-testnet'].publicKey
let connected=false
for(let attempt=0;attempt<30;attempt++){
  const {peers}=await rpc(8227,'list_peers')
  if(peers.some(peer=>peer.pubkey.replace(/^0x/,'')===recipient.replace(/^0x/,''))){connected=true;break}
  if(attempt===0)await rpc(8227,'connect_peer',{address:connections.nodes[0].p2pAddress})
  await new Promise(resolve=>setTimeout(resolve,1000))
}
assert.ok(connected,'Operator and recipient peer connection did not recover.')
console.log(JSON.stringify({network:'testnet',nodes:reports,recipientPeerConnected:true},null,2))
