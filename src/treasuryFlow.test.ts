import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ccc } from '@ckb-ccc/core'
import { decodePlan, encodePlan, parseAmount, validateCreationPlan, validatePlan } from './treasury'
import type { FundingPlan, SavingsPolicy } from './treasury'
import { activateFlow, disburseFlow, paymentForBalance } from './treasuryFlow'

const amount = (value: string) => parseAmount(value).toString()
const base: FundingPlan = { name: 'My income', initialDeposit: amount('1000'), payment: amount('10'), interval: 86400, startMode: 'cap', startAt: 0, savings: null, destroyAt: null }
const saving = (mode: SavingsPolicy['mode'] = 'dynamic', curve: SavingsPolicy['curve'] = 'linear'): FundingPlan => ({ ...base, savings: { mode, curve, minimum: amount('1') } })

test('funding and scheduled time must both be satisfied, and activation never resets', () => {
  let state = { balance: parseAmount('999'), activatedAt: null, settledThrough: null }
  assert.equal(activateFlow(base, state, 100).activatedAt, null)
  const timed = { ...base, startMode: 'time' as const, startAt: 200 }
  state = { ...state, balance: parseAmount('1000') }
  assert.equal(activateFlow(timed, state, 199).activatedAt, null)
  const active = activateFlow(timed, state, 200)
  assert.equal(active.activatedAt, 200)
  assert.equal(active.settledThrough, 200)
  assert.equal(activateFlow(timed, { ...active, balance: 1n }, 300).activatedAt, 200)
  // Late funding starts now, without accruing missed salary before activation.
  assert.equal(activateFlow(timed, state, 300).activatedAt, 300)
})

test('dynamic and capped savings react to deposits without exceeding the balance', () => {
  assert.equal(paymentForBalance(saving(), parseAmount('1000')), parseAmount('10'))
  assert.equal(paymentForBalance(saving(), parseAmount('500')), parseAmount('5'))
  assert.equal(paymentForBalance(saving(), parseAmount('1500')), parseAmount('15'))
  assert.equal(paymentForBalance(saving('capped'), parseAmount('1500')), parseAmount('10'))
  assert.equal(paymentForBalance(saving('capped'), parseAmount('500')), parseAmount('5'))
  assert.equal(paymentForBalance(base, parseAmount('500')), parseAmount('10'))
  assert.equal(paymentForBalance(base, parseAmount('0.5')), parseAmount('0.5'))
  assert.equal(paymentForBalance(saving(), 0n), 0n)
})

test('steep savings falls faster, levels out at the minimum, and uses proportional growth above the reference', () => {
  const plan = saving('dynamic', 'steep')
  assert.equal(paymentForBalance(plan, parseAmount('500')), parseAmount('2.5'))
  assert.equal(paymentForBalance(plan, parseAmount('100')), parseAmount('1'))
  assert.equal(paymentForBalance(plan, parseAmount('10')), parseAmount('1'))
  assert.equal(paymentForBalance(plan, parseAmount('0.25')), parseAmount('0.25'))
  assert.equal(paymentForBalance(plan, parseAmount('2000')), parseAmount('20'))
  assert.equal(paymentForBalance(saving('capped', 'steep'), parseAmount('2000')), parseAmount('10'))
})

test('payments wait a full interval, settle only once, and keep the clock after top-ups', () => {
  const plan = { ...saving(), interval: 60 }
  const active = activateFlow(plan, { balance: parseAmount('1000'), activatedAt: null, settledThrough: null }, 100)
  assert.equal(disburseFlow(plan, active, 159).amount, 0n)
  const first = disburseFlow(plan, active, 160)
  assert.equal(first.amount, parseAmount('10'))
  assert.equal(disburseFlow(plan, first.state, 160).amount, 0n)
  const deposited = { ...first.state, balance: first.state.balance + parseAmount('500') }
  assert.equal(activateFlow(plan, deposited, 170).activatedAt, 100)
  assert.equal(disburseFlow(plan, deposited, 219).amount, 0n)
  const second = disburseFlow(plan, deposited, 220)
  assert.equal(second.amount, parseAmount('14.9'))
  assert.equal(second.state.settledThrough, 220)
  assert.equal(disburseFlow(plan, { ...second.state, balance: 1n }, 280).amount, 1n)
})

test('curve calculations remain exact for shannons and the full supported CKB range', () => {
  const plan: FundingPlan = { ...base, initialDeposit: '18446744073709551615', payment: '1844674407370955161', savings: { mode: 'dynamic', curve: 'steep', minimum: '1' } }
  const balance = 9223372036854775807n
  assert.equal(paymentForBalance(plan, balance), BigInt(plan.payment) * balance * balance / BigInt(plan.initialDeposit) ** 2n)
  assert.throws(() => paymentForBalance(plan, -1n))
  assert.throws(() => paymentForBalance(plan, 1n << 64n))
})

test('every curve is monotone, respects its floor and cap, and never overdraws', () => {
  for (const mode of ['dynamic', 'capped'] as const) for (const curve of ['linear', 'steep'] as const) {
    const plan: FundingPlan = { ...base, initialDeposit: '1000', payment: '100', savings: { mode, curve, minimum: '10' } }
    let previous = 0n
    for (let balance = 0n; balance <= 2000n; balance++) {
      const payment = paymentForBalance(plan, balance)
      assert(payment >= previous && payment <= balance)
      assert(payment >= (balance < 10n ? balance : 10n))
      if (mode === 'capped') assert(payment <= 100n)
      previous = payment
    }
  }
})

test('new plans round-trip all funding and savings settings without changing legacy semantics', () => {
  const owner = `0x${'22'.repeat(32)}`
  for (const plan of [base, saving(), saving('capped', 'steep'), { ...saving(), startMode: 'time' as const, startAt: 4_000_000_000, destroyAt: 4_000_000_001 }]) {
    const data = encodePlan(plan, owner)
    assert.deepEqual(decodePlan(data, owner), plan)
    const state = JSON.parse(new TextDecoder().decode(ccc.bytesFrom(data)))
    assert.equal(state.version, 3)
    state.version = 2
    assert.equal(decodePlan(ccc.hexFrom(new TextEncoder().encode(JSON.stringify(state))), owner), undefined)
  }
  const original = { name: 'Original', budget: amount('1000'), daily: amount('10'), interval: 1, startAt: 0, destroyAt: null }
  assert.deepEqual(decodePlan(encodePlan(original, owner), owner), original)
})

test('invalid funding settings cannot reach signing', () => {
  for (const change of [
    { initialDeposit: '0' }, { initialDeposit: '1' }, { payment: '0' }, { startMode: 'other' },
    { startMode: 'time', startAt: 0 }, { startAt: 100 },
    { savings: { mode: 'dynamic', curve: 'steep', minimum: amount('11') } },
    { savings: { mode: 'other', curve: 'linear', minimum: '1' } },
    { savings: { mode: 'dynamic', curve: 'other', minimum: '1' } },
    { savings: { mode: 'dynamic', curve: 'linear', minimum: '0' } },
  ]) assert.throws(() => validatePlan({ ...base, ...change } as FundingPlan))
  assert.throws(() => validateCreationPlan({ ...base, startMode: 'time', startAt: 100 }, 100))
  assert.doesNotThrow(() => validateCreationPlan({ ...base, startMode: 'time', startAt: 101 }, 100))
})
