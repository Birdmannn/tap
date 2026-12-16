import {ccc} from '@ckb-ccc/core'
import {findEarningState,verifyEarnings} from './earnings.ts'
import type {ReserveDeployment} from '../src/enforcedTreasury.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'
import {FiberClient} from './fiber.ts'
import {PaymentLedger} from './ledger.ts'
import {rebalanceTables} from './rebalancing.ts'
import {capitalTables} from './capitalTables.ts'
import {configuredCapitalPolicy} from './capitalPolicy.ts'
import {PersonalNodeFunding} from './nodeFunding.ts'
import {liquidityPolicy} from './liquidityPolicy.ts'

export interface RecipientConnection {
  publicKey:string; rpcUrl:string; token?:string; p2pAddress?:string
  ownerLockHash?:string; allowLocalOwnerEnrollment?:boolean
  acceptTapChannels?:boolean; acceptanceFundingCkb?:string
  allowWalletOperations?:boolean; walletRpcUrl?:string; walletToken?:string
  autoFundChannels?:boolean; autoFundingReserveCkb?:string; autoFundingMaximumCkb?:string
}
export interface SetupStatus {treasury:string;owner:string;recipient:{mode:'tap'}|{mode:'node';publicKey:string};status:string;ready:boolean;message:string;channelId?:string;channelReady?:boolean;balanceReady?:boolean}
interface Channel {channel_id:string;pubkey:string;state:{state_name:string};enabled:boolean;funding_udt_type_script?:unknown;is_one_way?:boolean;is_acceptor?:boolean}
const usable=(c:Channel)=>c.enabled&&!c.funding_udt_type_script&&!(c.is_one_way&&c.is_acceptor)&&c.state.state_name==='ChannelReady'

export class TreasurySetup {
  private running=false
  constructor(readonly client:ccc.Client,readonly deployment:ReserveDeployment,readonly fiber:FiberClient,readonly ledger:PaymentLedger,readonly connections:RecipientConnection[]=[],readonly channelFunding=1000n*100_000_000n,readonly maxChannels=16){
    if(channelFunding<200n*100_000_000n||channelFunding>(1n<<64n)-1n||!Number.isInteger(maxChannels)||maxChannels<1||maxChannels>100)throw new Error('Configure bounded channel funding and a channel limit.')
    ledger.db.exec(`CREATE TABLE IF NOT EXISTS treasury_setups(treasury TEXT PRIMARY KEY,owner TEXT NOT NULL,public_key TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS recipient_channels(public_key TEXT PRIMARY KEY,state TEXT NOT NULL,temporary_id TEXT,channel_id TEXT,amount TEXT NOT NULL,error TEXT NOT NULL DEFAULT '',updated_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS node_balance_checks(public_key TEXT NOT NULL,owner TEXT NOT NULL,checked_at INTEGER NOT NULL,PRIMARY KEY(public_key,owner));
      CREATE TABLE IF NOT EXISTS recipient_acceptances(temporary_id TEXT PRIMARY KEY,public_key TEXT NOT NULL,state TEXT NOT NULL,channel_id TEXT);`)
    liquidityTables(ledger)
    const keys=new Set<string>()
    for(const connection of connections){
      connection.publicKey=nodePublicKey(connection.publicKey)
      if(keys.has(connection.publicKey))throw new Error('Duplicate recipient connection.');keys.add(connection.publicKey)
      new FiberClient(connection.rpcUrl,connection.token)
      if(connection.allowWalletOperations!==undefined&&typeof connection.allowWalletOperations!=='boolean')throw new Error('Wallet operations must be explicitly enabled by the node operator.')
      if(connection.walletRpcUrl)new FiberClient(connection.walletRpcUrl,connection.walletToken)
      if(connection.autoFundChannels!==undefined&&typeof connection.autoFundChannels!=='boolean')throw new Error('Automatic node funding must be explicitly enabled by its operator.')
      if(connection.autoFundChannels&&!connection.allowWalletOperations)throw new Error('Automatic channel funding requires the node operator’s wallet permission.')
      for(const [raw,maximum]of [[connection.autoFundingReserveCkb??'200','1000000000'],[connection.autoFundingMaximumCkb??'5000','100000']] as const){
        if(!/^\d+(?:\.\d{1,8})?$/.test(raw)||ccc.fixedPointFrom(raw)<ccc.fixedPointFrom('200')||ccc.fixedPointFrom(raw)>ccc.fixedPointFrom(maximum))throw new Error('Automatic node funding needs bounded CKB reserve and channel amounts.')
      }
      if(connection.allowLocalOwnerEnrollment!==undefined&&typeof connection.allowLocalOwnerEnrollment!=='boolean')throw new Error('Local owner enrollment must be explicitly true or false.')
      if(connection.allowLocalOwnerEnrollment && !['127.0.0.1','localhost','[::1]'].includes(new URL(connection.rpcUrl).hostname))throw new Error('Remote node balance access requires a configured owner.')
      if(connection.acceptTapChannels && !['127.0.0.1','localhost','[::1]'].includes(new URL(connection.rpcUrl).hostname))throw new Error('Automatic acceptance is limited to an explicitly approved local test node.')
      if(connection.acceptTapChannels && (ccc.fixedPointFrom(connection.acceptanceFundingCkb??'1000')<200n*100_000_000n||ccc.fixedPointFrom(connection.acceptanceFundingCkb??'1000')>1000n*100_000_000n))throw new Error('Local acceptance contribution must be between 200 and 1000 testnet CKB.')
      if(connection.ownerLockHash&&!/^0x[0-9a-f]{64}$/.test(connection.ownerLockHash))throw new Error('Invalid recipient connection owner.')
      if(connection.p2pAddress && (connection.p2pAddress.length>500||!connection.p2pAddress.includes('/p2p/')))throw new Error('Use a full peer multiaddress for a configured recipient.')
    }
  }
  async ensure(treasury:string){
    const cell=await findEarningState(this.client,this.deployment,treasury)
    const proof=await verifyEarnings(this.client,this.deployment,cell,await this.fiber.fundingLock())
    const publicKey=proof.recipient.mode==='node'?nodePublicKey(proof.recipient.publicKey):''
    const prior=this.ledger.db.prepare('SELECT * FROM treasury_setups WHERE treasury=?').get(treasury)
    if(prior&&(prior.owner!==proof.owner||prior.public_key!==publicKey))throw new Error('Treasury setup identity changed; reconcile before continuing.')
    this.ledger.db.prepare('INSERT OR IGNORE INTO treasury_setups VALUES(?,?,?)').run(treasury,proof.owner,publicKey)
    this.ledger.db.prepare('INSERT OR IGNORE INTO registered VALUES(?)').run(treasury)
    return this.status(treasury)
  }
  async status(treasury:string,knownChannels?:Channel[]):Promise<SetupStatus>{
    const row=this.ledger.db.prepare('SELECT * FROM treasury_setups WHERE treasury=?').get(treasury)
    if(!row)throw new Error('Confirm and register this treasury before checking setup.')
    if(!row.public_key)return {treasury,owner:row.owner as string,recipient:{mode:'tap'},status:'ready',ready:true,message:'treasury ready'}
    const publicKey=row.public_key as string
    const channels=knownChannels??(await this.fiber.call<{channels:Channel[]}>('list_channels',{})).channels
    const existing=channels.find(c=>nodePublicKey(c.pubkey)===publicKey&&usable(c))
    if(existing){
      this.ledger.db.prepare("INSERT INTO recipient_channels VALUES(?,'ready',NULL,?,?,'',?) ON CONFLICT(public_key) DO UPDATE SET state='ready',channel_id=excluded.channel_id,error='',updated_at=excluded.updated_at").run(publicKey,existing.channel_id,'0',Date.now())
      const balanceReady=Boolean(this.ledger.db.prepare('SELECT 1 FROM node_balance_checks WHERE public_key=? AND owner=?').get(publicKey,row.owner))
      return {treasury,owner:row.owner as string,recipient:{mode:'node',publicKey},status:balanceReady?'ready':'balance-approval',ready:balanceReady,channelReady:true,balanceReady,message:balanceReady?'treasury, channel and node balance ready':'channel ready; connect your node balance to finish setup',channelId:existing.channel_id}
    }
    const pending=channels.find(c=>nodePublicKey(c.pubkey)===publicKey&&c.state.state_name!=='Closed')
    const job=this.ledger.db.prepare('SELECT * FROM recipient_channels WHERE public_key=?').get(publicKey)
    return {treasury,owner:row.owner as string,recipient:{mode:'node',publicKey},status:pending?'channel-pending':job?.state==='ready'?'channel-unavailable':job?.state as string||'queued',ready:false,message:pending?'waiting for channel acceptance and funding confirmation':job?.error as string||'connecting your recipient node',...(pending?{channelId:pending.channel_id}:{})}
  }
  async acceptLocal(publicKey:string,providedId?:string,contribution?:bigint){
    const config=this.connections.find(c=>c.publicKey===publicKey)
    if(!config?.acceptTapChannels)return
    const job=this.ledger.db.prepare('SELECT temporary_id FROM recipient_channels WHERE public_key=?').get(publicKey)
    if(!providedId&&!job?.temporary_id)return
    const temporaryId=providedId??job!.temporary_id as string
    if(providedId&&!this.ledger.db.prepare("SELECT 1 FROM liquidity_channel_jobs WHERE public_key=? AND temporary_id=? AND state IN ('pending','unknown')").get(publicKey,providedId))throw new Error('Local acceptance requires a saved replenishment request.')
    const amount=contribution??ccc.fixedPointFrom(config.acceptanceFundingCkb??'1000')
    if(amount<ccc.fixedPointFrom('200')||amount>ccc.fixedPointFrom(config.acceptanceFundingCkb??'1000'))throw new Error('Local acceptance exceeds its approved contribution.')
    if(this.ledger.db.prepare('SELECT 1 FROM recipient_acceptances WHERE temporary_id=?').get(temporaryId))return
    const recipient=new FiberClient(config.rpcUrl,config.token)
    try{
      const [info,tap]=await Promise.all([recipient.call<{pubkey:string;chain_hash:string}>('node_info'),this.fiber.call<{pubkey:string;chain_hash:string}>('node_info')])
      if(nodePublicKey(info.pubkey)!==publicKey||info.chain_hash!==tap.chain_hash)throw new Error('Local acceptance node identity/network mismatch.')
      const {channels}=await recipient.call<{channels:(Channel&{is_acceptor?:boolean})[]}>('list_channels',{only_pending:true})
      if(!channels.some(c=>c.channel_id===temporaryId&&nodePublicKey(c.pubkey)===nodePublicKey(tap.pubkey)&&c.is_acceptor&&c.state.state_name==='NegotiatingFunding'))return
      if(!this.ledger.db.prepare("INSERT OR IGNORE INTO recipient_acceptances VALUES(?,?,'submitting',NULL)").run(temporaryId,publicKey).changes)return
      try{
        const accepted=await recipient.call<{channel_id:string}>('accept_channel',{temporary_channel_id:temporaryId,funding_amount:ccc.numToHex(amount)})
        this.ledger.db.prepare("UPDATE recipient_acceptances SET state='accepted',channel_id=? WHERE temporary_id=?").run(accepted.channel_id,temporaryId)
      }catch{this.ledger.db.prepare("UPDATE recipient_acceptances SET state='unknown' WHERE temporary_id=?").run(temporaryId)}
    }catch(error){this.ledger.db.prepare('UPDATE recipient_channels SET error=? WHERE public_key=?').run(error instanceof Error?error.message:'Local acceptance unavailable.',publicKey)}
  }
  async once(){
    if(this.running)return;this.running=true
    try{
      for(const row of this.ledger.db.prepare("SELECT DISTINCT public_key FROM treasury_setups WHERE public_key<>''").all()){
        const publicKey=row.public_key as string
        const {channels}=await this.fiber.call<{channels:Channel[]}>('list_channels',{})
        const existing=channels.find(c=>nodePublicKey(c.pubkey)===publicKey&&c.state.state_name!=='Closed')
        if(existing){
          this.ledger.db.prepare("INSERT INTO recipient_channels VALUES(?,?,NULL,?,?,'',?) ON CONFLICT(public_key) DO UPDATE SET state=excluded.state,channel_id=excluded.channel_id,error='',updated_at=excluded.updated_at").run(publicKey,usable(existing)?'ready':'channel-pending',existing.channel_id,'0',Date.now())
          if(!usable(existing))await this.acceptLocal(publicKey)
          continue
        }
        const job=this.ledger.db.prepare('SELECT * FROM recipient_channels WHERE public_key=?').get(publicKey)
        // A submitted or ambiguous open is never repeated, including after restart.
        if(job&&job.state!=='connecting')continue
        if(job&&Date.now()-Number(job.updated_at)<10_000)continue
        if(channels.filter(c=>c.state.state_name!=='Closed').length>=Math.max(1,this.maxChannels-1))continue
        const config=this.connections.find(c=>c.publicKey===publicKey)
        try{
          const {peers}=await this.fiber.call<{peers:{pubkey:string}[]}>('list_peers')
          if(!peers.some(p=>nodePublicKey(p.pubkey)===publicKey)){
            await this.fiber.call('connect_peer',config?.p2pAddress?{address:config.p2pAddress,save:true}:{pubkey:publicKey,save:true})
            // connect_peer acknowledges the dial, not a completed handshake.
            // Observe the peer in a later cycle before allocating a channel.
            this.ledger.db.prepare("INSERT INTO recipient_channels VALUES(?,'connecting',NULL,NULL,?,'waiting for the node connection',?) ON CONFLICT(public_key) DO UPDATE SET error=excluded.error,updated_at=excluded.updated_at WHERE state='connecting'").run(publicKey,String(this.channelFunding),Date.now());continue
          }
        }catch{
          this.ledger.db.prepare("INSERT INTO recipient_channels VALUES(?,'connecting',NULL,NULL,?,'node not reachable; make it discoverable or configure its peer address',?) ON CONFLICT(public_key) DO UPDATE SET error=excluded.error,updated_at=excluded.updated_at WHERE state='connecting'").run(publicKey,String(this.channelFunding),Date.now());continue
        }
        if(configuredCapitalPolicy()){
          const policy=liquidityPolicy(),wallet=await new PersonalNodeFunding(this,policy).confirmedWallet(this.fiber)
          if(wallet.confirming||wallet.amount<this.channelFunding+policy.walletReserve+policy.walletFeeBuffer){
            this.ledger.db.prepare("INSERT INTO recipient_channels VALUES(?,'connecting',NULL,NULL,?,'waiting for confirmed operator cash above its protected reserve',?) ON CONFLICT(public_key) DO UPDATE SET error=excluded.error,updated_at=excluded.updated_at WHERE state='connecting'").run(publicKey,String(this.channelFunding),Date.now());continue
          }
        }
        this.ledger.db.exec('BEGIN IMMEDIATE')
        let acquired=false
        try{
          // A lifetime cap is conservative: unresolved/closed jobs retain their
          // budget until an operator reconciles them. Separate processes share it.
          const count=Number(this.ledger.db.prepare("SELECT COUNT(*) AS count FROM recipient_channels WHERE amount<>'0' AND state<>'connecting'").get()!.count)
          const latest=this.ledger.db.prepare('SELECT state FROM recipient_channels WHERE public_key=?').get(publicKey)
          const refill=this.ledger.db.prepare("SELECT 1 FROM liquidity_channel_jobs WHERE state IN ('opening','pending','unknown')").get()
          const rebalancing=this.ledger.db.prepare("SELECT 1 FROM rebalance_jobs WHERE state IN ('submitting','pending','unknown')").get()
          const personalFunding=this.ledger.db.prepare("SELECT 1 FROM node_funding_jobs WHERE state IN ('opening','pending','unknown')").get()
          const recycling=this.ledger.db.prepare("SELECT 1 FROM channel_recycling WHERE state<>'done'").get()
          const migrating=this.ledger.db.prepare("SELECT 1 FROM channel_migrations WHERE phase NOT IN ('done','failed')").get()
          const capital=this.ledger.db.prepare("SELECT 1 FROM operator_capital_jobs WHERE state NOT IN ('done','failed')").get()
          const otherOpening=this.ledger.db.prepare("SELECT 1 FROM recipient_channels WHERE public_key<>? AND state IN ('opening','channel-pending','unknown')").get(publicKey)
          if(!refill&&!rebalancing&&!personalFunding&&!recycling&&!migrating&&!capital&&!otherOpening&&count<this.maxChannels&&(!latest||latest.state==='connecting')){
            this.ledger.db.prepare("INSERT INTO recipient_channels VALUES(?,'opening',NULL,NULL,?,'',?) ON CONFLICT(public_key) DO UPDATE SET state='opening',amount=excluded.amount,error='',updated_at=excluded.updated_at").run(publicKey,String(this.channelFunding),Date.now());acquired=true
          }
          this.ledger.db.exec('COMMIT')
        }catch(error){this.ledger.db.exec('ROLLBACK');throw error}
        if(!acquired)continue
        try{
          const opened=await this.fiber.call<{temporary_channel_id:string}>('open_channel',{pubkey:publicKey,funding_amount:ccc.numToHex(this.channelFunding),public:false})
          if(!/^0x[0-9a-f]{64}$/i.test(opened.temporary_channel_id))throw new Error('Unexpected channel reference.')
          this.ledger.db.prepare("UPDATE recipient_channels SET state='channel-pending',temporary_id=?,updated_at=? WHERE public_key=?").run(opened.temporary_channel_id,Date.now(),publicKey)
        }catch{this.ledger.db.prepare("UPDATE recipient_channels SET state='unknown',error='channel opening needs reconciliation; no duplicate channel will be opened',updated_at=? WHERE public_key=?").run(Date.now(),publicKey)}
      }
    }finally{this.running=false}
  }
}

export function liquidityTables(ledger:PaymentLedger){
  capitalTables(ledger.db)
  rebalanceTables(ledger.db)
  ledger.db.exec(`CREATE TABLE IF NOT EXISTS channel_migrations(id TEXT PRIMARY KEY,public_key TEXT NOT NULL,owner TEXT NOT NULL,tap_key TEXT NOT NULL,old_id TEXT NOT NULL,old_point TEXT NOT NULL,old_kind TEXT NOT NULL,old_job TEXT NOT NULL,amount TEXT NOT NULL,accept_amount TEXT NOT NULL,fee_limit TEXT NOT NULL,phase TEXT NOT NULL,before_ids TEXT NOT NULL,temporary_id TEXT,new_id TEXT,new_point TEXT,accept_state TEXT NOT NULL DEFAULT '',baseline TEXT,verified_min TEXT,operator_lock TEXT NOT NULL,recipient_lock TEXT NOT NULL,close_hash TEXT,retired INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,error TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_channel_migration ON channel_migrations((1)) WHERE phase NOT IN ('done','failed');
    CREATE TABLE IF NOT EXISTS channel_migration_payments(id TEXT PRIMARY KEY,migration_id TEXT NOT NULL,amount TEXT NOT NULL,max_fee TEXT NOT NULL,expected_fee TEXT NOT NULL,route TEXT NOT NULL,hash TEXT,status TEXT NOT NULL,fee TEXT,created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_migration_payment ON channel_migration_payments(migration_id) WHERE status IN ('submitting','pending','unknown');`)
  for(const [column,definition]of [['donor_ids',"TEXT NOT NULL DEFAULT '[]'"],['reuse','INTEGER NOT NULL DEFAULT 0']] as const)if(!ledger.db.prepare('PRAGMA table_info(channel_migrations)').all().some(c=>c.name===column))ledger.db.exec(`ALTER TABLE channel_migrations ADD COLUMN ${column} ${definition}`)
  ledger.db.exec(`CREATE TABLE IF NOT EXISTS channel_recycling(channel_id TEXT PRIMARY KEY,job_id TEXT NOT NULL,public_key TEXT NOT NULL,funding_outpoint TEXT NOT NULL,operator_lock TEXT NOT NULL,recipient_lock TEXT NOT NULL,remote_balance TEXT NOT NULL,state TEXT NOT NULL,shutdown_hash TEXT,replacement_id TEXT,created_at INTEGER NOT NULL,confirmed_at INTEGER,error TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_recycling ON channel_recycling((1)) WHERE state<>'done';`)
  ledger.db.exec(`CREATE TABLE IF NOT EXISTS node_funding_jobs(id TEXT PRIMARY KEY,public_key TEXT NOT NULL,owner TEXT NOT NULL,tap_key TEXT NOT NULL,state TEXT NOT NULL,amount TEXT NOT NULL,tap_amount TEXT NOT NULL,before_ids TEXT NOT NULL,temporary_id TEXT,channel_id TEXT,accept_state TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,error TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS one_node_funding_open ON node_funding_jobs((1)) WHERE state IN ('opening','pending','unknown');
    CREATE TABLE IF NOT EXISTS node_funding_status(public_key TEXT PRIMARY KEY,owner TEXT NOT NULL,status TEXT NOT NULL,message TEXT NOT NULL,updated_at INTEGER NOT NULL);`)
  ledger.db.exec(`CREATE TABLE IF NOT EXISTS liquidity_channel_jobs(id TEXT PRIMARY KEY,public_key TEXT NOT NULL,state TEXT NOT NULL,amount TEXT NOT NULL,temporary_id TEXT,channel_id TEXT,before_ids TEXT NOT NULL,created_at INTEGER NOT NULL,error TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS one_liquidity_open ON liquidity_channel_jobs((1)) WHERE state IN ('opening','pending','unknown');
    CREATE TABLE IF NOT EXISTS liquidity_goals(public_key TEXT PRIMARY KEY,target TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS liquidity_status(id INTEGER PRIMARY KEY CHECK(id=1),snapshot TEXT NOT NULL,checked_at INTEGER NOT NULL);`)
}
