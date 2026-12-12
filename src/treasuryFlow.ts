import { validatePlan } from './treasury'
import type { FundingPlan } from './treasury'

// Policy calculations only. A durable payment service and enforced spending
// rules must apply these transitions before automatic transfers can go live.
const MAX_AMOUNT = (1n << 64n) - 1n

export function paymentForBalance(plan: FundingPlan, balance: bigint): bigint {
  validatePlan(plan)
  if (balance < 0n || balance > MAX_AMOUNT) throw new Error('Invalid treasury balance.')
  if (balance === 0n) return 0n
  let amount = BigInt(plan.payment)
  if (plan.savings) {
    const reference = BigInt(plan.initialDeposit)
    // Above the reference, dynamic growth stays proportional for either curve.
    amount = plan.savings.curve === 'steep' && balance < reference
      ? amount * balance * balance / (reference * reference)
      : amount * balance / reference
    if (amount < BigInt(plan.savings.minimum)) amount = BigInt(plan.savings.minimum)
    if (plan.savings.mode === 'capped' && amount > BigInt(plan.payment)) amount = BigInt(plan.payment)
  }
  // A final remainder may be below the chosen minimum. Never spend future funds.
  return amount > balance ? balance : amount
}

export interface FlowState {
  balance: bigint
  activatedAt: number | null
  settledThrough: number | null
}

function validTime(time: number) {
  if (!Number.isSafeInteger(time) || time < 0) throw new Error('Invalid payment time.')
}

// Call after an observed deposit or at the scheduled start. Activation is a
// one-time latch: dropping below the initial minimum later does not pause it.
export function activateFlow(plan: FundingPlan, state: FlowState, now: number): FlowState {
  validatePlan(plan)
  validTime(now)
  if (state.balance < 0n || state.balance > MAX_AMOUNT) throw new Error('Invalid treasury balance.')
  if (state.activatedAt !== null || state.balance < BigInt(plan.initialDeposit) || now < plan.startAt) return state
  return { ...state, activatedAt: now, settledThrough: now }
}

// Exactly one due interval per transition; persist the returned state atomically
// with the payment. Repeated calls at the same settled interval cannot pay twice.
export function disburseFlow(plan: FundingPlan, state: FlowState, now: number): { state: FlowState; amount: bigint } {
  validatePlan(plan)
  validTime(now)
  if (state.activatedAt === null) return { state, amount: 0n }
  validTime(state.activatedAt)
  if (state.settledThrough === null || state.settledThrough < state.activatedAt) throw new Error('Invalid payment checkpoint.')
  validTime(state.settledThrough)
  const due = state.settledThrough + plan.interval
  if (!Number.isSafeInteger(due) || now < due) return { state, amount: 0n }
  const amount = paymentForBalance(plan, state.balance)
  return { state: { ...state, balance: state.balance - amount, settledThrough: due }, amount }
}
