import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FundingPlan } from './treasury'
import { parseAmount } from './treasury'
import { activityLifetime,ckbValue,compactLifetime, compactNumber, paymentChange, ratePeriod } from './treasuryDisplay'
import type {TreasuryActivity} from './treasuryActivity'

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

test('CKB labels compact large values and retain even one shannon', () => {
  assert.equal(compactNumber(1200), '1.2K')
  assert.equal(compactNumber(1_500_000), '1.5M')
  assert.equal(compactNumber(2_000_000_000), '2B')
  assert.equal(compactNumber(3_000_000_000_000), '3T')
  assert.equal(ckbValue(parseAmount('1000')), '1K')
  assert.equal(ckbValue(parseAmount('1500')), '1.5K')
  assert.equal(ckbValue(parseAmount('10.125')), '10.125')
  assert.equal(ckbValue(parseAmount('0.00029998')), '≈0.0003')
  assert.equal(ckbValue(parseAmount('0.00009999')), '≈0.0001')
  assert.equal(ckbValue(parseAmount('12.3456789')), '≈12.3457')
  assert.equal(ckbValue(parseAmount('0.00000019')), '0.00000019')
  assert.equal(ckbValue(parseAmount('0.00000123')), '≈0.0000012')
  for(const amount of [1n,9n,19n,99n,100n,4999n,5000n,9999n])assert.notEqual(ckbValue(amount),'0')
  assert.equal(ckbValue(1n), '0.00000001')
  assert.equal(ckbValue(0n), '0')
  assert.throws(()=>ckbValue(-1n))
})

test('live lifetime uses remaining funds instead of the starting minimum and respects savings',()=>{
  const fixed={...plan,initialDeposit:parseAmount('10000').toString(),interval:60,savings:null}
  const activity={phase:'salary',remainingSalary:parseAmount('100000').toString()} as TreasuryActivity
  assert.equal(activityLifetime(fixed,activity).seconds,600000n)
  assert.equal(activityLifetime(fixed,{...activity,remainingSalary:parseAmount('90000').toString()}).seconds,540000n)
  assert.equal(activityLifetime(fixed,{...activity,remainingSalary:'0'}).seconds,0n)
  assert.equal(activityLifetime(plan,{...activity,remainingSalary:parseAmount('500').toString()}).seconds>100n*86400n,true)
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
