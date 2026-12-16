import { test } from 'node:test'
import assert from 'node:assert/strict'
import {joyidProof as proof} from './fixtures/joyid.ts'
import { ccc } from '@ckb-ccc/core'
import { normalizeJoyIdPublicKey, paymentIntent, verifyOwnerIntent } from './auth.ts'
import { PaymentLedger } from './ledger.ts'
import { SalaryPayments } from './service.ts'
import { FiberClient } from './fiber.ts'
import type { SalaryAdvances } from './advanceService.ts'

test('a fresh intent requires both its exact signature and a verified JoyID key/address binding', async () => {
  const p = await proof('pay the reviewed invoice')
  assert.match(await verifyOwnerIntent('pay the reviewed invoice', p.signature, p.address, p.registry), /^0x[0-9a-f]{64}$/)
  await assert.rejects(verifyOwnerIntent('pay a different invoice', p.signature, p.address, p.registry), /exact intent/)
  await assert.rejects(verifyOwnerIntent('pay the reviewed invoice', p.signature, p.address, (async () => new Response('{"credentials":[]}')) as typeof fetch), /does not belong/)
})
test('JoyID SEC1 registry keys and CCC coordinate keys bind the same verified passkey', async () => {
  const p = await proof('read my node balance'), publicKey = JSON.parse(p.signature.identity).publicKey as string
  for (const key of [publicKey, `0x${publicKey}`, `04${publicKey}`, `0x04${publicKey.toUpperCase()}`]) {
    assert.equal(normalizeJoyIdPublicKey(key), publicKey)
    const registry = (async () => new Response(JSON.stringify({ credentials: [{ ckb_address: p.address, public_key: key, alg: -7, is_valid: true }] }))) as typeof fetch
    await verifyOwnerIntent('read my node balance', p.signature, p.address, registry)
    const signature = { ...p.signature, identity: JSON.stringify({ ...JSON.parse(p.signature.identity), publicKey: key }) }
    await verifyOwnerIntent('read my node balance', signature, p.address, p.registry)
  }
  // Adding one byte can accidentally form a valid SEC1 encoding when the
  // random coordinates begin with 04. Two extra bytes are always invalid.
  for (const key of [null, '', `05${publicKey}`, `02${publicKey.slice(0, 64)}`, `${publicKey}0000`, 'gg'.repeat(64)]) assert.equal(normalizeJoyIdPublicKey(key), undefined)
})
test('normalizing a JoyID key never accepts a different wallet, key, algorithm or revoked credential', async () => {
  const p = await proof('read my node balance'), publicKey = JSON.parse(p.signature.identity).publicKey as string
  const credential = { ckb_address: p.address, public_key: `04${publicKey}`, alg: -7, is_valid: true }
  for (const change of [{ ckb_address: `${p.address}other` }, { public_key: `04${'00'.repeat(64)}` }, { public_key: `05${publicKey}` }, { alg: -257 }, { is_valid: false }]) {
    const registry = (async () => new Response(JSON.stringify({ credentials: [{ ...credential, ...change }] }))) as typeof fetch
    await assert.rejects(verifyOwnerIntent('read my node balance', p.signature, p.address, registry), /does not belong/)
  }
})
test('arbitrary signature JSON cannot override the server challenge; other origins are rejected', async () => {
  const p = await proof('old signed message')
  const attack = { ...p.signature, signature: JSON.stringify({ ...JSON.parse(p.signature.signature), challenge: 'old signed message' }) }
  await assert.rejects(verifyOwnerIntent('new server intent', attack, p.address, p.registry), /exact intent/)
  const wrongOrigin = await proof('intent', 'https://example.invalid')
  await assert.rejects(verifyOwnerIntent('intent', wrongOrigin.signature, wrongOrigin.address, wrongOrigin.registry), /origin/)
})
test('every payment intent binds a distinct nonce, owner, amount, fee, network and origin', () => {
  const a = paymentIntent('https://tap.example', 'owner', 'treasury', 'hash', 100n, 5n), b = paymentIntent('https://tap.example', 'owner', 'treasury', 'hash', 100n, 5n)
  const payload = JSON.parse(a.message)
  assert.notEqual(a.message, b.message); assert.equal(payload.nonce, a.nonce)
  assert.equal(payload.amount, '100'); assert.equal(payload.maxFee, '5'); assert.equal(payload.network, 'testnet')
})
test('a signed partial payment spends an advance once and an expired accepted intent only checks that same payment',async()=>{
 const ledger=new PaymentLedger(':memory:'),client=new ccc.ClientPublicTestnet(),address=(await ccc.Address.fromKnownScript(client,ccc.KnownScript.JoyId,`0x0000${'11'.repeat(20)}`)).toString(),owner=(await ccc.Address.fromString(address,client)).script.hash(),hash=`0x${'22'.repeat(32)}`
 const calls:string[]=[]
 const fiber=new FiberClient('http://127.0.0.1:8227',undefined,(async(_url,request)=>{
  const body=JSON.parse(request!.body as string);calls.push(body.method)
  return new Response(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{payment_hash:hash,status:'Success',fee:'0x0'}}))
 }) as typeof fetch)
 fiber.outboundCKB=async()=>500000000n
 const advances={client,balance:async()=>{ledger.observe({treasury:'t',owner,entitled:500000000n,released:0n,recipient:{mode:'tap'},anchor:'a',blockHash:hash,chainTime:160n});return{spendable:ledger.balance('t',owner)}}} as unknown as SalaryAdvances
 const intent=paymentIntent('https://tap.example',address,'t',hash,400000000n,0n),p=await proof(intent.message)
 const service=new SalaryPayments(ledger,fiber,'https://tap.example',advances)
 ledger.db.prepare('INSERT INTO intents(nonce,message,invoice,expires) VALUES(?,?,?,?)').run(intent.nonce,intent.message,'invoice',intent.expiresAt)
 try{
  assert.equal((await service.pay(intent.nonce,p.signature,p.registry)).status,'succeeded')
  assert.equal(ledger.balance('t',owner),100000000n)
  ledger.db.prepare('UPDATE intents SET expires=0 WHERE nonce=?').run(intent.nonce)
  assert.equal((await service.pay(intent.nonce,p.signature,p.registry)).status,'succeeded')
  assert.deepEqual(calls,['send_payment'])
  const wrong=await proof('another message')
  await assert.rejects(service.pay(intent.nonce,wrong.signature,wrong.registry),/exact intent/)
 }finally{ledger.close()}
})
