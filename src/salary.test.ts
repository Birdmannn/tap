import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advance, createTreasury, DAY, frequencies, UNIT, units } from './salary.ts'
import type { Frequency } from './salary.ts'

const plan = (frequency: Frequency = 'day') => createTreasury({ name: 'Contract', reserve: units('9000'), daily: units('100'), frequency, startedAt: 0 })
test('delivery cadence releases only due salary, never future salary', () => {
  for (const frequency of Object.keys(frequencies) as Frequency[]) {
    const state = advance(plan(frequency), 30 * DAY)
    // Weekly salary has only four due intervals by day 30.
    assert.equal(state.paid, (frequency === 'week' ? 2800 : 3000) * UNIT)
    assert.equal(advance(state, 100 * DAY).paid, units('9000'))
  }
})
test('repeated second payments match a daily payment without rounding loss', () => {
  let state = createTreasury({ ...plan('second').plan, daily: units('1.23456789') })
  for (let i = 0; i < 120; i++) state = advance(state, 1)
  const direct = advance(createTreasury(state.plan), 120)
  assert.equal(state.paid, direct.paid)
  assert.equal(advance(state, DAY - 120).paid, units('1.23456789'))
})
test('exhaustion settles the remainder, never overpays, and cannot pay twice', () => {
  const state = advance(createTreasury({ ...plan('week').plan, reserve: units('250.12345678') }), DAY * 100)
  assert.equal(state.paid, units('250.12345678'))
  assert.deepEqual(advance(state, DAY), state)
})
test('rejects invalid or imprecise inputs and advances', () => {
  for (const input of ['0', '-2', 'NaN', '1.000000001', '900000000000']) assert.throws(() => units(input))
  assert.equal(units('0.00000001'), 1)
  assert.throws(() => createTreasury({ ...plan().plan, daily: units('10000') }))
  assert.throws(() => advance(plan(), -1))
})
