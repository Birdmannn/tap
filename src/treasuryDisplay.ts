import { formatAmount,isFundingPlan } from './treasury'
import type { TreasuryPlan } from './treasury'
import { paymentForBalance } from './treasuryFlow'
import {estimateLifetime} from './treasuryLifetime'
import type { LifetimeEstimate } from './treasuryLifetime'
import type {TreasuryActivity} from './treasuryActivity'

export function compactNumber(value: number, decimals = 1): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: decimals }).format(value)
}

export function ckbValue(amount:bigint):string {
  if(amount<0n)throw new Error('CKB value cannot be negative.')
  if(amount>=1000n*100_000_000n)return compactNumber(Number(amount)/100_000_000)
  // Four decimal places for ordinary amounts; keep two significant digits
  // when that would round a positive amount to zero. All rounding is integer
  // arithmetic and affects labels only, never accounting or payment amounts.
  const quantum=amount<5000n?10n**BigInt(Math.max(0,amount.toString().length-2)):10000n
  const rounded=(amount+quantum/2n)/quantum*quantum
  return `${rounded===amount?'':'≈'}${formatAmount(rounded)}`
}

export function activityLifetime(plan:TreasuryPlan,activity:TreasuryActivity):LifetimeEstimate {
  const balance=BigInt(activity.remainingSalary)
  if(activity.phase==='fallback'&&isFundingPlan(plan)&&balance>0n){
    return estimateLifetime({...plan,initialDeposit:String(balance),payment:activity.payment,interval:activity.interval,savings:{mode:'dynamic',curve:'linear',minimum:'1'}},balance)
  }
  return estimateLifetime(plan,balance)
}

export function paymentChange(plan: TreasuryPlan, remaining?: bigint, actualPayment?: bigint): string {
  if (!isFundingPlan(plan) || !plan.savings) return '0%'
  const starting = BigInt(plan.payment)
  const current = actualPayment ?? (remaining === undefined ? starting : paymentForBalance(plan, remaining))
  const delta = current - starting
  if (delta === 0n) return '0%'
  const hundredths = (delta < 0n ? -delta : delta) * 10_000n / starting
  return `${delta < 0n ? '−' : '+'}${hundredths === 0n ? '<0.01' : compactNumber(Number(hundredths) / 100, 2)}%`
}

export function compactLifetime({ seconds, approximate }: LifetimeEstimate): string {
  if (seconds === 0n) return '0 sec'
  const [unit, size] = seconds >= 31_536_000n ? ['yr', 31_536_000n] as const
    : seconds >= 86400n ? ['d', 86400n] as const
    : seconds >= 3600n ? ['hr', 3600n] as const
    : seconds >= 60n ? ['min', 60n] as const : ['sec', 1n] as const
  const count = (seconds + size - 1n) / size
  return `${approximate || seconds % size !== 0n ? '≈' : ''}${compactNumber(Number(count))} ${unit}`
}

export function ratePeriod(seconds: number): string {
  const [count, unit] = seconds % 3600 === 0 ? [seconds / 3600, 'hr']
    : seconds % 60 === 0 ? [seconds / 60, 'min'] : [seconds, 'sec']
  return `${count === 1 ? '' : compactNumber(Number(count), 2)}${unit}`
}
