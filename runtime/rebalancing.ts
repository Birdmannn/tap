import {randomUUID} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import {nodePublicKey} from '../src/treasuryRecipient.ts'
import {channelSpendable} from './fiber.ts'
import type {FiberChannel,FiberPayment,FiberRouterHop} from './fiber.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import type {LiquidityPolicy} from './liquidityPolicy.ts'
import type {PeerLiquidity} from './liquidity.ts'
import type {PaymentLedger} from './ledger.ts'

export interface RebalancePolicy {enabled:boolean;minimum:bigint;maximum:bigint;fee:bigint;feePpm:number;dailyFee:bigint;channelReserve:bigint;singleTarget:bigint;cooldown:number;dailyAttempts:number;maxHops:number}
export function rebalancePolicy(env:Record<string,string|undefined>=process.env):RebalancePolicy {
  const amount=(key:string,fallback:string)=>{const raw=env[key]??fallback;if(!/^\d+(?:\.\d{1,8})?$/.test(raw))throw new Error(`Invalid ${key}.`);const n=ccc.fixedPointFrom(raw);if(n>(1n<<64n)-1n)throw new Error(`Invalid ${key}.`);return n}
  const integer=(key:string,fallback:number,min:number,max:number)=>{const raw=env[key]??String(fallback),n=Number(raw);if(!/^\d+$/.test(raw)||!Number.isSafeInteger(n)||n<min||n>max)throw new Error(`Invalid ${key}.`);return n}
  const flag=env.TAP_REBALANCE_ENABLED??'true';if(!['true','false'].includes(flag))throw new Error('Invalid TAP_REBALANCE_ENABLED.')
  const p={enabled:flag==='true',minimum:amount('TAP_REBALANCE_MIN_CKB','1'),maximum:amount('TAP_REBALANCE_MAX_CKB','100'),fee:amount('TAP_REBALANCE_MAX_FEE_CKB','0.2'),feePpm:integer('TAP_REBALANCE_MAX_FEE_PPM',2000,0,10000),dailyFee:amount('TAP_REBALANCE_DAILY_FEE_CKB','1'),channelReserve:amount('TAP_REBALANCE_CHANNEL_RESERVE_CKB','100'),singleTarget:amount('TAP_REBALANCE_SINGLE_CHANNEL_TARGET_CKB','1000'),cooldown:integer('TAP_REBALANCE_COOLDOWN_SECONDS',300,5,86400),dailyAttempts:integer('TAP_REBALANCE_DAILY_ATTEMPTS',24,1,100),maxHops:integer('TAP_REBALANCE_MAX_HOPS',6,2,8)}
  if(p.minimum<=0n||p.maximum<p.minimum||p.dailyFee<p.fee||p.singleTarget<=p.channelReserve)throw new Error('Rebalancing limits are inconsistent.')
  return p
}
const minimum=(...values:bigint[])=>values.reduce((a,b)=>a<b?a:b)
const point=(value:unknown):value is string=>typeof value==='string'&&/^0x[0-9a-f]{72}$/i.test(value)
const ready=(c:FiberChannel)=>c.enabled&&c.state.state_name==='ChannelReady'&&!c.funding_udt_type_script&&!c.is_one_way&&point(c.channel_outpoint)
const incoming=(c:FiberChannel)=>{const n=BigInt(c.remote_balance??'0x0')-BigInt(c.received_tlc_balance??'0x0');return n>0n?n:0n}
const ref=(id:string)=>`tap-rebalance:${id}`
type Job={id:string;source:string;destination:string;public_key:string;amount:string;max_fee:string;expected_fee:string;route:string;state:string;hash:string|null;fee:string|null;created_at:number}
interface GraphChannel {channel_outpoint:string;node1:string;node2:string;chain_hash:string;udt_type_script?:unknown;update_info_of_node1?:{enabled:boolean}|null;update_info_of_node2?:{enabled:boolean}|null}
export interface RebalanceResult {handled:boolean;message:string}
export function rebalanceTables(db:PaymentLedger['db']){
  db.exec(`CREATE TABLE IF NOT EXISTS rebalance_jobs(id TEXT PRIMARY KEY,source TEXT NOT NULL,destination TEXT NOT NULL,public_key TEXT NOT NULL,amount TEXT NOT NULL,max_fee TEXT NOT NULL,expected_fee TEXT NOT NULL,route TEXT NOT NULL,state TEXT NOT NULL,hash TEXT,fee TEXT,created_at INTEGER NOT NULL,error TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_rebalance ON rebalance_jobs((1)) WHERE state IN ('submitting','pending','unknown');
    CREATE TABLE IF NOT EXISTS rebalance_attempts(destination TEXT PRIMARY KEY,checked_at INTEGER NOT NULL,message TEXT NOT NULL);`)
}

export class ChannelRebalancer {
  constructor(readonly setup:TreasurySetup,readonly liquidity:LiquidityPolicy,readonly policy=rebalancePolicy()){
    rebalanceTables(setup.ledger.db)
  }
  private feeLimit(amount:bigint){return minimum(this.policy.fee,amount*BigInt(this.policy.feePpm)/1_000_000n)}
  private budget(){
    const rows=this.setup.ledger.db.prepare("SELECT max_fee,fee,state FROM rebalance_jobs WHERE created_at>=? OR state IN ('submitting','pending','unknown')").all(Date.now()-86400_000)
    const reserved=rows.reduce((sum,row)=>sum+(row.state==='failed'?0n:BigInt((row.state==='succeeded'?row.fee:row.max_fee) as string)),0n)
    return {reserved,count:rows.length}
  }
  private validate(route:FiberRouterHop[],self:string,source:FiberChannel,destination:FiberChannel,amount:bigint,maxFee:bigint){
    if(!Array.isArray(route)||route.length<2||route.length>this.policy.maxHops)throw new Error('Rebalance route length is outside policy.')
    for(let i=0;i<route.length;i++){
      const hop=route[i]
      if(!point(hop.channel_outpoint)||!/^0x[0-9a-f]+$/i.test(hop.amount_received)||!/^0x[0-9a-f]+$/i.test(hop.incoming_tlc_expiry))throw new Error('Invalid rebalance route data.')
      if(BigInt(hop.amount_received)<amount||BigInt(hop.amount_received)>amount+maxFee||BigInt(hop.incoming_tlc_expiry)<=0n||BigInt(hop.incoming_tlc_expiry)>7n*86400_000n)throw new Error('Rebalance route amount, fee or expiry exceeds policy.')
      if(i<route.length-1&&nodePublicKey(hop.target)===self)throw new Error('Rebalance route returns to Tap too early.')
      if(i&&BigInt(route[i-1].amount_received)<BigInt(hop.amount_received))throw new Error('Rebalance route amount increases after forwarding.')
    }
    const first=route[0],last=route.at(-1)!
    if(first.channel_outpoint!==source.channel_outpoint||nodePublicKey(first.target)!==nodePublicKey(source.pubkey)||last.channel_outpoint!==destination.channel_outpoint||nodePublicKey(last.target)!==self||BigInt(last.amount_received)!==amount||new Set(route.map(hop=>hop.channel_outpoint)).size!==route.length)throw new Error('Rebalance must leave the saved donor channel and return to Tap through the saved target channel.')
    const fee=BigInt(first.amount_received)-amount
    if(channelSpendable(source)<amount+fee+this.policy.channelReserve||incoming(destination)<amount)throw new Error('Rebalance channel liquidity changed or its reserve would be spent.')
    return fee
  }
  private async paths(source:FiberChannel,destination:FiberChannel,self:string,chain:string){
    const from=nodePublicKey(source.pubkey),to=nodePublicKey(destination.pubkey)
    if(from===to)return [[{pubkey:from,channel_outpoint:source.channel_outpoint!},{pubkey:self,channel_outpoint:destination.channel_outpoint!}]]
    const edges=new Map<string,{pubkey:string;channel_outpoint:string}[]>();let after:string|undefined
    // Bound graph discovery. Private local channels provide the first/last
    // edges; gossip only supplies intermediate nodes, never a payment target.
    for(let page=0;page<5;page++){
      const result=await this.setup.fiber.call<{channels:GraphChannel[];last_cursor?:string}>('graph_channels',{limit:'0x64',...(after?{after}:{})})
      for(const c of result.channels){
        if(c.udt_type_script||c.chain_hash!==chain||!point(c.channel_outpoint))continue
        const a=nodePublicKey(c.node1),b=nodePublicKey(c.node2)
        if(a===self||b===self)continue
        for(const [start,end,update]of [[a,b,c.update_info_of_node1],[b,a,c.update_info_of_node2]] as const)if(update?.enabled){const list=edges.get(start)??[];list.push({pubkey:end,channel_outpoint:c.channel_outpoint});edges.set(start,list)}
      }
      if(result.channels.length<100||!result.last_cursor||result.last_cursor===after)break
      after=result.last_cursor
    }
    const queue:[string,{pubkey:string;channel_outpoint:string}[],Set<string>][]=[[from,[{pubkey:from,channel_outpoint:source.channel_outpoint!}],new Set([from])]]
    const paths:{pubkey:string;channel_outpoint:string}[][]=[]
    for(let work=0;queue.length&&work<500&&paths.length<3;work++){
      const [at,hops,visited]=queue.shift()!
      if(hops.length>=this.policy.maxHops-1)continue
      for(const next of edges.get(at)??[]){
        if(visited.has(next.pubkey))continue
        const following=[...hops,next]
        if(next.pubkey===to)paths.push([...following,{pubkey:self,channel_outpoint:destination.channel_outpoint!}])
        else if(queue.length<500)queue.push([next.pubkey,following,new Set([...visited,next.pubkey])])
        if(paths.length>=3)break
      }
    }
    return paths
  }
  private async reconcile(job:Job):Promise<RebalanceResult>{
    const {fiber,ledger}=this.setup
    try{
      const result=job.hash?await fiber.get(job.hash):await fiber.findKeysend(ref(job.id))
      if(!result||!/^0x[0-9a-f]{64}$/i.test(result.payment_hash)||(job.hash&&job.hash!==result.payment_hash)||!/^0x[0-9a-f]+$/i.test(result.fee)||BigInt(result.fee)>BigInt(job.max_fee))throw new Error('Rebalance outcome needs reconciliation.')
      const state=['Success','Succeeded'].includes(result.status)?'succeeded':result.status==='Failed'?'failed':['Created','Inflight','InFlight'].includes(result.status)?'pending':'unknown'
      if(state==='unknown'||(state==='failed'&&BigInt(result.fee)!==0n)||(state==='succeeded'&&BigInt(result.fee)!==BigInt(job.expected_fee)))throw new Error('Rebalance fee/status does not match its saved route.')
      ledger.db.prepare("UPDATE rebalance_jobs SET hash=?,fee=?,state=?,error='' WHERE id=? AND state NOT IN ('succeeded','failed')").run(result.payment_hash,String(BigInt(result.fee)),state,job.id)
      return {handled:true,message:state==='succeeded'?'channel rebalancing completed; refreshing usable liquidity':state==='failed'?'channel rebalancing failed; funding remains available after cooldown':'channel rebalancing in progress; existing salary channels remain available'}
    }catch{
      ledger.db.prepare("UPDATE rebalance_jobs SET state='unknown',error='outcome uncertain; recover the same native payment without resending' WHERE id=? AND state NOT IN ('succeeded','failed')").run(job.id)
      return {handled:true,message:'channel rebalancing outcome is uncertain; duplicate rebalancing and new funding are blocked'}
    }
  }
  async move(source:FiberChannel,destination:FiberChannel,amount:bigint,channels:FiberChannel[],donorFloor=this.liquidity.peerTarget):Promise<RebalanceResult>{
    const {fiber,ledger}=this.setup,p=this.policy
    if(!p.enabled)return {handled:false,message:'channel rebalancing is disabled'}
    if(!ready(source)||!ready(destination)||source.channel_id===destination.channel_id||amount<p.minimum||amount>p.maximum)throw new Error('Choose distinct ready CKB channels and a bounded rebalance amount.')
    const info=await fiber.call<{pubkey:string;chain_hash:string}>('node_info'),self=nodePublicKey(info.pubkey),maxFee=this.feeLimit(amount)
    const outbound=channels.reduce((sum,c)=>sum+channelSpendable(c),0n)
    if(outbound<maxFee+this.liquidity.nodeLow)return {handled:false,message:'aggregate outbound capital is low; rebalancing cannot add funds'}
    let route:FiberRouterHop[]|undefined,fee=0n
    let candidates:{pubkey:string;channel_outpoint:string}[][]=[]
    try{candidates=await this.paths(source,destination,self,info.chain_hash)}catch{/* No funds were submitted; unavailable gossip permits ordinary funding fallback. */}
    for(const hops of candidates){
      try{
        // Explicit circular routes need FNN's own expiry defaults; the smaller
        // invoice minimum can fail native route validation for a return hop.
        const built=await fiber.call<{router_hops:FiberRouterHop[]}>('build_router',{amount:ccc.numToHex(amount),hops_info:hops})
        fee=this.validate(built.router_hops,self,source,destination,amount,maxFee)
        const dry=await fiber.call<FiberPayment>('send_payment_with_router',{router:built.router_hops,keysend:true,dry_run:true})
        if(!/^0x[0-9a-f]+$/i.test(dry.fee)||BigInt(dry.fee)!==fee||dry.status==='Failed')continue
        route=built.router_hops;break
      }catch{/* A missing/unaffordable route does not authorize a different target. */}
    }
    if(!route){ledger.db.prepare('INSERT INTO rebalance_attempts VALUES(?,?,?) ON CONFLICT(destination) DO UPDATE SET checked_at=excluded.checked_at,message=excluded.message').run(destination.channel_id,Date.now(),'no affordable circular route');return {handled:false,message:'no affordable circular rebalance route; using funding fallback'}}
    // Re-read the actual channel balances after route discovery/dry-run.
    const fresh=(await fiber.call<{channels:FiberChannel[]}>('list_channels',{})).channels
    const donor=fresh.find(c=>c.channel_id===source.channel_id),target=fresh.find(c=>c.channel_id===destination.channel_id)
    if(!donor||!target||!ready(donor)||!ready(target))return {handled:false,message:'rebalance channel state changed; refresh before reallocating'}
    this.validate(route,self,donor,target,amount,maxFee)
    const freshTotal=fresh.reduce((sum,c)=>sum+channelSpendable(c),0n)
    if(freshTotal-fee<this.liquidity.nodeLow)return {handled:false,message:'aggregate outbound balance fell below the protected capital threshold'}
    if(nodePublicKey(donor.pubkey)!==nodePublicKey(target.pubkey)&&fresh.filter(c=>nodePublicKey(c.pubkey)===nodePublicKey(donor.pubkey)).reduce((sum,c)=>sum+channelSpendable(c),0n)-amount-fee<donorFloor)return {handled:false,message:'donor peer needs its remaining outbound liquidity for payments'}
    const id=randomUUID()
    ledger.db.exec('BEGIN IMMEDIATE')
    try{
      const budget=this.budget()
      const recent=ledger.db.prepare('SELECT checked_at FROM rebalance_attempts WHERE destination=?').get(destination.channel_id)
      if((recent&&Date.now()-Number(recent.checked_at)<p.cooldown*1000)||ledger.db.prepare("SELECT 1 FROM rebalance_jobs WHERE state IN ('submitting','pending','unknown')").get()||ledger.db.prepare("SELECT 1 FROM liquidity_channel_jobs WHERE state IN ('opening','pending','unknown')").get()||ledger.db.prepare("SELECT 1 FROM recipient_channels WHERE state IN ('opening','channel-pending','unknown')").get()||ledger.db.prepare("SELECT 1 FROM node_funding_jobs WHERE state IN ('opening','pending','unknown')").get()||ledger.db.prepare("SELECT 1 FROM channel_recycling WHERE state<>'done'").get()||ledger.db.prepare("SELECT 1 FROM channel_migrations WHERE phase NOT IN ('done','failed')").get()||budget.count>=p.dailyAttempts||budget.reserved+maxFee>p.dailyFee){ledger.db.exec('ROLLBACK');return {handled:false,message:'rebalance is pending, cooling down, or its daily operator fee/attempt budget is exhausted'}}
      ledger.db.prepare("INSERT INTO rebalance_jobs(id,source,destination,public_key,amount,max_fee,expected_fee,route,state,created_at) VALUES(?,?,?,?,?,?,?,?,'submitting',?)").run(id,source.channel_id,destination.channel_id,nodePublicKey(destination.pubkey),String(amount),String(maxFee),String(fee),JSON.stringify(route),Date.now())
      ledger.db.prepare('INSERT INTO rebalance_attempts VALUES(?,?,?) ON CONFLICT(destination) DO UPDATE SET checked_at=excluded.checked_at,message=excluded.message').run(destination.channel_id,Date.now(),'circular payment submitted')
      ledger.db.exec('COMMIT')
    }catch(error){ledger.db.exec('ROLLBACK');throw error}
    try{
      const sent=await fiber.call<FiberPayment>('send_payment_with_router',{router:route,keysend:true,custom_records:{'0x7461':ccc.hexFrom(new TextEncoder().encode(ref(id)))}})
      if(!/^0x[0-9a-f]{64}$/i.test(sent.payment_hash))throw new Error('Unexpected rebalance hash.')
      ledger.db.prepare("UPDATE rebalance_jobs SET hash=?,state='pending' WHERE id=? AND state='submitting'").run(sent.payment_hash,id)
    }catch{ledger.db.prepare("UPDATE rebalance_jobs SET state='unknown',error='lost submission reply; never resend' WHERE id=? AND state='submitting'").run(id)}
    return this.reconcile(ledger.db.prepare('SELECT * FROM rebalance_jobs WHERE id=?').get(id) as unknown as Job)
  }
  async once(channels:FiberChannel[],peers:PeerLiquidity[]):Promise<RebalanceResult>{
    const {db}=this.setup.ledger,p=this.policy
    if(db.prepare("SELECT 1 FROM channel_migrations WHERE phase NOT IN ('done','failed')").get())return {handled:true,message:'preserving channel balances during the saved migration'}
    const pending=db.prepare("SELECT * FROM rebalance_jobs WHERE state IN ('submitting','pending','unknown')").get() as unknown as Job|undefined
    if(pending)return this.reconcile(pending)
    if(!p.enabled)return {handled:false,message:'channel rebalancing disabled'}
    const budget=this.budget()
    if(budget.count>=p.dailyAttempts||budget.reserved>p.dailyFee)return {handled:false,message:'rebalance daily budget reached; funding fallback remains available'}
    const usable=channels.filter(ready)
    const cooling=(channel:FiberChannel)=>Date.now()-Number(db.prepare('SELECT checked_at FROM rebalance_attempts WHERE destination=?').get(channel.channel_id)?.checked_at??0)<p.cooldown*1000
    const aggregate=(key:string)=>usable.filter(c=>nodePublicKey(c.pubkey)===key).reduce((sum,c)=>sum+channelSpendable(c),0n)
    // First move genuine surplus across peers, protecting each donor's target.
    for(const peer of peers.filter(peer=>peer.available<peer.low)){
      for(const target of usable.filter(c=>nodePublicKey(c.pubkey)===peer.publicKey&&!cooling(c)&&incoming(c)>=p.minimum)){
        for(const donor of usable.filter(c=>nodePublicKey(c.pubkey)!==peer.publicKey).sort((a,b)=>channelSpendable(a)>channelSpendable(b)?-1:1)){
          const key=nodePublicKey(donor.pubkey),floor=peers.find(item=>item.publicKey===key)?.target??this.liquidity.peerTarget
          const spare=aggregate(key)-floor-p.fee,amount=minimum(peer.target-peer.available,channelSpendable(donor)-p.channelReserve-p.fee,incoming(target),p.maximum,spare)
          if(amount<p.minimum)continue
          const result=await this.move(donor,target,amount,channels,floor)
          if(result.handled)return result
          break
        }
      }
    }
    // Then consolidate parallel channels for FNN's single-part keysend.
    for(const peer of peers){
      const own=usable.filter(c=>nodePublicKey(c.pubkey)===peer.publicKey).sort((a,b)=>channelSpendable(a)>channelSpendable(b)?-1:1),target=own[0]
      if(!target||cooling(target)||channelSpendable(target)>=p.singleTarget||peer.available<p.singleTarget+p.fee)continue
      for(const donor of own.slice(1)){
        const amount=minimum(p.singleTarget-channelSpendable(target),channelSpendable(donor)-p.channelReserve-p.fee,incoming(target),p.maximum)
        if(amount<p.minimum)continue
        const result=await this.move(donor,target,amount,channels)
        if(result.handled)return result
      }
    }
    return {handled:false,message:'no useful affordable rebalance; funding fallback remains available'}
  }
}
