import { DatabaseSync } from 'node:sqlite'
import type { FiberClient, FiberPayment } from './fiber.ts'

interface PaymentRow { hash: string; treasury: string; owner: string; invoice: string; amount: string; max_fee: string; fee: string | null; status: string }
export interface VerifiedRelease { id: string; treasury: string; owner: string; amount: bigint }

export class PaymentLedger {
  readonly db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS releases(id TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, amount TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS payments(hash TEXT PRIMARY KEY, treasury TEXT NOT NULL, owner TEXT NOT NULL, invoice TEXT NOT NULL, amount TEXT NOT NULL, max_fee TEXT NOT NULL, fee TEXT, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS intents(nonce TEXT PRIMARY KEY, message TEXT NOT NULL, invoice TEXT NOT NULL, expires INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0);`)
    this.db.exec('CREATE TABLE IF NOT EXISTS registered(treasury TEXT PRIMARY KEY)')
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
      this.db.prepare('INSERT OR IGNORE INTO releases VALUES(?,?,?,?)').run(release.id, release.treasury, release.owner, String(release.amount))
    })
  }
  balance(treasury: string, owner: string): bigint {
    let balance = 0n
    for (const row of this.db.prepare('SELECT amount FROM releases WHERE treasury=? AND owner=?').all(treasury, owner)) balance += BigInt(row.amount as string)
    for (const row of this.db.prepare('SELECT amount,max_fee,fee,status FROM payments WHERE treasury=? AND owner=?').all(treasury, owner)) {
      if (row.status !== 'failed') balance -= BigInt(row.amount as string) + BigInt((row.status === 'succeeded' ? row.fee : row.max_fee) as string)
    }
    return balance
  }
  reserve(owner: string, treasury: string, hash: string, invoice: string, amount: bigint, maxFee: bigint, nonce?: string): PaymentRow {
    return this.atomic(() => {
      if (!/^0x[0-9a-f]{64}$/i.test(hash) || amount <= 0n || maxFee < 0n) throw new Error('Invalid payment reservation.')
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
      if (this.db.prepare("SELECT 1 FROM payments WHERE treasury=? AND owner=? AND status IN ('unknown','submitting')").get(treasury, owner)) throw new Error('Reconcile the uncertain payment before creating another.')
      if (this.balance(treasury, owner) < amount + maxFee) throw new Error('Insufficient released salary, including the maximum routing fee.')
      this.db.prepare("INSERT INTO payments VALUES(?,?,?,?,?,?,NULL,'reserved')").run(hash, treasury, owner, invoice, String(amount), String(maxFee))
      return this.payment(hash)!
    })
  }
  payment(hash: string) { return this.db.prepare('SELECT * FROM payments WHERE hash=?').get(hash) as unknown as PaymentRow | undefined }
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
