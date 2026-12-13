import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FiberClient } from './fiber.ts'
import { PaymentLedger } from './ledger.ts'

const hash = `0x${'11'.repeat(32)}`, other = `0x${'22'.repeat(32)}`
function fiber(handler: (method: string) => object | never) {
  const calls: string[] = []
  const fetcher = (async (_url, request) => { const body = JSON.parse(request!.body as string); calls.push(body.method); const result = handler(body.method); return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }), { status: 200 }) }) as typeof fetch
  return { node: new FiberClient('http://127.0.0.1:8227', undefined, fetcher), calls }
}
test('release receipts are idempotent, scoped, and cannot be reinterpreted', () => {
  const ledger = new PaymentLedger(':memory:')
  try {
    const receipt = { id: 'tx:0', treasury: 'treasury', owner: 'alice', amount: 1000n }
    ledger.credit(receipt); ledger.credit(receipt)
    assert.equal(ledger.balance('treasury', 'alice'), 1000n)
    assert.equal(ledger.balance('treasury', 'bob'), 0n)
    assert.throws(() => ledger.credit({ ...receipt, amount: 2000n }))
    assert.throws(() => ledger.reserve('bob', 'treasury', hash, 'invoice', 1n, 0n))
  } finally { ledger.close() }
})
test('routing fees are reserved first, then actual fees replace the reservation', async () => {
  const ledger = new PaymentLedger(':memory:'), f = fiber(() => ({ payment_hash: hash, status: 'Success', fee: '0x2' }))
  try {
    ledger.credit({ id: 'tx:0', treasury: 't', owner: 'a', amount: 1000n })
    ledger.reserve('a', 't', hash, 'invoice', 100n, 10n)
    assert.equal(ledger.balance('t', 'a'), 890n)
    assert.equal((await ledger.dispatch(f.node, hash)).status, 'succeeded')
    assert.equal(ledger.balance('t', 'a'), 898n)
    await ledger.dispatch(f.node, hash)
    assert.deepEqual(f.calls, ['send_payment'])
  } finally { ledger.close() }
})
test('a lost send response survives restart and reconciles by hash without sending twice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tap-ledger-')), file = join(dir, 'ledger.sqlite')
  let ledger = new PaymentLedger(file)
  const f = fiber(method => { if (method === 'send_payment') throw new Error('Connection lost after node accepted'); return { payment_hash: hash, status: 'Success', fee: '0x0' } })
  try {
    ledger.credit({ id: 'tx:0', treasury: 't', owner: 'a', amount: 1000n })
    ledger.reserve('a', 't', hash, 'invoice', 100n, 10n)
    assert.equal((await ledger.dispatch(f.node, hash)).status, 'unknown')
    assert.throws(() => ledger.reserve('a', 't', other, 'next invoice', 1n, 0n), /Reconcile/)
    ledger.close(); ledger = new PaymentLedger(file)
    assert.equal((await ledger.dispatch(f.node, hash)).status, 'succeeded')
    assert.deepEqual(f.calls, ['send_payment', 'get_payment'])
    assert.equal(ledger.balance('t', 'a'), 900n)
  } finally { ledger.close(); rmSync(dir, { recursive: true, force: true }) }
})
test('two operator connections cannot reserve the same salary twice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tap-race-')), file = join(dir, 'ledger.sqlite'), a = new PaymentLedger(file), b = new PaymentLedger(file)
  try {
    a.credit({ id: 'tx:0', treasury: 't', owner: 'a', amount: 100n })
    a.reserve('a', 't', hash, 'one', 80n, 0n)
    assert.throws(() => b.reserve('a', 't', other, 'two', 80n, 0n), /Insufficient/)
    assert.throws(() => b.reserve('b', 't', hash, 'one', 80n, 0n), /different payment/)
  } finally { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }) }
})
test('only verified terminal failure returns reserved funds; invalid fees stay uncertain', async () => {
  const ledger = new PaymentLedger(':memory:')
  try {
    ledger.credit({ id: 'tx:0', treasury: 't', owner: 'a', amount: 100n })
    ledger.reserve('a', 't', hash, 'one', 80n, 2n)
    assert.equal((await ledger.dispatch(fiber(() => ({ payment_hash: hash, status: 'Failed', fee: '0x0' })).node, hash)).status, 'failed')
    assert.equal(ledger.balance('t', 'a'), 100n)
    ledger.reserve('a', 't', other, 'two', 80n, 2n)
    assert.equal((await ledger.dispatch(fiber(() => ({ payment_hash: other, status: 'Success', fee: '0x3' })).node, other)).status, 'unknown')
  } finally { ledger.close() }
})

const nodeKey = '0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
test('automatic salaries use the immutable receipt recipient, reserve fees, and cannot also be spent manually', async () => {
  const ledger = new PaymentLedger(':memory:'), f = fiber(() => ({ payment_hash: hash, status: 'Success', fee: '0x2' }))
  try {
    ledger.credit({ id: 'release:0', treasury: 't', owner: 'a', amount: 10000n, recipient: { mode: 'node', publicKey: nodeKey } })
    assert.throws(() => ledger.reserve('a','t',other,'invoice',100n,0n), /automatically/)
    assert.throws(() => ledger.reserveSalary('release:0', `0x03${nodeKey.slice(4)}`), /recipient/)
    ledger.reserveSalary('release:0', nodeKey)
    assert.equal(ledger.balance('t','a'),0n)
    assert.equal((await ledger.dispatchSalary(f.node,'release:0')).status,'succeeded')
    assert.equal(ledger.balance('t','a'),8n)
    ledger.reserveSalary('release:0',nodeKey)
    await ledger.dispatchSalary(f.node,'release:0')
    assert.deepEqual(f.calls,['send_payment'])
  } finally { ledger.close() }
})
test('a lost keysend reply is recovered by its durable reference without creating another payment', async () => {
  const dir = mkdtempSync(join(tmpdir(),'tap-keysend-')), file = join(dir,'ledger.sqlite')
  let ledger = new PaymentLedger(file)
  const reference = 'release:0', encoded = `0x${Buffer.from(reference).toString('hex')}`
  const f = fiber(method => {
    if (method === 'send_payment') throw new Error('Reply lost')
    return { payments: [{ payment_hash: hash, status: 'Success', fee: '0x0', custom_records: { '0x7461': encoded } }] }
  })
  try {
    ledger.credit({ id: reference, treasury: 't', owner: 'a', amount: 10000n, recipient: { mode: 'node', publicKey: nodeKey } })
    ledger.reserveSalary(reference,nodeKey)
    assert.equal((await ledger.dispatchSalary(f.node,reference)).status,'unknown')
    ledger.close(); ledger = new PaymentLedger(file)
    assert.equal((await ledger.dispatchSalary(f.node,reference)).status,'succeeded')
    assert.deepEqual(f.calls,['send_payment','list_payments'])
  } finally { ledger.close(); rmSync(dir,{recursive:true,force:true}) }
})
test('missing keysend recovery evidence keeps funds reserved and never retries the send', async () => {
  const ledger = new PaymentLedger(':memory:'), f = fiber(method => { if (method === 'send_payment') throw new Error('Lost'); return { payments: [] } })
  try {
    ledger.credit({ id: 'r', treasury: 't', owner: 'a', amount: 10000n, recipient: { mode: 'node', publicKey: nodeKey } })
    ledger.reserveSalary('r',nodeKey)
    await ledger.dispatchSalary(f.node,'r'); await ledger.dispatchSalary(f.node,'r')
    assert.equal(ledger.balance('t','a'),0n)
    assert.deepEqual(f.calls,['send_payment','list_payments'])
  } finally { ledger.close() }
})
