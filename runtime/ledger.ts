import { DatabaseSync } from 'node:sqlite'
import {ccc} from '@ckb-ccc/core'
import type { FiberClient, FiberPayment,FiberChannel,FiberRouterHop } from './fiber.ts'
import { nodePublicKey } from '../src/treasuryRecipient.ts'
import type { TreasuryRecipient } from '../src/treasuryRecipient.ts'
import type { VerifiedEarnings } from './earnings.ts'
import {salaryCapacity} from './salaryCapacity.ts'
import {migrationSpendingBlocked,salaryChannels} from './migrationGuards.ts'

interface PaymentRow { hash: string; treasury: string; owner: string; invoice: string; amount: string; max_fee: string; fee: string | null; status: string }
export interface VerifiedRelease { id: string; treasury: string; owner: string; amount: bigint; recipient?: TreasuryRecipient }

export class PaymentLedger {
  readonly db: DatabaseSync
  constructor(path: string, readonly advanceLimit = 1000n * 100_000_000n) {
    if (advanceLimit < 0n) throw new Error('The operator advance limit cannot be negative.')
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS releases(id TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, amount TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS payments(hash TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, invoice TEXT NOT NULL, amount TEXT NOT NULL, max_fee TEXT NOT NULL, fee TEXT, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS intents(nonce TEXT PRIMARY KEY, message TEXT NOT NULL, invoice TEXT NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);`)
    this.db.exec('CREATE TABLE IF NOT EXISTS registered(treasury TEXT PRIMARY KEY)')
    this.db.exec('CREATE TABLE IF NOT EXISTS transaction_attempts(hash TEXT PRIMARY KEY,attempted_at INTEGER NOT NULL)')
    this.db.exec(`CREATE TABLE IF NOT EXISTS salary_deliveries(id TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, public_key TEXT NOT NULL, amount TEXT NOT NULL, max_fee TEXT NOT NULL, hash TEXT UNIQUE, fee TEXT, status TEXT NOT NULL);`)
    this.db.exec('CREATE TABLE IF NOT EXISTS release_recipients(receipt TEXT PRIMARY KEY, public_key TEXT NOT NULL)')
    this.db.exec('CREATE TABLE IF NOT EXISTS salary_routes(id TEXT PRIMARY KEY,channel_id TEXT NOT NULL,outpoint TEXT NOT NULL,router TEXT)')
    if (!this.db.prepare('PRAGMA table_info(salary_deliveries)').all().some(column=>column.name==='sponsored')) this.db.exec('ALTER TABLE salary_deliveries ADD COLUMN sponsored INTEGER NOT NULL DEFAULT 0')
    if (!this.db.prepare('PRAGMA table_info(salary_deliveries)').all().some(column=>column.name==='updated_at')) this.db.exec('ALTER TABLE salary_deliveries ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0')
    this.db.exec(`CREATE TABLE IF NOT EXISTS earning_accounts(treasury TEXT PRIMARY KEY,owner TEXT NOT NULL,entitled TEXT NOT NULL,public_key TEXT NOT NULL,anchor TEXT NOT NULL,block_hash TEXT NOT NULL,chain_time TEXT NOT NULL,verified_at INTEGER NOT NULL,frozen INTEGER NOT NULL DEFAULT 0);`)
    this.db.exec(`CREATE TABLE IF NOT EXISTS wallet_transfers(id TEXT PRIMARY KEY,owner TEXT NOT NULL,owner_address TEXT NOT NULL,source TEXT NOT NULL,kind TEXT NOT NULL,destination TEXT NOT NULL,amount TEXT NOT NULL,max_fee TEXT NOT NULL,hash TEXT,fee TEXT,status TEXT NOT NULL,succeeded_at INTEGER NOT NULL DEFAULT 0);
      CREATE UNIQUE INDEX IF NOT EXISTS wallet_invoice_once ON wallet_transfers(source,destination) WHERE kind='invoice';
      CREATE TABLE IF NOT EXISTS wallet_allocations(id TEXT NOT NULL,treasury TEXT NOT NULL,owner TEXT NOT NULL,amount TEXT NOT NULL,max_fee TEXT NOT NULL,fee TEXT NOT NULL DEFAULT '0',PRIMARY KEY(id,treasury));
      CREATE TABLE IF NOT EXISTS wallet_receipts(id TEXT PRIMARY KEY,owner TEXT NOT NULL,source TEXT NOT NULL,amount TEXT NOT NULL,hash TEXT UNIQUE NOT NULL,preimage TEXT NOT NULL,invoice TEXT,status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS wallet_onchain_receipts(outpoint TEXT PRIMARY KEY,owner TEXT NOT NULL,amount TEXT NOT NULL,block_hash TEXT NOT NULL,block_number TEXT NOT NULL,valid INTEGER NOT NULL);`)
    if(!this.db.prepare('PRAGMA table_info(wallet_transfers)').all().some(column=>column.name==='failure_reason'))this.db.exec("ALTER TABLE wallet_transfers ADD COLUMN failure_reason TEXT NOT NULL DEFAULT ''")
    for (const table of ['payments','salary_deliveries']) {
      if (!this.db.prepare(`PRAGMA table_info(${table})`).all().some(column=>column.name==='succeeded_at')) this.db.exec(`ALTER TABLE ${table} ADD COLUMN succeeded_at INTEGER NOT NULL DEFAULT 0`)
      // Old successful rows have no reliable timestamp. Start their weekly
      // clock at migration; liquidity/exhaustion can still settle them early.
      this.db.prepare(`UPDATE ${table} SET succeeded_at=? WHERE status='succeeded' AND succeeded_at=0`).run(Date.now())
      this.db.exec(`CREATE INDEX IF NOT EXISTS ${table}_settlements ON ${table}(treasury,owner,status)`)
    }
  }
  private atomic<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = fn(); this.db.exec('COMMIT'); return result } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  // Accept only the result of verifyReleasedSalary, never request-body amounts.
  credit(release: VerifiedRelease) {
    if (release.amount <= 0n) throw new Error('Invalid release credit.')
    this.atomic(() => {
      const prior = this.db.prepare('SELECT * FROM releases WHERE id=?').get(release.id)
      if (prior && (prior.treasury !== release.treasury || prior.owner !== release.owner || prior.amount !== String(release.amount))) throw new Error('Release receipt conflict.')
      const key = release.recipient?.mode === 'node' ? nodePublicKey(release.recipient.publicKey) : ''
      const recorded = this.db.prepare('SELECT public_key FROM release_recipients WHERE receipt=?').get(release.id)
      if (recorded && recorded.public_key !== key) throw new Error('Release recipient conflict.')
      this.db.prepare('INSERT OR IGNORE INTO releases VALUES(?,?,?,?)').run(release.id, release.treasury, release.owner, String(release.amount))
      this.db.prepare('INSERT OR IGNORE INTO release_recipients VALUES(?,?)').run(release.id, key)
    })
  }
  balance(treasury: string, owner: string): bigint {
    const account=this.db.prepare('SELECT * FROM earning_accounts WHERE treasury=? AND owner=?').get(treasury,owner)
    if(account?.frozen)return 0n
    const released=this.released(treasury,owner)
    let balance=account && BigInt(account.entitled as string)>released ? BigInt(account.entitled as string) : released
    for (const row of this.db.prepare('SELECT amount,max_fee,fee,status FROM payments WHERE treasury=? AND owner=?').all(treasury, owner)) {
      if (row.status !== 'failed') balance -= BigInt(row.amount as string) + BigInt((row.status === 'succeeded' ? row.fee : row.max_fee) as string)
    }
    for (const row of this.db.prepare('SELECT amount,max_fee,fee,status,sponsored FROM salary_deliveries WHERE treasury=? AND owner=?').all(treasury, owner)) {
      if (row.status !== 'failed') balance -= BigInt(row.amount as string) + (row.sponsored ? 0n : BigInt((row.status === 'succeeded' ? row.fee : row.max_fee) as string))
    }
    balance-=this.walletOutflow(treasury,owner)
    return balance
  }
  released(treasury: string,owner: string) { return this.db.prepare('SELECT amount FROM releases WHERE treasury=? AND owner=?').all(treasury,owner).reduce((sum,row)=>sum+BigInt(row.amount as string),0n) }
  deliverySummary(treasury:string,owner:string,released=this.released(treasury,owner)) {
    const rows=this.db.prepare("SELECT hash,amount,fee,0 AS sponsored,succeeded_at FROM payments WHERE treasury=? AND owner=? AND status='succeeded' UNION ALL SELECT hash,amount,fee,sponsored,succeeded_at FROM salary_deliveries WHERE treasury=? AND owner=? AND status='succeeded' UNION ALL SELECT t.hash,a.amount,a.fee,0 AS sponsored,t.succeeded_at FROM wallet_allocations a JOIN wallet_transfers t ON t.id=a.id WHERE a.treasury=? AND a.owner=? AND t.status='succeeded' ORDER BY succeeded_at").all(treasury,owner,treasury,owner,treasury,owner)
    let delivered=0n,principal=0n,covered=released,oldest:number|undefined
    const hashes=new Set<string>()
    for(const row of rows){
      if(typeof row.hash!=='string'||!/^0x[0-9a-f]{64}$/i.test(row.hash)||hashes.has(row.hash)||row.fee===null)throw new Error('Successful payout history needs reconciliation before reimbursement.')
      hashes.add(row.hash)
      const amount=BigInt(row.amount as string)+(row.sponsored?0n:BigInt(row.fee as string))
      principal+=BigInt(row.amount as string)
      delivered+=amount
      if(covered>=amount)covered-=amount
      else {oldest??=Number(row.succeeded_at)||Date.now();covered=0n}
    }
    return {delivered,principal,unreimbursed:delivered>released?delivered-released:0n,oldest}
  }
  freeze(treasury: string) { this.db.prepare('UPDATE earning_accounts SET frozen=1 WHERE treasury=?').run(treasury) }
  observe(earned: VerifiedEarnings) {
    if(earned.entitled<earned.released || earned.released<0n)throw new Error('Invalid earned salary proof.')
    const key=earned.recipient.mode==='node'?nodePublicKey(earned.recipient.publicKey):''
    const accepted=this.atomic(()=>{
      const prior=this.db.prepare('SELECT * FROM earning_accounts WHERE treasury=?').get(earned.treasury)
      if(prior && BigInt(prior.chain_time as string)>earned.chainTime)return true
      if((prior && (prior.owner!==earned.owner || prior.public_key!==key || BigInt(prior.entitled as string)>earned.entitled)) || this.released(earned.treasury,earned.owner)<earned.released){
        this.freeze(earned.treasury);return false
      }
      this.db.prepare(`INSERT INTO earning_accounts VALUES(?,?,?,?,?,?,?,?,0) ON CONFLICT(treasury) DO UPDATE SET entitled=excluded.entitled,anchor=excluded.anchor,block_hash=excluded.block_hash,chain_time=excluded.chain_time,verified_at=excluded.verified_at,frozen=0`).run(earned.treasury,earned.owner,String(earned.entitled),key,earned.anchor,earned.blockHash,String(earned.chainTime),Date.now())
      return true
    })
    if(!accepted)throw new Error('Earning history changed or reimbursement receipts are missing. Reconcile before advancing salary.')
  }

  private fresh(treasury:string,owner:string) {
    const account=this.db.prepare('SELECT * FROM earning_accounts WHERE treasury=? AND owner=?').get(treasury,owner)
    if(account && (account.frozen || Date.now()-Number(account.verified_at)>30_000))throw new Error('Refresh the verified salary entitlement before spending.')
  }
  private outflow(treasury:string,owner:string) {
    let total=0n
    for(const table of ['payments','salary_deliveries'])for(const row of this.db.prepare(`SELECT amount,max_fee,fee,status FROM ${table} WHERE treasury=? AND owner=?`).all(treasury,owner))if(row.status!=='failed')total+=BigInt(row.amount as string)+BigInt((row.status==='succeeded'?row.fee:row.max_fee) as string)
    return total+this.walletOutflow(treasury,owner)
  }
  private walletOutflow(treasury:string,owner:string){return this.db.prepare("SELECT a.amount,a.max_fee,a.fee,t.status FROM wallet_allocations a JOIN wallet_transfers t ON t.id=a.id WHERE a.treasury=? AND a.owner=? AND t.status<>'failed'").all(treasury,owner).reduce((sum,row)=>sum+BigInt(row.amount as string)+BigInt((row.status==='succeeded'?row.fee:row.max_fee) as string),0n)}
  walletCredit(owner:string){
    const received=this.db.prepare("SELECT amount FROM wallet_receipts WHERE owner=? AND source='tap' AND status='paid'").all(owner).reduce((sum,row)=>sum+BigInt(row.amount as string),0n)
    const onchain=this.db.prepare('SELECT amount FROM wallet_onchain_receipts WHERE owner=? AND valid=1').all(owner).reduce((sum,row)=>sum+BigInt(row.amount as string),0n)
    return received+onchain-this.walletOutflow('',owner)
  }
  // Caller holds BEGIN IMMEDIATE and has inserted the durable transfer row.
  allocateWallet(id:string,owner:string,amount:bigint,maxFee:bigint,treasuries:string[]){
    let principal=amount,fees=maxFee
    for(const treasury of ['',...treasuries]){
      if(principal+fees===0n)break
      if(treasury){this.fresh(treasury,owner);if(this.db.prepare('SELECT public_key FROM earning_accounts WHERE treasury=? AND owner=?').get(treasury,owner)?.public_key)throw new Error('Personal-node salary cannot be spent through Tap’s shared wallet.')}
      const available=treasury?this.balance(treasury,owner):this.walletCredit(owner)
      if(available<=0n)continue
      const part=available<principal?available:principal,left=available-part,fee=left<fees?left:fees
      if(treasury)this.allowAdvance(treasury,owner,part+fee)
      this.db.prepare('INSERT INTO wallet_allocations(id,treasury,owner,amount,max_fee) VALUES(?,?,?,?,?)').run(id,treasury,owner,String(part),String(fee))
      principal-=part;fees-=fee
    }
    if(principal+fees>0n)throw new Error('Insufficient spendable CKB, including the maximum routing fee.')
  }
  exposure() {
    let result=0n
    const scopes=this.db.prepare('SELECT treasury,owner FROM releases UNION SELECT treasury,owner FROM earning_accounts').all()
    for(const row of scopes){const outstanding=this.outflow(row.treasury as string,row.owner as string)-this.released(row.treasury as string,row.owner as string);if(outstanding>0n)result+=outstanding}
    return result
  }
  private allowAdvance(treasury:string,owner:string,additional:bigint) {
    const current=this.outflow(treasury,owner)-this.released(treasury,owner),before=current>0n?current:0n,after=current+additional>0n?current+additional:0n
    if(this.exposure()-before+after>this.advanceLimit)throw new Error('Tap advance liquidity limit reached. Existing funds stay recorded; retry after reimbursement or liquidity replenishment.')
  }
  reserve(owner: string, treasury: string, hash: string, invoice: string, amount: bigint, maxFee: bigint, nonce?: string): PaymentRow {
    return this.atomic(() => {
      if (!/^0x[0-9a-f]{64}$/i.test(hash) || amount <= 0n || maxFee < 0n) throw new Error('Invalid payment reservation.')
      this.fresh(treasury,owner)
      if(this.db.prepare("SELECT 1 FROM earning_accounts WHERE treasury=? AND public_key<>''").get(treasury))throw new Error('This treasury delivers salary to its saved node automatically.')
      if (this.db.prepare("SELECT 1 FROM releases r JOIN release_recipients p ON r.id=p.receipt WHERE r.treasury=? AND r.owner=? AND p.public_key<>''").get(treasury, owner)) throw new Error('This treasury delivers salary to its saved node automatically.')
      if (nonce) {
        const intent = this.db.prepare('SELECT * FROM intents WHERE nonce=?').get(nonce)
        if (!intent || Number(intent.expires) <= Date.now() || intent.invoice !== invoice) throw new Error('Payment intent expired or changed.')
        this.db.prepare('UPDATE intents SET used=1 WHERE nonce=?').run(nonce)
      }
      const prior = this.payment(hash)
      if(this.db.prepare('SELECT 1 FROM wallet_transfers WHERE hash=? OR (kind=\'invoice\' AND destination=?)').get(hash,invoice))throw new Error('This invoice is already reserved by a wallet payment.')
      if (prior) {
        if (prior.owner !== owner || prior.treasury !== treasury || prior.invoice !== invoice || prior.amount !== String(amount) || prior.max_fee !== String(maxFee)) throw new Error('Invoice has already been used for a different payment.')
        return prior
      }
      if (this.uncertain(treasury, owner)) throw new Error('Reconcile the uncertain payment before creating another.')
      if (this.balance(treasury, owner) < amount + maxFee) throw new Error('Insufficient released salary, including the maximum routing fee.')
      this.allowAdvance(treasury,owner,amount+maxFee)
      this.db.prepare("INSERT INTO payments(hash,treasury,owner,invoice,amount,max_fee,fee,status) VALUES(?,?,?,?,?,?,NULL,'reserved')").run(hash, treasury, owner, invoice, String(amount), String(maxFee))
      return this.payment(hash)!
    })
  }
  payment(hash: string) { return this.db.prepare('SELECT * FROM payments WHERE hash=?').get(hash) as unknown as PaymentRow | undefined }
  private uncertain(treasury: string, owner: string) {
    return this.db.prepare("SELECT 1 FROM payments WHERE treasury=? AND owner=? AND status IN ('unknown','submitting') UNION ALL SELECT 1 FROM salary_deliveries WHERE treasury=? AND owner=? AND status IN ('unknown','submitting') LIMIT 1").get(treasury, owner, treasury, owner)
  }
  reserveSalary(receipt: string, publicKey: string) {
    const key = nodePublicKey(publicKey)
    return this.atomic(() => {
      const release = this.db.prepare('SELECT * FROM releases WHERE id=?').get(receipt)
      if (!release) throw new Error('Automatic salary requires a confirmed release receipt.')
      if (this.db.prepare('SELECT public_key FROM release_recipients WHERE receipt=?').get(receipt)?.public_key !== key) throw new Error('Use the recipient from the confirmed treasury policy.')
      const prior = this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(receipt)
      if (prior) { if (prior.public_key !== key) throw new Error('Salary recipient changed.'); return prior }
      const treasury = release.treasury as string, owner = release.owner as string
      if(this.db.prepare('SELECT 1 FROM earning_accounts WHERE treasury=?').get(treasury))throw new Error('Use the verified earned salary scheduler for this treasury.')
      if (this.uncertain(treasury, owner)) throw new Error('Reconcile the uncertain payment before creating another.')
      const available = this.balance(treasury, owner), maxFee = available / 1000n, amount = available - maxFee
      if (amount <= 0n) throw new Error('No released salary is available.')
      this.allowAdvance(treasury,owner,amount+maxFee)
      this.db.prepare("INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,fee,status,sponsored) VALUES(?,?,?,?,?,?,NULL,NULL,'reserved',0)").run(receipt, treasury, owner, key, String(amount), String(maxFee))
      return this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(receipt)!
    })
  }
  reserveEarnedSalary(treasury:string,owner:string,maximumAmount?:bigint,paymentUnit=1n,routing?:{channel:FiberChannel;channels:FiberChannel[]}) {
    return this.atomic(()=>{
      this.fresh(treasury,owner)
      const account=this.db.prepare('SELECT * FROM earning_accounts WHERE treasury=? AND owner=?').get(treasury,owner)
      if(!account?.public_key)throw new Error('A verified personal-node recipient is required.')
      if(migrationSpendingBlocked(this.db,account.public_key as string)&&!routing)throw new Error('channel migration needs a reserved direct salary route.')
      if(routing){
        const option=salaryChannels(this.db,routing.channels,account.public_key as string).find(c=>c.channel.channel_id===routing.channel.channel_id)
        if(!option||!/^0x[0-9a-f]{72}$/i.test(option.channel.channel_outpoint??''))throw new Error('Refresh the verified salary channel before spending.')
        // A pinned direct hop has no forwarding fee. Its exact principal may
        // use the final whole installment; advance exposure keeps its own cap.
        const allowed=option.available
        if(maximumAmount===undefined||maximumAmount>allowed)maximumAmount=allowed
      }
      const base=`earned:${treasury}:${account.entitled}`
      const jobs=this.db.prepare("SELECT * FROM salary_deliveries WHERE id=? OR id LIKE ? ORDER BY rowid").all(base,`${base}:retry:%`)
      const prior=jobs.at(-1)
      if(prior && !['succeeded','failed'].includes(prior.status as string))return prior
      // Only a verified terminal failure can be retried with a new keysend ID.
      // Unknown outcomes never reach this branch. Back off route failures.
      if(prior?.status==='failed' && Date.now()-Number(prior.updated_at)<Math.min(60_000,1000*2**Math.min(jobs.length,6)))throw new Error('Automatic salary retry is waiting for its backoff.')
      const id=jobs.length?`${base}:retry:${jobs.length}`:base
      if(this.uncertain(treasury,owner))throw new Error('Reconcile the uncertain payment before creating another.')
      const prefunded=this.released(treasury,owner)-this.outflow(treasury,owner)
      const headroom=this.advanceLimit-this.exposure()+(prefunded>0n?prefunded:0n)
      if(paymentUnit<=0n)throw new Error('Invalid salary payment unit.')
      let capacity=salaryCapacity(headroom)
      if(maximumAmount!==undefined&&capacity>maximumAmount)capacity=maximumAmount
      const available=this.balance(treasury,owner)
      // A channel/advance limit must not turn fixed scheduled payments into
      // successively smaller fractional payments. Queue the remainder until
      // liquidity returns. If all earned funds fit, include the final remainder.
      const amount=available<=capacity?available:capacity/paymentUnit*paymentUnit,maxFee=amount/1000n
      if(available>0n&&amount<=0n)throw new Error('Tap advance liquidity limit reached; awaiting reimbursement.')
      if(amount<=0n)throw new Error('No earned salary is available.')
      this.allowAdvance(treasury,owner,amount+maxFee)
      this.db.prepare("INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,fee,status,sponsored) VALUES(?,?,?,?,?,?,NULL,NULL,'reserved',1)").run(id,treasury,owner,account.public_key,String(amount),String(maxFee))
      if(routing)this.db.prepare('INSERT INTO salary_routes(id,channel_id,outpoint) VALUES(?,?,?)').run(id,routing.channel.channel_id,routing.channel.channel_outpoint!)
      return this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)!
    })
  }
  async recoverSubmittedSalary(fiber:FiberClient){
    // Only inspect existing submissions. This loop must never acquire a fresh
    // reservation or send funds while chain verification is unavailable.
    for(const row of this.db.prepare("SELECT id FROM salary_deliveries WHERE status IN ('submitting','pending','unknown')").all())await this.dispatchSalary(fiber,row.id as string)
  }
  async dispatchSalary(fiber: FiberClient, id: string) {
    const waiting=this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)
    if(waiting?.status==='reserved')try{this.fresh(waiting.treasury as string,waiting.owner as string)}catch{return waiting}
    const pinned=this.db.prepare('SELECT * FROM salary_routes WHERE id=?').get(id)
    if(waiting?.status==='reserved'&&pinned&&!pinned.router){
      // Planning is read-only. A timeout here leaves an unsent reservation,
      // rather than inventing an uncertain financial submission.
      try{
        const {channels}=await fiber.call<{channels:FiberChannel[]}>('list_channels',{})
        const candidates=salaryChannels(this.db,channels,waiting.public_key as string).filter(c=>c.available>=BigInt(waiting.amount as string)&&/^0x[0-9a-f]{72}$/i.test(c.channel.channel_outpoint??''))
        candidates.sort((a,b)=>a.channel.channel_id===pinned.channel_id?-1:b.channel.channel_id===pinned.channel_id?1:0)
        let planned=false
        for(const option of candidates.slice(0,12))try{
          const channel=option.channel,built=await fiber.call<{router_hops:FiberRouterHop[]}>('build_router',{amount:ccc.numToHex(BigInt(waiting.amount as string)),hops_info:[{pubkey:waiting.public_key,channel_outpoint:channel.channel_outpoint}]})
          const route=built.router_hops
          if(!Array.isArray(route)||route.length!==1||route[0].channel_outpoint!==channel.channel_outpoint||nodePublicKey(route[0].target)!==waiting.public_key||BigInt(route[0].amount_received)!==BigInt(waiting.amount as string)||!/^0x[0-9a-f]+$/i.test(route[0].incoming_tlc_expiry)||BigInt(route[0].incoming_tlc_expiry)<=0n||BigInt(route[0].incoming_tlc_expiry)>7n*86400_000n)throw new Error('Invalid direct salary route.')
          this.db.prepare("UPDATE salary_routes SET router=?,channel_id=?,outpoint=? WHERE id=? AND router IS NULL AND EXISTS(SELECT 1 FROM salary_deliveries WHERE id=? AND status='reserved')").run(JSON.stringify(route),channel.channel_id,channel.channel_outpoint!,id,id)
          planned=true;break
        }catch(error){if(!(error instanceof Error)||!/RPC rejected build_router \(-32000\)/.test(error.message))throw error}
        if(!planned)return waiting
      }catch{return waiting}
    }
    const acquired = this.db.prepare("UPDATE salary_deliveries SET status='submitting' WHERE id=? AND status='reserved'").run(id).changes
    const job = this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)
    if (!job) throw new Error('No automatic salary reservation.')
    if (['succeeded','failed'].includes(job.status as string)) return job
    try {
      const route=pinned?this.db.prepare('SELECT router FROM salary_routes WHERE id=?').get(id)?.router:undefined
      const result = acquired ? route?await fiber.call<FiberPayment>('send_payment_with_router',{router:JSON.parse(route as string),keysend:true,custom_records:{'0x7461':ccc.hexFrom(new TextEncoder().encode(id))}}):await fiber.keysend(job.public_key as string, id, BigInt(job.amount as string), BigInt(job.max_fee as string)) : job.hash ? await fiber.get(job.hash as string) : await fiber.findKeysend(id)
      if (!result || !/^0x[0-9a-f]{64}$/i.test(result.payment_hash) || (job.hash && result.payment_hash !== job.hash) || !/^0x[0-9a-f]+$/i.test(result.fee) || BigInt(result.fee) > BigInt(job.max_fee as string)) throw new Error('Uncertain automatic salary outcome.')
      const status = ['Success','Succeeded'].includes(result.status) ? 'succeeded' : result.status === 'Failed' ? 'failed' : ['Created','Inflight','InFlight'].includes(result.status) ? 'pending' : 'unknown'
      if (status === 'unknown' || (status === 'failed' && BigInt(result.fee) !== 0n)) throw new Error('Uncertain automatic salary fee/status.')
      this.db.prepare("UPDATE salary_deliveries SET hash=?,fee=?,status=?,updated_at=?,succeeded_at=CASE WHEN ?='succeeded' AND succeeded_at=0 THEN ? ELSE succeeded_at END WHERE id=? AND status NOT IN ('succeeded','failed')").run(result.payment_hash, String(BigInt(result.fee)), status, Date.now(),status,Date.now(), id)
    } catch { this.db.prepare("UPDATE salary_deliveries SET status='unknown' WHERE id=? AND status NOT IN ('succeeded','failed')").run(id) }
    return this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)!
  }
  private reconcile(hash: string, result: FiberPayment) {
    const payment = this.payment(hash)
    if (!payment || result.payment_hash !== hash || !/^0x[0-9a-f]+$/i.test(result.fee) || BigInt(result.fee) > BigInt(payment.max_fee)) throw new Error('Fiber payment result does not match its reservation.')
    const status = ['Success', 'Succeeded'].includes(result.status) ? 'succeeded' : result.status === 'Failed' ? 'failed' : ['Created', 'Inflight', 'InFlight'].includes(result.status) ? 'pending' : 'unknown'
    if (status === 'failed' && BigInt(result.fee) !== 0n) throw new Error('Failed payment reported a nonzero fee; manual reconciliation is required.')
    if (['succeeded', 'failed'].includes(payment.status) && payment.status !== status) throw new Error('Conflicting terminal Fiber payment status.')
    this.db.prepare("UPDATE payments SET status=?,fee=?,succeeded_at=CASE WHEN ?='succeeded' AND succeeded_at=0 THEN ? ELSE succeeded_at END WHERE hash=?").run(status, String(BigInt(result.fee)),status,Date.now(), hash)
  }
  async dispatch(fiber: FiberClient, hash: string) {
    // Durable reservation and CAS happen before the side effect. Unknown outcomes
    // remain reserved; a restart/retry queries this same hash and never resends.
    const waiting=this.payment(hash)
    if(waiting?.status==='reserved')try{this.fresh(waiting.treasury,waiting.owner)}catch{return waiting}
    const acquired = this.db.prepare("UPDATE payments SET status='submitting' WHERE hash=? AND status='reserved'").run(hash).changes
    const payment = this.payment(hash)
    if (!payment) throw new Error('No payment reservation.')
    if (['succeeded', 'failed'].includes(payment.status)) return payment
    try {
      const result = acquired ? await fiber.send(payment.invoice, hash, BigInt(payment.amount), BigInt(payment.max_fee)) : await fiber.get(hash)
      this.reconcile(hash, result)
    } catch {
      this.db.prepare("UPDATE payments SET status='unknown' WHERE hash=? AND status NOT IN ('succeeded','failed')").run(hash)
    }
    return this.payment(hash)!
  }
  close() { this.db.close() }
}
