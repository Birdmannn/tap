import { isFundingPlan } from './treasury'
import type { TreasuryPlan } from './treasury'
import { paymentForBalance } from './treasuryFlow'
import type { LifetimeEstimate } from './treasuryLifetime'

export function compactNumber(value: number, decimals = 1): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: decimals }).format(value)
}

export function usdValue(amount: bigint | undefined, usdPerCkb?: number): { text: string; pending: boolean } {
  if (amount === 0n) return { text: '0', pending: false }
  if (amount === undefined || amount < 0n || !usdPerCkb || !Number.isFinite(usdPerCkb) || usdPerCkb < 0) return { text: '0', pending: true }
  const value = Number(amount) / 100_000_000 * usdPerCkb
  if (!Number.isFinite(value)) return { text: '0', pending: true }
  return { text: value > 0 && value < .01 ? '<0.01' : compactNumber(value, value < 1000 ? 2 : 1), pending: false }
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
