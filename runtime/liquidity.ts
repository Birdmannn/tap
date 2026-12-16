import {randomUUID} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import {decodeReserve} from '../src/enforcedTreasury.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'
import {findEarningState} from './earnings.ts'
import {channelSpendable} from './fiber.ts'
import type {FiberChannel} from './fiber.ts'
import {forecast} from './liquidityPolicy.ts'
import type {LiquidityPolicy} from './liquidityPolicy.ts'
import {liquidityTables,TreasurySetup} from './treasurySetup.ts'
import {ChannelRebalancer} from './rebalancing.ts'
import {ChannelRecycling} from './channelRecycling.ts'
import {ChannelMigration} from './channelMigration.ts'
import {paymentForBalance} from '../src/treasuryFlow.ts'

export interface PeerLiquidity {publicKey:string;available:bigint;low:bigint;target:bigint;channels:number;installment?:bigint}
export interface LiquiditySnapshot {wallet:bigint;outbound:bigint;pressure:boolean;peers:PeerLiquidity[];message:string;checkedAt:number}

export class LiquidityManager {
  private running=false
  private checkedAt=0
  pressure=true
  readonly rebalancer:ChannelRebalancer
  readonly recycling:ChannelRecycling
  readonly migration:ChannelMigration
  constructor(readonly setup:TreasurySetup,readonly policy:LiquidityPolicy){liquidityTables(setup.ledger);this.rebalancer=new ChannelRebalancer(setup,policy);this.recycling=new ChannelRecycling(setup,policy);this.migration=new ChannelMigration(setup,policy)}
  private async channels(){
    // Native FNN keeps aborted pre-funding requests in only_pending rather
    // than include_closed. Both views are required for safe reconciliation.
    const normal=await this.setup.fiber.call<{channels:FiberChannel[]}>('list_channels',{include_closed:true})
    const pending=await this.setup.fiber.call<{channels:FiberChannel[]}>('list_channels',{only_pending:true})
    return [...new Map([...normal.channels,...pending.channels].map(channel=>[channel.channel_id,channel])).values()]
  }
  async walletBalance(){
    const {client,fiber}=this.setup,lock=await fiber.fundingLock(),tip=await client.getTipHeader()
    let count=0
    const cells:ccc.Cell[]=[]
    for await(const cell of client.findCellsOnChain({script:lock,scriptType:'lock',scriptSearchMode:'exact',withData:true})){
      if(++count>500)throw new Error('Funding wallet scan limit reached.')
      if(cell.cellOutput.type||cell.outputData!=='0x')continue
      cells.push(cell)
    }
    const confirmed=async(cell:ccc.Cell)=>{
      const tx=await client.getTransactionNoCache(cell.outPoint.txHash)
      const header=tx?.status==='committed'&&tx.blockHash?await client.getHeaderByHash(tx.blockHash):undefined
      return header&&tip.number-header.number>=5n&&(await client.getHeaderByNumberNoCache(header.number))?.hash===tx!.blockHash?cell.cellOutput.capacity:0n
    }
    let amount=0n
    // Each cell requires independent RPC proofs. Serial verification of a
    // growing funding wallet can otherwise expire salary's fresh-proof window.
    for(let index=0;index<cells.length;index+=4){
      const values=await Promise.all(cells.slice(index,index+4).map(confirmed))
      amount+=values.reduce((sum,value)=>sum+value,0n)
    }
    return amount
  }
  async peers(channels:FiberChannel[]):Promise<PeerLiquidity[]>{
    const {ledger,client,deployment}=this.setup,p=this.policy
    const peers=new Map<string,{low:bigint;target:bigint;installment:bigint}>()
    const rows=ledger.db.prepare("SELECT s.treasury,s.owner,s.public_key FROM treasury_setups s JOIN earning_accounts a ON a.treasury=s.treasury AND a.owner=s.owner WHERE s.public_key<>'' AND a.frozen=0 AND a.verified_at>=? AND EXISTS(SELECT 1 FROM node_balance_checks b WHERE b.public_key=s.public_key AND b.owner=s.owner)").all(Date.now()-30_000)
    for(const row of rows){
      const publicKey=nodePublicKey(row.public_key as string)
      const cell=await findEarningState(client,deployment,row.treasury as string),state=decodeReserve(cell.outputData)
      if(state.owner!==row.owner||state.plan.recipient?.mode!=='node'||state.plan.recipient.publicKey!==publicKey)throw new Error('Liquidity recipient does not match its verified treasury.')
      const delivered=ledger.deliverySummary(row.treasury as string,row.owner as string,state.flow.released).unreimbursed
      state.flow.credit=state.flow.credit>delivered?state.flow.credit-delivered:0n
      const prior=peers.get(publicKey)??{low:0n,target:0n,installment:0n}
      const payment=paymentForBalance(state.plan,state.flow.balance),installment=payment>0n?payment:BigInt(state.plan.payment)
      peers.set(publicKey,{low:prior.low+forecast(state,p.lowSeconds),target:prior.target+forecast(state,p.targetSeconds),installment:prior.installment>installment?prior.installment:installment})
    }
    if(p.routingPeer&&ledger.db.prepare('SELECT 1 FROM earning_accounts WHERE frozen=0 AND verified_at>=?').get(Date.now()-30_000)&&!peers.has(p.routingPeer))peers.set(p.routingPeer,{low:0n,target:0n,installment:1n})
    return [...peers].map(([publicKey,demand])=>{
      const own=channels.filter(c=>nodePublicKey(c.pubkey)===publicKey&&!c.funding_udt_type_script)
      return {publicKey,available:own.reduce((total,c)=>total+channelSpendable(c),0n),low:demand.low>p.peerLow?demand.low:p.peerLow,target:demand.target>p.peerTarget?demand.target:p.peerTarget,channels:own.filter(c=>c.state.state_name!=='Closed').length,installment:demand.installment}
    })
  }
  async inspect():Promise<LiquiditySnapshot>{
    const channels=await this.channels()
    const [wallet,peers]=await Promise.all([this.walletBalance(),this.peers(channels)])
    const outbound=channels.reduce((sum,c)=>sum+channelSpendable(c),0n)
    const pressure=wallet<this.policy.walletLow||outbound<this.policy.nodeLow||peers.some(peer=>peer.available<peer.low)
    return {wallet,outbound,peers,pressure,message:wallet<this.policy.walletLow?'funding wallet below its working-capital threshold':pressure?'outbound liquidity below its delivery threshold':'liquidity healthy',checkedAt:Date.now()}
  }
  private save(snapshot:LiquiditySnapshot){
    this.pressure=snapshot.pressure
    this.setup.ledger.db.prepare('INSERT INTO liquidity_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,checked_at=excluded.checked_at').run(JSON.stringify(snapshot,(_,v)=>typeof v==='bigint'?String(v):v),snapshot.checkedAt)
  }
  nextFunding(publicKey:string,channels:FiberChannel[]){
    if(!this.policy.prefundChannels)return this.policy.channelFunding
    const amounts=this.setup.ledger.db.prepare("SELECT amount FROM liquidity_channel_jobs WHERE public_key=? AND state NOT IN ('failed','reconciled') UNION ALL SELECT amount FROM channel_migrations WHERE public_key=? AND phase<>'failed' AND amount<>'0' UNION ALL SELECT amount FROM recipient_channels WHERE public_key=? AND amount<>'0'").all(publicKey,publicKey,publicKey)
    const initial=channels.some(c=>nodePublicKey(c.pubkey)===publicKey)?this.policy.channelFunding:0n
    return amounts.reduce((n,r)=>BigInt(r.amount as string)>n?BigInt(r.amount as string):n,initial)+this.policy.channelFunding
  }
  private async reconcile(channels:FiberChannel[]){
    const {ledger}=this.setup
    for(const job of ledger.db.prepare("SELECT * FROM liquidity_channel_jobs WHERE state IN ('opening','pending','unknown','ready')").all()){
      const before=new Set(JSON.parse(job.before_ids as string) as string[])
      const accepted=job.temporary_id?ledger.db.prepare('SELECT channel_id FROM recipient_acceptances WHERE temporary_id=?').get(job.temporary_id):undefined
      const knownId=job.channel_id??accepted?.channel_id
      if(job.channel_id&&!channels.some(c=>c.channel_id===job.channel_id)){
        ledger.db.prepare("UPDATE liquidity_channel_jobs SET state='unknown',error='funded channel missing from node history; reconcile before opening another' WHERE id=?").run(job.id);continue
      }
      const candidates=channels.filter(c=>nodePublicKey(c.pubkey)===job.public_key&&!c.is_acceptor&&!c.funding_udt_type_script&&!c.is_one_way&&(knownId?c.channel_id===knownId:!before.has(c.channel_id)))
      // An ambiguous/lost open is never repeated. Adopt only one newly observed
      // channel to this peer; inconsistent native history stays blocked.
      if(candidates.length!==1)continue
      const channel=candidates[0]
      if(channel.state.state_name==='Closed'){
        const aborted=channel.state.state_flags==='FUNDING_ABORTED'&&!channel.channel_outpoint
        ledger.db.prepare('UPDATE liquidity_channel_jobs SET state=?,channel_id=?,error=? WHERE id=?').run(aborted?'failed':'closed',channel.channel_id,channel.failure_detail??'',job.id);continue
      }
      if(channel.state.state_name==='ChannelReady'){
        ledger.db.prepare("UPDATE liquidity_channel_jobs SET state='ready',channel_id=?,error='' WHERE id=?").run(channel.channel_id,job.id);continue
      }
      if(job.temporary_id&&['opening','pending','unknown'].includes(job.state as string)&&channel.state.state_name==='NegotiatingFunding')await this.setup.acceptLocal(job.public_key as string,job.temporary_id as string,this.policy.acceptanceFunding)
    }
  }
  async retryFailed(id:string){
    const {ledger}=this.setup
    const job=ledger.db.prepare("SELECT * FROM liquidity_channel_jobs WHERE id=? AND state='failed'").get(id)
    if(!job)throw new Error('Only a verified pre-funding failure can be reconciled for retry.')
    const channel=(await this.channels()).find(c=>c.channel_id===job.channel_id&&nodePublicKey(c.pubkey)===job.public_key)
    if(!channel||channel.state.state_name!=='Closed'||channel.state.state_flags!=='FUNDING_ABORTED'||channel.channel_outpoint)throw new Error('Native history does not prove an unfunded aborted channel; retry is blocked.')
    ledger.db.prepare("UPDATE liquidity_channel_jobs SET state='reconciled',error=error||' | operator verified unfunded native abort; retry permitted' WHERE id=? AND state='failed'").run(id)
  }
  async once(force=false){
    if(this.running||(!force&&Date.now()-this.checkedAt<this.policy.checkSeconds*1000))return
    this.running=true;this.checkedAt=Date.now()
    try{
      const {fiber,ledger}=this.setup,p=this.policy
      const channels=await this.channels()
      await this.reconcile(channels)
      const migrating=await this.migration.progress()
      if(migrating){this.pressure=true;ledger.db.prepare('INSERT INTO liquidity_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,checked_at=excluded.checked_at').run(JSON.stringify({pressure:true,message:migrating,checkedAt:Date.now()}),Date.now());return}
      const retiring=await this.recycling.reconcile(channels)
      if(retiring){this.pressure=true;ledger.db.prepare('INSERT INTO liquidity_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,checked_at=excluded.checked_at').run(JSON.stringify({pressure:true,message:retiring,checkedAt:Date.now()}),Date.now());return}
      const snapshot=await this.inspect()
      this.pressure=snapshot.pressure
      for(const peer of snapshot.peers)if(channels.some(c=>nodePublicKey(c.pubkey)===peer.publicKey&&c.state.state_name==='ChannelReady'&&c.is_acceptor===false&&channelSpendable(c)<(peer.installment??1n))){
        const message=await this.migration.start(peer.publicKey,channels,snapshot.wallet,peer.installment??1n)
        if(ledger.db.prepare("SELECT 1 FROM channel_migrations WHERE phase NOT IN ('done','failed')").get()){snapshot.message=message;this.save(snapshot);return}
      }
      const prefundTarget=Math.min(p.prefundChannels,p.maxPeerChannels,Math.max(1,p.maxChannels-1))
      if(!snapshot.peers.some(peer=>peer.channels<prefundTarget)){
        const rebalance=await this.rebalancer.once(channels,snapshot.peers)
        if(rebalance.handled){snapshot.message=rebalance.message;this.save(snapshot);return}
      }
      if(snapshot.outbound<p.nodeLow&&snapshot.peers.length){
        const peer=snapshot.peers.find(peer=>peer.publicKey===p.routingPeer)??snapshot.peers[0]
        const target=peer.available+p.nodeTarget-snapshot.outbound
        const goal=ledger.db.prepare('SELECT target FROM liquidity_goals WHERE public_key=?').get(peer.publicKey)
        const requested=target>peer.target?target:peer.target
        if(!goal||BigInt(goal.target as string)<requested)ledger.db.prepare('INSERT INTO liquidity_goals VALUES(?,?) ON CONFLICT(public_key) DO UPDATE SET target=excluded.target').run(peer.publicKey,String(requested))
      }
      if(snapshot.outbound<p.nodeLow&&!snapshot.peers.length)snapshot.message='no approved recipient or configured routing peer is available for replenishment'
      for(const peer of snapshot.peers){
        if(peer.available<peer.low){
          const goal=ledger.db.prepare('SELECT target FROM liquidity_goals WHERE public_key=?').get(peer.publicKey)
          if(!goal||BigInt(goal.target as string)<peer.target)ledger.db.prepare('INSERT INTO liquidity_goals VALUES(?,?) ON CONFLICT(public_key) DO UPDATE SET target=excluded.target').run(peer.publicKey,String(peer.target))
        }
        const goal=ledger.db.prepare('SELECT target FROM liquidity_goals WHERE public_key=?').get(peer.publicKey)
        const preparing=peer.channels<prefundTarget
        if(!goal&&!preparing)continue
        if(goal&&peer.available>=BigInt(goal.target as string)){ledger.db.prepare('DELETE FROM liquidity_goals WHERE public_key=?').run(peer.publicKey);if(!preparing)continue}
        const closed=channels.some(c=>nodePublicKey(c.pubkey)===peer.publicKey&&c.state.state_name==='Closed')
        if(!peer.channels&&!closed&&peer.publicKey!==p.routingPeer){snapshot.message='waiting for initial recipient channel setup';continue}
        const active=channels.filter(c=>c.state.state_name!=='Closed')
        // Only proved, unfunded terminal aborts enter 'failed'. Bound retries
        // per hour so old RPC outages do not permanently disable replenishment.
        // Unknown/funded outcomes retain their separate reconciliation guards.
        const failed=ledger.db.prepare("SELECT created_at FROM liquidity_channel_jobs WHERE public_key=? AND state='failed' AND created_at>=? ORDER BY created_at DESC").all(peer.publicKey,Date.now()-3600_000)
        if(failed.length>=3||(failed[0]&&Date.now()-Number(failed[0].created_at)<300_000)){snapshot.message='channel funding failed; waiting for bounded retry or operator reconciliation';continue}
        if(active.some(c=>c.state.state_name!=='ChannelReady')){snapshot.message='waiting for channel funding or reconciliation';continue}
        // Keep one global slot available for make-before-break replacement.
        if(peer.channels>=p.maxPeerChannels||active.length>=Math.max(1,p.maxChannels-1)){
          snapshot.message=await this.migration.start(peer.publicKey,channels,snapshot.wallet,peer.installment??1n);continue
        }
        const funding=this.nextFunding(peer.publicKey,channels)
        if(funding>this.migration.policy.maximumFunding){snapshot.message='prefunded channel capacity exceeds the configured ceiling';continue}
        if(snapshot.wallet<funding+p.walletFeeBuffer+p.walletReserve){snapshot.message='funding wallet needs confirmed reimbursement or operator capital';continue}
        const unsettled=channels.some(c=>nodePublicKey(c.pubkey)===peer.publicKey&&c.state.state_name==='Closed'&&c.state.state_flags?.includes('WAITING_ONCHAIN_SETTLEMENT')&&((c.pending_tlcs?.length??0)>0))
        if(unsettled){snapshot.message='native forced settlement has unresolved payments; new funding waits for reconciliation while ready salary channels remain available';continue}
        const {peers}=await fiber.call<{peers:{pubkey:string}[]}>('list_peers',{})
        if(!peers.some(item=>nodePublicKey(item.pubkey)===peer.publicKey)){
          const address=this.setup.connections.find(c=>c.publicKey===peer.publicKey)?.p2pAddress
          await fiber.call('connect_peer',address?{address,save:true}:{pubkey:peer.publicKey,save:true})
          snapshot.message='reconnecting the recipient before replenishment';continue
        }
        const id=randomUUID()
        let acquired=false
        ledger.db.exec('BEGIN IMMEDIATE')
        try{
          const pending=ledger.db.prepare("SELECT 1 FROM liquidity_channel_jobs WHERE state IN ('opening','pending','unknown')").get()
          const initial=ledger.db.prepare("SELECT 1 FROM recipient_channels WHERE state IN ('opening','channel-pending','unknown')").get()
          const balancing=ledger.db.prepare("SELECT 1 FROM rebalance_jobs WHERE state IN ('submitting','pending','unknown')").get()
          const personalFunding=ledger.db.prepare("SELECT 1 FROM node_funding_jobs WHERE state IN ('opening','pending','unknown')").get()
          const retiring=ledger.db.prepare("SELECT state,public_key FROM channel_recycling WHERE state<>'done'").get()
          const migrating=ledger.db.prepare("SELECT 1 FROM channel_migrations WHERE phase NOT IN ('done','failed')").get()
          const capital=ledger.db.prepare("SELECT 1 FROM operator_capital_jobs WHERE state NOT IN ('done','failed')").get()
          // Proved pre-funding aborts spent no capital. Keep their history and
          // retry backoff, but do not let outages consume the lifetime capital
          // budget. Funded, closed-funded and uncertain jobs still count.
          const budget=ledger.db.prepare("SELECT amount FROM liquidity_channel_jobs WHERE state NOT IN ('failed','reconciled','recycled','migrated') UNION ALL SELECT tap_amount AS amount FROM node_funding_jobs WHERE state<>'failed' UNION ALL SELECT amount FROM channel_migrations WHERE phase<>'failed' AND retired=0").all().reduce((sum,row)=>sum+BigInt(row.amount as string),0n)
          if(!pending&&!initial&&!balancing&&!personalFunding&&!migrating&&!capital&&(!retiring||(retiring.state==='settled'&&retiring.public_key===peer.publicKey))&&budget+funding<=p.fundingBudget){
            ledger.db.prepare("INSERT INTO liquidity_channel_jobs VALUES(?,?,'opening',?,NULL,NULL,?,?,'')").run(id,peer.publicKey,String(funding),JSON.stringify(channels.map(c=>c.channel_id)),Date.now());acquired=true
            if(retiring)ledger.db.prepare("UPDATE channel_recycling SET state='replacing',replacement_id=? WHERE state='settled' AND public_key=?").run(id,peer.publicKey)
          }
          ledger.db.exec('COMMIT')
        }catch(error){ledger.db.exec('ROLLBACK');throw error}
        if(!acquired){snapshot.message='replenishment is pending or its funding budget is exhausted';continue}
        try{
          const result=await fiber.call<{temporary_channel_id:string}>('open_channel',{pubkey:peer.publicKey,funding_amount:ccc.numToHex(funding),public:false,funding_fee_rate:'0x3e8'})
          if(!/^0x[0-9a-f]{64}$/i.test(result.temporary_channel_id))throw new Error('Unexpected replenishment channel reference.')
          ledger.db.prepare("UPDATE liquidity_channel_jobs SET state='pending',temporary_id=? WHERE id=?").run(result.temporary_channel_id,id)
          await this.setup.acceptLocal(peer.publicKey,result.temporary_channel_id,p.acceptanceFunding)
          snapshot.message=preparing?'prefunding the next increasing-capacity channel; salary continues on ready channels':'additional channel funding; existing channels remain available'
        }catch{
          ledger.db.prepare("UPDATE liquidity_channel_jobs SET state='unknown',error='opening outcome needs reconciliation; no duplicate opening' WHERE id=? AND state='opening'").run(id)
          snapshot.message='channel opening outcome needs reconciliation'
        }
        break
      }
      this.save(snapshot)
    }catch(error){
      this.pressure=true
      this.setup.ledger.db.prepare('INSERT INTO liquidity_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,checked_at=excluded.checked_at').run(JSON.stringify({pressure:true,message:error instanceof Error?error.message:'liquidity check unavailable',checkedAt:Date.now()}),Date.now())
      throw error
    }finally{this.running=false}
  }
}
