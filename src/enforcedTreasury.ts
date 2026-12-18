import { ccc } from '@ckb-ccc/core'
import { validateCreationPlan, validatePlan } from './treasury'
import type { FundingPlan } from './treasury'
import { paymentForBalance, fallbackPaymentForBalance } from './treasuryFlow'

export const RESERVE_BYTES = 345
export const ABSOLUTE_TIMESTAMP = 0x4000_0000_0000_0000n
const MAX = (1n << 64n) - 1n
const fields = ['balance', 'credit', 'firstDeposit', 'funded', 'activated', 'settled', 'fallback', 'lastEvent', 'released', 'sequence'] as const
export type ReserveFlow = Record<typeof fields[number], bigint>
export interface ReserveState { owner: ccc.Hex; beneficiary: ccc.Hex; floor: bigint; plan: FundingPlan; flow: ReserveFlow }
export interface ReserveDeployment { network: 'testnet'; codeHash: ccc.Hex; outPoint: ccc.OutPointLike }
export type ReserveCommand = { kind: 'deposit'; cell: ccc.Cell; confirmedAt: bigint } | { kind: 'accrue'; steps: number; claim?: bigint } | { kind: 'claim'; amount: bigint }

export function initialReserve(plan: FundingPlan, owner: ccc.Hex, beneficiary: ccc.Hex, floor: bigint): ReserveState {
  const valid = validatePlan(plan)
  if (plan.destroyAt !== null) throw new Error('Enforced v1 supports never-destroy treasuries only. Finite retirement is not implemented.')
  if (!plan.wait) throw new Error('Enforced treasuries require the waiting policy.')
  return { owner, beneficiary, floor, plan: { ...valid, recipient: valid.recipient ?? { mode: 'tap' } }, flow: Object.fromEntries(fields.map(k => [k, 0n])) as ReserveFlow }
}
export function encodeReserve(s: ReserveState): ccc.Hex {
  validatePlan(s.plan)
  const p = s.plan
  if (/\p{Cc}/u.test(p.name)) throw new Error('Control characters are not permitted in an enforced treasury name.')
  if (!p.wait || !/^0x[0-9a-f]{64}$/i.test(s.owner) || !/^0x[0-9a-f]{64}$/i.test(s.beneficiary) || s.floor <= 0n) throw new Error('Invalid reserve policy.')
  const bytes = new Uint8Array(RESERVE_BYTES), view = new DataView(bytes.buffer)
  bytes.set(new TextEncoder().encode('TAPRES02')); bytes.set(ccc.bytesFrom(s.owner), 8); bytes.set(ccc.bytesFrom(s.beneficiary), 40); bytes.set(new TextEncoder().encode(p.name), 72)
  const words = [s.floor, BigInt(p.initialDeposit), BigInt(p.payment), BigInt(p.interval), BigInt(p.startAt), BigInt(p.savings ? p.savings.mode === 'dynamic' ? 1 : 2 : 0), BigInt(p.savings?.curve === 'steep' ? 1 : 0), BigInt(p.savings?.minimum ?? 0), BigInt(p.wait.seconds), BigInt(p.wait.rate), BigInt(p.destroyAt ?? 0), ...fields.slice(0, 8).map(k => s.flow[k]), s.flow.released & MAX, s.flow.released >> 64n, s.flow.sequence]
  for (const [i, word] of words.entries()) { if (word < 0n || word > MAX) throw new Error('Invalid reserve amount.'); view.setBigUint64(136 + i * 8, word, true) }
  if (p.recipient?.mode === 'node') bytes.set(ccc.bytesFrom(p.recipient.publicKey), 312)
  if (reserveCapacity(s) > MAX) throw new Error('Reserve capacity overflow.')
  return ccc.hexFrom(bytes)
}
export function decodeReserve(data: ccc.HexLike): ReserveState {
  const b = ccc.bytesFrom(data)
  if (b.length !== RESERVE_BYTES || new TextDecoder().decode(b.slice(0, 8)) !== 'TAPRES02') throw new Error('Invalid enforced treasury data.')
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength), w = Array.from({ length: 22 }, (_, i) => view.getBigUint64(136 + i * 8, true))
  if (w[5] > 2n || w[6] > 1n || (w[5] === 0n && (w[6] !== 0n || w[7] !== 0n))) throw new Error('Invalid savings encoding.')
  const name = b.slice(72, 136), end = name.indexOf(0), length = end < 0 ? 64 : end
  if (name.slice(length).some(x => x !== 0)) throw new Error('Non-canonical treasury name.')
  const plan: FundingPlan = { name: new TextDecoder('utf-8', { fatal: true }).decode(name.slice(0, length)), initialDeposit: String(w[1]), payment: String(w[2]), interval: Number(w[3]), startAt: Number(w[4]), startMode: w[4] === 0n ? 'cap' : 'time', savings: w[5] === 0n ? null : { mode: w[5] === 1n ? 'dynamic' : 'capped', curve: w[6] === 0n ? 'linear' : 'steep', minimum: String(w[7]) }, wait: { seconds: Number(w[8]), rate: String(w[9]) }, destroyAt: w[10] === 0n ? null : Number(w[10]) }
  const node = b.slice(312), recipient: FundingPlan['recipient'] = node.every(x => x === 0) ? { mode: 'tap' } : { mode: 'node', publicKey: ccc.hexFrom(node) }
  plan.recipient = recipient
  const state = { owner: ccc.hexFrom(b.slice(8, 40)), beneficiary: ccc.hexFrom(b.slice(40, 72)), floor: w[0], plan, flow: Object.fromEntries(fields.map((k, i) => [k, k === 'released' ? w[19] | (w[20] << 64n) : k === 'sequence' ? w[21] : w[11 + i]])) as ReserveFlow }
  if (encodeReserve(state) !== ccc.hexFrom(b)) throw new Error('Non-canonical reserve encoding.')
  return state
}
export function reserveCapacity(s: ReserveState): bigint { return s.floor + s.flow.balance + s.flow.credit }
export function reserveClock(s: ReserveState) {
  const f = s.flow
  if (f.funded) return { normal: true, through: f.activated ? f.settled : max(f.funded, BigInt(s.plan.startAt)), interval: BigInt(s.plan.interval) }
  if (f.firstDeposit) return { normal: false, through: f.fallback || max(f.firstDeposit + BigInt(s.plan.wait!.seconds), BigInt(s.plan.startAt)), interval: 60n }
  return null
}
const max = (a: bigint, b: bigint) => a > b ? a : b
function activate(s: ReserveState, now: bigint) {
  if (s.flow.funded && !s.flow.activated && now >= max(s.flow.funded, BigInt(s.plan.startAt))) s.flow.settled = s.flow.activated = max(s.flow.funded, BigInt(s.plan.startAt))
}
export function transitionReserve(before: ReserveState, command: ReserveCommand, now: bigint): ReserveState {
  if (now <= 0n || now > 4_102_444_800n || now < before.flow.lastEvent) throw new Error('Invalid chain time.')
  const s = structuredClone(before), f = s.flow
  const claim = (amount: bigint) => { if (amount <= 0n || amount > f.credit) throw new Error('Only earned credit can be released.'); f.credit -= amount; f.released += amount; f.sequence++ }
  if (command.kind === 'deposit') {
    if (command.confirmedAt <= 0n || command.confirmedAt > now || command.cell.cellOutput.capacity <= 0n) throw new Error('Deposit is not confirmed at this chain time.')
    const clock = reserveClock(s)
    if (clock && f.balance && clock.through + clock.interval < now) throw new Error('Accrue earlier salary before incorporating a deposit.')
    if (clock && !f.balance && now > clock.through) {
      const through = clock.through + ((now - clock.through - 1n) / clock.interval) * clock.interval
      if (clock.normal) { activate(s, now); f.settled = through } else f.fallback = through
    }
    f.balance += command.cell.cellOutput.capacity
    if (!f.firstDeposit) f.firstDeposit = command.confirmedAt
    if (!f.funded && f.balance >= BigInt(s.plan.initialDeposit)) f.funded = now
    activate(s, now); f.lastEvent = now; f.sequence++
  } else if (command.kind === 'accrue') {
    if (!Number.isInteger(command.steps) || command.steps < 1 || command.steps > 4096) throw new Error('Accrue between 1 and 4096 intervals.')
    activate(s, now); let changed = false
    for (let i = 0; i < command.steps; i++) {
      const clock = reserveClock(s)
      if (!clock || clock.through + clock.interval > now) break
      const amount = clock.normal ? paymentForBalance(s.plan, f.balance) : fallbackPaymentForBalance(s.plan, f.balance)
      f.balance -= amount; f.credit += amount
      const end = f.balance === 0n ? clock.through + ((now - clock.through) / clock.interval) * clock.interval : clock.through + clock.interval
      if (clock.normal) f.settled = end; else f.fallback = end
      f.lastEvent = max(f.lastEvent, end); changed = true
    }
    if (!changed) throw new Error('No salary is due at this chain time.')
    f.sequence++; if (command.claim) claim(command.claim)
  } else claim(command.amount)
  encodeReserve(s) // Same bounded encoding/capacity checks as the on-chain state.
  return s
}

export async function verifyReserveDeployment(client: ccc.Client, deployment: ReserveDeployment) {
  if (deployment.network !== 'testnet' || client.addressPrefix !== 'ckt') throw new Error('Enforced reserve integration is testnet-only.')
  const cell = await client.getCellLiveNoCache(deployment.outPoint, true)
  if (!cell || ccc.hashCkb(cell.outputData) !== deployment.codeHash) throw new Error('Tap reserve deployment could not be verified.')
}
export function reserveScripts(d: ReserveDeployment, owner: ccc.Hex, id: ccc.Hex) {
  const type = ccc.Script.from({ codeHash: d.codeHash, hashType: 'data1', args: `${owner}${id.slice(2)}` })
  return { type, lock: ccc.Script.from({ codeHash: d.codeHash, hashType: 'data1', args: type.hash() }) }
}
export function assertInitialReserveOutput(output: ccc.CellOutput, data: ccc.HexLike, owner: ccc.Script, id: ccc.Hex, beneficiary: ccc.Script, deployment: ReserveDeployment) {
  const state = decodeReserve(data), expected = reserveScripts(deployment, owner.hash(), id)
  if (!output.type?.eq(expected.type) || !output.lock.eq(expected.lock) || state.owner !== owner.hash() || state.beneficiary !== beneficiary.hash() || Object.values(state.flow).some(n => n !== 0n) || state.plan.destroyAt !== null || output.capacity !== state.floor || state.floor !== BigInt(output.occupiedSize + RESERVE_BYTES) * 100_000_000n) throw new Error('Pending enforced treasury mismatch.')
}
export async function buildEnforcedCreation(signer: ccc.Signer, plan: FundingPlan, beneficiary: ccc.Script, d: ReserveDeployment) {
  validateCreationPlan(plan); await verifyReserveDeployment(signer.client, d)
  const owner = (await signer.getRecommendedAddressObj()).script
  const { type, lock } = reserveScripts(d, owner.hash(), `0x${'00'.repeat(32)}`)
  const output = ccc.CellOutput.from({ lock, type, capacity: 0n })
  const floor = BigInt(output.occupiedSize + RESERVE_BYTES) * 100_000_000n
  const state = initialReserve(plan, owner.hash(), beneficiary.hash(), floor); output.capacity = floor
  const tx = ccc.Transaction.from({ outputs: [output], outputsData: [encodeReserve(state)], cellDeps: [{ outPoint: d.outPoint, depType: 'code' }] })
  await tx.completeInputsByCapacity(signer); await tx.completeFeeBy(signer, undefined, undefined, { maxFeeRate: 10_000 })
  const id = ccc.hashTypeId(tx.inputs[0], 0)
  tx.outputs[0].type!.args = `${owner.hash()}${id.slice(2)}`
  tx.outputs[0].lock.args = tx.outputs[0].type!.hash()
  return { transaction: tx, state, id }
}
export async function loadEnforcedReserves(client: ccc.Client, owner: ccc.Hex, d: ReserveDeployment) {
  await verifyReserveDeployment(client, d)
  const found: { cell: ccc.Cell; state: ReserveState; address: string; id: ccc.Hex }[] = []
  const prefix = ccc.Script.from({ codeHash: d.codeHash, hashType: 'data1', args: owner })
  for await (const cell of client.findCellsOnChain({ script: prefix, scriptType: 'type', scriptSearchMode: 'prefix', withData: true })) {
    if (found.length >= 500) throw new Error('Too many enforced treasuries to load.')
    const state = decodeReserve(cell.outputData), type = cell.cellOutput.type
    if (!type || type.args.length !== 130 || state.owner !== owner) throw new Error('Invalid reserve identity.')
    const id = `0x${type.args.slice(66)}` as ccc.Hex, { lock } = reserveScripts(d, owner, id)
    if (!cell.cellOutput.lock.eq(lock) || cell.cellOutput.capacity !== reserveCapacity(state)) throw new Error('Invalid reserve continuity or capacity.')
    if (!await confirmedReserveIdentity(client, cell)) continue
    found.push({ cell, state, id, address: ccc.Address.fromScript(lock, client).toString() })
  }
  return found
}
export async function confirmedReserveIdentity(client: ccc.Client, cell: ccc.Cell): Promise<boolean> {
  // Follow a recent continuation back to a six-confirmation ancestor. Waiting
  // for every fresh update itself to age would make an active treasury flicker.
  const tip = await client.getTipHeader(), type = cell.cellOutput.type!
  let point = cell.outPoint
  for (let depth = 0; depth < 64; depth++) {
    const tx = await client.getTransactionNoCache(point.txHash)
    if (tx?.status !== 'committed' || !tx.blockHash || tx.transaction.inputs.length > 256) return false
    const header = await client.getHeaderByHash(tx.blockHash)
    if (!header || (await client.getHeaderByNumberNoCache(header.number))?.hash !== tx.blockHash) return false
    if (tip.number - header.number >= 5n) return true
    const inputs = await Promise.all(tx.transaction.inputs.map(input => client.getCell(input.previousOutput)))
    const previous = inputs.filter((input): input is ccc.Cell => Boolean(input?.cellOutput.type?.eq(type)))
    if (previous.length !== 1) return false
    point = previous[0].outPoint
  }
  return false
}
type MedianHeader=Pick<ccc.ClientBlockHeader,'hash'|'parentHash'|'number'|'timestamp'>
const medianHeaders=new WeakMap<ccc.Client,Map<ccc.Hex,MedianHeader>>()
export async function chainMedianTime(client: ccc.Client): Promise<bigint> {
  let headers=medianHeaders.get(client)
  if(!headers){headers=new Map();medianHeaders.set(client,headers)}
  const remember=(header:MedianHeader)=>{
    if(typeof header.hash!=='string'||!/^0x[0-9a-f]{64}$/i.test(header.hash))return
    // Header contents are immutable by hash, including after a reorg. Never
    // cache by height: every walk still starts at a fresh tip and follows its
    // exact parent hashes, so cached orphan headers cannot choose the chain.
    headers.delete(header.hash)
    headers.set(header.hash,{hash:header.hash,parentHash:header.parentHash,number:header.number,timestamp:header.timestamp})
    while(headers.size>128)headers.delete(headers.keys().next().value!)
  }
  let header:MedianHeader = await client.getTipHeader(); const timestamps: bigint[] = []
  remember(header)
  for (let i = 0; i < 37; i++) {
    timestamps.push(header.timestamp)
    if (!header.number || i === 36) break
    const parent = headers.get(header.parentHash) ?? await client.getHeaderByHash(header.parentHash)
    if (!parent) throw new Error('Cannot verify the chain time window.')
    if(parent.hash===header.parentHash)remember(parent)
    header = parent
  }
  timestamps.sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
  return timestamps[Math.floor(timestamps.length / 2)] / 1000n
}
export async function buildReserveTransition(signer: ccc.Signer, stateCell: ccc.Cell, command: ReserveCommand, beneficiary: ccc.Script, d: ReserveDeployment, options: { fundMinimum?: boolean } = {}) {
  await verifyReserveDeployment(signer.client, d)
  const live = await signer.client.getCellLiveNoCache(stateCell.outPoint, true)
  if (!live || live.outputData !== stateCell.outputData) throw new Error('The reserve changed. Refresh before retrying.')
  const before = decodeReserve(live.outputData), type = live.cellOutput.type
  if (!type || type.codeHash !== d.codeHash || type.hashType !== 'data1' || type.args.slice(0, 66) !== before.owner || beneficiary.hash() !== before.beneficiary) throw new Error('Reserve identity or beneficiary mismatch.')
  const expected = reserveScripts(d, before.owner, `0x${type.args.slice(66)}`)
  if (!live.cellOutput.lock.eq(expected.lock) || live.cellOutput.capacity !== reserveCapacity(before)) throw new Error('Invalid reserve accounting.')
  const now = await chainMedianTime(signer.client)
  const headerDeps: ccc.Hex[] = []
  if (command.kind === 'deposit') {
    const deposit = await signer.client.getCellLiveNoCache(command.cell.outPoint, true)
    const tx = await signer.client.getTransactionNoCache(command.cell.outPoint.txHash)
    const header = tx?.status === 'committed' && tx.blockHash ? await signer.client.getHeaderByHash(tx.blockHash) : undefined
    if (!deposit || !header || !deposit.cellOutput.lock.eq(expected.lock) || deposit.cellOutput.type || deposit.outputData !== '0x') throw new Error('Deposit must be a confirmed plain-CKB reserve cell.')
    command = { kind: 'deposit', cell: deposit, confirmedAt: (header.timestamp + 999n) / 1000n }; headerDeps.push(header.hash)
  }
  const after = transitionReserve(before, command, now)
  const amount = command.kind === 'claim' ? command.amount : command.kind === 'accrue' ? command.claim ?? 0n : 0n
  const output = live.cellOutput.clone(); output.capacity = reserveCapacity(after)
  const tx = ccc.Transaction.from({ inputs: [ccc.CellInput.from({ ...live, since: ABSOLUTE_TIMESTAMP | now }), ...(command.kind === 'deposit' ? [ccc.CellInput.from(command.cell)] : [])], outputs: [output], outputsData: [encodeReserve(after)], headerDeps, cellDeps: [{ outPoint: d.outPoint, depType: 'code' }] })
  if (amount) {
    const payment = ccc.CellOutput.from({ lock: beneficiary, capacity: amount })
    const minimum=BigInt(payment.occupiedSize)*100_000_000n
    if (amount < minimum && !options.fundMinimum) throw new Error('Earned credit must accumulate to the CKB output minimum before release.')
    if(amount<minimum)payment.capacity=minimum
    tx.outputs.push(payment); tx.outputsData.push('0x')
  }
  const commandBytes = new Uint8Array(11), view = new DataView(commandBytes.buffer)
  commandBytes[0] = command.kind === 'deposit' ? 1 : command.kind === 'accrue' ? 2 : 3
  view.setUint16(1, command.kind === 'accrue' ? command.steps : 0, true); view.setBigUint64(3, amount, true)
  tx.setWitnessArgs(0, { inputType: ccc.hexFrom(commandBytes) })
  const frozen = tx.outputs.map((o, i) => `${ccc.hexFrom(o.toBytes())}:${tx.outputsData[i]}`)
  if(options.fundMinimum && amount)await tx.completeInputsByCapacity(signer)
  await tx.completeFeeBy(signer, undefined, undefined, { maxFeeRate: 10_000 })
  const prepared = await signer.prepareTransaction(tx)
  if (frozen.some((value, i) => value !== `${ccc.hexFrom(prepared.outputs[i].toBytes())}:${prepared.outputsData[i]}`)) throw new Error('Fee completion changed a protected reserve output.')
  return { transaction: prepared, before, after }
}
