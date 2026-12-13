import { ccc } from '@ckb-ccc/core'
import { buildEnforcedCreation, loadEnforcedReserves } from './enforcedTreasury'
import type { ReserveState } from './enforcedTreasury'
import { enforcedConfig } from './enforcedConfig'
import { validateRecipient } from './treasuryRecipient'
import type { TreasuryRecipient } from './treasuryRecipient'

export const TYPE_ID_CODE_HASH = '0x00000000000000000000000000000000000000000000000000545950455f4944'
const MAX_AMOUNT = (1n << 64n) - 1n
const MARKER = 'tap.treasury.setup'
export const intervals = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800 } as const

export interface LegacyTreasuryPlan {
  name: string
  budget: string
  daily: string
  interval: number
  startAt: number
  destroyAt: number | null
}

export interface SavingsPolicy {
  mode: 'dynamic' | 'capped'
  curve: 'linear' | 'steep'
  minimum: string
}

export interface WaitPolicy {
  seconds: number
  // Percentage with eight decimal places, encoded as an integer string.
  rate: string
}

export const DEFAULT_WAIT_SECONDS = 30 * 86400
export const DEFAULT_WAIT_RATE = '0.000001'
export const WAIT_RATE_DENOMINATOR = 10_000_000_000n
export const MAX_WAIT_RATE = 10_000n // 0.0001% per minute.

export function parseWaitRate(value: string): string {
  if (!/^(0|[1-9]\d*)(\.\d{1,8})?$/.test(value)) throw new Error('Enter a fallback percentage with up to 8 decimal places.')
  const [whole, fraction = ''] = value.split('.')
  const rate = BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, '0'))
  if (rate < 1n || rate > MAX_WAIT_RATE) throw new Error('Choose a fallback rate between 0.00000001% and 0.0001% per minute.')
  return rate.toString()
}

export interface FundingPlan {
  name: string
  initialDeposit: string
  payment: string
  interval: number
  startMode: 'cap' | 'time'
  startAt: number
  savings: SavingsPolicy | null
  // Absent only on existing v3 plans. New setup always records a wait policy.
  wait?: WaitPolicy
  // Absent on older plans; their released salary stays in the Tap wallet.
  recipient?: TreasuryRecipient
  destroyAt: number | null
}

export type TreasuryPlan = LegacyTreasuryPlan | FundingPlan
export function isFundingPlan(plan: TreasuryPlan): plan is FundingPlan { return 'initialDeposit' in plan }

interface StateData {
  protocol: typeof MARKER
  version: 1 | 2 | 3 | 4 | 5
  mode: 'owner-controlled'
  owner: string
  plan: TreasuryPlan
}

export interface TreasuryAccount {
  id: string
  address: string
  lock: ccc.Script
  state: ccc.Cell
  plan: TreasuryPlan
  balance: bigint
  reserve?: ReserveState
}

export interface TreasuryReview {
  action: 'create' | 'return'
  transaction: ccc.Transaction
  hash: string
  owner: string
  signerAddress: string
  id: string
  plan: TreasuryPlan
  storage: bigint
  fee: bigint
  returning: bigint
  witnessIndexes: number[]
  enforced?: { beneficiary: string }
}

export function parseAmount(value: string): bigint {
  if (!/^(0|[1-9]\d*)(\.\d{1,8})?$/.test(value)) throw new Error('Enter a CKB amount with up to 8 decimal places.')
  const [whole, fraction = ''] = value.split('.')
  const amount = BigInt(whole) * 100_000_000n + BigInt(fraction.padEnd(8, '0'))
  if (amount <= 0n || amount > MAX_AMOUNT) throw new Error('The CKB amount is outside the supported range.')
  return amount
}

export function formatAmount(amount: bigint | string): string {
  return ccc.fixedPointToString(BigInt(amount))
}

function validateAmount(amount: string) {
  if (typeof amount !== 'string' || !/^[1-9]\d*$/.test(amount) || BigInt(amount) > MAX_AMOUNT) throw new Error('Treasury amounts must be positive, whole shannons.')
}

export function validatePlan(value: FundingPlan): FundingPlan
export function validatePlan(value: LegacyTreasuryPlan): LegacyTreasuryPlan
export function validatePlan(value: TreasuryPlan): TreasuryPlan
export function validatePlan(value: TreasuryPlan): TreasuryPlan {
  if (typeof value.name !== 'string') throw new Error('Give your treasury a name.')
  const name = value.name.trim()
  if (!name || new TextEncoder().encode(name).length > 64 || Array.from(value.name).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw new Error('Give your treasury a name of up to 64 bytes, without control characters.')
  if (!Number.isSafeInteger(value.interval) || value.interval < 1 || value.interval > 31_536_000) throw new Error('Choose a payout interval between one second and one year.')
  if (!Number.isSafeInteger(value.startAt) || value.startAt < 0 || value.startAt > 4_102_444_800) throw new Error('Choose a valid salary start date before 2100.')
  if (value.destroyAt !== null && (!Number.isSafeInteger(value.destroyAt) || value.destroyAt <= 0 || value.destroyAt > 4_102_444_800 || value.destroyAt <= value.startAt)) throw new Error('Choose a destruction date after the planned start and before 2100, or choose never.')
  if (isFundingPlan(value)) {
    validateAmount(value.initialDeposit)
    validateAmount(value.payment)
    if (BigInt(value.payment) > BigInt(value.initialDeposit)) throw new Error('The initial deposit minimum must cover at least one starting payment.')
    if (value.startMode !== 'cap' && value.startMode !== 'time') throw new Error('Choose start-cap or start time.')
    if (value.startMode === 'cap' ? value.startAt !== 0 : value.startAt === 0) throw new Error('Choose a start time, or use start-cap.')
    let savings: SavingsPolicy | null = null
    if (value.savings !== null) {
      const policy = value.savings
      if (!policy || !['dynamic', 'capped'].includes(policy.mode) || !['linear', 'steep'].includes(policy.curve)) throw new Error('Choose a valid savings mode and curve.')
      validateAmount(policy.minimum)
      if (BigInt(policy.minimum) > BigInt(value.payment)) throw new Error('The minimum payment cannot exceed the starting payment.')
      savings = { mode: policy.mode, curve: policy.curve, minimum: policy.minimum }
    }
    let wait: WaitPolicy | undefined
    if (value.wait !== undefined) {
      const policy = value.wait
      if (!policy || !Number.isSafeInteger(policy.seconds) || policy.seconds < 60 || policy.seconds > 31_536_000) throw new Error('Choose a wait between one minute and 365 days.')
      if (typeof policy.rate !== 'string' || !/^[1-9]\d*$/.test(policy.rate) || BigInt(policy.rate) > MAX_WAIT_RATE) throw new Error('Choose a fallback rate between 0.00000001% and 0.0001% per minute.')
      wait = { seconds: policy.seconds, rate: policy.rate }
    }
    const recipient = value.recipient === undefined ? undefined : validateRecipient(value.recipient)
    return { name, initialDeposit: value.initialDeposit, payment: value.payment, interval: value.interval, startMode: value.startMode, startAt: value.startAt, savings, destroyAt: value.destroyAt, ...(wait ? { wait } : {}), ...(recipient ? { recipient } : {}) }
  }
  validateAmount(value.budget)
  validateAmount(value.daily)
  if (BigInt(value.daily) > BigInt(value.budget)) throw new Error('Your expected payment must cover at least one day of salary.')
  return { name, budget: value.budget, daily: value.daily, interval: value.interval, startAt: value.startAt, destroyAt: value.destroyAt }
}

export function encodePlan(plan: TreasuryPlan, owner: string): ccc.Hex {
  if (!/^0x[0-9a-f]{64}$/i.test(owner)) throw new Error('Invalid treasury owner.')
  const data: StateData = { protocol: MARKER, version: isFundingPlan(plan) ? plan.recipient ? 5 : plan.wait === undefined ? 3 : 4 : 2, mode: 'owner-controlled', owner, plan: validatePlan(plan) }
  return ccc.hexFrom(new TextEncoder().encode(JSON.stringify(data)))
}

export function validateCreationPlan(plan: TreasuryPlan, now = Math.floor(Date.now() / 1000)): TreasuryPlan {
  const valid = validatePlan(plan)
  if (isFundingPlan(valid) && valid.startMode === 'time' && valid.startAt <= now) throw new Error('Choose a future start time before creating the treasury.')
  if (valid.destroyAt !== null && valid.destroyAt <= now) throw new Error('The destruction date has passed. Choose a future date or never before creating the treasury.')
  return valid
}

export function decodePlan(data: ccc.HexLike, owner: string): TreasuryPlan | undefined {
  try {
    const bytes = ccc.bytesFrom(data)
    if (bytes.length > 2048) return
    const state = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as StateData
    if (state.protocol !== MARKER || ![1, 2, 3, 4, 5].includes(state.version) || state.mode !== 'owner-controlled' || state.owner !== owner) return
    if (!state.plan || (state.version >= 3) !== isFundingPlan(state.plan)) return
    if (isFundingPlan(state.plan) && ((state.version < 5 && (state.version === 4) !== (state.plan.wait !== undefined)) || (state.version === 5) !== (state.plan.recipient !== undefined))) return
    // Earlier plans had no destruction policy. Treat them conservatively as never.
    return validatePlan(state.version === 1 ? { ...state.plan, destroyAt: null } : state.plan)
  } catch { return undefined }
}

export function isStateCell(cell: ccc.Cell, owner: ccc.Script): boolean {
  const type = cell.cellOutput.type
  return cell.cellOutput.lock.eq(owner) && type?.codeHash === TYPE_ID_CODE_HASH && type.hashType === 'type' && /^0x[0-9a-f]{64}$/i.test(type.args)
}

async function assertTestnetOwner(signer: ccc.Signer) {
  if (signer.client.addressPrefix !== 'ckt') throw new Error('Treasury setup is available on CKB testnet while salary enforcement is being built.')
  const address = await signer.getRecommendedAddressObj()
  const joyId = await signer.client.getKnownScript(ccc.KnownScript.JoyId)
  if (address.script.codeHash !== joyId.codeHash || address.script.hashType !== joyId.hashType) throw new Error('Connect your JoyID wallet to set up a treasury.')
  return address
}

export async function verifyProxyDeployment(client: ccc.Client) {
  const script = await client.getKnownScript(ccc.KnownScript.OutputTypeProxyLock)
  if (script.hashType !== 'data1' || script.cellDeps.length !== 1) throw new Error('Unsupported treasury address script.')
  const dependency = script.cellDeps[0].cellDep
  const cell = await client.getCellLiveNoCache(dependency.outPoint, true)
  if (!cell || ccc.hashCkb(cell.outputData) !== script.codeHash) throw new Error('The treasury address script could not be verified on this network. Try again later.')
  return script
}

export async function treasuryLock(client: ccc.Client, stateType: ccc.Script): Promise<ccc.Script> {
  return ccc.Script.fromKnownScript(client, ccc.KnownScript.OutputTypeProxyLock, stateType.hash())
}

async function finishReview(signer: ccc.Signer, tx: ccc.Transaction, details: Omit<TreasuryReview, 'transaction' | 'hash' | 'fee' | 'witnessIndexes' | 'signerAddress'>): Promise<TreasuryReview> {
  const owner = (await signer.getRecommendedAddressObj()).script
  const prepared = await signer.prepareTransaction(tx)
  const fee = await prepared.getFee(signer.client)
  if (fee < 0n || fee > 100_000_000n) throw new Error('The transaction fee is unexpectedly high. Refresh and try again.')
  const witnessIndexes: number[] = []
  for (let i = 0; i < prepared.inputs.length; i++) {
    if ((await prepared.inputs[i].getCell(signer.client)).cellOutput.lock.eq(owner)) witnessIndexes.push(i)
  }
  if (!witnessIndexes.length) throw new Error('The transaction does not contain your JoyID approval input.')
  // Match CCC JoyID signing after its fee calculation, preserving sub-key proofs.
  await prepared.prepareSighashAllWitness(owner, 0, signer.client)
  for (const input of prepared.inputs) { input.cellOutput = undefined; input.outputData = undefined }
  return { ...details, signerAddress: await signer.getInternalAddress(), transaction: prepared, hash: prepared.hash(), fee, witnessIndexes }
}

export async function prepareTreasury(signer: ccc.Signer, plan: TreasuryPlan): Promise<TreasuryReview> {
  validateCreationPlan(plan)
  const owner = await assertTestnetOwner(signer)
  const enforcement = enforcedConfig()
  if (enforcement) {
    if (!isFundingPlan(plan)) throw new Error('Use a funding-and-wait policy for an enforced treasury.')
    const beneficiary = await ccc.Address.fromString(enforcement.beneficiary, signer.client)
    const prepared = await buildEnforcedCreation(signer, plan, beneficiary.script, enforcement.deployment)
    return { ...await finishReview(signer, prepared.transaction, { action: 'create', owner: owner.toString(), id: prepared.id, plan: validatePlan(plan), storage: prepared.state.floor, returning: 0n }), enforced: { beneficiary: beneficiary.toString() } }
  }
  await verifyProxyDeployment(signer.client)
  const data = encodePlan(plan, owner.script.hash())
  const type = await ccc.Script.fromKnownScript(signer.client, ccc.KnownScript.TypeId, `0x${'00'.repeat(32)}`)
  const tx = ccc.Transaction.from({ outputs: [{ lock: owner.script, type }], outputsData: [data] })
  await tx.completeInputsByCapacity(signer)
  await tx.completeFeeBy(signer, undefined, undefined, { maxFeeRate: 10_000 })
  if (!tx.inputs.length) throw new Error('Your wallet needs test CKB for the treasury setup transaction.')
  const id = ccc.hashTypeId(tx.inputs[0], 0)
  tx.outputs[0].type!.args = id
  return finishReview(signer, tx, {
    action: 'create', owner: owner.toString(), id, plan: validatePlan(plan), storage: tx.outputs[0].capacity, returning: 0n,
  })
}

export function assertReviewedTransaction(review: TreasuryReview, signed: ccc.Transaction) {
  if (signed.hash() !== review.hash || signed.inputs.length !== review.transaction.inputs.length) throw new Error('JoyID returned a transaction that differs from your review. Nothing was sent.')
  // Proxy inputs do not require witnesses. CKB permits fewer witnesses than
  // inputs; only the first JoyID group witness must carry the approval.
  for (const index of review.witnessIndexes) {
    const witness = signed.getWitnessArgs(index)
    if (index === review.witnessIndexes[0] && (!witness?.lock || witness.lock === '0x')) throw new Error('JoyID did not approve the transaction. Nothing was sent.')
  }
}

export async function plainDeposits(client: ccc.Client, lock: ccc.Script): Promise<ccc.Cell[]> {
  const cells: ccc.Cell[] = []
  let count = 0
  for await (const cell of client.findCellsOnChain({ script: lock, scriptType: 'lock', scriptSearchMode: 'exact', withData: true })) {
    if (++count > 1000) throw new Error('This treasury has too many cells to load at once.')
    if (!cell.cellOutput.type && cell.outputData === '0x') cells.push(cell)
  }
  return cells
}

export async function loadTreasuries(signer: ccc.Signer): Promise<TreasuryAccount[]> {
  const owner = await assertTestnetOwner(signer)
  await verifyProxyDeployment(signer.client)
  const accounts: TreasuryAccount[] = []
  const enforcement = enforcedConfig()
  if (enforcement) for (const record of await loadEnforcedReserves(signer.client, owner.script.hash(), enforcement.deployment)) {
    accounts.push({ id: record.id, address: record.address, lock: record.cell.cellOutput.lock, state: record.cell, plan: record.state.plan, balance: record.state.flow.balance + record.state.flow.credit, reserve: record.state })
  }
  let count = 0
  for await (const cell of signer.client.findCellsOnChain({ script: owner.script, scriptType: 'lock', scriptSearchMode: 'exact', withData: true })) {
    if (++count > 1000) throw new Error('Your wallet has too many cells to load treasuries at once.')
    if (!isStateCell(cell, owner.script)) continue
    const plan = decodePlan(cell.outputData, owner.script.hash())
    if (!plan) continue
    const lock = await treasuryLock(signer.client, cell.cellOutput.type!)
    const deposits = await plainDeposits(signer.client, lock)
    accounts.push({
      id: cell.cellOutput.type!.args, plan, state: cell, lock,
      address: ccc.Address.fromScript(lock, signer.client).toString(),
      balance: deposits.reduce((sum, deposit) => sum + deposit.cellOutput.capacity, 0n),
    })
  }
  return accounts.sort((a, b) => a.plan.name.localeCompare(b.plan.name) || a.id.localeCompare(b.id))
}

export async function prepareReturn(signer: ccc.Signer, account: TreasuryAccount): Promise<TreasuryReview> {
  if (account.reserve) throw new Error('Enforced reserves cannot be returned outside their salary commitment.')
  const owner = await assertTestnetOwner(signer)
  await verifyProxyDeployment(signer.client)
  const state = await signer.client.getCellLiveNoCache(account.state.outPoint, true)
  if (!state || !isStateCell(state, owner.script) || !state.cellOutput.type?.eq(account.state.cellOutput.type!)) throw new Error('The treasury setup changed. Refresh before returning funds.')
  const plan = decodePlan(state.outputData, owner.script.hash())
  if (!plan) throw new Error('The treasury setup is not valid for this wallet.')
  const lock = await treasuryLock(signer.client, state.cellOutput.type!)
  const deposits = await plainDeposits(signer.client, lock)
  if (!deposits.length) throw new Error('There is no plain test CKB to return from this treasury.')
  const returning = deposits.reduce((sum, cell) => sum + cell.cellOutput.capacity, 0n)
  const tx = ccc.Transaction.from({
    inputs: [ccc.CellInput.from(state), ...deposits.map(cell => ccc.CellInput.from(cell))],
    // Preserve the identity cell exactly. Never burn the ID guarding this address.
    outputs: [state.cellOutput.clone(), { lock: owner.script, capacity: returning }],
    outputsData: [state.outputData, '0x'],
  })
  await tx.addCellDepsOfKnownScripts(signer.client, ccc.KnownScript.OutputTypeProxyLock)
  await tx.completeFeeChangeToOutput(signer, 1, undefined, undefined, { shouldAddInputs: false, maxFeeRate: 10_000 })
  return finishReview(signer, tx, {
    action: 'return', owner: owner.toString(), id: account.id, plan, storage: state.cellOutput.capacity, returning,
  })
}
