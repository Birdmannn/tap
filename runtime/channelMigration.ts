import {randomUUID} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'
import {FiberClient,channelSpendable} from './fiber.ts'
import type {FiberChannel,FiberPayment,FiberRouterHop} from './fiber.ts'
import type {TreasurySetup} from './treasurySetup.ts'
import type {LiquidityPolicy} from './liquidityPolicy.ts'
import {PersonalNodeFunding} from './nodeFunding.ts'
import {migrationPolicy} from './migrationPolicy.ts'
import type {MigrationPolicy} from './migrationPolicy.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'
import {migrationDonors} from './migrationGuards.ts'

type Job={id:string;public_key:string;owner:string;tap_key:string;old_id:string;old_point:string;old_kind:string;old_job:string;amount:string;accept_amount:string;fee_limit:string;phase:string;before_ids:string;temporary_id:string|null;new_id:string|null;new_point:string|null;accept_state:string;baseline:string|null;verified_min:string|null;operator_lock:string;recipient_lock:string;close_hash:string|null;created_at:number;donor_ids:string;reuse:number}
type Payment={id:string;migration_id:string;amount:string;max_fee:string;expected_fee:string;route:string;hash:string|null;status:string;fee:string|null;created_at:number}
type Info={pubkey:string;chain_hash:string;features?:string[]}
const ckb=ccc.fixedPointFrom,reserve=ckb('100'),point=(s:unknown):s is string=>typeof s==='string'&&/^0x[0-9a-f]{72}$/i.test(s)
const ready=(c:FiberChannel)=>c.state.state_name==='ChannelReady'&&c.enabled&&!c.funding_udt_type_script&&!c.is_one_way&&point(c.channel_outpoint)
const quiet=(c:FiberChannel)=>Array.isArray(c.pending_tlcs)&&c.pending_tlcs.length===0&&BigInt(c.offered_tlc_balance)===0n&&c.received_tlc_balance!==undefined&&BigInt(c.received_tlc_balance)===0n
const reference=(id:string)=>`tap-migration:${id}`
const outpoint=(s:string)=>ccc.OutPoint.from({txHash:s.slice(0,66),index:Number(BigInt(`0x${s.slice(66).match(/../g)!.reverse().join('')}`))})
const minimum=(...n:bigint[])=>n.reduce((a,b)=>a<b?a:b)

export class ChannelMigration {
  private running=false
  constructor(readonly setup:TreasurySetup,readonly liquidity:LiquidityPolicy,readonly policy:MigrationPolicy=migrationPolicy(),private readonly recipientFor=(profile:TreasurySetup['connections'][number])=>new FiberClient(profile.walletRpcUrl??profile.rpcUrl,profile.walletToken??profile.token)){}
  private record(id:string,error:string){this.setup.ledger.db.prepare("UPDATE channel_migrations SET error=?,updated_at=? WHERE id=? AND phase NOT IN ('done','failed')").run(error,Date.now(),id)}
  private profile(publicKey:string){
    const profile=this.setup.connections.find(p=>p.publicKey===publicKey&&p.acceptTapChannels&&p.allowWalletOperations)
    const db=this.setup.ledger.db
    const grant=db.prepare("SELECT 1 FROM sqlite_master WHERE name='node_read_owners'").get()?db.prepare('SELECT owner FROM node_read_owners WHERE public_key=?').get(publicKey):undefined
    if(!profile||!grant||(profile.ownerLockHash&&profile.ownerLockHash!==grant.owner)||(!profile.ownerLockHash&&!profile.allowLocalOwnerEnrollment))throw new Error('Migration needs an operator-approved recipient and its enrolled owner.')
    return {profile,owner:grant.owner as string,node:this.recipientFor(profile)}
  }
  private async identity(publicKey:string){
    const approved=this.profile(publicKey),{fiber,client}=this.setup
    const [tap,peer,genesis]=await Promise.all([fiber.call<Info>('node_info'),approved.node.call<Info>('node_info'),client.getHeaderByNumberNoCache(0)])
    if(client.addressPrefix!=='ckt'||!genesis||tap.chain_hash!==genesis.hash||peer.chain_hash!==genesis.hash||nodePublicKey(peer.pubkey)!==publicKey||!(tap.features??[]).some(f=>f.startsWith('CHANNEL_V2'))||!(peer.features??[]).some(f=>f.startsWith('CHANNEL_V2')))throw new Error('Channel migration requires the approved V2 CKB testnet nodes.')
    return {...approved,tapKey:nodePublicKey(tap.pubkey)}
  }
  private async channels(node:FiberClient){const a=await node.call<{channels:FiberChannel[]}>('list_channels',{include_closed:true}),b=await node.call<{channels:FiberChannel[]}>('list_channels',{only_pending:true});return [...new Map([...a.channels,...b.channels].map(c=>[c.channel_id,c])).values()]}
  private pair(local:FiberChannel,remote:FiberChannel,peerKey:string,tapKey:string){
    if(!ready(local)||!ready(remote)||!quiet(local)||!quiet(remote)||local.channel_outpoint!==remote.channel_outpoint||nodePublicKey(local.pubkey)!==peerKey||nodePublicKey(remote.pubkey)!==tapKey||local.is_acceptor!==false||remote.is_acceptor!==true||BigInt(local.local_balance)!==BigInt(remote.remote_balance??'-1')||BigInt(local.remote_balance??'-1')!==BigInt(remote.local_balance))throw new Error('Migration channel balances or pending updates have not settled on both nodes.')
  }
  private busy(){return this.setup.ledger.db.prepare("SELECT 1 FROM channel_migrations WHERE phase NOT IN ('done','failed') UNION ALL SELECT 1 FROM liquidity_channel_jobs WHERE state IN ('opening','pending','unknown') UNION ALL SELECT 1 FROM recipient_channels WHERE state IN ('opening','channel-pending','unknown') UNION ALL SELECT 1 FROM node_funding_jobs WHERE state IN ('opening','pending','unknown') UNION ALL SELECT 1 FROM rebalance_jobs WHERE state IN ('submitting','pending','unknown') UNION ALL SELECT 1 FROM channel_recycling WHERE state<>'done' UNION ALL SELECT 1 FROM operator_capital_jobs WHERE state NOT IN ('done','failed') UNION ALL SELECT 1 FROM wallet_transfers WHERE status NOT IN ('succeeded','failed') LIMIT 1").get()}
  private pendingSalary(publicKey:string,channelId:string){return this.setup.ledger.db.prepare("SELECT 1 FROM salary_deliveries s LEFT JOIN salary_routes r ON r.id=s.id WHERE s.public_key=? AND s.status IN ('reserved','submitting','pending','unknown') AND (r.id IS NULL OR r.channel_id=?) LIMIT 1").get(publicKey,channelId)}
  private budget(){return this.setup.ledger.db.prepare("SELECT amount FROM liquidity_channel_jobs WHERE state NOT IN ('failed','reconciled','recycled','migrated') UNION ALL SELECT tap_amount AS amount FROM node_funding_jobs WHERE state<>'failed' UNION ALL SELECT amount FROM channel_migrations WHERE phase<>'failed' AND retired=0").all().reduce((n,r)=>n+BigInt(r.amount as string),0n)}
  private managed(channelId:string){
    const db=this.setup.ledger.db
    const ordinary=db.prepare("SELECT id FROM liquidity_channel_jobs WHERE channel_id=? AND state='ready'").get(channelId)
    if(ordinary)return {kind:'liquidity',id:ordinary.id as string}
    const migrated=db.prepare("SELECT id FROM channel_migrations WHERE new_id=? AND phase='done' AND retired=0 AND amount<>'0'").get(channelId)
    return migrated?{kind:'migration',id:migrated.id as string}:undefined
  }
  async recipientWallet(node:FiberClient){return new PersonalNodeFunding(this.setup,this.liquidity).confirmedWallet(node)}
  async confirmedChannel(channel:FiberChannel){
    if(!point(channel.channel_outpoint))return false
    const {client}=this.setup,p=outpoint(channel.channel_outpoint),tx=await client.getTransactionNoCache(p.txHash)
    const header=tx?.status==='committed'&&tx.blockHash?await client.getHeaderByHash(tx.blockHash):undefined,tip=await client.getTipHeader()
    if(!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==tx!.blockHash)return false
    const output=tx!.transaction.outputs[Number(p.index)]
    if(!output||output.type||tx!.transaction.outputsData[Number(p.index)]!=='0x'||output.capacity!==BigInt(channel.local_balance)+BigInt(channel.remote_balance??'0')+reserve*2n)throw new Error('Migration requires confirmed V2 funding with two 100 CKB storage reserves.')
    return Boolean(await client.getCellLiveNoCache(p,true))
  }
  async start(publicKey:string,channels:FiberChannel[],wallet:bigint,installment=1n):Promise<string>{
    if(!this.policy.enabled)return 'balance-preserving channel migration is disabled'
    if(this.running)return 'channel migration is being checked'
    this.running=true
    try{
      const {ledger,fiber}=this.setup,db=ledger.db,p=this.liquidity
      if(this.busy())return 'waiting for existing payments or channel operations before migration'
      const active=channels.filter(c=>c.state.state_name!=='Closed')
      if(installment<=0n)throw new Error('A positive next salary installment is required.')
      if(active.some(c=>c.state.state_name!=='ChannelReady'))return 'waiting for pending channel funding before migration'
      const old=channels.filter(c=>nodePublicKey(c.pubkey)===publicKey&&ready(c)&&quiet(c)&&c.is_acceptor===false&&channelSpendable(c)<installment&&this.managed(c.channel_id)).sort((a,b)=>BigInt(a.created_at??'0')<BigInt(b.created_at??'0')?-1:1)[0]
      if(!old)return 'no depleted operator-funded channel needs balance migration'
      if(this.pendingSalary(publicKey,old.channel_id))return 'waiting for the old channel salary outcome before reconciliation'
      const approved=await this.identity(publicKey),remote=await this.channels(approved.node),peer=remote.find(c=>c.channel_id===old.channel_id)
      if(!peer)throw new Error('Recipient does not report the old channel.')
      this.pair(old,peer,publicKey,approved.tapKey)
      if(!await this.confirmedChannel(old))return 'waiting for six canonical confirmations on the old channel funding'
      const rawRate=peer.tlc_fee_proportional_millionths
      if(typeof rawRate!=='string'||!/^0x[0-9a-f]+$/i.test(rawRate)||BigInt(rawRate)>2000n)return 'recipient routing fees exceed the automatic migration policy'
      const total=BigInt(old.local_balance)+BigInt(old.remote_balance!),rate=BigInt(rawRate)
      if((total*rate+999999n)/1_000_000n+(rate?128n:0n)>this.policy.fee)return 'migration fee budget needs operator capacity before a replacement is funded'
      const possible=channels.filter(c=>c.channel_id!==old.channel_id&&nodePublicKey(c.pubkey)===publicKey&&ready(c)&&quiet(c)&&c.is_acceptor===false&&this.managed(c.channel_id)&&!this.pendingSalary(publicKey,c.channel_id)&&channelSpendable(c)>0n)
      const capacity=possible.reduce((n,c)=>n+channelSpendable(c),0n)
      // Prefer already-funded next channels. A group can share the migration
      // while its unreserved buffers continue delivering salary.
      const donors=capacity>=BigInt(old.remote_balance!)+this.policy.fee+installment*2n?possible:[]
      for(const donor of donors){const other=remote.find(c=>c.channel_id===donor.channel_id);if(!other)throw new Error('Recipient does not report a migration donor.');this.pair(donor,other,publicKey,approved.tapKey);if(!await this.confirmedChannel(donor))return 'waiting for six canonical confirmations on prefunded migration channels'}
      if(!donors.length&&(active.length>=p.maxChannels||active.filter(c=>nodePublicKey(c.pubkey)===publicKey).length>p.maxPeerChannels))return 'a spare channel slot is required to preserve the existing fiber balance'
      const amount=donors.length?0n:BigInt(old.local_balance)+BigInt(old.remote_balance!)+p.channelFunding+this.policy.fee
      if(amount>this.policy.maximumFunding)return 'replacement capacity exceeds the configured migration ceiling'
      if(!donors.length&&wallet<amount+p.walletReserve+p.walletFeeBuffer)return 'operator capital is required for the larger replacement; existing user funds remain in fiber'
      // Only the recipient's storage reserve is contributed, not new salary.
      if(!donors.length){
        if(reserve>ckb(approved.profile.acceptanceFundingCkb??'1000'))throw new Error('Recipient reserve contribution exceeds its operator permission.')
        const available=await this.recipientWallet(approved.node)
        if(available.confirming||available.amount<reserve+ckb(approved.profile.autoFundingReserveCkb??'200')+ckb('1'))return 'waiting for confirmed recipient storage-reserve capacity'
      }
      const [operatorLock,recipientLock]=await Promise.all([fiber.fundingLock(),approved.node.fundingLock()])
      if(operatorLock.eq(recipientLock))throw new Error('Migration wallets must be separate.')
      const fresh=await this.channels(fiber),current=fresh.find(c=>c.channel_id===old.channel_id)
      if(!current||!quiet(current)||!ready(current)||current.channel_outpoint!==old.channel_outpoint||BigInt(current.local_balance)+BigInt(current.remote_balance??'0')!==BigInt(old.local_balance)+BigInt(old.remote_balance!))return 'channel changed while preparing migration; checking again'
      const managed=this.managed(old.channel_id);if(!managed)return 'old funding record changed; migration deferred'
      const id=randomUUID(),now=Date.now();let acquired=false
      db.exec('BEGIN IMMEDIATE')
      try{
        const recent=db.prepare('SELECT created_at FROM channel_migrations WHERE public_key=? AND created_at>=? ORDER BY created_at DESC').all(publicKey,now-86400_000)
        if(!this.busy()&&!this.pendingSalary(publicKey,old.channel_id)&&donors.every(c=>!this.pendingSalary(publicKey,c.channel_id))&&this.profile(publicKey).owner===approved.owner&&this.budget()+amount<=p.fundingBudget&&recent.length<24&&(!recent[0]||now-Number(recent[0].created_at)>=300_000)){
          db.prepare("INSERT INTO channel_migrations(id,public_key,owner,tap_key,old_id,old_point,old_kind,old_job,amount,accept_amount,fee_limit,phase,before_ids,operator_lock,recipient_lock,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,'opening',?,?,?,?,?)").run(id,publicKey,approved.owner,approved.tapKey,old.channel_id,old.channel_outpoint!,managed.kind,managed.id,String(amount),String(reserve),String(this.policy.fee),JSON.stringify(fresh.map(c=>c.channel_id)),JSON.stringify(operatorLock),JSON.stringify(recipientLock),now,now);acquired=true
          if(donors.length)db.prepare("UPDATE channel_migrations SET phase='migrating',reuse=1,accept_amount='0',donor_ids=?,new_id=?,new_point=? WHERE id=?").run(JSON.stringify(donors.map(c=>c.channel_id)),donors[0].channel_id,donors[0].channel_outpoint!,id)
        }
        db.exec('COMMIT')
      }catch(e){db.exec('ROLLBACK');throw e}
      if(!acquired)return 'migration is pending, cooling down, or needs more operator funding budget'
      if(donors.length)return 'reconciling the exhausted channel through prefunded channels; salary keeps using their available buffers'
      try{
        const opened=await fiber.call<{temporary_channel_id:string}>('open_channel',{pubkey:publicKey,funding_amount:ccc.numToHex(amount),public:false,funding_fee_rate:'0x3e8'})
        if(!/^0x[0-9a-f]{64}$/i.test(opened.temporary_channel_id))throw new Error('Unexpected migration channel reference.')
        db.prepare("UPDATE channel_migrations SET phase='funding',temporary_id=?,updated_at=? WHERE id=? AND phase='opening'").run(opened.temporary_channel_id,Date.now(),id)
      }catch{this.record(id,'opening response uncertain; recovering the existing native channel without resending')}
      return 'funding a larger replacement while the old balance stays available in fiber'
    }catch(e){return e instanceof Error?e.message:'channel migration preparation is unavailable'}finally{this.running=false}
  }
  private async recoverPayment(payment:Payment){
    const {fiber,ledger}=this.setup,db=ledger.db
    try{
      const result=payment.hash?await fiber.get(payment.hash):await fiber.findKeysend(reference(payment.id))
      if(!result||!/^0x[0-9a-f]{64}$/i.test(result.payment_hash)||(payment.hash&&result.payment_hash!==payment.hash)||!/^0x[0-9a-f]+$/i.test(result.fee)||BigInt(result.fee)>BigInt(payment.max_fee))throw new Error('Migration payment outcome is uncertain.')
      const status=['Success','Succeeded'].includes(result.status)?'succeeded':result.status==='Failed'?'failed':['Created','Inflight','InFlight'].includes(result.status)?'pending':'unknown'
      if(status==='unknown'||(status==='failed'&&BigInt(result.fee)!==0n)||(status==='succeeded'&&BigInt(result.fee)!==BigInt(payment.expected_fee)))throw new Error('Migration payment fee/status requires reconciliation.')
      db.prepare("UPDATE channel_migration_payments SET hash=?,status=?,fee=? WHERE id=? AND status NOT IN ('succeeded','failed')").run(result.payment_hash,status,String(BigInt(result.fee)),payment.id)
      return status
    }catch{db.prepare("UPDATE channel_migration_payments SET status='unknown' WHERE id=? AND status NOT IN ('succeeded','failed')").run(payment.id);return 'unknown'}
  }
  private async move(job:Job,old:FiberChannel,replacement:FiberChannel,recipientOld:FiberChannel,totalDonorCapacity:bigint){
    const {fiber,ledger}=this.setup,db=ledger.db,p=this.policy
    const rows=db.prepare('SELECT * FROM channel_migration_payments WHERE migration_id=? ORDER BY created_at').all(job.id) as unknown as Payment[]
    if(rows.length>=128)throw new Error('Migration part limit reached; keep both channels open for reconciliation.')
    const pending=rows.find(r=>['submitting','pending','unknown'].includes(r.status))
    if(pending){await this.recoverPayment(pending);return 'checking the existing balance migration payment'}
    const failures=rows.filter(r=>r.status==='failed')
    if(failures.length>=3)return 'migration route failed; waiting for operator reconciliation without closing either channel'
    if(failures.some(r=>Date.now()-r.created_at<60_000&&(JSON.parse(r.route) as FiberRouterHop[])[0]?.channel_outpoint===replacement.channel_outpoint))throw new Error('route unavailable: donor is in bounded retry cooldown')
    const spent=rows.filter(r=>r.status==='succeeded').reduce((n,r)=>n+BigInt(r.fee??'0'),0n),remainingFee=BigInt(job.fee_limit)-spent
    const dayFee=db.prepare("SELECT max_fee,fee,status FROM channel_migration_payments WHERE created_at>=? OR status IN ('submitting','pending','unknown')").all(Date.now()-86400_000).reduce((n,r)=>n+(r.status==='failed'?0n:BigInt((r.status==='succeeded'?r.fee:r.max_fee) as string)),0n)
    const previous=rows.filter(r=>r.status==='succeeded'&&(JSON.parse(r.route) as FiberRouterHop[])[0]?.channel_outpoint===replacement.channel_outpoint).at(-1)
    const requested=minimum(BigInt(old.remote_balance!),p.chunk,channelSpendable(replacement)*1_000_000n/(1_000_000n+BigInt(recipientOld.tlc_fee_proportional_millionths??'0x7d0')))
    if(requested<=0n)throw new Error('route unavailable: donor has no migration capacity')
    let amount=requested
    let built:{router_hops:FiberRouterHop[]}|undefined
    // FNN may reject a large circular route even when balances suffice. Probe
    // smaller amounts before committing a payment; only route rejection permits
    // this adaptation, never an ambiguous submission or a network timeout.
    for(let attempt=0;attempt<12;attempt++)try{
      built=await fiber.call<{router_hops:FiberRouterHop[]}>('build_router',{amount:ccc.numToHex(amount),hops_info:[{pubkey:job.public_key,channel_outpoint:replacement.channel_outpoint},{pubkey:job.tap_key,channel_outpoint:old.channel_outpoint}]});break
    }catch(error){
      if(!(error instanceof Error)||!/RPC rejected build_router \(-32000\)|route unavailable/i.test(error.message))throw error
      if(amount<=1n)break
      amount=minimum(amount/2n,ckb('100'))
    }
    // The pathfinder can conservatively reject draining the final balance.
    // Reuse native route expiries, quote the peer's exact (rounded-up) fee and
    // ask send_payment_with_router to validate an explicit full-balance route.
    // No balance is changed by this dry run.
    let plannedPreview:FiberPayment|undefined
    const template=built?.router_hops??(previous?JSON.parse(previous.route) as FiberRouterHop[]:undefined)
    const rawRate=recipientOld.tlc_fee_proportional_millionths
    if(template?.length===2&&typeof rawRate==='string'&&/^0x[0-9a-f]+$/i.test(rawRate)){
      const exactFee=(requested*BigInt(rawRate)+999999n)/1_000_000n
      const maximum=minimum(remainingFee,(requested*2000n+999999n)/1_000_000n,p.dailyFee>dayFee?p.dailyFee-dayFee:0n)
      if(exactFee<=maximum){
        const exact=template.map((hop,i)=>({...hop,amount_received:ccc.numToHex(requested+(i===0?exactFee:0n))}))
        try{
          const dry=await fiber.call<FiberPayment>('send_payment_with_router',{router:exact,keysend:true,dry_run:true})
          if(dry.status==='Created'&&/^0x[0-9a-f]+$/i.test(dry.fee)&&BigInt(dry.fee)===exactFee){built={router_hops:exact};amount=requested;plannedPreview=dry}
        }catch(error){if(!(error instanceof Error)||!/RPC rejected send_payment_with_router \(-32000\)/.test(error.message))throw error}
      }
    }
    if(!built)throw new Error('No affordable circular migration route is available; both channels remain open.')
    const maximum=minimum(remainingFee,(amount*2000n+999999n)/1_000_000n,p.dailyFee>dayFee?p.dailyFee-dayFee:0n)
    const route=built.router_hops
    if(!Array.isArray(route)||route.length!==2||route[0].channel_outpoint!==replacement.channel_outpoint||route[1].channel_outpoint!==job.old_point||nodePublicKey(route[0].target)!==job.public_key||nodePublicKey(route[1].target)!==job.tap_key||BigInt(route[1].amount_received)!==amount||route.some(h=>!/^0x[0-9a-f]+$/i.test(h.amount_received)||!/^0x[0-9a-f]+$/i.test(h.incoming_tlc_expiry)||BigInt(h.incoming_tlc_expiry)<=0n||BigInt(h.incoming_tlc_expiry)>7n*86400_000n))throw new Error('Migration route does not match the saved old and replacement channels.')
    const fee=BigInt(route[0].amount_received)-amount
    // Salary may legitimately use part of the new buffer while its funding
    // confirms. Preserve enough capacity for ALL remaining principal and fees;
    // do not freeze a safe migration because that salary has already been paid.
    if(fee<0n||fee>maximum||channelSpendable(replacement)<amount+fee||totalDonorCapacity<BigInt(old.remote_balance!)+remainingFee)throw new Error('Migration fee or remaining principal capacity exceeds policy.')
    const preview=plannedPreview??await fiber.call<FiberPayment>('send_payment_with_router',{router:route,keysend:true,dry_run:true})
    if(preview.status==='Failed'||!/^0x[0-9a-f]+$/i.test(preview.fee)||BigInt(preview.fee)!==fee)throw new Error('Native migration route preview failed.')
    const id=`${job.id}:${rows.length}`
    // Persist the exact route and recovery reference before sending once.
    db.exec('BEGIN IMMEDIATE')
    try{
      if(db.prepare("SELECT 1 FROM channel_migration_payments WHERE migration_id=? AND status IN ('submitting','pending','unknown')").get(job.id)){db.exec('ROLLBACK');return 'waiting for the existing migration part'}
      db.prepare("INSERT INTO channel_migration_payments(id,migration_id,amount,max_fee,expected_fee,route,status,created_at) VALUES(?,?,?,?,?,?,'submitting',?)").run(id,job.id,String(amount),String(maximum),String(fee),JSON.stringify(route),Date.now());db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
    try{
      const sent=await fiber.call<FiberPayment>('send_payment_with_router',{router:route,keysend:true,custom_records:{'0x7461':ccc.hexFrom(new TextEncoder().encode(reference(id)))}})
      if(!/^0x[0-9a-f]{64}$/i.test(sent.payment_hash))throw new Error('Unexpected migration payment reference.')
      db.prepare("UPDATE channel_migration_payments SET hash=?,status='pending' WHERE id=?").run(sent.payment_hash,id)
    }catch{db.prepare("UPDATE channel_migration_payments SET status='unknown' WHERE id=?").run(id)}
    await this.recoverPayment(db.prepare('SELECT * FROM channel_migration_payments WHERE id=?').get(id) as unknown as Payment)
    return 'moving existing user balance into the replacement channel; this is not new salary'
  }
  async progress():Promise<string|undefined>{
    if(this.running)return 'channel migration is being checked'
    const db=this.setup.ledger.db,job=db.prepare("SELECT * FROM channel_migrations WHERE phase NOT IN ('done','failed')").get() as unknown as Job|undefined
    if(!job)return
    this.running=true
    let failed=false
    try{
      const {fiber,client}=this.setup,approved=await this.identity(job.public_key)
      if(approved.owner!==job.owner||approved.tapKey!==job.tap_key)throw new Error('Saved migration owner or node identity changed.')
      const [local,peer]=await Promise.all([this.channels(fiber),this.channels(approved.node)])
      const old=local.find(c=>c.channel_id===job.old_id),otherOld=peer.find(c=>c.channel_id===job.old_id)
      if(!old||!otherOld||old.channel_outpoint!==job.old_point)throw new Error('Saved old channel is missing from native history.')
      const before=new Set(JSON.parse(job.before_ids) as string[])
      const known=job.new_id?local.find(c=>c.channel_id===job.new_id):undefined
      const candidates=local.filter(c=>nodePublicKey(c.pubkey)===job.public_key&&c.is_acceptor===false&&!c.funding_udt_type_script&&!c.is_one_way&&(known?c.channel_id===known.channel_id:!before.has(c.channel_id)))
      if(candidates.length!==1)throw new Error('Replacement opening outcome requires reconciliation; no duplicate channel will be opened.')
      const replacement=candidates[0],otherNew=peer.find(c=>c.channel_id===replacement.channel_id||c.channel_id===job.temporary_id)
      db.prepare('UPDATE channel_migrations SET new_id=?,new_point=?,updated_at=? WHERE id=?').run(replacement.channel_id,replacement.channel_outpoint??null,Date.now(),job.id)
      if(replacement.state.state_name==='Closed'){
        if(replacement.state.state_flags==='FUNDING_ABORTED'&&!replacement.channel_outpoint&&(!otherNew||(!otherNew.channel_outpoint&&otherNew.state.state_name==='Closed'&&otherNew.state.state_flags==='FUNDING_ABORTED'))&&old.state.state_name==='ChannelReady'&&otherOld.state.state_name==='ChannelReady'){
          db.prepare("UPDATE channel_migrations SET phase='failed',error='replacement aborted before funding; old balance remains available' WHERE id=?").run(job.id)
          return 'replacement funding aborted safely; old channel remains available'
        }
        throw new Error('Replacement is closed; migration requires operator reconciliation.')
      }
      if(['opening','funding'].includes(job.phase)){
        if(!ready(replacement)||!otherNew||!ready(otherNew)){
          if(otherNew?.state.state_name==='NegotiatingFunding'&&otherNew.is_acceptor&&nodePublicKey(otherNew.pubkey)===job.tap_key&&!job.accept_state){
            if(db.prepare("UPDATE channel_migrations SET accept_state='submitting' WHERE id=? AND accept_state=''").run(job.id).changes)try{
              const accepted=await approved.node.call<{channel_id:string}>('accept_channel',{temporary_channel_id:otherNew.channel_id,funding_amount:ccc.numToHex(BigInt(job.accept_amount))})
              if(!/^0x[0-9a-f]{64}$/i.test(accepted.channel_id))throw new Error('Unexpected acceptance reference.')
              db.prepare("UPDATE channel_migrations SET new_id=?,accept_state='accepted' WHERE id=?").run(accepted.channel_id,job.id)
            }catch{db.prepare("UPDATE channel_migrations SET accept_state='unknown' WHERE id=?").run(job.id)}
          }
          return 'waiting for the larger replacement channel to become ready; old funds stay in fiber'
        }
        this.pair(old,otherOld,job.public_key,job.tap_key);this.pair(replacement,otherNew,job.public_key,job.tap_key)
        if(!await this.confirmedChannel(replacement))return 'waiting for six canonical confirmations on replacement funding before migration'
        const donorIds=[replacement.channel_id]
        for(const donor of local.filter(c=>c.channel_id!==job.old_id&&c.channel_id!==replacement.channel_id&&nodePublicKey(c.pubkey)===job.public_key&&ready(c)&&quiet(c)&&c.is_acceptor===false&&this.managed(c.channel_id))){
          const other=peer.find(c=>c.channel_id===donor.channel_id)
          if(!other||!ready(other)||!quiet(other))continue
          this.pair(donor,other,job.public_key,job.tap_key)
          if(await this.confirmedChannel(donor))donorIds.push(donor.channel_id)
        }
        // Salary stays pinned away from the old channel and reserves only the
        // migration principal in donors, leaving their salary buffer usable.
        db.prepare("UPDATE channel_migrations SET phase='migrating',donor_ids=?,updated_at=? WHERE id=? AND phase IN ('opening','funding')").run(JSON.stringify(donorIds),Date.now(),job.id)
        return 'replacement ready; preparing balance migration alongside salary'
      }
      if(!otherNew)throw new Error('Recipient replacement channel is missing.')
      this.pair(replacement,otherNew,job.public_key,job.tap_key)
      const pending=db.prepare("SELECT * FROM channel_migration_payments WHERE migration_id=? AND status IN ('submitting','pending','unknown')").get(job.id) as unknown as Payment|undefined
      if(pending){await this.recoverPayment(pending);return 'verifying the existing migration payment before proceeding'}
      const donorIds=migrationDonors(job)
      const donors=donorIds.map(id=>local.find(c=>c.channel_id===id))
      if(donors.some(c=>!c))throw new Error('Saved migration donor is missing from native history.')
      const protectedIds=new Set([job.old_id,...donorIds])
      const currentBalance=peer.filter(c=>protectedIds.has(c.channel_id)).reduce((n,c)=>n+channelSpendable(c),0n)
      const fees=db.prepare("SELECT fee FROM channel_migration_payments WHERE migration_id=? AND status='succeeded'").all(job.id).reduce((n,r)=>n+BigInt(r.fee as string),0n)
      if(['closing','settling','confirming'].includes(job.phase)){
        if(old.state.state_name!=='Closed'||otherOld.state.state_name!=='Closed'||!old.state.state_flags?.split('|').includes('COOPERATIVE')||old.shutdown_transaction_hash!==otherOld.shutdown_transaction_hash||!/^0x[0-9a-f]{64}$/i.test(old.shutdown_transaction_hash??''))return 'waiting for the verified empty old channel to settle cooperatively'
        if(job.phase!=='confirming'){
          db.prepare("UPDATE channel_migrations SET phase='confirming',updated_at=? WHERE id=? AND phase IN ('closing','settling')").run(Date.now(),job.id)
          return 'old channel is closed on both nodes; normal sends resume while settlement confirmations are checked'
        }
        const tx=await client.getTransactionNoCache(old.shutdown_transaction_hash! as ccc.Hex),header=tx?.status==='committed'&&tx.blockHash?await client.getHeaderByHash(tx.blockHash):undefined,tip=await client.getTipHeader()
        if(!header||tip.number-header.number<5n||(await client.getHeaderByNumberNoCache(header.number))?.hash!==tx!.blockHash)return 'waiting for six canonical confirmations on the migrated channel closure'
        const transaction=tx!.transaction,operatorLock=ccc.Script.from(JSON.parse(job.operator_lock)),recipientLock=ccc.Script.from(JSON.parse(job.recipient_lock))
        if(transaction.inputs.length!==1||!transaction.inputs[0].previousOutput.eq(outpoint(job.old_point))||transaction.outputs.length!==2||transaction.outputsData.some(d=>d!=='0x')||transaction.outputs.some(o=>o.type))throw new Error('Migration closure transaction does not match the saved channel.')
        const returned=transaction.outputs.filter(o=>o.lock.eq(recipientLock)),operator=transaction.outputs.filter(o=>o.lock.eq(operatorLock))
        if(returned.length!==1||returned[0].capacity!==reserve||operator.length!==1||job.verified_min===null)throw new Error('Migration settlement did not preserve spendable funds; only storage reserve may return on-chain.')
        db.exec('BEGIN IMMEDIATE')
        try{
          db.prepare("UPDATE channel_migrations SET phase='done',close_hash=?,error='',updated_at=? WHERE id=?").run(old.shutdown_transaction_hash!,Date.now(),job.id)
          if(job.old_kind==='liquidity')db.prepare("UPDATE liquidity_channel_jobs SET state='migrated' WHERE id=?").run(job.old_job)
          else db.prepare('UPDATE channel_migrations SET retired=1 WHERE id=?').run(job.old_job)
          db.exec('COMMIT')
        }catch(e){db.exec('ROLLBACK');throw e}
        return 'channel migration completed; user balance remains spendable in fiber'
      }
      this.pair(old,otherOld,job.public_key,job.tap_key)
      for(const donor of donors){const other=peer.find(c=>c.channel_id===donor!.channel_id);if(!other)throw new Error('Recipient migration donor is missing.');this.pair(donor!,other,job.public_key,job.tap_key)}
      const nativeBusy=db.prepare("SELECT 1 FROM salary_deliveries s LEFT JOIN salary_routes r ON r.id=s.id WHERE s.public_key=? AND s.status IN ('reserved','submitting','pending','unknown') AND (r.id IS NULL OR r.channel_id=?) UNION ALL SELECT 1 FROM wallet_transfers WHERE status NOT IN ('succeeded','failed') LIMIT 1").get(job.public_key,job.old_id)
      if(nativeBusy)return 'waiting for already-approved payments before migrating the channel balance'
      if(job.baseline===null){db.prepare("UPDATE channel_migrations SET baseline=?,updated_at=? WHERE id=? AND baseline IS NULL AND phase='migrating'").run(String(currentBalance),Date.now(),job.id);return 'recording the user balance before migration'}
      if(currentBalance<BigInt(job.baseline)+fees)throw new Error('Recipient spendable balance changed outside migration; closure is blocked for reconciliation.')
      if(BigInt(old.remote_balance!)>0n){
        const capacity=donors.reduce((n,c)=>n+channelSpendable(c!),0n)
        for(const donor of donors)try{return await this.move(job,old,donor!,otherOld,capacity)}catch(error){
          // Only a definite pre-submission route rejection permits another
          // donor. Ambiguous sends are journaled and recovered, never replaced.
          if(!(error instanceof Error)||!/route unavailable|No affordable circular|RPC rejected build_router \(-32000\)|Native migration route preview failed/.test(error.message))throw error
        }
        throw new Error('No affordable circular migration route is available across the prefunded channels.')
      }
      // Verify both sides report zero old recipient balance and no pending TLCs.
      if(BigInt(otherOld.local_balance)!==0n)throw new Error('Recipient still has a spendable balance in the old channel.')
      const minimumBalance=BigInt(job.baseline)+fees
      const acquired=db.prepare("UPDATE channel_migrations SET phase='closing',verified_min=?,updated_at=? WHERE id=? AND phase='migrating'").run(String(minimumBalance),Date.now(),job.id).changes
      if(acquired)try{await fiber.call('shutdown_channel',{channel_id:job.old_id,force:false,fee_rate:'0x3e8'});db.prepare("UPDATE channel_migrations SET phase='settling' WHERE id=? AND phase='closing'").run(job.id)}catch{this.record(job.id,'close response uncertain; observing the same old channel without another close request')}
      return 'old spendable balance is zero on both nodes; settling operator funds after successful migration'
    }catch(e){failed=true;const message=e instanceof Error?e.message:'migration verification is unavailable';this.record(job.id,message);return message}finally{
      if(!failed)db.prepare('UPDATE channel_migrations SET error=? WHERE id=?').run('',job.id)
      this.running=false
    }
  }
}
