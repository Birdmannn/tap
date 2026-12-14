import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ccc } from '@ckb-ccc/core'
import { assertReviewedTransaction, decodePlan, encodePlan, formatAmount, isStateCell, loadTreasuries, parseAmount, prepareReturn, prepareTreasury, treasuryLock, validateCreationPlan, validatePlan, verifyProxyDeployment } from './treasury'
import type { TreasuryPlan } from './treasury'
import { readPending, writePending } from './treasuryPending'
import { decodeReserve } from './enforcedTreasury'
import { enforcedConfig } from './enforcedConfig'

const plan: TreasuryPlan = { name: 'Contract payment', budget: '1000000000000', daily: '123456789', interval: 1, startAt: 0, destroyAt: null }
const fundingPlan = { name: 'Contract payment', initialDeposit: '1000000000000', payment: '123456789', interval: 1, startMode: 'cap' as const, startAt: 0, destroyAt: null, savings: null, wait: {seconds: 2592000, rate: '100'} }
const hash = (byte: string) => `0x${byte.repeat(32)}` as ccc.Hex

class TestSigner extends ccc.Signer {
  constructor(client: ccc.Client, private readonly address: ccc.Address) { super(client) }
  get type() { return ccc.SignerType.CKB }
  get signType() { return ccc.SignerSignType.JoyId }
  async connect() {}
  async isConnected() { return true }
  async getInternalAddress() { return this.address.toString() }
  async getAddressObjs() { return [this.address] }
  async prepareTransaction(value: ccc.TransactionLike) {
    const tx = ccc.Transaction.from(value)
    const index = await tx.findInputIndexByLock(this.address.script, this.client)
    if (index !== undefined) tx.setWitnessArgs(index, { lock: `0x${'00'.repeat(1000)}` })
    return tx
  }
}

async function fixture(byte = '11') {
  const client = new ccc.ClientPublicTestnet({ url: 'http://127.0.0.1:1', fallbacks: [] })
  const getKnown = client.getKnownScript.bind(client)
  const proxy = await getKnown(ccc.KnownScript.OutputTypeProxyLock)
  const binary = '0x01020304'
  client.getKnownScript = async script => script === ccc.KnownScript.OutputTypeProxyLock ? ccc.ScriptInfo.from({ ...proxy, codeHash: ccc.hashCkb(binary) }) : getKnown(script)
  const owner = await ccc.Address.fromKnownScript(client, ccc.KnownScript.JoyId, `0x0000${'22'.repeat(20)}`)
  const signer = new TestSigner(client, owner)
  const funding = ccc.Cell.from({ outPoint: { txHash: hash(byte), index: 0 }, cellOutput: { lock: owner.script, capacity: parseAmount('5000') }, outputData: '0x' })
  const code = ccc.Cell.from({ outPoint: proxy.cellDeps[0].cellDep.outPoint, cellOutput: { lock: owner.script, capacity: parseAmount('5000') }, outputData: binary })
  const cells = [funding]
  client.getCellLiveNoCache = async outpoint => {
    const point = ccc.OutPoint.from(outpoint)
    return point.eq(code.outPoint) ? code : cells.find(cell => point.eq(cell.outPoint))
  }
  client.getCell = async outpoint => cells.find(cell => ccc.OutPoint.from(outpoint).eq(cell.outPoint))
  client.getFeeRate = async () => 1000n
  const find = async function* (query: ccc.ClientIndexerSearchKeyLike) {
    const script = ccc.Script.from(query.script)
    for (const cell of cells) {
      if (!cell.cellOutput.lock.eq(script)) continue
      if (query.filter?.scriptLenRange && cell.cellOutput.type) continue
      if (query.filter?.outputDataLenRange && cell.outputData !== '0x') continue
      yield cell
    }
  }
  client.getCellDeps = async (...infos) => infos.flat().map(info => ccc.CellDepInfo.from(info).cellDep)
  client.findCells = find
  client.findCellsOnChain = find
  return { client, owner, signer, cells, funding, code, enforcement: {deployment: { network: 'testnet' as const, codeHash: ccc.hashCkb(binary), outPoint: code.outPoint }, beneficiary: owner.toString()} }
}

test('CKB decimal amounts stay exact through the complete uint64 range', () => {
  assert.equal(parseAmount('0.00000001'), 1n)
  assert.equal(parseAmount('184467440737.09551615'), (1n << 64n) - 1n)
  assert.equal(formatAmount(parseAmount('123456789.12345678')), '123456789.12345678')
  for (const bad of ['0', '-1', '1e3', '1.000000001', '01', '1.', ' 2', '184467440737.09551616']) assert.throws(() => parseAmount(bad))
})

test('plan validation rejects invalid rates, intervals, timestamps and public names', () => {
  for (const change of [{ name: '' }, { name: '\nname' }, { name: '長'.repeat(22) }, { budget: '1' }, { daily: '0' }, { daily: '1.5' }, { interval: 0 }, { interval: 1.5 }, { interval: 31_536_001 }, { startAt: NaN }, { startAt: -1 }]) assert.throws(() => validatePlan({ ...plan, ...change }))
  assert.equal(validatePlan({ ...plan, interval: 604800 }).daily, plan.daily)
})

test('versioned public state rejects another owner, corrupt data and unsupported versions', () => {
  const data = encodePlan(plan, hash('22'))
  assert.deepEqual(decodePlan(data, hash('22')), plan)
  assert.equal(decodePlan(data, hash('33')), undefined)
  assert.equal(decodePlan('0xff', hash('22')), undefined)
  const state = JSON.parse(new TextDecoder().decode(ccc.bytesFrom(data)))
  state.version = 99
  assert.equal(decodePlan(ccc.hexFrom(new TextEncoder().encode(JSON.stringify(state))), hash('22')), undefined)
})

test('destruction policy round-trips never and finite dates, with conservative legacy handling', () => {
  const data = encodePlan(plan, hash('22'))
  assert.equal(decodePlan(data, hash('22'))?.destroyAt, null)
  const finite = { ...plan, destroyAt: 4_000_000_000 }
  assert.equal(decodePlan(encodePlan(finite, hash('22')), hash('22'))?.destroyAt, finite.destroyAt)
  for (const destroyAt of [0, -1, NaN, 1.5, 4_102_444_801]) assert.throws(() => validatePlan({ ...plan, destroyAt }))
  assert.throws(() => validatePlan({ ...plan, startAt: 200, destroyAt: 100 }))
  assert.throws(() => validateCreationPlan({ ...plan, destroyAt: 100 }, 100))
  assert.doesNotThrow(() => validateCreationPlan({ ...plan, destroyAt: 101 }, 100))
  const legacy = JSON.parse(new TextDecoder().decode(ccc.bytesFrom(data)))
  legacy.version = 1
  delete legacy.plan.destroyAt
  assert.equal(decodePlan(ccc.hexFrom(new TextEncoder().encode(JSON.stringify(legacy))), hash('22'))?.destroyAt, null)
  legacy.version = 2
  assert.equal(decodePlan(ccc.hexFrom(new TextEncoder().encode(JSON.stringify(legacy))), hash('22')), undefined)
})

test('treasury setup creates the enforced reserve and spends only storage plus fee', async () => {
  const { signer, owner, client, funding, enforcement } = await fixture()
  const review = await prepareTreasury(signer, fundingPlan, enforcement)
  assert.equal(review.id, ccc.hashTypeId(review.transaction.inputs[0], 0))
  assert.equal(review.owner, owner.toString())
  assert.equal(review.transaction.outputs[0].type!.args, `${owner.script.hash()}${review.id.slice(2)}`)
  assert.deepEqual(decodeReserve(review.transaction.outputsData[0]).plan, {...fundingPlan,recipient:{mode:'tap'}})
  assert.equal(review.enforced?.beneficiary, owner.toString())
  assert.equal(review.transaction.outputs[0].capacity, review.storage)
  assert.equal(review.transaction.getOutputsCapacity() + review.fee, funding.cellOutput.capacity)
  assert(review.storage < BigInt(plan.budget))
  assert(review.fee > 0n && review.fee < parseAmount('0.01'))
  assert.equal(await review.transaction.getFee(client), review.fee)
})

test('each creation has a different address, bound to its unique state type', async () => {
  const first = await fixture('11')
  const second = await fixture('33')
  const a = await prepareTreasury(first.signer, fundingPlan, first.enforcement)
  const b = await prepareTreasury(second.signer, fundingPlan, second.enforcement)
  const lockA = a.transaction.outputs[0].lock
  const lockB = b.transaction.outputs[0].lock
  assert.notEqual(a.id, b.id)
  assert.notEqual(ccc.Address.fromScript(lockA, first.client).toString(), ccc.Address.fromScript(lockB, second.client).toString())
  assert.equal(lockA.args, a.transaction.outputs[0].type!.hash())
})

test('wrong or unavailable deployment fails before a treasury can be created', async () => {
  const { client, signer, code, enforcement } = await fixture()
  code.outputData = '0x00'
  await assert.rejects(prepareTreasury(signer, fundingPlan, enforcement), /code cell.*missing|code hash|verified|does not match/i)
  client.getCellLiveNoCache = async () => undefined
  await assert.rejects(verifyProxyDeployment(client), /could not be verified/)
})

test('mainnet setup and insufficient capacity fail instead of creating pretend treasuries', async () => {
  const { signer, funding, enforcement } = await fixture()
  funding.cellOutput.capacity = parseAmount('1')
  await assert.rejects(prepareTreasury(signer, fundingPlan, enforcement))
  const mainnet = new ccc.ClientPublicMainnet({ url: 'http://127.0.0.1:1', fallbacks: [] })
  const address = await ccc.Address.fromKnownScript(mainnet, ccc.KnownScript.JoyId, `0x0000${'22'.repeat(20)}`)
  await assert.rejects(prepareTreasury(new TestSigner(mainnet, address), plan), /testnet/)
})

test('confirmed discovery and fund return preserve the state and exclude token cells', async () => {
  const { signer, client, cells, owner } = await fixture()
  const type = await ccc.Script.fromKnownScript(client, ccc.KnownScript.TypeId, hash('66'))
  const state = ccc.Cell.from({ outPoint: {txHash:hash('88'),index:0},cellOutput:{lock:owner.script,type,capacity:parseAmount('1000')},outputData:encodePlan(plan,owner.script.hash()) })
  const lock = await treasuryLock(client, state.cellOutput.type!)
  const deposit = ccc.Cell.from({ outPoint: { txHash: hash('44'), index: 0 }, cellOutput: { lock, capacity: parseAmount('150') }, outputData: '0x' })
  const token = ccc.Cell.from({ outPoint: { txHash: hash('55'), index: 0 }, cellOutput: { lock, type: state.cellOutput.type!, capacity: parseAmount('150') }, outputData: '0x01000000000000000000000000000000' })
  cells.splice(0, cells.length, state, deposit, token)
  const accounts = await loadTreasuries(signer)
  assert.equal(accounts.length, 1)
  assert.equal(accounts[0].balance, parseAmount('150'))
  assert(isStateCell(state, owner.script))
  const returned = await prepareReturn(signer, accounts[0])
  assert.equal(returned.transaction.inputs.length, 2)
  assert(returned.transaction.inputs[0].previousOutput.eq(state.outPoint))
  assert(returned.transaction.outputs[0].eq(state.cellOutput))
  assert.equal(returned.transaction.outputsData[0], state.outputData)
  assert.equal(returned.transaction.outputs[1].capacity + returned.fee, parseAmount('150'))
  assert(returned.transaction.outputs[1].lock.eq(owner.script))
  assert.equal((await treasuryLock(client, returned.transaction.outputs[0].type!)).hash(), lock.hash())
  returned.transaction.setWitnessArgs(0, { lock: `0x${'11'.repeat(100)}` })
  assert.doesNotThrow(() => assertReviewedTransaction(returned, returned.transaction))
})

test('signed response must preserve the reviewed transaction and include an approval', async () => {
  const { signer, enforcement } = await fixture()
  const review = await prepareTreasury(signer, fundingPlan, enforcement)
  const signed = review.transaction.clone()
  assert.throws(() => assertReviewedTransaction(review, signed), /approve/)
  signed.setWitnessArgs(0, { lock: `0x${'11'.repeat(100)}` })
  assert.doesNotThrow(() => assertReviewedTransaction(review, signed))
  signed.outputs[1].capacity -= 1n
  assert.throws(() => assertReviewedTransaction(review, signed), /differs/)
})

test('pending recovery is wallet scoped and rejects altered signed transaction records', async () => {
  const { signer, client, owner, enforcement } = await fixture()
  const review = await prepareTreasury(signer, fundingPlan, enforcement)
  review.transaction.setWitnessArgs(0, { lock: `0x${'11'.repeat(100)}` })
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { get length() { return storage.size }, key: (index: number) => [...storage.keys()][index] ?? null, getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) } })
  const record = { owner: owner.toString(), hash: review.hash, id: review.id, action: 'create' as const, transaction: review.transaction.stringify() }
  writePending(record.owner, client, [record])
  assert.deepEqual(readPending(record.owner, client, enforcement), [record])
  assert.deepEqual(readPending('another wallet', client, enforcement), [])
  writePending(record.owner, client, [{ ...record, hash: hash('77') }])
  assert.throws(() => readPending(record.owner, client, enforcement), /cannot be read/)
})

test('missing deployment cannot silently fall back to an owner-controlled creation', async () => {
  const {signer}=await fixture()
  assert.equal(enforcedConfig({}), undefined)
  assert.throws(()=>enforcedConfig({VITE_TAP_RESERVE_CODE_HASH:hash('11')}),/complete verified/)
  await assert.rejects(prepareTreasury(signer, fundingPlan),/verified salary contract/)
})
