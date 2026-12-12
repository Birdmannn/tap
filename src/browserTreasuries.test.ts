import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browserTreasuryPrefix, readBrowserTreasuries, saveBrowserTreasury } from './browserTreasuries'
import type { FundingPlan } from './treasury'
import { addressToScript } from '@nervosnetwork/ckb-sdk-utils'

function memory() {
  const data = new Map<string, string>()
  return { data, get length() { return data.size }, key: (index: number) => [...data.keys()][index] ?? null, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
}
const plan: FundingPlan = { name: 'A saved plan', initialDeposit: '100000000000', payment: '1000000000', interval: 17, startMode: 'cap', startAt: 0, destroyAt: null, savings: { mode: 'dynamic', curve: 'steep', minimum: '100000000' }, wait: { seconds: 2_592_000, rate: '100' } }

test('browser records retain the full plan with unique stable IDs and wallet/network scoping', () => {
  const storage = memory()
  const first = saveBrowserTreasury('owner-a', 'ckt', plan, storage)
  const second = saveBrowserTreasury('owner-a', 'ckt', { ...plan, name: 'Another' }, storage)
  assert.notEqual(first.id, second.id)
  assert.deepEqual(readBrowserTreasuries('owner-a', 'ckt', storage).find(record => record.id === first.id), first)
  assert.deepEqual(first.plan, plan)
  assert.deepEqual(readBrowserTreasuries('owner-b', 'ckt', storage), [])
  assert.deepEqual(readBrowserTreasuries('owner-a', 'ckb', storage), [])
  assert.deepEqual(Object.keys(first).sort(), ['createdAt', 'id', 'network', 'owner', 'plan', 'previewAddress', 'version'])
  assert.notEqual(first.previewAddress, second.previewAddress)
  assert(first.previewAddress.startsWith('ckt1'))
  assert.equal(addressToScript(first.previewAddress).args.length, 66)
  assert(!('address' in first) && !('balance' in first))
})

test('existing saved treasuries gain stable persisted preview addresses without losing their details', () => {
  const storage = memory()
  const record = saveBrowserTreasury('owner-a', 'ckt', plan, storage)
  const { previewAddress, ...old } = record
  const key = `${browserTreasuryPrefix('owner-a', 'ckt')}${record.id}`
  storage.setItem(key, JSON.stringify(old))
  assert.deepEqual(readBrowserTreasuries('owner-a', 'ckt', storage), [record])
  assert.equal(JSON.parse(storage.getItem(key)!).previewAddress, previewAddress)
  assert.deepEqual(readBrowserTreasuries('owner-a', 'ckt', storage)[0].plan, plan)
  const mainnet = saveBrowserTreasury('owner-a', 'ckb', plan, storage)
  assert(mainnet.previewAddress.startsWith('ckb1'))
  assert.doesNotThrow(() => addressToScript(mainnet.previewAddress))
})

test('blocked preview backfill keeps existing plans visible and preserves their address across retries', () => {
  const storage = memory()
  const record = saveBrowserTreasury('owner-a', 'ckt', plan, storage)
  const { previewAddress: _, ...old } = record
  const key = `${browserTreasuryPrefix('owner-a', 'ckt')}${record.id}`
  storage.setItem(key, JSON.stringify(old))
  const blocked = { ...storage, setItem: () => { throw new Error('Storage full') } }
  assert.deepEqual(readBrowserTreasuries('owner-a', 'ckt', blocked), [record])
  assert.deepEqual(JSON.parse(storage.getItem(key)!), old)
})

test('viewing stored plans does not reinterpret an elapsed start or lifetime as corruption', () => {
  const storage = memory()
  const record = saveBrowserTreasury('owner-a', 'ckt', plan, storage)
  const elapsed = { ...record, plan: { ...plan, startMode: 'time', startAt: 100, destroyAt: 200 } }
  storage.setItem(`${browserTreasuryPrefix('owner-a', 'ckt')}${record.id}`, JSON.stringify(elapsed))
  assert.deepEqual(readBrowserTreasuries('owner-a', 'ckt', storage)[0].plan, elapsed.plan)
})

test('malformed stored records block replacement without discarding existing browser data', () => {
  for (const change of [{ owner: 'other' }, { network: 'ckb' }, { id: 'fake' }, { version: 99 }, { createdAt: NaN }, { plan: { ...plan, payment: '0' } }]) {
    const storage = memory()
    const record = saveBrowserTreasury('owner-a', 'ckt', plan, storage)
    const key = `${browserTreasuryPrefix('owner-a', 'ckt')}${record.id}`
    storage.setItem(key, JSON.stringify({ ...record, ...change }))
    const before = [...storage.data]
    assert.throws(() => readBrowserTreasuries('owner-a', 'ckt', storage), /could not be read/)
    assert.throws(() => saveBrowserTreasury('owner-a', 'ckt', plan, storage))
    assert.deepEqual([...storage.data], before)
  }
})

test('storage failures and invalid creation plans never become successful saves', () => {
  const storage = memory()
  const blocked = { ...storage, setItem: () => { throw new Error('Storage blocked') } }
  assert.throws(() => saveBrowserTreasury('owner-a', 'ckt', plan, blocked), /Storage blocked/)
  assert.equal(storage.length, 0)
  const silent = { ...storage, setItem: () => {} }
  assert.throws(() => saveBrowserTreasury('owner-a', 'ckt', plan, silent), /could not keep/)
  assert.throws(() => saveBrowserTreasury('owner-a', 'ckt', { ...plan, startMode: 'time', startAt: 100 }, storage), /future start/)
  assert.throws(() => saveBrowserTreasury('owner-a', 'ckt', { ...plan, wait: { seconds: 0, rate: '100' } }, storage))
  assert.equal(storage.length, 0)
})

test('browser saves preserve wallet connections and signed transaction recovery data', () => {
  const storage = memory()
  storage.setItem('tap.joyid.connections.v1', 'wallet preference')
  storage.setItem('tap.treasury.pending.v1:ckt:owner-a:hash', 'signed recovery data')
  saveBrowserTreasury('owner-a', 'ckt', plan, storage)
  assert.equal(storage.getItem('tap.joyid.connections.v1'), 'wallet preference')
  assert.equal(storage.getItem('tap.treasury.pending.v1:ckt:owner-a:hash'), 'signed recovery data')
})
