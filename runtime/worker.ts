import { ccc } from '@ckb-ccc/core'
import { buildReserveTransition, chainMedianTime, decodeReserve, reserveClock, verifyReserveDeployment } from '../src/enforcedTreasury.ts'
import type { ReserveCommand, ReserveDeployment } from '../src/enforcedTreasury.ts'
import { FiberClient } from './fiber.ts'
import { PaymentLedger } from './ledger.ts'
import { verifyReleasedSalary } from './releases.ts'
import { TreasuryDeposits } from './treasuryDeposits.ts'

export async function verifyNode(client: ccc.Client, fiber: FiberClient) {
  const info = await fiber.call<{ chain_hash?: string; channel_count?: string }>('node_info')
  const genesis = await client.getHeaderByNumberNoCache(0)
  if (!genesis || info.chain_hash !== genesis.hash) throw new Error('Fiber and the CKB client must use the same testnet genesis.')
  return { info, funding: await fiber.fundingLock() }
}

export class ReleaseWorker {
  constructor(readonly signer: ccc.Signer, readonly deployment: ReserveDeployment, readonly fiber: FiberClient, readonly ledger: PaymentLedger) {
    ledger.db.exec(`CREATE TABLE IF NOT EXISTS chain_jobs(hash TEXT PRIMARY KEY, treasury TEXT NOT NULL, state_ref TEXT NOT NULL, raw TEXT NOT NULL, claim_amount TEXT NOT NULL, status TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_state ON chain_jobs(treasury) WHERE status NOT IN ('done','rejected');`)
  }
  async once() {
    const client = this.signer.client
    await verifyReserveDeployment(client, this.deployment)
    const { funding } = await verifyNode(client, this.fiber)
    const feeLock = (await this.signer.getRecommendedAddressObj()).script
    if (feeLock.eq(funding)) throw new Error('Use a separate operator fee wallet; salary must not pay CKB maintenance fees.')
    for (const payment of this.ledger.db.prepare("SELECT hash FROM payments WHERE status IN ('reserved','submitting','pending','unknown')").all()) await this.ledger.dispatch(this.fiber, payment.hash as string)
    for (const job of this.ledger.db.prepare("SELECT id FROM salary_deliveries WHERE status IN ('reserved','submitting','pending','unknown')").all()) await this.ledger.dispatchSalary(this.fiber, job.id as string)
    const pending = this.ledger.db.prepare("SELECT * FROM chain_jobs WHERE status NOT IN ('done','rejected')").all()
    for (const job of pending) {
      const response = await client.getTransactionNoCache(job.hash as ccc.Hex)
      if (response?.status === 'rejected') { this.ledger.db.prepare("UPDATE chain_jobs SET status='rejected' WHERE hash=?").run(job.hash); continue }
      if (response?.status !== 'committed' || !response.blockHash) continue
      const header = await client.getHeaderByHash(response.blockHash), tip = await client.getTipHeader()
      if (!header || tip.number - header.number < 5n || (await client.getHeaderByNumberNoCache(header.number))?.hash !== response.blockHash) continue
      if (BigInt(job.claim_amount as string) > 0n) this.ledger.credit(await verifyReleasedSalary(client, this.deployment, job.hash as ccc.Hex, funding))
      this.ledger.db.prepare("UPDATE chain_jobs SET status='done' WHERE hash=?").run(job.hash)
    }
    // Policy and release were stored atomically. A restart between receipt
    // crediting and scheduling cannot turn an automatic payout into free funds.
    const deliveries = this.ledger.db.prepare("SELECT r.id,p.public_key FROM releases r JOIN release_recipients p ON p.receipt=r.id LEFT JOIN salary_deliveries d ON d.id=r.id WHERE p.public_key<>'' AND d.id IS NULL").all()
    for (const delivery of deliveries) {
      try { this.ledger.reserveSalary(delivery.id as string, delivery.public_key as string) }
      catch (error) {
        if (error instanceof Error && /uncertain|No released salary/.test(error.message)) continue
        throw error
      }
      await this.ledger.dispatchSalary(this.fiber, delivery.id as string)
    }
    const deposits = new TreasuryDeposits(this.signer, this.deployment, this.fiber, this.ledger)
    await deposits.once(!this.ledger.db.prepare("SELECT 1 FROM chain_jobs WHERE status NOT IN ('done','rejected')").get())
    if (deposits.active() || this.ledger.db.prepare("SELECT 1 FROM chain_jobs WHERE status NOT IN ('done','rejected')").get()) return
    const now = await chainMedianTime(client)
    const prefix = ccc.Script.from({ codeHash: this.deployment.codeHash, hashType: 'data1', args: '0x' })
    let scanned = 0
    for await (const cell of client.findCellsOnChain({ script: prefix, scriptType: 'type', scriptSearchMode: 'prefix', withData: true })) {
      if (++scanned > 500) throw new Error('Worker scan limit reached; shard the treasury registry.')
      const type = cell.cellOutput.type!, treasury = type.hash()
      if (type.args.length !== 130 || !this.ledger.db.prepare('SELECT 1 FROM registered WHERE treasury=?').get(treasury) || this.ledger.db.prepare("SELECT 1 FROM chain_jobs WHERE treasury=? AND status NOT IN ('done','rejected')").get(treasury)) continue
      const state = decodeReserve(cell.outputData)
      if (state.beneficiary !== funding.hash()) continue
      let command: ReserveCommand | undefined
      const clock = reserveClock(state), minimum = BigInt(ccc.CellOutput.from({ lock: funding, capacity: 0n }).occupiedSize) * 100_000_000n
      // Accrue before top-ups so a new balance cannot reprice historical salary.
      if (state.flow.balance > 0n && clock && clock.through + clock.interval <= now) command = { kind: 'accrue', steps: 4096 }
      else if (state.flow.credit >= minimum) command = { kind: 'claim', amount: state.flow.credit }
      else {
        for await (const deposit of client.findCellsOnChain({ script: cell.cellOutput.lock, scriptType: 'lock', scriptSearchMode: 'exact', withData: true })) {
          if (!deposit.cellOutput.type && deposit.outputData === '0x') { command = { kind: 'deposit', cell: deposit, confirmedAt: 0n }; break }
        }
      }
      if (!command) continue
      let prepared = await buildReserveTransition(this.signer, cell, command, funding, this.deployment)
      if (command.kind === 'accrue' && prepared.after.flow.credit >= minimum) {
        command = { ...command, claim: prepared.after.flow.credit }
        prepared = await buildReserveTransition(this.signer, cell, command, funding, this.deployment)
      }
      const expectedHash = prepared.transaction.hash()
      const signed = await this.signer.signTransaction(prepared.transaction), hash = signed.hash()
      if (expectedHash !== hash) throw new Error('Signer changed a prepared reserve transaction.')
      const amount = prepared.after.flow.released - prepared.before.flow.released
      this.ledger.db.exec('BEGIN IMMEDIATE')
      try {
        // The same operator wallet backs deposits and pays maintenance fees.
        // Serialize its signed jobs across workers to avoid input collisions.
        if (deposits.active() || this.ledger.db.prepare("SELECT 1 FROM chain_jobs WHERE status NOT IN ('done','rejected')").get()) { this.ledger.db.exec('ROLLBACK'); return }
        this.ledger.db.prepare("INSERT INTO chain_jobs VALUES(?,?,?,?,?,'submitting')").run(hash, treasury, `${cell.outPoint.txHash}:${cell.outPoint.index}`, signed.stringify(), String(amount))
        this.ledger.db.exec('COMMIT')
      } catch (error) { this.ledger.db.exec('ROLLBACK'); throw error }
      // Persist before submitting. A lost response freezes this state until its
      // recorded hash is reconciled or explicitly rebroadcast as identical bytes.
      try {
        const sent = await client.sendTransaction(signed, 'passthrough', { maxFeeRate: 10_000 })
        if (sent !== hash) throw new Error('Unexpected transaction hash.')
        this.ledger.db.prepare("UPDATE chain_jobs SET status='pending' WHERE hash=?").run(hash)
      } catch { this.ledger.db.prepare("UPDATE chain_jobs SET status='unknown' WHERE hash=?").run(hash) }
      return
    }
  }
  async rebroadcast(hash: ccc.Hex) {
    const job = this.ledger.db.prepare('SELECT raw FROM chain_jobs WHERE hash=?').get(hash)
    if (!job) throw new Error('Unknown signed release transaction.')
    const tx = ccc.Transaction.from(JSON.parse(job.raw as string))
    if (tx.hash() !== hash) throw new Error('Corrupt signed release transaction.')
    return this.signer.client.sendTransaction(tx, 'passthrough', { maxFeeRate: 10_000 })
  }
}
