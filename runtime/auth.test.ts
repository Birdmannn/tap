import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import { ccc } from '@ckb-ccc/core'
import { paymentIntent, verifyOwnerIntent } from './auth.ts'

async function proof(message: string, origin = 'https://testnet.joyid.dev') {
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const publicKey = Buffer.from(await webcrypto.subtle.exportKey('raw', keys.publicKey)).subarray(1).toString('hex')
  const auth = Buffer.alloc(37); createHash('sha256').update('joyid.dev').digest().copy(auth); auth[32] = 5
  const data = Buffer.from(JSON.stringify({ type: 'webauthn.get', origin, challenge: Buffer.from(message).toString('base64url') }))
  const input = Buffer.concat([auth, createHash('sha256').update(data).digest()])
  const raw = Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, input))
  const integer = (part: Buffer) => { while (part.length > 1 && part[0] === 0) part = part.subarray(1); if (part[0] & 128) part = Buffer.concat([Buffer.from([0]), part]); return Buffer.concat([Buffer.from([2, part.length]), part]) }
  const body = Buffer.concat([integer(raw.subarray(0, 32)), integer(raw.subarray(32))]), der = Buffer.concat([Buffer.from([48, body.length]), body])
  const signature = { signType: ccc.SignerSignType.JoyId, identity: JSON.stringify({ publicKey, keyType: 'main_key' }), signature: JSON.stringify({ alg: -7, message: Buffer.concat([auth, data]).toString('base64url'), signature: der.toString('base64url') }) }
  const address = (await ccc.Address.fromKnownScript(new ccc.ClientPublicTestnet(), ccc.KnownScript.JoyId, `0x0000${'11'.repeat(20)}`)).toString()
  const registry = (async () => new Response(JSON.stringify({ credentials: [{ ckb_address: address, public_key: `0x${publicKey}` }] }))) as typeof fetch
  return { signature, address, registry }
}
test('a fresh intent requires both its exact signature and a verified JoyID key/address binding', async () => {
  const p = await proof('pay the reviewed invoice')
  assert.match(await verifyOwnerIntent('pay the reviewed invoice', p.signature, p.address, p.registry), /^0x[0-9a-f]{64}$/)
  await assert.rejects(verifyOwnerIntent('pay a different invoice', p.signature, p.address, p.registry), /exact intent/)
  await assert.rejects(verifyOwnerIntent('pay the reviewed invoice', p.signature, p.address, (async () => new Response('{"credentials":[]}')) as typeof fetch), /does not belong/)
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
