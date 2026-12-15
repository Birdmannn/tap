import { randomBytes } from 'node:crypto'
import { ccc } from '@ckb-ccc/core'
import { confirmedReserveIdentity, decodeReserve, reserveCapacity, reserveScripts, verifyReserveDeployment } from '../src/enforcedTreasury.ts'
import type { ReserveDeployment } from '../src/enforcedTreasury.ts'
import { FiberClient } from './fiber.ts'
import { PaymentLedger } from './ledger.ts'
import {recordTransactionAttempt,retrySavedTransaction} from './transactionRetry.ts'

// Fiber receipts are intake liabilities, never salary credits. A separate
// operator on-chain wallet backs them into the canonical reserve address.
export class TreasuryDeposits {
  constructor(readonly signer: ccc.Signer, readonly deployment: ReserveDeployment, readonly fiber: FiberClient, readonly ledger: PaymentLedger) {
    ledger.db.exec(`CREATE TABLE IF NOT EXISTS treasury_deposits(id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, treasury TEXT NOT NULL, owner TEXT NOT NULL, amount TEXT NOT NULL, preimage TEXT NOT NULL, invoice TEXT, status TEXT NOT NULL, raw TEXT, tx_hash TEXT UNIQUE);`)
    ledger.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS one_open_treasury_invoice ON treasury_deposits(treasury) WHERE status NOT IN ('funded','cancelled')")
  }
  async treasury(hash: string) {
    if (!/^0x[0-9a-f]{64}$/i.test(hash) || !this.ledger.db.prepare('SELECT 1 FROM registered WHERE treasury=?').get(hash)) throw new Error('Register this enforced treasury before accepting a Fiber deposit.')
    await verifyReserveDeployment(this.signer.client, this.deployment)
    const prefix = ccc.Script.from({ codeHash: this.deployment.codeHash, hashType: 'data1', args: '0x' })
    let count = 0
    for await (const cell of this.signer.client.findCellsOnChain({ script: prefix, scriptType: 'type', scriptSearchMode: 'prefix', withData: true })) {
      if (++count > 500) throw new Error('Treasury scan limit reached.')
      const type = cell.cellOutput.type!
      if (type.args.length !== 130 || type.hash() !== hash) continue
      const state = decodeReserve(cell.outputData), expected = reserveScripts(this.deployment, state.owner, `0x${type.args.slice(66)}`)
      if (!type.eq(expected.type) || !cell.cellOutput.lock.eq(expected.lock) || cell.cellOutput.capacity !== reserveCapacity(state) || !await confirmedReserveIdentity(this.signer.client, cell)) throw new Error('Treasury identity is not confirmed.')
      if (state.beneficiary !== (await this.fiber.fundingLock()).hash()) throw new Error('This treasury does not use the configured Tap node.')
      return { cell, state }
    }
    throw new Error('Treasury unavailable. Browser preview addresses cannot receive deposits.')
  }
  async create(id: string, treasury: string, amount: bigint) {
    if (!/^[a-zA-Z0-9_-]{16,80}$/.test(id) || amount <= 0n || amount > (1n << 64n) - 1n) throw new Error('Use a unique deposit request ID and a valid CKB amount.')
    const { cell, state } = await this.treasury(treasury)
    const minimum = BigInt(ccc.CellOutput.from({ lock: cell.cellOutput.lock, capacity: 0n }).occupiedSize) * 100_000_000n
    if (amount < minimum || reserveCapacity(state) + amount > (1n << 64n) - 1n) throw new Error(`A Fiber treasury deposit must fit the reserve and cover its ${ccc.fixedPointToString(minimum)} CKB output minimum.`)
    const prior = this.ledger.db.prepare('SELECT * FROM treasury_deposits WHERE id=?').get(id)
    if (prior) {
      if (prior.treasury !== treasury || prior.amount !== String(amount)) throw new Error('Deposit request ID already belongs to another deposit.')
      if (prior.invoice) return { id, invoice: prior.invoice as string, status: prior.status as string }
      // A request without a saved response is queried by its known hash only.
      // Do not recreate an invoice after an ambiguous creation response.
      const result = await this.fiber.invoice(prior.hash as string)
      this.acceptInvoice(prior.hash as string, amount, result)
      this.ledger.db.prepare("UPDATE treasury_deposits SET invoice=?,status='open' WHERE id=?").run(result.invoice_address, id)
      return { id, invoice: result.invoice_address, status: 'open' }
    }
    const feeWallet = (await this.signer.getRecommendedAddressObj()).script
    if (feeWallet.eq(await this.fiber.fundingLock())) throw new Error('Fiber deposits require separate operator on-chain backing liquidity.')
    // Refuse a new invoice if this operator cannot currently back its amount
    // on-chain. Issuing an invoice must not depend on spending future salary.
    await this.prepareFunding(cell.cellOutput.lock, amount)
    const preimage = ccc.hexFrom(randomBytes(32)), hash = ccc.hashCkb(preimage)
    this.ledger.db.prepare("INSERT INTO treasury_deposits VALUES(?,?,?,?,?,?,NULL,'creating',NULL,NULL)").run(id, hash, treasury, state.owner, String(amount), preimage)
    const result = await this.fiber.receive(amount, 'tap treasury deposit', preimage)
    this.acceptInvoice(hash, amount, result)
    this.ledger.db.prepare("UPDATE treasury_deposits SET invoice=?,status='open' WHERE id=?").run(result.invoice_address, id)
    return { id, invoice: result.invoice_address, status: 'open' }
  }
  private acceptInvoice(hash: string, amount: bigint, result: { invoice_address: string; invoice: import('./fiber.ts').FiberInvoice }) {
    const parsed = result.invoice
    if (!result.invoice_address || parsed.currency !== 'Fibt' || parsed.data.payment_hash !== hash || BigInt(parsed.amount ?? '0') !== amount || parsed.data.attrs.some(attr => 'udt_script' in attr)) throw new Error('Fiber deposit invoice does not match its saved request.')
  }
  async cancel(id: string) {
    const row = this.ledger.db.prepare('SELECT * FROM treasury_deposits WHERE id=?').get(id)
    if (!row?.invoice) throw new Error('This deposit invoice is not available to reset.')
    if (row.raw || !['open','cancelled'].includes(row.status as string)) throw new Error('This invoice is already being paid or funded and cannot be reset.')
    const verify = (result: Awaited<ReturnType<FiberClient['invoice']>>) => {
      this.acceptInvoice(row.hash as string, BigInt(row.amount as string), result)
      if (result.invoice_address !== row.invoice) throw new Error('Invoice cancellation did not match this deposit.')
      return result
    }
    let current = verify(await this.fiber.invoice(row.hash as string))
    if (current.status !== 'Cancelled') {
      if (!['Open','Received','Expired'].includes(current.status)) throw new Error('This invoice is already being paid or funded and cannot be reset.')
      try { current = verify(await this.fiber.call('cancel_invoice', { payment_hash: row.hash })) }
      catch {
        // A lost cancellation reply is recovered by checking the same hash.
        // Keep the invoice locked unless the node confirms cancellation.
        current = verify(await this.fiber.invoice(row.hash as string))
      }
    }
    if (current.status !== 'Cancelled') throw new Error('Invoice cancellation is not confirmed. Retry reset.')
    const updated = this.ledger.db.prepare("UPDATE treasury_deposits SET status='cancelled' WHERE id=? AND raw IS NULL AND status IN ('open','cancelled')").run(id)
    if (updated.changes !== 1) throw new Error('This deposit is being processed and cannot be reset.')
    return { id, invoice: row.invoice as string, amount: row.amount as string, asset: 'ckb' as const, status: 'cancelled' }
  }
  private async prepareFunding(lock: ccc.Script, amount: bigint) {
    const tx = ccc.Transaction.from({ outputs: [{ lock, capacity: amount }], outputsData: ['0x'] })
    if (tx.outputs[0].capacity !== amount) throw new Error('Deposit is below its required CKB cell capacity.')
    await tx.completeInputsByCapacity(this.signer); await tx.completeFeeBy(this.signer, undefined, undefined, { maxFeeRate: 10_000 })
    const prepared = await this.signer.prepareTransaction(tx)
    if (!prepared.outputs[0].lock.eq(lock) || prepared.outputs[0].capacity !== amount || prepared.outputsData[0] !== '0x' || prepared.outputs[0].type) throw new Error('Deposit funding changed during fee preparation.')
    return prepared
  }
  async once(allowNew = true) {
    const client = this.signer.client
    const rows = this.ledger.db.prepare("SELECT * FROM treasury_deposits WHERE status NOT IN ('funded','cancelled') ORDER BY rowid").all()
    for (const row of rows) {
      try {
        if (!row.raw) {
          const invoice = await this.fiber.invoice(row.hash as string)
          this.acceptInvoice(row.hash as string, BigInt(row.amount as string), invoice)
          if (invoice.status === 'Cancelled') { this.ledger.db.prepare("UPDATE treasury_deposits SET status='cancelled' WHERE id=?").run(row.id); continue }
          if (invoice.status === 'Expired') {
            const cancelled = await this.fiber.call<{status:string}>('cancel_invoice',{payment_hash:row.hash})
            if (cancelled.status === 'Cancelled') this.ledger.db.prepare("UPDATE treasury_deposits SET status='cancelled' WHERE id=?").run(row.id)
            continue
          }
          // Expired/Open/Received are not proof of receipt. Keep polling expired
          // requests too: only the node's final Paid status authorizes backing.
          if (invoice.status !== 'Paid') continue
          this.ledger.db.prepare("UPDATE treasury_deposits SET status='paid',invoice=? WHERE id=?").run(invoice.invoice_address, row.id)
          if (!allowNew || this.active()) continue
          const { cell } = await this.treasury(row.treasury as string)
          if ((await this.signer.getRecommendedAddressObj()).script.eq(await this.fiber.fundingLock())) throw new Error('Use separate on-chain deposit backing liquidity.')
          const amount = BigInt(row.amount as string)
          const prepared = await this.prepareFunding(cell.cellOutput.lock, amount), expected = prepared.hash()
          const signed = await this.signer.signTransaction(prepared)
          if (signed.hash() !== expected) throw new Error('Signer changed the deposit funding transaction.')
          // A global active-job constraint covers two operator processes racing
          // after preparation. Persist signed bytes before broadcasting once.
          this.ledger.db.exec('BEGIN IMMEDIATE')
          try {
            if (this.active() || (this.ledger.db.prepare("SELECT 1 FROM sqlite_master WHERE name='chain_jobs' AND type='table'").get() && this.ledger.db.prepare("SELECT 1 FROM chain_jobs WHERE status NOT IN ('done','rejected')").get())) throw new Error('Another operator funding transaction is active.')
            this.ledger.db.prepare("UPDATE treasury_deposits SET raw=?,tx_hash=?,status='submitting' WHERE id=? AND raw IS NULL").run(signed.stringify(), expected, row.id)
            recordTransactionAttempt(this.ledger,expected)
            this.ledger.db.exec('COMMIT')
          } catch (error) { this.ledger.db.exec('ROLLBACK'); throw error }
          try { if (await client.sendTransaction(signed, 'passthrough', { maxFeeRate: 10_000 }) !== expected) throw new Error('Unexpected funding hash.') }
          catch { this.ledger.db.prepare("UPDATE treasury_deposits SET status='unknown' WHERE id=?").run(row.id); continue }
          this.ledger.db.prepare("UPDATE treasury_deposits SET status='funding' WHERE id=?").run(row.id)
          continue
        }
        const response = await client.getTransactionNoCache(row.tx_hash as ccc.Hex)
        if(!response){
          if(await retrySavedTransaction(client,this.ledger,row.tx_hash as string,row.raw as string))this.ledger.db.prepare("UPDATE treasury_deposits SET status='funding' WHERE id=?").run(row.id)
          continue
        }
        if (response?.status !== 'committed' || !response.blockHash) continue
        const header = await client.getHeaderByHash(response.blockHash), tip = await client.getTipHeader()
        if (!header || tip.number - header.number < 5n || (await client.getHeaderByNumberNoCache(header.number))?.hash !== response.blockHash) continue
        const saved = ccc.Transaction.from(JSON.parse(row.raw as string))
        if (saved.hash() !== row.tx_hash || response.transaction.hash() !== saved.hash()) throw new Error('Deposit funding receipt mismatch.')
        this.ledger.db.prepare("UPDATE treasury_deposits SET status='funded' WHERE id=?").run(row.id)
        // This deposit is now on-chain; the normal worker incorporates it and
        // starts its schedule. Never insert a spendable ledger credit here.
      } catch (error) {
        // One missing invoice or insufficient backing must not stop unrelated
        // salary processing. Keep the liability and its original signed bytes.
        console.error(`Deposit ${row.id}: ${error instanceof Error ? error.message : 'processing deferred'}`)
      }
    }
  }
  active() { return Boolean(this.ledger.db.prepare("SELECT 1 FROM treasury_deposits WHERE raw IS NOT NULL AND status<>'funded'").get()) }
  async rebroadcast(id: string) {
    const row = this.ledger.db.prepare('SELECT * FROM treasury_deposits WHERE id=?').get(id)
    if (!row?.raw || !row.tx_hash) throw new Error('No saved deposit funding transaction.')
    const tx = ccc.Transaction.from(JSON.parse(row.raw as string))
    if (tx.hash() !== row.tx_hash) throw new Error('Corrupt deposit funding transaction.')
    return this.signer.client.sendTransaction(tx, 'passthrough', { maxFeeRate: 10_000 })
  }
}
