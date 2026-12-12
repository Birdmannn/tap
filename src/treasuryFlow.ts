import { validatePlan, WAIT_RATE_DENOMINATOR } from './treasury'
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

export interface WaitingFlowState extends FlowState {
  firstDepositAt: number | null
  fundedAt: number | null
  fallbackThrough: number | null
  lastEventAt: number
}

function waitingPolicy(plan: FundingPlan) {
  validatePlan(plan)
  if (!plan.wait) throw new Error('This treasury has no waiting policy.')
  return plan.wait
}

export function fallbackPaymentForBalance(plan: FundingPlan, balance: bigint): bigint {
  const policy = waitingPolicy(plan)
  if (balance < 0n || balance > MAX_AMOUNT) throw new Error('Invalid treasury balance.')
  if (balance === 0n) return 0n
  const fraction = balance * BigInt(policy.rate) / WAIT_RATE_DENOMINATOR
  // A positive balance must not become permanently unpayable through rounding.
  return fraction > 0n ? fraction : 1n
}

export function createWaitingFlow(plan: FundingPlan): WaitingFlowState {
  waitingPolicy(plan)
  return { balance: 0n, activatedAt: null, settledThrough: null, firstDepositAt: null, fundedAt: null, fallbackThrough: null, lastEventAt: 0 }
}

function observeWaitingFlow(plan: FundingPlan, state: WaitingFlowState, now: number): WaitingFlowState {
  waitingPolicy(plan)
  validTime(now)
  validTime(state.lastEventAt)
  if (now < state.lastEventAt) throw new Error('Process treasury events in chronological order.')
  if (state.balance < 0n || state.balance > MAX_AMOUNT) throw new Error('Invalid treasury balance.')
  for (const time of [state.firstDepositAt, state.fundedAt, state.activatedAt, state.settledThrough, state.fallbackThrough]) if (time !== null) validTime(time)
  if (state.balance > 0n && state.firstDepositAt === null) throw new Error('Record the first confirmed deposit before settling payments.')
  if (state.firstDepositAt !== null && state.firstDepositAt > now) throw new Error('The first deposit cannot be in the future.')
  if (state.fundedAt !== null && (state.firstDepositAt === null || state.fundedAt < state.firstDepositAt || state.fundedAt > now)) throw new Error('Invalid funding checkpoint.')
  if (state.activatedAt !== null && (state.fundedAt === null || state.activatedAt < Math.max(state.fundedAt, plan.startAt) || state.settledThrough === null || state.settledThrough < state.activatedAt)) throw new Error('Invalid salary activation checkpoint.')
  if (state.settledThrough !== null && (state.activatedAt === null || state.settledThrough > now)) throw new Error('Invalid payment checkpoint.')
  if (state.activatedAt !== null && state.settledThrough !== null && (state.settledThrough - state.activatedAt) % plan.interval !== 0) throw new Error('Invalid payment checkpoint.')
  if (state.fallbackThrough !== null && (state.firstDepositAt === null || state.fallbackThrough < Math.max(state.firstDepositAt + plan.wait!.seconds, plan.startAt) || state.fallbackThrough > now)) throw new Error('Invalid fallback checkpoint.')
  if (state.fallbackThrough !== null && (state.fallbackThrough - Math.max(state.firstDepositAt! + plan.wait!.seconds, plan.startAt)) % 60 !== 0) throw new Error('Invalid fallback checkpoint.')
  const fundedAt = state.fundedAt ?? (state.balance >= BigInt(plan.initialDeposit) ? now : null)
  if (state.activatedAt === null && fundedAt !== null && now >= plan.startAt) {
    const activatedAt = Math.max(fundedAt, plan.startAt)
    return { ...state, fundedAt, activatedAt, settledThrough: activatedAt, lastEventAt: Math.max(state.lastEventAt, activatedAt) }
  }
  return fundedAt === state.fundedAt ? state : { ...state, fundedAt }
}

function waitingClock(plan: FundingPlan, state: WaitingFlowState) {
  if (state.fundedAt !== null) {
    const anchor = Math.max(state.fundedAt, plan.startAt)
    return { mode: 'salary' as const, anchor, interval: plan.interval, through: state.settledThrough ?? anchor }
  }
  if (state.firstDepositAt === null) return null
  const anchor = Math.max(state.firstDepositAt + plan.wait!.seconds, plan.startAt)
  validTime(anchor)
  return { mode: 'fallback' as const, anchor, interval: 60, through: state.fallbackThrough ?? anchor }
}

function skipEmptyIntervals(plan: FundingPlan, state: WaitingFlowState, now: number): WaitingFlowState {
  if (state.balance !== 0n) return state
  const clock = waitingClock(plan, state)
  if (!clock || now < clock.anchor) return state
  const through = clock.anchor + Math.floor((now - clock.anchor) / clock.interval) * clock.interval
  return clock.mode === 'salary' && state.activatedAt !== null
    ? { ...state, settledThrough: through }
    : clock.mode === 'fallback' ? { ...state, fallbackThrough: through } : state
}

// The executor must first settle earlier due intervals. A deposit at exactly the
// same timestamp has priority over that minute's fallback, so reaching the cap
// switches modes without taking a second payment from the new balance.
export function depositWaitingFlow(plan: FundingPlan, state: WaitingFlowState, amount: bigint, at: number): WaitingFlowState {
  let current = observeWaitingFlow(plan, state, at)
  current = skipEmptyIntervals(plan, current, at)
  const clock = waitingClock(plan, current)
  if (clock && current.balance > 0n && clock.through + clock.interval < at) throw new Error('Settle earlier due payments before recording this deposit.')
  if (amount <= 0n || current.balance + amount > MAX_AMOUNT) throw new Error('Invalid deposit amount.')
  return observeWaitingFlow(plan, { ...current, balance: current.balance + amount, firstDepositAt: current.firstDepositAt ?? at, lastEventAt: at }, at)
}

// One due payment per transition. Persist the checkpoint with an idempotent
// transfer; this calculator does not send funds or run a background timer.
export function disburseWaitingFlow(plan: FundingPlan, state: WaitingFlowState, now: number): { state: WaitingFlowState; amount: bigint; mode: 'waiting' | 'fallback' | 'salary' } {
  const current = observeWaitingFlow(plan, state, now)
  const clock = waitingClock(plan, current)
  if (!clock || now < clock.through + clock.interval) return { state: current, amount: 0n, mode: 'waiting' }
  const due = clock.through + clock.interval
  validTime(due)
  if (current.balance === 0n) return { state: { ...skipEmptyIntervals(plan, current, now), lastEventAt: now }, amount: 0n, mode: clock.mode }
  if (clock.mode === 'salary') {
    const payment = disburseFlow(plan, current, due)
    return { state: { ...current, ...payment.state, lastEventAt: due }, amount: payment.amount, mode: 'salary' }
  }
  const amount = fallbackPaymentForBalance(plan, current.balance)
  return { state: { ...current, balance: current.balance - amount, fallbackThrough: due, lastEventAt: due }, amount, mode: 'fallback' }
}
