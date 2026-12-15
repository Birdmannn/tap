import { ccc } from '@ckb-ccc/core'
import { buildReserveTransition, chainMedianTime, decodeReserve, reserveClock, transitionReserve, verifyReserveDeployment } from '../src/enforcedTreasury.ts'
import type { ReserveCommand, ReserveDeployment } from '../src/enforcedTreasury.ts'
import { channelSpendable, FiberClient } from './fiber.ts'
import type {FiberChannel} from './fiber.ts'
import { PaymentLedger } from './ledger.ts'
import { verifyReleasedSalary } from './releases.ts'
import { TreasuryDeposits } from './treasuryDeposits.ts'
import { SalaryAdvances } from './advanceService.ts'
import {nodePublicKey} from '../src/treasuryRecipient.ts'
import type {LiquidityManager} from './liquidity.ts'
import {liquidityPolicy,reimbursementAmount} from './liquidityPolicy.ts'
import type {LiquidityPolicy} from './liquidityPolicy.ts'
import {salaryCapacity} from './salaryCapacity.ts'
import {confirmedMaintenanceConflict,maintenanceInputsLive} from './maintenance.ts'
import {recordTransactionAttempt,retrySavedTransaction} from './transactionRetry.ts'

export async function verifyNode(client: ccc.Client, fiber: FiberClient) {
  const info = await fiber.call<{ chain_hash?: string; channel_count?: string }>('node_info')
  const genesis = await client.getHeaderByNumberNoCache(0)
  if (!genesis || info.chain_hash !== genesis.hash) throw new Error('Fiber and the CKB client must use the same testnet genesis.')
  return { info, funding: await fiber.fundingLock() }
}

export class ReleaseWorker {
  constructor(readonly signer: ccc.Signer, readonly deployment: ReserveDeployment, readonly fiber: FiberClient, readonly ledger: PaymentLedger,readonly liquidity?:LiquidityManager,readonly policy:LiquidityPolicy=liquidityPolicy()) {
    ledger.db.exec(`CREATE TABLE IF NOT EXISTS chain_jobs(hash TEXT PRIMARY KEY, treasury TEXT NOT NULL, state_ref TEXT NOT NULL, raw TEXT NOT NULL, claim_amount TEXT NOT NULL, status TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS node_balance_checks(public_key TEXT NOT NULL,owner TEXT NOT NULL,checked_at INTEGER NOT NULL,PRIMARY KEY(public_key,owner));
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_state ON chain_jobs(treasury) WHERE status NOT IN ('done','rejected');`)
    if(!ledger.db.prepare('PRAGMA table_info(chain_jobs)').all().some(column=>column.name==='operator_contribution'))ledger.db.exec("ALTER TABLE chain_jobs ADD COLUMN operator_contribution TEXT NOT NULL DEFAULT '0'")
    ledger.db.exec('CREATE TABLE IF NOT EXISTS chain_job_conflicts(hash TEXT PRIMARY KEY,conflicting_hash TEXT NOT NULL,block_hash TEXT NOT NULL,checked_at INTEGER NOT NULL)')
  }
  async once() {
    const client = this.signer.client
    await verifyReserveDeployment(client, this.deployment)
    const { funding } = await verifyNode(client, this.fiber)
    const feeLock = (await this.signer.getRecommendedAddressObj()).script
    if (feeLock.eq(funding)) throw new Error('Use a separate operator fee wallet; salary must not pay CKB maintenance fees.')
    const pending = this.ledger.db.prepare("SELECT * FROM chain_jobs WHERE status NOT IN ('done','rejected')").all()
    for (const job of pending) {
      const response = await client.getTransactionNoCache(job.hash as ccc.Hex)
      if (response?.status === 'rejected') { this.ledger.db.prepare("UPDATE chain_jobs SET status='rejected' WHERE hash=?").run(job.hash); continue }
      if(!response){
        const transaction=ccc.Transaction.from(JSON.parse(job.raw as string))
        if(transaction.hash()!==job.hash)throw new Error('Saved maintenance transaction hash does not match.')
        const history=this.ledger.db.prepare("SELECT raw FROM chain_jobs WHERE status='done' ORDER BY rowid DESC LIMIT 64").all().map(row=>row.raw as string)
        const conflict=await confirmedMaintenanceConflict(client,transaction,history)
        if(conflict){
          this.ledger.db.exec('BEGIN IMMEDIATE')
          try{
            this.ledger.db.prepare('INSERT OR IGNORE INTO chain_job_conflicts VALUES(?,?,?,?)').run(job.hash,conflict.hash,conflict.blockHash,Date.now())
            this.ledger.db.prepare("UPDATE chain_jobs SET status='rejected' WHERE hash=? AND status NOT IN ('done','rejected')").run(job.hash)
            this.ledger.db.exec('COMMIT')
          }catch(error){this.ledger.db.exec('ROLLBACK');throw error}
          continue
        }
        try{
          if(await retrySavedTransaction(client,this.ledger,job.hash as string,job.raw as string))this.ledger.db.prepare("UPDATE chain_jobs SET status='pending' WHERE hash=? AND status NOT IN ('done','rejected')").run(job.hash)
        }catch(error){console.error(`Saved maintenance ${job.hash}: ${error instanceof Error?error.message:'submission deferred; retrying the same signed transaction'}`)}
      }
      if (response?.status !== 'committed' || !response.blockHash) continue
      const header = await client.getHeaderByHash(response.blockHash), tip = await client.getTipHeader()
      if (!header || tip.number - header.number < 5n || (await client.getHeaderByNumberNoCache(header.number))?.hash !== response.blockHash) continue
      if (BigInt(job.claim_amount as string) > 0n) this.ledger.credit(await verifyReleasedSalary(client, this.deployment, job.hash as ccc.Hex, funding))
      this.ledger.db.prepare("UPDATE chain_jobs SET status='done' WHERE hash=?").run(job.hash)
    }
    const advances=new SalaryAdvances(client,this.deployment,this.fiber,this.ledger)
    const paymentUnits=new Map<string,bigint>()
    for(const entry of this.ledger.db.prepare('SELECT treasury FROM registered').all()) {
      try{const earned=await advances.refresh(entry.treasury as string);paymentUnits.set(earned.treasury,earned.paymentUnit??1n)}catch(error){console.error(`Salary ${entry.treasury}: ${error instanceof Error?error.message:'verification unavailable'}`)}
    }
    try{await this.liquidity?.once()}catch(error){console.error(`Liquidity: ${error instanceof Error?error.message:'refresh deferred'}`)}
    for (const payment of this.ledger.db.prepare("SELECT hash FROM payments WHERE status IN ('reserved','submitting','pending','unknown')").all()) await this.ledger.dispatch(this.fiber, payment.hash as string)
    for (const job of this.ledger.db.prepare("SELECT id FROM salary_deliveries WHERE status IN ('reserved','submitting','pending','unknown')").all()) await this.ledger.dispatchSalary(this.fiber, job.id as string)
    for(const account of this.ledger.db.prepare("SELECT treasury,owner,public_key,verified_at FROM earning_accounts WHERE frozen=0 AND public_key<>''").all()) {
      try {
        if(!this.ledger.db.prepare('SELECT 1 FROM node_balance_checks WHERE public_key=? AND owner=?').get(account.public_key,account.owner))continue
        // Native channel funding can block its actor for tens of seconds.
        // Re-verify after that delay instead of skipping salary every cycle.
        if(Date.now()-Number(account.verified_at)>20_000){const earned=await advances.refresh(account.treasury as string);paymentUnits.set(earned.treasury,earned.paymentUnit??1n)}
        const unit=paymentUnits.get(account.treasury as string)
        if(unit===undefined)continue
        const {channels}=await this.fiber.call<{channels:FiberChannel[]}>('list_channels',{})
        // FNN 0.10.1 keysend is single-part. Drain a backlog as distinct,
        // recoverable payments that each fit one ready direct channel.
        const usable=channels.filter(c=>nodePublicKey(c.pubkey)===account.public_key).reduce((largest,c)=>{const value=channelSpendable(c);return value>largest?value:largest},0n)
        const amount=this.ledger.balance(account.treasury as string,account.owner as string)
        if(amount<=0n||usable<=0n)continue
        const job=this.ledger.reserveEarnedSalary(account.treasury as string,account.owner as string,salaryCapacity(usable),unit)
        await this.ledger.dispatchSalary(this.fiber,job.id as string)
      }catch(error){if(error instanceof Error && /uncertain|No earned salary|liquidity limit|Refresh the verified|retry is waiting/.test(error.message))continue;throw error}
    }
    const deposits = new TreasuryDeposits(this.signer, this.deployment, this.fiber, this.ledger)
    await deposits.once(!this.ledger.db.prepare("SELECT 1 FROM chain_jobs WHERE status NOT IN ('done','rejected')").get())
    if (deposits.active() || this.ledger.db.prepare("SELECT 1 FROM chain_jobs WHERE status NOT IN ('done','rejected')").get()) return
    const now = await chainMedianTime(client)
    const pressure=this.liquidity?.pressure??(await this.fiber.outboundCKB()<this.policy.nodeLow)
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
      let deposit:ccc.Cell|undefined
      for await(const candidate of client.findCellsOnChain({script:cell.cellOutput.lock,scriptType:'lock',scriptSearchMode:'exact',withData:true}))if(!candidate.cellOutput.type&&candidate.outputData==='0x'){deposit=candidate;break}
      // Only successful delivered payments may be reimbursed. Normal salary
      // still advances continuously between weekly/low-liquidity settlements.
      if(state.flow.balance>0n && clock && clock.through+clock.interval<=now){
        const projected=transitionReserve(state,{kind:'accrue',steps:4096},now)
        if(!state.flow.funded||deposit||reimbursementAmount(this.ledger,projected,treasury,minimum,pressure,this.policy)>0n||projected.flow.balance===0n)command={kind:'accrue',steps:4096}
      }
      const reimbursement=reimbursementAmount(this.ledger,state,treasury,minimum,pressure,this.policy)
      if(!command&&reimbursement>0n)command={kind:'claim',amount:reimbursement}
      if(!command && deposit)command={kind:'deposit',cell:deposit,confirmedAt:0n}
      if (!command) continue
      let prepared = await buildReserveTransition(this.signer, cell, command, funding, this.deployment,{fundMinimum:true})
      const accruedReimbursement=command.kind==='accrue'?reimbursementAmount(this.ledger,prepared.after,treasury,minimum,pressure,this.policy):0n
      if (command.kind === 'accrue' && accruedReimbursement>0n) {
        command = { ...command, claim: accruedReimbursement }
        prepared = await buildReserveTransition(this.signer, cell, command, funding, this.deployment,{fundMinimum:true})
      }
      // A public indexer can briefly return spent change. Verify live inputs
      // before persisting/submitting, exclude stale cells and rebuild once.
      if(!await maintenanceInputsLive(client,prepared.transaction)){
        prepared=await buildReserveTransition(this.signer,cell,command,funding,this.deployment,{fundMinimum:true})
        if(!await maintenanceInputsLive(client,prepared.transaction))throw new Error('Maintenance inputs changed; waiting for live fee funding.')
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
        const contribution=amount>0n&&amount<minimum?minimum-amount:0n
        this.ledger.db.prepare("INSERT INTO chain_jobs(hash,treasury,state_ref,raw,claim_amount,status,operator_contribution) VALUES(?,?,?,?,?,'submitting',?)").run(hash, treasury, `${cell.outPoint.txHash}:${cell.outPoint.index}`, signed.stringify(), String(amount),String(contribution))
        recordTransactionAttempt(this.ledger,hash)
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
