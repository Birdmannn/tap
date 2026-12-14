import {createHash,webcrypto} from 'node:crypto'
import {ccc} from '@ckb-ccc/core'

export async function joyidProof(message: string, origin = 'https://testnet.joyid.dev') {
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
  const registry = (async () => new Response(JSON.stringify({ credentials: [{ ckb_address: address, public_key: `04${publicKey}`, alg: -7, is_valid: true }] }))) as typeof fetch
  return { signature, address, registry }
}
