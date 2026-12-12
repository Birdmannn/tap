import type { ccc } from '@ckb-ccc/core'
import { FiberClient } from './fiber.ts'
import { PaymentLedger } from './ledger.ts'
import { paymentIntent, verifyOwnerIntent } from './auth.ts'

// Internal operator service. No unauthenticated HTTP routes are exposed.
export class SalaryPayments {
  constructor(readonly ledger: PaymentLedger, readonly fiber: FiberClient, readonly origin: string) {}
  async quote(owner: string, treasury: string, invoice: string, maxFee: bigint) {
    if (!/^0x[0-9a-f]{64}$/i.test(treasury) || maxFee < 0n || maxFee > (1n << 64n) - 1n) throw new Error('Invalid payment intent.')
    const parsed = await this.fiber.parse(invoice)
    const expiry = parsed.data.attrs.find(a => 'expiry_time' in a)?.expiry_time
    if (typeof expiry !== 'string' || BigInt(parsed.data.timestamp) + BigInt(expiry) * 1000n <= BigInt(Date.now())) throw new Error('Invoice has expired or has no explicit expiry.')
    const intent = paymentIntent(this.origin, owner, treasury, parsed.data.payment_hash, BigInt(parsed.amount!), maxFee)
    this.ledger.db.prepare('DELETE FROM intents WHERE expires<? AND used=0').run(Date.now())
    this.ledger.db.prepare('INSERT INTO intents(nonce,message,invoice,expires) VALUES(?,?,?,?)').run(intent.nonce, intent.message, invoice, intent.expiresAt)
    return intent
  }
  async pay(nonce: string, signature: ccc.Signature, registryFetch: typeof fetch = fetch) {
    const row = this.ledger.db.prepare('SELECT * FROM intents WHERE nonce=?').get(nonce)
    if (!row || Number(row.expires) <= Date.now()) throw new Error('Payment intent expired.')
    const intent = JSON.parse(row.message as string) as { owner: string; treasury: string; paymentHash: string; amount: string; maxFee: string }
    const owner = await verifyOwnerIntent(row.message as string, signature, intent.owner, registryFetch)
    const payment = this.ledger.reserve(owner, intent.treasury, intent.paymentHash, row.invoice as string, BigInt(intent.amount), BigInt(intent.maxFee), nonce)
    return this.ledger.dispatch(this.fiber, payment.hash)
  }
}
