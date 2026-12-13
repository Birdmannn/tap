import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nodePublicKey, validateRecipient } from './treasuryRecipient'
import { decodePlan, encodePlan, parseAmount, validatePlan } from './treasury'
import { saveBrowserTreasury, readBrowserTreasuries } from './browserTreasuries'
import { initialReserve, encodeReserve, decodeReserve } from './enforcedTreasury'
import type { FundingPlan } from './treasury'

const publicKey = '0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const plan: FundingPlan = { name: 'Node salary', initialDeposit: String(parseAmount('1000')), payment: String(parseAmount('100')), interval: 60, startMode: 'cap', startAt: 0, savings: null, wait: { seconds: 2592000, rate: '100' }, destroyAt: null, recipient: { mode: 'node', publicKey } }
const owner = `0x${'11'.repeat(32)}` as const, beneficiary = `0x${'22'.repeat(32)}` as const
test('recipient keys are actual compressed curve points, normalized without accepting addresses or private keys', () => {
  assert.equal(nodePublicKey(`  ${publicKey.slice(2).toUpperCase()}  `), publicKey)
  for (const value of ['ckt1wallet', owner, `0x04${'11'.repeat(64)}`, `0x02${'ff'.repeat(32)}`, `0x02${'00'.repeat(32)}`]) assert.throws(() => nodePublicKey(value))
  assert.throws(() => validateRecipient({ mode: 'tap', publicKey } as never))
  assert.throws(() => validatePlan({ ...plan, recipient: { mode: 'node', publicKey: owner } }))
  const state = initialReserve({ ...plan, recipient: { mode: 'node', publicKey: publicKey.slice(2).toUpperCase() } },owner,beneficiary,parseAmount('1000'))
  assert.deepEqual(decodeReserve(encodeReserve(state)).plan.recipient,plan.recipient)
})
test('recipient choices survive browser storage, plan encoding, and canonical enforced encoding', () => {
  const data = new Map<string,string>(), storage = { get length() { return data.size }, key: (i: number) => [...data.keys()][i] ?? null, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string,v: string) => { data.set(k,v) } }
  for (const recipient of [plan.recipient!, { mode: 'tap' } as const]) {
    const chosen = { ...plan, recipient }, record = saveBrowserTreasury('owner', 'ckt', chosen, storage)
    assert.deepEqual(readBrowserTreasuries('owner','ckt',storage).find(r => r.id === record.id)?.plan.recipient, recipient)
    assert.deepEqual(decodePlan(encodePlan(chosen,owner),owner)?.recipient, recipient)
    const state = initialReserve(chosen,owner,beneficiary,parseAmount('1000'))
    assert.deepEqual(decodeReserve(encodeReserve(state)).plan.recipient,recipient)
  }
  const legacy = { ...plan }; delete legacy.recipient
  assert.equal(decodePlan(encodePlan(legacy,owner),owner)?.recipient,undefined)
})
