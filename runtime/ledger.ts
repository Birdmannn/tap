import { DatabaseSync } from 'node:sqlite'
import type { FiberClient, FiberPayment } from './fiber.ts'
import { nodePublicKey } from '../src/treasuryRecipient.ts'
import type { TreasuryRecipient } from '../src/treasuryRecipient.ts'
import type { VerifiedEarnings } from './earnings.ts'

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
    this.db.exec(`CREATE TABLE IF NOT EXISTS salary_deliveries(id TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, public_key TEXT NOT NULL, amount TEXT NOT NULL, max_fee TEXT NOT NULL, hash TEXT UNIQUE, fee TEXT, status TEXT NOT NULL);`)
    this.db.exec('CREATE TABLE IF NOT EXISTS release_recipients(receipt TEXT PRIMARY KEY, public_key TEXT NOT NULL)')
    if (!this.db.prepare('PRAGMA table_info(salary_deliveries)').all().some(column=>column.name==='sponsored')) this.db.exec('ALTER TABLE salary_deliveries ADD COLUMN sponsored INTEGER NOT NULL DEFAULT 0')
    if (!this.db.prepare('PRAGMA table_info(salary_deliveries)').all().some(column=>column.name==='updated_at')) this.db.exec('ALTER TABLE salary_deliveries ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0')
    this.db.exec(`CREATE TABLE IF NOT EXISTS earning_accounts(treasury TEXT PRIMARY KEY,owner TEXT NOT NULL,entitled TEXT NOT NULL,public_key TEXT NOT NULL,anchor TEXT NOT NULL,block_hash TEXT NOT NULL,chain_time TEXT NOT NULL,verified_at INTEGER NOT NULL,frozen INTEGER NOT NULL DEFAULT 0);`)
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
    return balance
  }
  released(treasury: string,owner: string) { return this.db.prepare('SELECT amount FROM releases WHERE treasury=? AND owner=?').all(treasury,owner).reduce((sum,row)=>sum+BigInt(row.amount as string),0n) }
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
    return total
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
      if (prior) {
        if (prior.owner !== owner || prior.treasury !== treasury || prior.invoice !== invoice || prior.amount !== String(amount) || prior.max_fee !== String(maxFee)) throw new Error('Invoice has already been used for a different payment.')
        return prior
      }
      if (this.uncertain(treasury, owner)) throw new Error('Reconcile the uncertain payment before creating another.')
      if (this.balance(treasury, owner) < amount + maxFee) throw new Error('Insufficient released salary, including the maximum routing fee.')
      this.allowAdvance(treasury,owner,amount+maxFee)
      this.db.prepare("INSERT INTO payments VALUES(?,?,?,?,?,?,NULL,'reserved')").run(hash, treasury, owner, invoice, String(amount), String(maxFee))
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
  reserveEarnedSalary(treasury:string,owner:string) {
    return this.atomic(()=>{
      this.fresh(treasury,owner)
      const account=this.db.prepare('SELECT * FROM earning_accounts WHERE treasury=? AND owner=?').get(treasury,owner)
      if(!account?.public_key)throw new Error('A verified personal-node recipient is required.')
      const base=`earned:${treasury}:${account.entitled}`
      const jobs=this.db.prepare("SELECT * FROM salary_deliveries WHERE id=? OR id LIKE ? ORDER BY rowid").all(base,`${base}:retry:%`)
      const prior=jobs.at(-1)
      if(prior && !['succeeded','failed'].includes(prior.status as string))return prior
      // Only a verified terminal failure can be retried with a new keysend ID.
      // Unknown outcomes never reach this branch. Back off route failures.
      if(prior?.status==='failed' && Date.now()-Number(prior.updated_at)<Math.min(60_000,1000*2**Math.min(jobs.length,6)))throw new Error('Automatic salary retry is waiting for its backoff.')
      const id=jobs.length?`${base}:retry:${jobs.length}`:base
      if(this.uncertain(treasury,owner))throw new Error('Reconcile the uncertain payment before creating another.')
      const amount=this.balance(treasury,owner),maxFee=amount/1000n
      if(amount<=0n)throw new Error('No earned salary is available.')
      this.allowAdvance(treasury,owner,amount+maxFee)
      this.db.prepare("INSERT INTO salary_deliveries(id,treasury,owner,public_key,amount,max_fee,hash,fee,status,sponsored) VALUES(?,?,?,?,?,?,NULL,NULL,'reserved',1)").run(id,treasury,owner,account.public_key,String(amount),String(maxFee))
      return this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)!
    })
  }
  async dispatchSalary(fiber: FiberClient, id: string) {
    const waiting=this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)
    if(waiting?.status==='reserved')try{this.fresh(waiting.treasury as string,waiting.owner as string)}catch{return waiting}
    const acquired = this.db.prepare("UPDATE salary_deliveries SET status='submitting' WHERE id=? AND status='reserved'").run(id).changes
    const job = this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)
    if (!job) throw new Error('No automatic salary reservation.')
    if (['succeeded','failed'].includes(job.status as string)) return job
    try {
      const result = acquired ? await fiber.keysend(job.public_key as string, id, BigInt(job.amount as string), BigInt(job.max_fee as string)) : job.hash ? await fiber.get(job.hash as string) : await fiber.findKeysend(id)
      if (!result || !/^0x[0-9a-f]{64}$/i.test(result.payment_hash) || (job.hash && result.payment_hash !== job.hash) || !/^0x[0-9a-f]+$/i.test(result.fee) || BigInt(result.fee) > BigInt(job.max_fee as string)) throw new Error('Uncertain automatic salary outcome.')
      const status = ['Success','Succeeded'].includes(result.status) ? 'succeeded' : result.status === 'Failed' ? 'failed' : ['Created','Inflight','InFlight'].includes(result.status) ? 'pending' : 'unknown'
      if (status === 'unknown' || (status === 'failed' && BigInt(result.fee) !== 0n)) throw new Error('Uncertain automatic salary fee/status.')
      this.db.prepare("UPDATE salary_deliveries SET hash=?,fee=?,status=?,updated_at=? WHERE id=? AND status NOT IN ('succeeded','failed')").run(result.payment_hash, String(BigInt(result.fee)), status, Date.now(), id)
    } catch { this.db.prepare("UPDATE salary_deliveries SET status='unknown' WHERE id=? AND status NOT IN ('succeeded','failed')").run(id) }
    return this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)!
  }
  private reconcile(hash: string, result: FiberPayment) {
    const payment = this.payment(hash)
    if (!payment || result.payment_hash !== hash || !/^0x[0-9a-f]+$/i.test(result.fee) || BigInt(result.fee) > BigInt(payment.max_fee)) throw new Error('Fiber payment result does not match its reservation.')
    const status = ['Success', 'Succeeded'].includes(result.status) ? 'succeeded' : result.status === 'Failed' ? 'failed' : ['Created', 'Inflight', 'InFlight'].includes(result.status) ? 'pending' : 'unknown'
    if (status === 'failed' && BigInt(result.fee) !== 0n) throw new Error('Failed payment reported a nonzero fee; manual reconciliation is required.')
    if (['succeeded', 'failed'].includes(payment.status) && payment.status !== status) throw new Error('Conflicting terminal Fiber payment status.')
    this.db.prepare('UPDATE payments SET status=?,fee=? WHERE hash=?').run(status, String(BigInt(result.fee)), hash)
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
