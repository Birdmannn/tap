import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ccc } from '@ckb-ccc/core'
import { DEFAULT_WAIT_RATE, DEFAULT_WAIT_SECONDS, decodePlan, encodePlan, parseAmount, parseWaitRate, validatePlan } from './treasury'
import type { FundingPlan } from './treasury'
import { createWaitingFlow, depositWaitingFlow, disburseWaitingFlow, fallbackPaymentForBalance } from './treasuryFlow'

const plan: FundingPlan = { name: 'Patient treasury', initialDeposit: parseAmount('1000').toString(), payment: parseAmount('10').toString(), interval: 60, startMode: 'cap', startAt: 0, savings: null, destroyAt: null, wait: { seconds: 120, rate: parseWaitRate(DEFAULT_WAIT_RATE) } }
const deposit = (value = '800', at = 100, policy = plan) => depositWaitingFlow(policy, createWaitingFlow(policy), parseAmount(value), at)

test('fallback percentage is exact, deliberately tiny, and distinct from a fraction of one', () => {
  assert.equal(DEFAULT_WAIT_SECONDS, 30 * 86400)
  assert.equal(parseWaitRate(DEFAULT_WAIT_RATE), '100')
  assert.equal(fallbackPaymentForBalance(plan, parseAmount('1000')), parseAmount('0.00001'))
  assert.equal(fallbackPaymentForBalance(plan, parseAmount('800')), parseAmount('0.000008'))
  assert.equal(parseWaitRate('0.00000001'), '1')
  assert.equal(parseWaitRate('0.0001'), '10000')
  for (const value of ['0', '-1', '1e-6', '0.000000001', '0.00010001', '1', 'NaN', ' 0.000001']) assert.throws(() => parseWaitRate(value))
})

test('wait starts at the first confirmed deposit, then a full minute elapses before fallback is due', () => {
  const empty = createWaitingFlow(plan)
  assert.equal(disburseWaitingFlow(plan, empty, 1_000_000).amount, 0n)
  const funded = deposit()
  assert.equal(funded.firstDepositAt, 100)
  for (const at of [100, 219, 220, 279]) assert.equal(disburseWaitingFlow(plan, funded, at).amount, 0n)
  const first = disburseWaitingFlow(plan, funded, 280)
  assert.equal(first.mode, 'fallback')
  assert.equal(first.amount, parseAmount('0.000008'))
  assert.equal(first.state.activatedAt, null)
  assert.equal(first.state.fallbackThrough, 280)
  assert.equal(disburseWaitingFlow(plan, first.state, 280).amount, 0n)
  const second = disburseWaitingFlow(plan, first.state, 340)
  assert.equal(second.amount, (parseAmount('800') - first.amount) / 100_000_000n)
  assert.equal(second.state.balance + first.amount + second.amount, parseAmount('800'))
})

test('small top-ups do not restart the waiting clock or use lifetime deposits as the cap', () => {
  let state = deposit('500')
  state = depositWaitingFlow(plan, state, parseAmount('300'), 200)
  assert.equal(state.firstDepositAt, 100)
  assert.equal(state.fundedAt, null)
  const first = disburseWaitingFlow(plan, state, 280)
  // Lifetime deposits now total exactly 1000, but available funds are below it.
  state = depositWaitingFlow(plan, first.state, parseAmount('200'), 300)
  assert.equal(state.fundedAt, null)
  assert.equal(disburseWaitingFlow(plan, state, 340).mode, 'fallback')
})

test('meeting the cap at a fallback boundary stops fallback and starts the chosen salary clock once', () => {
  const first = disburseWaitingFlow(plan, deposit(), 280)
  const topUp = BigInt(plan.initialDeposit) - first.state.balance
  const active = depositWaitingFlow(plan, first.state, topUp, 340)
  assert.equal(active.firstDepositAt, 100)
  assert.equal(active.fundedAt, 340)
  assert.equal(active.activatedAt, 340)
  assert.equal(disburseWaitingFlow(plan, active, 340).amount, 0n)
  const salary = disburseWaitingFlow(plan, active, 400)
  assert.equal(salary.mode, 'salary')
  assert.equal(salary.amount, parseAmount('10'))
  assert.equal(disburseWaitingFlow(plan, salary.state, 400).amount, 0n)
  assert.equal(disburseWaitingFlow(plan, salary.state, 460).mode, 'salary')
  assert.equal(salary.state.balance < BigInt(plan.initialDeposit), true)
})

test('normal funding before the wait bypasses fallback and respects the configured savings policy', () => {
  const saving: FundingPlan = { ...plan, savings: { mode: 'capped', curve: 'steep', minimum: parseAmount('1').toString() } }
  const active = deposit('1000', 100, saving)
  assert.equal(active.activatedAt, 100)
  const first = disburseWaitingFlow(saving, active, 160)
  assert.equal(first.mode, 'salary')
  assert.equal(first.amount, parseAmount('10'))
  assert.equal(disburseWaitingFlow(saving, first.state, 220).amount, parseAmount('9.801'))
})

test('a scheduled start gates fallback, and meeting the cap early holds funds for the scheduled salary', () => {
  const timed: FundingPlan = { ...plan, startMode: 'time', startAt: 500 }
  const partial = deposit('800', 100, timed)
  assert.equal(disburseWaitingFlow(timed, partial, 499).amount, 0n)
  assert.equal(disburseWaitingFlow(timed, partial, 500).amount, 0n)
  assert.equal(disburseWaitingFlow(timed, partial, 560).mode, 'fallback')
  const funded = deposit('1000', 100, timed)
  assert.equal(funded.fundedAt, 100)
  assert.equal(funded.activatedAt, null)
  assert.equal(disburseWaitingFlow(timed, funded, 400).amount, 0n)
  const salary = disburseWaitingFlow(timed, funded, 560)
  assert.equal(salary.mode, 'salary')
  assert.equal(salary.state.activatedAt, 500)
  assert.equal(salary.amount, parseAmount('10'))
})

test('the rounding floor drains dust, emptiness is harmless, and new deposits never pay old empty minutes', () => {
  let state = depositWaitingFlow(plan, createWaitingFlow(plan), 3n, 100)
  for (const at of [280, 340, 400]) {
    const next = disburseWaitingFlow(plan, state, at)
    assert.equal(next.amount, 1n)
    state = next.state
  }
  assert.equal(state.balance, 0n)
  assert.equal(disburseWaitingFlow(plan, state, 460).amount, 0n)
  state = depositWaitingFlow(plan, state, 5n, 10_000)
  assert.equal(state.firstDepositAt, 100)
  assert.equal(disburseWaitingFlow(plan, state, 10_000).amount, 0n)
  assert.equal(disburseWaitingFlow(plan, state, 10_060).amount, 1n)
})

test('late processing uses the old balance and rejects deposits until earlier due payments are settled', () => {
  const funded = deposit()
  assert.throws(() => depositWaitingFlow(plan, funded, parseAmount('500'), 300), /Settle earlier/)
  const due = disburseWaitingFlow(plan, funded, 300)
  assert.equal(due.state.fallbackThrough, 280)
  const active = depositWaitingFlow(plan, due.state, parseAmount('500'), 300)
  assert.equal(active.activatedAt, 300)
  assert.throws(() => depositWaitingFlow(plan, active, 1n, 299), /chronological/)
  assert.throws(() => disburseWaitingFlow(plan, { ...due.state, fallbackThrough: 281 }, 340), /checkpoint/)
})

test('fallback calculations never overdraw and remain exact at uint64 balances', () => {
  for (const balance of [0n, 1n, 2n, 999n, 100_000_000n, (1n << 64n) - 1n]) {
    const payment = fallbackPaymentForBalance(plan, balance)
    assert(payment <= balance)
    if (balance > 0n) assert(payment >= 1n)
  }
  const maximum = (1n << 64n) - 1n
  assert.equal(fallbackPaymentForBalance(plan, maximum), maximum / 100_000_000n)
  assert.throws(() => fallbackPaymentForBalance(plan, -1n))
  assert.throws(() => depositWaitingFlow(plan, deposit('800'), maximum, 200))
})

test('v4 persists waiting policies, rejects malformed rates and versions, and leaves v3 unchanged', () => {
  const owner = `0x${'22'.repeat(32)}`
  for (const policy of [plan, { ...plan, destroyAt: 4_000_000_000 }]) {
    const data = encodePlan(policy, owner)
    assert.deepEqual(decodePlan(data, owner), policy)
    const state = JSON.parse(new TextDecoder().decode(ccc.bytesFrom(data)))
    assert.equal(state.version, 4)
    state.version = 3
    assert.equal(decodePlan(ccc.hexFrom(new TextEncoder().encode(JSON.stringify(state))), owner), undefined)
    state.version = 4
    delete state.plan.wait
    assert.equal(decodePlan(ccc.hexFrom(new TextEncoder().encode(JSON.stringify(state))), owner), undefined)
  }
  const { wait: _, ...original } = plan
  assert.deepEqual(decodePlan(encodePlan(original, owner), owner), original)
  assert.throws(() => createWaitingFlow(original), /no waiting policy/)
  for (const wait of [null, { seconds: 0, rate: '100' }, { seconds: 59, rate: '100' }, { seconds: 31_536_001, rate: '100' }, { seconds: 60.1, rate: '100' }, { seconds: 60, rate: '0' }, { seconds: 60, rate: '10001' }, { seconds: 60, rate: '1.5' }]) assert.throws(() => validatePlan({ ...plan, wait } as FundingPlan))
})
