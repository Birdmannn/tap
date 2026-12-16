import {randomUUID} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import {FiberClient} from './fiber.ts'
import type {FiberChannel} from './fiber.ts'
import type {TreasurySetup,RecipientConnection} from './treasurySetup.ts'
import type {LiquidityPolicy} from './liquidityPolicy.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'

const ckb=ccc.fixedPointFrom,feeBuffer=ckb('1'),minimum=ckb('200')
type Job={id:string;public_key:string;owner:string;tap_key:string;state:string;amount:string;tap_amount:string;before_ids:string;temporary_id:string|null;channel_id:string|null;accept_state:string;created_at:number}
type Info={pubkey:string;chain_hash:string;auto_accept_channel_ckb_funding_amount?:string;open_channel_auto_accept_min_ckb_funding_amount?:string}
const active=(c:FiberChannel)=>c.state.state_name!=='Closed'
const plain=(c:FiberChannel)=>!c.funding_udt_type_script&&!c.is_one_way

export class PersonalNodeFunding {
  private running=false
  private checkedAt=0
  constructor(readonly setup:TreasurySetup,readonly policy:LiquidityPolicy,private readonly nodeFor=(profile:RecipientConnection)=>new FiberClient(profile.walletRpcUrl??profile.rpcUrl,profile.walletToken??profile.token)){}
  private approved(profile:RecipientConnection){
    if(!profile.autoFundChannels||!profile.allowWalletOperations)return
    const db=this.setup.ledger.db
    if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='node_read_owners'").get())return
    const grant=db.prepare('SELECT owner FROM node_read_owners WHERE public_key=?').get(profile.publicKey)
    if(!grant||(profile.ownerLockHash&&profile.ownerLockHash!==grant.owner)||(!profile.ownerLockHash&&!profile.allowLocalOwnerEnrollment))return
    return grant.owner as string
  }
  status(owner:string,publicKey:string){
    const profile=this.setup.connections.find(c=>c.publicKey===publicKey)
    if(!profile||this.approved(profile)!==owner)return {enabled:false,status:'disabled',message:'automatic channel funding has not been enabled by your node operator.'}
    const row=this.setup.ledger.db.prepare('SELECT status,message FROM node_funding_status WHERE public_key=? AND owner=?').get(publicKey,owner)
    const job=row?.status==='funding'?this.setup.ledger.db.prepare("SELECT id,created_at FROM node_funding_jobs WHERE public_key=? AND owner=? AND state IN ('opening','pending','unknown') ORDER BY created_at DESC LIMIT 1").get(publicKey,owner):undefined
    // A conservative five-minute estimate from opening, not a confirmation
    // deadline. Network or peer delays can exceed it without changing funding.
    return {enabled:true,status:row?.status as string??'checking',message:row?.message as string??'checking confirmed on-chain funds for automatic channel funding.',...(job?{attemptId:job.id as string,etaSeconds:Math.max(0,300-Math.floor((Date.now()-Number(job.created_at))/1000))}:{})}
  }
  private save(publicKey:string,owner:string,status:string,message:string){
    this.setup.ledger.db.prepare('INSERT INTO node_funding_status VALUES(?,?,?,?,?) ON CONFLICT(public_key) DO UPDATE SET owner=excluded.owner,status=excluded.status,message=excluded.message,updated_at=excluded.updated_at').run(publicKey,owner,status,message,Date.now())
  }
  private async channels(node:FiberClient){
    const a=await node.call<{channels:FiberChannel[]}>('list_channels',{include_closed:true}),b=await node.call<{channels:FiberChannel[]}>('list_channels',{only_pending:true})
    return [...new Map([...a.channels,...b.channels].map(c=>[c.channel_id,c])).values()]
  }
  // FNN selects its own wallet inputs. Defer the whole operation if any plain
  // cell is unconfirmed, so it cannot select a younger cell than our policy.
  async confirmedWallet(node:FiberClient){
    const {client}=this.setup,lock=await node.fundingLock(),tip=await client.getTipHeader()
    let amount=0n,count=0
    for await(const cell of client.findCellsOnChain({script:lock,scriptType:'lock',scriptSearchMode:'exact',withData:true})){
      if(++count>500)throw new Error('Node funding wallet scan limit reached.')
      if(cell.cellOutput.type||cell.outputData!=='0x')continue
      if(!cell.cellOutput.lock.eq(lock))throw new Error('Funding wallet identity mismatch.')
      const tx=await client.getTransactionNoCache(cell.outPoint.txHash)
      const header=tx?.status==='committed'&&tx.blockHash?await client.getHeaderByHash(tx.blockHash):undefined
      if(!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==tx!.blockHash)return {amount:0n,confirming:true}
      const output=tx!.transaction.outputs[Number(cell.outPoint.index)]
      if(!output?.eq(cell.cellOutput)||tx!.transaction.outputsData[Number(cell.outPoint.index)]!==cell.outputData)throw new Error('Funding wallet output does not match its committed transaction.')
      if(!await client.getCellLiveNoCache(cell.outPoint,true))return {amount:0n,confirming:true}
      amount+=cell.cellOutput.capacity
    }
    return {amount,confirming:false}
  }
  private async reconcile(job:Job,own:FiberChannel[],tap:FiberChannel[]){
    const db=this.setup.ledger.db,before=new Set(JSON.parse(job.before_ids) as string[])
    const known=job.channel_id?own.find(c=>c.channel_id===job.channel_id):undefined
    const candidates=own.filter(c=>nodePublicKey(c.pubkey)===job.tap_key&&!c.is_acceptor&&plain(c)&&(known?c.channel_id===known.channel_id:!before.has(c.channel_id)))
    if(candidates.length!==1){this.save(job.public_key,job.owner,'unknown','checking the existing channel opening. no duplicate funding will be sent.');return}
    const channel=candidates[0]
    db.prepare('UPDATE node_funding_jobs SET channel_id=? WHERE id=?').run(channel.channel_id,job.id)
    const remote=tap.find(c=>nodePublicKey(c.pubkey)===job.public_key&&c.is_acceptor&&plain(c)&&(c.channel_id===channel.channel_id||c.channel_id===job.temporary_id))
    if(channel.state.state_name==='Closed'){
      const unfunded=channel.state.state_flags==='FUNDING_ABORTED'&&!channel.channel_outpoint&&(!remote||(!remote.channel_outpoint&&remote.state.state_name==='Closed'&&remote.state.state_flags==='FUNDING_ABORTED'))
      db.prepare('UPDATE node_funding_jobs SET state=?,error=? WHERE id=?').run(unfunded?'failed':'unknown',unfunded?'native history proves the channel aborted before funding':'closed channel funding needs reconciliation',job.id)
      this.save(job.public_key,job.owner,unfunded?'retrying':'unknown',unfunded?'channel funding stopped before funds were committed. retrying after the cooldown.':'checking the saved funding outcome before opening another channel.');return
    }
    if(channel.state.state_name==='ChannelReady'&&channel.enabled&&remote?.state.state_name==='ChannelReady'&&remote.enabled&&channel.channel_outpoint&&channel.channel_outpoint===remote.channel_outpoint){
      db.prepare("UPDATE node_funding_jobs SET state='ready',error='' WHERE id=?").run(job.id)
      this.save(job.public_key,job.owner,'ready','channel funding completed. its available CKB is included in your node balance.');return
    }
    const temporaryId=job.temporary_id??(remote?.state.state_name==='NegotiatingFunding'?remote.channel_id:undefined)
    if(remote?.state.state_name==='NegotiatingFunding'&&remote.channel_id===temporaryId&&!job.accept_state){
      if(db.prepare("UPDATE node_funding_jobs SET accept_state='submitting' WHERE id=? AND accept_state='' AND state IN ('opening','pending','unknown')").run(job.id).changes)try{
        const result=await this.setup.fiber.call<{channel_id:string}>('accept_channel',{temporary_channel_id:temporaryId,funding_amount:ccc.numToHex(BigInt(job.tap_amount))})
        if(!/^0x[0-9a-f]{64}$/i.test(result.channel_id))throw new Error('Unexpected accepted channel reference.')
        db.prepare("UPDATE node_funding_jobs SET accept_state='accepted',channel_id=? WHERE id=?").run(result.channel_id,job.id)
      }catch{db.prepare("UPDATE node_funding_jobs SET accept_state='unknown' WHERE id=?").run(job.id)}
    }
    this.save(job.public_key,job.owner,'funding','channel funding is in progress. waiting for funding confirmation and channel readiness.')
  }
  async once(force=false){
    if(this.running||(!force&&Date.now()-this.checkedAt<5000))return
    this.running=true;this.checkedAt=Date.now()
    try{
      const {ledger,client,fiber}=this.setup,db=ledger.db
      for(const profile of this.setup.connections){
        const owner=this.approved(profile);if(!owner)continue
        try{
          const node=this.nodeFor(profile)
          const [self,tap,genesis]=await Promise.all([node.call<Info>('node_info'),fiber.call<Info>('node_info'),client.getHeaderByNumberNoCache(0)])
          const tapKey=nodePublicKey(tap.pubkey)
          if(nodePublicKey(self.pubkey)!==profile.publicKey||profile.publicKey===tapKey||!genesis||self.chain_hash!==genesis.hash||tap.chain_hash!==genesis.hash||client.addressPrefix!=='ckt')throw new Error('Automatic funding node identity or testnet mismatch.')
          const own=await this.channels(node),remote=await this.channels(fiber)
          const pending=db.prepare("SELECT * FROM node_funding_jobs WHERE public_key=? AND state IN ('opening','pending','unknown')").get(profile.publicKey) as unknown as Job|undefined
          if(pending){if(pending.owner!==owner||pending.tap_key!==tapKey)throw new Error('Saved funding ownership changed.');await this.reconcile(pending,own,remote);continue}
          if(remote.some(c=>nodePublicKey(c.pubkey)===profile.publicKey&&c.state.state_name==='Closed'&&c.state.state_flags?.includes('WAITING_ONCHAIN_SETTLEMENT')&&((c.pending_tlcs?.length??0)>0))){this.save(profile.publicKey,owner,'waiting','native forced settlement has unresolved payments. new channel funding waits for reconciliation.');continue}
          if(own.some(c=>active(c)&&c.state.state_name!=='ChannelReady')||remote.some(c=>active(c)&&c.state.state_name!=='ChannelReady')){this.save(profile.publicKey,owner,'waiting','waiting for an existing channel operation to finish.');continue}
          const wallet=await this.confirmedWallet(node)
          if(wallet.confirming){this.save(profile.publicKey,owner,'confirming','waiting for six confirmations on your on-chain funds.');continue}
          const reserve=ckb(profile.autoFundingReserveCkb??'200'),maximum=ckb(profile.autoFundingMaximumCkb??'5000')
          const available=wallet.amount>reserve+feeBuffer?wallet.amount-reserve-feeBuffer:0n
          if(available<minimum){
            const completed=db.prepare("SELECT 1 FROM node_funding_jobs WHERE public_key=? AND owner=? AND state='ready'").get(profile.publicKey,owner)
            this.save(profile.publicKey,owner,completed?'ready':'waiting',completed?'channel funding completed. available channel funds are in your node balance; more funding waits for enough CKB above your on-chain reserve.':'waiting for enough confirmed CKB above your on-chain reserve and fee buffer.');continue
          }
          if(own.filter(active).length>=Math.max(1,this.policy.maxChannels-1)||remote.filter(active).length>=Math.max(1,this.policy.maxChannels-1)||remote.filter(c=>active(c)&&nodePublicKey(c.pubkey)===profile.publicKey).length>=this.policy.maxPeerChannels){this.save(profile.publicKey,owner,'limited','channel limit reached. your deposit remains in your node’s on-chain wallet.');continue}
          const failed=db.prepare("SELECT created_at FROM node_funding_jobs WHERE public_key=? AND state='failed' AND created_at>=? ORDER BY created_at DESC").all(profile.publicKey,Date.now()-3600_000)
          if(failed.length>=3||(failed[0]&&Date.now()-Number(failed[0].created_at)<300_000)){this.save(profile.publicKey,owner,'retrying','waiting for the channel funding retry cooldown.');continue}
          const amount=available<maximum?available:maximum
          const auto=BigInt(tap.auto_accept_channel_ckb_funding_amount??'0x0'),threshold=BigInt(tap.open_channel_auto_accept_min_ckb_funding_amount??'0x0')
          const tapAmount=auto>0n&&amount>=threshold?auto:this.policy.acceptanceFunding
          if(tapAmount>this.policy.acceptanceFunding)throw new Error('Tap automatic acceptance exceeds its approved contribution.')
          const [tapWallet,nodeLock,tapLock]=await Promise.all([this.confirmedWallet(fiber),node.fundingLock(),fiber.fundingLock()])
          if(nodeLock.eq(tapLock))throw new Error('Personal funding and operator wallets must be separate.')
          if(tapWallet.confirming||tapWallet.amount<tapAmount+this.policy.walletReserve+feeBuffer){this.save(profile.publicKey,owner,'waiting','waiting for confirmed channel funding capacity on tap.');continue}
          const peers=await node.call<{peers:{pubkey:string}[]}>('list_peers',{})
          if(!peers.peers.some(p=>nodePublicKey(p.pubkey)===tapKey)){await node.call('connect_peer',{pubkey:tapKey,save:true});this.save(profile.publicKey,owner,'connecting','connecting your node to tap before funding.');continue}
          const id=randomUUID();let acquired=false
          db.exec('BEGIN IMMEDIATE')
          try{
            const busy=db.prepare("SELECT 1 FROM node_funding_jobs WHERE state IN ('opening','pending','unknown') UNION ALL SELECT 1 FROM liquidity_channel_jobs WHERE state IN ('opening','pending','unknown') UNION ALL SELECT 1 FROM recipient_channels WHERE state IN ('opening','channel-pending','unknown') UNION ALL SELECT 1 FROM rebalance_jobs WHERE state IN ('submitting','pending','unknown') UNION ALL SELECT 1 FROM channel_recycling WHERE state<>'done' UNION ALL SELECT 1 FROM channel_migrations WHERE phase NOT IN ('done','failed') UNION ALL SELECT 1 FROM operator_capital_jobs WHERE state NOT IN ('done','failed') LIMIT 1").get()
            const budget=db.prepare("SELECT tap_amount AS amount FROM node_funding_jobs WHERE state<>'failed' UNION ALL SELECT amount FROM liquidity_channel_jobs WHERE state NOT IN ('failed','reconciled','recycled','migrated') UNION ALL SELECT amount FROM channel_migrations WHERE phase<>'failed' AND retired=0").all().reduce((sum,row)=>sum+BigInt(row.amount as string),0n)
            if(!busy&&this.approved(profile)===owner&&budget+tapAmount<=this.policy.fundingBudget){db.prepare("INSERT INTO node_funding_jobs(id,public_key,owner,tap_key,state,amount,tap_amount,before_ids,accept_state,created_at) VALUES(?,?,?,?,'opening',?,?,?,?,?)").run(id,profile.publicKey,owner,tapKey,String(amount),String(tapAmount),JSON.stringify(own.map(c=>c.channel_id)),auto>0n&&amount>=threshold?'automatic':'',Date.now());acquired=true}
            db.exec('COMMIT')
          }catch(error){db.exec('ROLLBACK');throw error}
          if(!acquired){this.save(profile.publicKey,owner,'waiting','waiting for another channel operation or available operator funding capacity.');continue}
          try{
            const result=await node.call<{temporary_channel_id:string}>('open_channel',{pubkey:tapKey,funding_amount:ccc.numToHex(amount),public:false,funding_fee_rate:'0x3e8'})
            if(!/^0x[0-9a-f]{64}$/i.test(result.temporary_channel_id))throw new Error('Unexpected automatic funding reference.')
            db.prepare("UPDATE node_funding_jobs SET state='pending',temporary_id=? WHERE id=?").run(result.temporary_channel_id,id)
            this.save(profile.publicKey,owner,'funding','channel funding started. your balance will update when the channel is ready.')
          }catch{db.prepare("UPDATE node_funding_jobs SET state='unknown',error='opening outcome uncertain; reconcile native history without resending' WHERE id=?").run(id);this.save(profile.publicKey,owner,'unknown','checking the channel opening outcome. no duplicate funding will be sent.')}
        }catch{this.save(profile.publicKey,owner,'retrying','the funding connection is unavailable. tap will keep checking the saved channel and confirmed funds.')}
      }
    }finally{this.running=false}
  }
}
