import {ccc} from '@ckb-ccc/core'
import {FiberClient} from './fiber.ts'
import type {FiberChannel} from './fiber.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import type {LiquidityPolicy} from './liquidityPolicy.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'

interface Retirement {channel_id:string;job_id:string;public_key:string;funding_outpoint:string;operator_lock:string;recipient_lock:string;remote_balance:string;state:string;replacement_id:string|null}
const point=(raw:string)=>ccc.OutPoint.from({txHash:raw.slice(0,66),index:Number(BigInt(`0x${raw.slice(66).match(/../g)!.reverse().join('')}`))})
const eligible=(c:FiberChannel,maximum:bigint)=>c.state.state_name==='ChannelReady'&&c.enabled&&c.is_acceptor===false&&!c.is_one_way&&!c.funding_udt_type_script&&BigInt(c.local_balance)<=maximum&&BigInt(c.offered_tlc_balance)===0n&&c.received_tlc_balance!==undefined&&BigInt(c.received_tlc_balance)===0n&&Array.isArray(c.pending_tlcs)&&c.pending_tlcs.length===0&&/^0x[0-9a-f]{72}$/i.test(c.channel_outpoint??'')

// Only exhausted operator-opened channels may be retired. User-funded channels
// and pending TLCs are never touched. Unknown closes are observed, never resent.
export class ChannelRecycling {
  constructor(readonly setup:TreasurySetup,readonly policy:LiquidityPolicy,readonly enabled=false){}
  async reconcile(channels:FiberChannel[]):Promise<string|undefined>{
    const {ledger,client}=this.setup,db=ledger.db
    const row=db.prepare("SELECT * FROM channel_recycling WHERE state<>'done'").get() as unknown as Retirement|undefined
    if(!row)return
    if(row.state==='settled'||row.state==='replacing'){
      if(row.replacement_id){
        const replacement=db.prepare('SELECT state FROM liquidity_channel_jobs WHERE id=?').get(row.replacement_id)
        if(replacement?.state==='ready'){db.prepare("UPDATE channel_recycling SET state='done',error='' WHERE channel_id=?").run(row.channel_id);return}
        if(replacement?.state==='failed'||replacement?.state==='reconciled')db.prepare("UPDATE channel_recycling SET state='settled',replacement_id=NULL WHERE channel_id=?").run(row.channel_id)
      }
      return
    }
    const c=channels.find(c=>c.channel_id===row.channel_id&&nodePublicKey(c.pubkey)===row.public_key)
    if(!c||c.channel_outpoint!==row.funding_outpoint)return 'checking the saved channel retirement; missing native history blocks another close'
    const flags=c.state.state_flags?.split('|')??[]
    if(c.state.state_name!=='Closed'||!flags.includes('COOPERATIVE')||!/^0x[0-9a-f]{64}$/i.test(c.shutdown_transaction_hash??''))return 'waiting for the existing cooperative close; no duplicate closure will be sent'
    const hash=c.shutdown_transaction_hash! as ccc.Hex,tx=await client.getTransactionNoCache(hash)
    const header=tx?.status==='committed'&&tx.blockHash?await client.getHeaderByHash(tx.blockHash):undefined
    const tip=await client.getTipHeader()
    if(!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==tx!.blockHash)return 'waiting for six canonical confirmations on the retired channel settlement'
    const before=point(row.funding_outpoint),operator=ccc.Script.from(JSON.parse(row.operator_lock)),recipient=ccc.Script.from(JSON.parse(row.recipient_lock))
    const transaction=tx!.transaction
    if(transaction.inputs.length!==1||!transaction.inputs[0].previousOutput.eq(before)||transaction.outputs.length!==2||transaction.outputsData.some(data=>data!=='0x')||transaction.outputs.some(output=>output.type))throw new Error('Retired channel settlement does not match its funding input and plain outputs.')
    const own=transaction.outputs.filter(output=>output.lock.eq(operator)),other=transaction.outputs.filter(output=>output.lock.eq(recipient))
    // Both reserves are returned by native cooperative settlement. The operator
    // pays the fee; none of the recipient's recorded channel balance may vanish.
    if(own.length!==1||other.length!==1||other[0].capacity<BigInt(row.remote_balance))throw new Error('Retired channel settlement did not preserve the recipient payout.')
    db.exec('BEGIN IMMEDIATE')
    try{
      db.prepare("UPDATE channel_recycling SET state='settled',shutdown_hash=?,confirmed_at=?,error='' WHERE channel_id=? AND state IN ('submitting','pending','unknown')").run(hash,Date.now(),row.channel_id)
      db.prepare("UPDATE liquidity_channel_jobs SET state='recycled' WHERE id=? AND channel_id=? AND state='closed'").run(row.job_id,row.channel_id)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    return
  }
  async start(publicKey:string,channels:FiberChannel[],wallet:bigint):Promise<string>{
    if(!this.enabled)return 'channel capacity reached; automatic closure is disabled to keep user balances in fiber'
    const {ledger,fiber,client}=this.setup,db=ledger.db
    if(db.prepare("SELECT 1 FROM channel_recycling WHERE state<>'done'").get())return 'waiting for the saved channel replacement'
    if(wallet<this.policy.channelFunding+this.policy.walletReserve+this.policy.walletFeeBuffer)return 'confirmed operator capital is required before retiring a channel'
    const profile=this.setup.connections.find(c=>c.publicKey===publicKey&&c.allowWalletOperations&&c.acceptTapChannels)
    if(!profile)return 'channel limit reached; retirement requires an approved recipient wallet connection'
    const maximum=this.policy.channelFunding/20n<ccc.fixedPointFrom('50')?this.policy.channelFunding/20n:ccc.fixedPointFrom('50')
    const channel=channels.filter(c=>nodePublicKey(c.pubkey)===publicKey&&eligible(c,maximum)&&db.prepare("SELECT 1 FROM liquidity_channel_jobs WHERE channel_id=? AND state='ready'").get(c.channel_id)).sort((a,b)=>BigInt(a.local_balance)<BigInt(b.local_balance)?-1:1)[0]
    if(!channel)return 'channel limit reached; no exhausted operator channel is safe to retire'
    const node=new FiberClient(profile.walletRpcUrl??profile.rpcUrl,profile.walletToken??profile.token)
    const [remoteInfo,tapInfo,genesis]=await Promise.all([node.call<{pubkey:string;chain_hash:string}>('node_info'),fiber.call<{pubkey:string;chain_hash:string}>('node_info'),client.getHeaderByNumberNoCache(0)])
    if(nodePublicKey(remoteInfo.pubkey)!==publicKey||!genesis||remoteInfo.chain_hash!==genesis.hash||tapInfo.chain_hash!==genesis.hash||client.addressPrefix!=='ckt')throw new Error('Channel retirement identity or testnet mismatch.')
    const [remote,local]=await Promise.all([node.call<{channels:FiberChannel[]}>('list_channels',{}),fiber.call<{channels:FiberChannel[]}>('list_channels',{})])
    const fresh=local.channels.find(c=>c.channel_id===channel.channel_id),peer=remote.channels.find(c=>c.channel_id===channel.channel_id)
    if(!fresh||!eligible(fresh,maximum)||fresh.channel_outpoint!==channel.channel_outpoint||!peer||peer.state.state_name!=='ChannelReady'||!peer.enabled||peer.is_acceptor!==true||peer.channel_outpoint!==fresh.channel_outpoint||nodePublicKey(peer.pubkey)!==nodePublicKey(tapInfo.pubkey)||peer.remote_balance===undefined||BigInt(peer.remote_balance)!==BigInt(fresh.local_balance)||peer.pending_tlcs?.length!==0||peer.received_tlc_balance===undefined||BigInt(peer.received_tlc_balance)!==0n||BigInt(peer.offered_tlc_balance)!==0n||fresh.remote_balance===undefined||BigInt(fresh.remote_balance)!==BigInt(peer.local_balance))return 'channel state changed; waiting before cooperative replacement'
    const [operatorLock,recipientLock]=await Promise.all([fiber.fundingLock(),node.fundingLock()])
    if(operatorLock.eq(recipientLock))throw new Error('Channel retirement requires distinct funding wallets.')
    const job=db.prepare("SELECT id FROM liquidity_channel_jobs WHERE channel_id=? AND public_key=? AND state='ready'").get(fresh.channel_id,publicKey)
    if(!job)return 'channel retirement requires its recorded operator funding job'
    let acquired=false
    db.exec('BEGIN IMMEDIATE')
    try{
      const busy=db.prepare("SELECT 1 FROM channel_recycling WHERE state<>'done' UNION ALL SELECT 1 FROM liquidity_channel_jobs WHERE state IN ('opening','pending','unknown') UNION ALL SELECT 1 FROM recipient_channels WHERE state IN ('opening','channel-pending','unknown') UNION ALL SELECT 1 FROM node_funding_jobs WHERE state IN ('opening','pending','unknown') UNION ALL SELECT 1 FROM rebalance_jobs WHERE state IN ('submitting','pending','unknown') UNION ALL SELECT 1 FROM salary_deliveries WHERE status IN ('reserved','submitting','pending','unknown') UNION ALL SELECT 1 FROM wallet_transfers WHERE status NOT IN ('succeeded','failed') LIMIT 1").get()
      const recent=db.prepare('SELECT created_at FROM channel_recycling WHERE public_key=? AND created_at>=? ORDER BY created_at DESC').all(publicKey,Date.now()-86400_000)
      if(!busy&&recent.length<24&&(!recent[0]||Date.now()-Number(recent[0].created_at)>=300_000)){
        db.prepare("INSERT INTO channel_recycling(channel_id,job_id,public_key,funding_outpoint,operator_lock,recipient_lock,remote_balance,state,created_at) VALUES(?,?,?,?,?,?,?,'submitting',?)").run(fresh.channel_id,job.id,publicKey,fresh.channel_outpoint!,JSON.stringify(operatorLock),JSON.stringify(recipientLock),String(BigInt(fresh.remote_balance!)),Date.now());acquired=true
      }
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
    if(!acquired)return 'channel recycling is busy or its cooldown/attempt limit is active'
    try{
      // Native defaults retain the negotiated recipient shutdown script. Never
      // force close or redirect the recipient's funds through an operator key.
      await fiber.call('shutdown_channel',{channel_id:fresh.channel_id,force:false,fee_rate:'0x3e8'})
      db.prepare("UPDATE channel_recycling SET state='pending' WHERE channel_id=? AND state='submitting'").run(fresh.channel_id)
    }catch{db.prepare("UPDATE channel_recycling SET state='unknown',error='close response uncertain; observe the saved channel without resending' WHERE channel_id=? AND state='submitting'").run(fresh.channel_id)}
    return 'retiring an exhausted operator channel cooperatively before funding its replacement'
  }
}
