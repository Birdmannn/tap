import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { decodeReserve, encodeReserve, initialReserve, reserveCapacity, transitionReserve } from './enforcedTreasury'
import { buildEnforcedCreation, buildReserveTransition, reserveScripts } from './enforcedTreasury'
import { assertInitialReserveOutput } from './enforcedTreasury'
import { loadEnforcedReserves } from './enforcedTreasury'
import { parseAmount } from './treasury'
import type { FundingPlan } from './treasury'
const plan: FundingPlan = { name: 'Committed salary', initialDeposit: parseAmount('1000').toString(), payment: parseAmount('100').toString(), interval: 60, startMode: 'cap', startAt: 0, savings: null, wait: { seconds: 2592000, rate: '100' }, destroyAt: null }
const owner = `0x${'11'.repeat(32)}` as ccc.Hex, beneficiary = `0x${'22'.repeat(32)}` as ccc.Hex
const initial = () => initialReserve(plan, owner, beneficiary, parseAmount('1000'))
function deposit(amount: bigint) {
  const cell = ccc.Cell.from({ outPoint: { txHash: owner, index: 0 }, cellOutput: { capacity: amount, lock: { codeHash: owner, hashType: 'data1', args: '0x' } }, outputData: '0x' })
  // Exact arithmetic fixture, including sub-cell-size dust; never submitted.
  cell.cellOutput.capacity = amount
  return { kind: 'deposit' as const, cell, confirmedAt: 100n }
}
test('TypeScript and CKB-VM use the same canonical binary fixture', () => {
  const golden = `0x${readFileSync(new URL('../contracts/tests/fixtures/v2-state.hex', import.meta.url), 'utf8').trim()}` as ccc.Hex
  assert.equal(encodeReserve(initial()), golden)
  assert.deepEqual(decodeReserve(golden), initial())
  const cumulative = initial(); cumulative.flow.released = 1n << 80n
  assert.equal(decodeReserve(encodeReserve(cumulative)).flow.released, 1n << 80n)
  assert.throws(() => decodeReserve(`${golden}00`))
})
test('reserve balances, earned credit and delivered releases are distinct', () => {
  const funded = transitionReserve(initial(), deposit(parseAmount('1000')), 100n)
  assert.throws(() => transitionReserve(funded, { kind: 'accrue', steps: 1 }, 159n))
  const earned = transitionReserve(funded, { kind: 'accrue', steps: 2 }, 220n)
  assert.equal(earned.flow.credit, parseAmount('200'))
  assert.equal(earned.flow.released, 0n)
  assert.equal(reserveCapacity(earned), reserveCapacity(funded))
  const paid = transitionReserve(earned, { kind: 'claim', amount: parseAmount('150') }, 220n)
  assert.equal(paid.flow.credit, parseAmount('50'))
  assert.equal(paid.flow.released, parseAmount('150'))
  assert.throws(() => transitionReserve(paid, { kind: 'claim', amount: parseAmount('51') }, 220n))
  assert.throws(() => transitionReserve(earned, { kind: 'accrue', steps: 1 }, 220n))
})
test('savings and the waiting dust fallback are enforced without floating point', () => {
  const s = initial(); s.plan = { ...s.plan, payment: '10', initialDeposit: '1000', savings: { mode: 'dynamic', curve: 'steep', minimum: '1' }, wait: { seconds: 60, rate: '100' } }
  let funded = transitionReserve(s, deposit(1000n), 100n)
  funded = transitionReserve(funded, { kind: 'accrue', steps: 1 }, 160n)
  assert.equal(funded.flow.balance, 990n)
  const dust = transitionReserve(s, deposit(1n), 100n)
  assert.equal(transitionReserve(dust, { kind: 'accrue', steps: 1 }, 220n).flow.credit, 1n)
})
test('top-ups cannot retroactively increase already due salary', () => {
  const funded = transitionReserve(initial(), deposit(parseAmount('1000')), 100n)
  assert.throws(() => transitionReserve(funded, deposit(parseAmount('1000')), 200n), /earlier salary/)
  const earned = transitionReserve(funded, { kind: 'accrue', steps: 1 }, 200n)
  const topped = transitionReserve(earned, deposit(parseAmount('1000')), 200n)
  assert.equal(topped.flow.credit, parseAmount('100'))
})
test('enforced v1 rejects unsupported finite destruction rather than silently locking forever', () => {
  assert.throws(() => initialReserve({ ...plan, destroyAt: 4000000000 }, owner, beneficiary, parseAmount('1000')), /never-destroy/)
})

async function chainFixture() {
  const client = new ccc.ClientPublicTestnet({ url: 'http://127.0.0.1:1', fallbacks: [] }), signer = new ccc.SignerCkbPrivateKey(client, `0x${'33'.repeat(32)}`)
  const feeLock = (await signer.getRecommendedAddressObj()).script
  const payee = (await new ccc.SignerCkbPrivateKey(client, `0x${'44'.repeat(32)}`).getRecommendedAddressObj()).script
  const code = ccc.Cell.from({ outPoint: { txHash: owner, index: 1 }, cellOutput: { lock: feeLock, capacity: parseAmount('100000') }, outputData: '0x01020304' })
  const funding = ccc.Cell.from({ outPoint: { txHash: beneficiary, index: 1 }, cellOutput: { lock: feeLock, capacity: parseAmount('100000') }, outputData: '0x' })
  const cells = [funding, code]
  client.getCellLiveNoCache = async point => cells.find(cell => cell.outPoint.eq(ccc.OutPoint.from(point)))
  client.getCell = async point => cells.find(cell => cell.outPoint.eq(ccc.OutPoint.from(point)))
  client.getFeeRate = async () => 1000n
  const find = async function* (q: ccc.ClientIndexerSearchKeyLike) { for (const cell of cells) if (cell.cellOutput.lock.eq(ccc.Script.from(q.script)) && !cell.cellOutput.type && cell.outputData === '0x') yield cell }
  client.findCells = find; client.findCellsOnChain = find
  client.getCellDeps = async (...infos) => infos.flat().map(info => ccc.CellDepInfo.from(info).cellDep)
  client.getTipHeader = async () => ({ number: 0n, timestamp: 160000n, hash: owner, parentHash: owner }) as ccc.ClientBlockHeader
  return { client, signer, payee, cells, deployment: { network: 'testnet' as const, codeHash: ccc.hashCkb(code.outputData), outPoint: code.outPoint } }
}
test('enforced creation uses the final unique identity and a canonical reserve lock', async () => {
  const f = await chainFixture(), built = await buildEnforcedCreation(f.signer, plan, f.payee, f.deployment), tx = built.transaction
  assert.equal(tx.outputs[0].type!.args, `${built.state.owner}${ccc.hashTypeId(tx.inputs[0], 0).slice(2)}`)
  assert.equal(tx.outputs[0].lock.args, tx.outputs[0].type!.hash())
  assert.equal(tx.outputs[0].capacity, built.state.floor)
  assert.equal(decodeReserve(tx.outputsData[0]).beneficiary, f.payee.hash())
  const ownerLock = (await f.signer.getRecommendedAddressObj()).script
  assertInitialReserveOutput(tx.outputs[0], tx.outputsData[0], ownerLock, built.id, f.payee, f.deployment)
  assert.throws(() => assertInitialReserveOutput(tx.outputs[0], tx.outputsData[0], ownerLock, built.id, ownerLock, f.deployment))
  const changed = structuredClone(built.state); changed.flow.credit = 1n
  assert.throws(() => assertInitialReserveOutput(tx.outputs[0], encodeReserve(changed), ownerLock, built.id, f.payee, f.deployment))
})
test('release transaction construction preserves state and pays fees from external inputs', async () => {
  const f = await chainFixture(), state = initialReserve(plan, owner, f.payee.hash(), parseAmount('1000'))
  const before = transitionReserve(state, deposit(parseAmount('1000')), 100n), scripts = reserveScripts(f.deployment, owner, beneficiary)
  const cell = ccc.Cell.from({ outPoint: { txHash: `0x${'55'.repeat(32)}`, index: 0 }, cellOutput: { ...scripts, capacity: reserveCapacity(before) }, outputData: encodeReserve(before) })
  f.cells.push(cell)
  const built = await buildReserveTransition(f.signer, cell, { kind: 'accrue', steps: 1, claim: parseAmount('100') }, f.payee, f.deployment)
  assert.equal(built.transaction.inputs[0].since, 0x40000000000000a0n)
  assert.equal(built.after.flow.released, parseAmount('100'))
  assert.equal(built.transaction.outputs[0].capacity, reserveCapacity(before) - parseAmount('100'))
  assert.equal(built.transaction.outputs[1].capacity, parseAmount('100'))
  assert.equal(built.transaction.outputs[1].lock.hash(), f.payee.hash())
  assert.ok(built.transaction.inputs.length > 1)
})
test('the operator can cover the cell minimum to reimburse a final 4 CKB without consuming the storage floor',async()=>{
  const f=await chainFixture(),state=initialReserve({...plan,payment:String(parseAmount('5'))},owner,f.payee.hash(),parseAmount('1000'))
  const before=structuredClone(state);before.flow.credit=parseAmount('4');before.flow.lastEvent=100n
  const scripts=reserveScripts(f.deployment,owner,beneficiary)
  const cell=ccc.Cell.from({outPoint:{txHash:`0x${'77'.repeat(32)}`,index:0},cellOutput:{...scripts,capacity:reserveCapacity(before)},outputData:encodeReserve(before)})
  f.cells.push(cell)
  await assert.rejects(buildReserveTransition(f.signer,cell,{kind:'claim',amount:parseAmount('4')},f.payee,f.deployment),/output minimum/)
  const built=await buildReserveTransition(f.signer,cell,{kind:'claim',amount:parseAmount('4')},f.payee,f.deployment,{fundMinimum:true})
  assert.equal(built.after.flow.credit,0n);assert.equal(built.after.flow.released,parseAmount('4'))
  assert.equal(built.transaction.outputs[0].capacity,state.floor)
  assert.equal(built.transaction.outputs[1].capacity,parseAmount('61'))
  const inputs=await Promise.all(built.transaction.inputs.map(input=>input.getCell(f.client)))
  const extra=inputs.filter(c=>!c.cellOutput.type).reduce((sum,c)=>sum+c.cellOutput.capacity,0n)-built.transaction.outputs.slice(2).reduce((sum,c)=>sum+c.capacity,0n)
  assert.ok(extra>=parseAmount('57'))
})

test('addresses wait for a confirmed identity but recent continuations retain that ancestry', async () => {
  const f = await chainFixture(), scripts = reserveScripts(f.deployment, owner, beneficiary), state = initial()
  const previous = ccc.Cell.from({ outPoint: { txHash: `0x${'55'.repeat(32)}`, index: 0 }, cellOutput: { ...scripts, capacity: reserveCapacity(state) }, outputData: encodeReserve(state) })
  const latest = ccc.Cell.from({ ...previous, outPoint: { txHash: `0x${'66'.repeat(32)}`, index: 0 } })
  f.cells.push(previous, latest)
  let height = 104n, current = previous
  const block = (n: bigint) => ({ number: n, timestamp: n * 1000n, hash: `0x${n.toString(16).padStart(64, '0')}`, parentHash: owner }) as ccc.ClientBlockHeader
  f.client.findCellsOnChain = async function* () { yield current }
  f.client.getTipHeader = async () => block(height)
  f.client.getHeaderByHash = async hash => block(BigInt(ccc.hexFrom(hash)))
  f.client.getHeaderByNumberNoCache = async number => block(BigInt(number))
  f.client.getTransactionNoCache = async hash => ({ status: 'committed', blockHash: block(hash === previous.outPoint.txHash ? 100n : 105n).hash, transaction: ccc.Transaction.from({ inputs: [ccc.CellInput.from(hash === previous.outPoint.txHash ? f.cells[0] : previous)] }) }) as ccc.ClientTransactionResponse
  assert.equal((await loadEnforcedReserves(f.client, owner, f.deployment)).length, 0)
  height = 105n
  assert.equal((await loadEnforcedReserves(f.client, owner, f.deployment)).length, 1)
  current = latest
  assert.equal((await loadEnforcedReserves(f.client, owner, f.deployment)).length, 1)
})
