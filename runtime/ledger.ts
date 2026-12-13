import { DatabaseSync } from 'node:sqlite'
import type { FiberClient, FiberPayment } from './fiber.ts'
import { nodePublicKey } from '../src/treasuryRecipient.ts'
import type { TreasuryRecipient } from '../src/treasuryRecipient.ts'

interface PaymentRow { hash: string; treasury: string; owner: string; invoice: string; amount: string; max_fee: string; fee: string | null; status: string }
export interface VerifiedRelease { id: string; treasury: string; owner: string; amount: bigint; recipient?: TreasuryRecipient }

export class PaymentLedger {
  readonly db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS releases(id TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, amount TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS payments(hash TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, invoice TEXT NOT NULL, amount TEXT NOT NULL, max_fee TEXT NOT NULL, fee TEXT, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS intents(nonce TEXT PRIMARY KEY, message TEXT NOT NULL, invoice TEXT NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);`)
    this.db.exec('CREATE TABLE IF NOT EXISTS registered(treasury TEXT PRIMARY KEY)')
    this.db.exec(`CREATE TABLE IF NOT EXISTS salary_deliveries(id TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, public_key TEXT NOT NULL, amount TEXT NOT NULL, max_fee TEXT NOT NULL, hash TEXT UNIQUE, fee TEXT, status TEXT NOT NULL);`)
    this.db.exec('CREATE TABLE IF NOT EXISTS release_recipients(receipt TEXT PRIMARY KEY, public_key TEXT NOT NULL)')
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
    let balance = 0n
    for (const row of this.db.prepare('SELECT amount FROM releases WHERE treasury=? AND owner=?').all(treasury, owner)) balance += BigInt(row.amount as string)
    for (const row of this.db.prepare('SELECT amount,max_fee,fee,status FROM payments WHERE treasury=? AND owner=?').all(treasury, owner)) {
      if (row.status !== 'failed') balance -= BigInt(row.amount as string) + BigInt((row.status === 'succeeded' ? row.fee : row.max_fee) as string)
    }
    for (const row of this.db.prepare('SELECT amount,max_fee,fee,status FROM salary_deliveries WHERE treasury=? AND owner=?').all(treasury, owner)) {
      if (row.status !== 'failed') balance -= BigInt(row.amount as string) + BigInt((row.status === 'succeeded' ? row.fee : row.max_fee) as string)
    }
    return balance
  }
  reserve(owner: string, treasury: string, hash: string, invoice: string, amount: bigint, maxFee: bigint, nonce?: string): PaymentRow {
    return this.atomic(() => {
      if (!/^0x[0-9a-f]{64}$/i.test(hash) || amount <= 0n || maxFee < 0n) throw new Error('Invalid payment reservation.')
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
      if (this.uncertain(treasury, owner)) throw new Error('Reconcile the uncertain payment before creating another.')
      const available = this.balance(treasury, owner), maxFee = available / 1000n, amount = available - maxFee
      if (amount <= 0n) throw new Error('No released salary is available.')
      this.db.prepare("INSERT INTO salary_deliveries VALUES(?,?,?,?,?,?,NULL,NULL,'reserved')").run(receipt, treasury, owner, key, String(amount), String(maxFee))
      return this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(receipt)!
    })
  }
  async dispatchSalary(fiber: FiberClient, id: string) {
    const acquired = this.db.prepare("UPDATE salary_deliveries SET status='submitting' WHERE id=? AND status='reserved'").run(id).changes
    const job = this.db.prepare('SELECT * FROM salary_deliveries WHERE id=?').get(id)
    if (!job) throw new Error('No automatic salary reservation.')
    if (['succeeded','failed'].includes(job.status as string)) return job
    try {
      const result = acquired ? await fiber.keysend(job.public_key as string, id, BigInt(job.amount as string), BigInt(job.max_fee as string)) : job.hash ? await fiber.get(job.hash as string) : await fiber.findKeysend(id)
      if (!result || !/^0x[0-9a-f]{64}$/i.test(result.payment_hash) || (job.hash && result.payment_hash !== job.hash) || !/^0x[0-9a-f]+$/i.test(result.fee) || BigInt(result.fee) > BigInt(job.max_fee as string)) throw new Error('Uncertain automatic salary outcome.')
      const status = ['Success','Succeeded'].includes(result.status) ? 'succeeded' : result.status === 'Failed' ? 'failed' : ['Created','Inflight','InFlight'].includes(result.status) ? 'pending' : 'unknown'
      if (status === 'unknown' || (status === 'failed' && BigInt(result.fee) !== 0n)) throw new Error('Uncertain automatic salary fee/status.')
      this.db.prepare("UPDATE salary_deliveries SET hash=?,fee=?,status=? WHERE id=? AND status NOT IN ('succeeded','failed')").run(result.payment_hash, String(BigInt(result.fee)), status, id)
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
