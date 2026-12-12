import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FundingPlan } from './treasury'
import { parseAmount } from './treasury'
import { paymentForBalance } from './treasuryFlow'
import { estimateLifetime, formatLifetime } from './treasuryLifetime'

const plan: FundingPlan = { name: 'Income', initialDeposit: parseAmount('1000').toString(), payment: parseAmount('10').toString(), interval: 86400, startMode: 'cap', startAt: 0, savings: null, destroyAt: null }

test('fixed lifetime counts delivery intervals, including a partial last payment', () => {
  assert.deepEqual(estimateLifetime(plan), { seconds: 100n * 86400n, approximate: false })
  assert.equal(formatLifetime(estimateLifetime(plan)), '100 days')
  assert.equal(estimateLifetime(plan, parseAmount('25')).seconds, 3n * 86400n)
  assert.equal(estimateLifetime({ ...plan, interval: 1 }).seconds, 100n)
  assert.equal(estimateLifetime(plan, 0n).seconds, 0n)
  assert.equal(formatLifetime(estimateLifetime(plan, 0n)), 'depleted')
})

test('savings lifetime matches actual discrete curve and floor calculations', () => {
  for (const mode of ['capped', 'dynamic'] as const) for (const curve of ['linear', 'steep'] as const) {
    const saving = { ...plan, savings: { mode, curve, minimum: parseAmount('1').toString() } }
    let balance = parseAmount('1500')
    let periods = 0n
    while (balance > 0n) { balance -= paymentForBalance(saving, balance); periods++ }
    assert.deepEqual(estimateLifetime(saving, parseAmount('1500')), { seconds: periods * 86400n, approximate: false })
    assert(estimateLifetime(saving).seconds > estimateLifetime(plan).seconds)
  }
})

test('tiny-rate projections are bounded, finite and explicitly approximate', () => {
  for (const curve of ['linear', 'steep'] as const) {
    const slow = { ...plan, payment: '1', savings: { mode: 'capped' as const, curve, minimum: '1' } }
    assert.equal(estimateLifetime(slow).seconds, BigInt(plan.initialDeposit) * 86400n)
    const long = { ...plan, initialDeposit: '18446744073709551615', payment: '1000000', savings: { mode: 'dynamic' as const, curve, minimum: '1' } }
    const estimate = estimateLifetime(long)
    assert(estimate.seconds > 0n)
    assert.equal(estimate.approximate, true)
    assert.match(formatLifetime(estimate), /^about .* years$/)
  }
})

test('forecast ignores schedule delays, future deposits and destruction policy', () => {
  assert.deepEqual(estimateLifetime({ ...plan, startMode: 'time', startAt: 4_000_000_000, destroyAt: 4_000_000_001, wait: { seconds: 2_592_000, rate: '100' } }), estimateLifetime(plan))
  assert.throws(() => estimateLifetime(plan, -1n))
  assert.throws(() => estimateLifetime(plan, 1n << 64n))
})
