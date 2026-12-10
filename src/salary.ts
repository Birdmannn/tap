export const DAY = 86_400
export const UNIT = 100_000_000
export const frequencies = { second: 1, minute: 60, hour: 3600, day: DAY, week: DAY * 7, month: DAY * 30 } as const
export type Frequency = keyof typeof frequencies
export interface Plan { name: string; reserve: number; daily: number; frequency: Frequency; startedAt: number }
export interface Receipt { id: number; at: number; amount: number; intervals: number }
export interface Treasury { plan: Plan; elapsed: number; paid: number; receipts: Receipt[] }

export function units(value: string): number {
  if (!/^\d+(\.\d{1,8})?$/.test(value)) throw new Error('Enter a positive amount with up to 8 decimal places.')
  const [whole, fraction = ''] = value.split('.')
  const amount = Number(BigInt(whole) * BigInt(UNIT) + BigInt(fraction.padEnd(8, '0')))
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Amount is outside the supported range.')
  return amount
}

export function createTreasury(plan: Plan): Treasury {
  if (![plan.reserve, plan.daily].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Amounts must be positive integer units.')
  if (plan.daily > plan.reserve) throw new Error('Your reserve must cover at least one day of salary.')
  if (!Object.hasOwn(frequencies, plan.frequency)) throw new Error('Choose a valid frequency.')
  if (!Number.isSafeInteger(duration(plan))) throw new Error('Choose a larger daily salary for this reserve.')
  return { plan, elapsed: 0, paid: 0, receipts: [] }
}

export function duration(plan: Plan): number {
  return Number((BigInt(plan.reserve) * BigInt(DAY) + BigInt(plan.daily) - 1n) / BigInt(plan.daily))
}

// Pure local simulation. This is not an authorization or payment implementation.
export function advance(state: Treasury, seconds: number): Treasury {
  if (!Number.isSafeInteger(seconds) || seconds < 0) throw new Error('Invalid elapsed time.')
  const end = duration(state.plan)
  const elapsed = Math.min(end, state.elapsed + seconds)
  const interval = frequencies[state.plan.frequency]
  const settledThrough = elapsed === end ? end : Math.floor(elapsed / interval) * interval
  const earned = Number(BigInt(state.plan.daily) * BigInt(settledThrough) / BigInt(DAY))
  const paid = Math.min(state.plan.reserve, earned)
  const amount = paid - state.paid
  if (amount <= 0) return { ...state, elapsed }
  const receipt = { id: state.receipts.length + 1, at: elapsed, amount,
    intervals: Math.max(1, Math.floor(elapsed / interval) - Math.floor(state.elapsed / interval)) }
  return { ...state, elapsed, paid, receipts: [...state.receipts, receipt] }
}
