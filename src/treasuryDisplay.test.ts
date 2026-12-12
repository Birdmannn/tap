import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FundingPlan } from './treasury'
import { parseAmount } from './treasury'
import { compactLifetime, compactNumber, paymentChange, ratePeriod, usdValue } from './treasuryDisplay'

const plan: FundingPlan = { name: 'Income', initialDeposit: parseAmount('1000').toString(), payment: parseAmount('10').toString(), interval: 86400, startMode: 'cap', startAt: 0, savings: { mode: 'dynamic', curve: 'linear', minimum: parseAmount('1').toString() }, destroyAt: null }

test('savings changes use the starting payment as zero and respect the saved curve and cap', () => {
  assert.equal(paymentChange(plan), '0%')
  assert.equal(paymentChange(plan, parseAmount('1000')), '0%')
  assert.equal(paymentChange(plan, parseAmount('500')), '−50%')
  assert.equal(paymentChange(plan, parseAmount('2000')), '+100%')
  assert.equal(paymentChange({ ...plan, savings: { ...plan.savings!, curve: 'steep' } }, parseAmount('500')), '−75%')
  assert.equal(paymentChange({ ...plan, savings: { ...plan.savings!, mode: 'capped' } }, parseAmount('2000')), '0%')
  assert.equal(paymentChange(plan, 0n), '−100%')
  assert.equal(paymentChange(plan, undefined, parseAmount('12')), '+20%')
  assert.equal(paymentChange({ ...plan, savings: null }, parseAmount('500')), '0%')
})

test('USD labels compact large values without treating CKB as dollars or hiding tiny amounts', () => {
  assert.equal(compactNumber(1200), '1.2K')
  assert.equal(compactNumber(1_500_000), '1.5M')
  assert.equal(compactNumber(2_000_000_000), '2B')
  assert.equal(compactNumber(3_000_000_000_000), '3T')
  assert.deepEqual(usdValue(parseAmount('1000')), { text: '0', pending: true })
  assert.deepEqual(usdValue(undefined, .01), { text: '0', pending: true })
  assert.deepEqual(usdValue(parseAmount('1000'), .01), { text: '10', pending: false })
  assert.deepEqual(usdValue(parseAmount('1000'), 1.5), { text: '1.5K', pending: false })
  assert.deepEqual(usdValue(1n, .01), { text: '<0.01', pending: false })
  assert.deepEqual(usdValue(parseAmount('10'), NaN), { text: '0', pending: true })
})

test('durations and rate periods retain time units rather than currency', () => {
  assert.equal(compactLifetime({ seconds: 100n * 86400n, approximate: false }), '100 d')
  assert.equal(compactLifetime({ seconds: 2000n * 31_536_000n, approximate: true }), '≈2K yr')
  assert.equal(ratePeriod(1), 'sec')
  assert.equal(ratePeriod(17), '17sec')
  assert.equal(ratePeriod(60), 'min')
  assert.equal(ratePeriod(3600), 'hr')
  assert.equal(ratePeriod(86400), '24hr')
})
