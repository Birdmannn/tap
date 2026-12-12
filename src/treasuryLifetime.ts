import { isFundingPlan, validatePlan } from './treasury'
import type { TreasuryPlan } from './treasury'

export interface LifetimeEstimate { seconds: bigint; approximate: boolean }
const ceilDivide = (value: bigint, divisor: bigint) => (value + divisor - 1n) / divisor

// Projection after normal activation, assuming the stated starting balance,
// unchanged rules, no new deposits and no fees. Never used to authorize payments.
export function estimateLifetime(plan: TreasuryPlan, startingBalance?: bigint): LifetimeEstimate {
  validatePlan(plan)
  const initial = startingBalance ?? BigInt(isFundingPlan(plan) ? plan.initialDeposit : plan.budget)
  if (initial < 0n || initial > (1n << 64n) - 1n) throw new Error('Invalid projection balance.')
  if (initial === 0n) return { seconds: 0n, approximate: false }
  if (!isFundingPlan(plan)) {
    const seconds = ceilDivide(initial * 86400n, BigInt(plan.daily))
    return { seconds: ceilDivide(seconds, BigInt(plan.interval)) * BigInt(plan.interval), approximate: true }
  }
  const payment = BigInt(plan.payment)
  if (!plan.savings) return { seconds: ceilDivide(initial, payment) * BigInt(plan.interval), approximate: false }
  const reference = BigInt(plan.initialDeposit)
  const minimum = BigInt(plan.savings.minimum)
  let balance = initial
  let periods = 0n
  // Exact discrete calculation for normal-sized plans, including shannon floors
  // and the last partial payment. Bound work for very small rates/large balances.
  for (let i = 0; i < 2048; i++) {
    let next = plan.savings.curve === 'steep' && balance < reference
      ? payment * balance * balance / (reference * reference)
      : payment * balance / reference
    if (next < minimum) next = minimum
    if (plan.savings.mode === 'capped' && next > payment) next = payment
    if (next === minimum) return { seconds: (periods + ceilDivide(balance, minimum)) * BigInt(plan.interval), approximate: false }
    if (next >= balance) return { seconds: (periods + 1n) * BigInt(plan.interval), approximate: false }
    balance -= next
    periods++
  }

  // Analytical tail keeps rendering bounded. This tail ignores sub-shannon
  // rounding and is explicitly approximate; money arithmetic above stays BigInt.
  let remaining = Number(balance)
  const base = Number(reference)
  const start = Number(payment)
  const floor = Number(minimum)
  const rate = start / base
  let tail = 0
  if (remaining > base) {
    if (plan.savings.mode === 'capped') tail += (remaining - base) / start
    else tail += Math.log(remaining / base) / -Math.log1p(-rate)
    remaining = base
  }
  const floorBalance = plan.savings.curve === 'steep' ? base * Math.sqrt(floor / start) : floor / rate
  if (remaining > floorBalance) {
    tail += plan.savings.curve === 'steep'
      ? base * base / start * (1 / floorBalance - 1 / remaining)
      : Math.log(remaining / floorBalance) / -Math.log1p(-rate)
    remaining = floorBalance
  }
  tail += remaining / floor
  return { seconds: (periods + BigInt(Math.ceil(tail))) * BigInt(plan.interval), approximate: true }
}

export function formatLifetime(estimate: LifetimeEstimate): string {
  const { seconds } = estimate
  if (seconds === 0n) return 'depleted'
  const [unit, size] = seconds >= 31_536_000n ? ['year', 31_536_000n] as const
    : seconds >= 86400n ? ['day', 86400n] as const
    : seconds >= 3600n ? ['hour', 3600n] as const
    : seconds >= 60n ? ['minute', 60n] as const : ['second', 1n] as const
  const count = ceilDivide(seconds, size)
  return `${estimate.approximate || seconds % size !== 0n ? 'about ' : ''}${count.toLocaleString()} ${unit}${count === 1n ? '' : 's'}`
}
