import { createHash, randomBytes } from 'node:crypto'
import { ccc } from '@ckb-ccc/core'

// JoyID's registry uses SEC1's 04-prefixed P-256 key; CCC's identity uses
// the 64-byte x/y coordinates. Only those two encodings are accepted.
export function normalizeJoyIdPublicKey(value:unknown):string|undefined {
  if(typeof value!=='string')return
  let key=value.replace(/^0x/i,'').toLowerCase()
  if(key.length===130&&key.startsWith('04'))key=key.slice(2)
  return /^[0-9a-f]{128}$/.test(key)?key:undefined
}

// No address-only login: both the signature and the key/address binding are checked.
// Session keys are excluded because their SDK verifier does not bind a challenge.
export async function verifyOwnerIntent(message: string, signature: ccc.Signature, address: string, fetcher: typeof fetch = fetch): Promise<ccc.Hex> {
  if (signature.signType !== ccc.SignerSignType.JoyId || signature.signature.length > 16_000 || signature.identity.length > 8000) throw new Error('A native JoyID passkey signature is required.')
  const identity = JSON.parse(signature.identity) as { publicKey: string; keyType: string }
  const publicKey=normalizeJoyIdPublicKey(identity.publicKey)
  const proof = JSON.parse(signature.signature) as { alg: number; message: string; signature: string }
  if (!address.startsWith('ckt1') || !['main_key', 'sub_key'].includes(identity.keyType) || !publicKey || proof.alg !== -7 || typeof proof.message !== 'string' || typeof proof.signature !== 'string') throw new Error('This version requires a P-256 testnet JoyID passkey.')
  const decoded = Buffer.from(proof.message, 'base64url')
  const clientData = JSON.parse(decoded.subarray(37).toString('utf8')) as { origin: string; type: string }
  if (clientData.origin !== 'https://testnet.joyid.dev' || clientData.type !== 'webauthn.get') throw new Error('Unexpected JoyID signing origin.')
  if ((decoded[32] & 5) !== 5 || !['joyid.dev', 'testnet.joyid.dev'].some(rp => createHash('sha256').update(rp).digest().equals(decoded.subarray(0, 32)))) throw new Error('JoyID passkey user verification is required.')
  const client = new ccc.ClientPublicTestnet()
  const owner = await ccc.Address.fromString(address, client), joy = await client.getKnownScript(ccc.KnownScript.JoyId)
  if (owner.script.codeHash !== joy.codeHash || owner.script.hashType !== joy.hashType) throw new Error('A testnet JoyID owner is required.')
  // Fixed upstream URL; no caller-controlled credential directory or redirects.
  const response = await fetcher(`https://api.testnet.joyid.dev/api/v1/credentials/${encodeURIComponent(address)}`, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error('Cannot verify JoyID credential ownership.')
  const body = await response.json() as { credentials?: { public_key: string; ckb_address: string; alg?:number; is_valid?:boolean }[] }
  const bound = body.credentials?.some(key => key.ckb_address === address && key.is_valid!==false && (key.alg===undefined||key.alg===-7) && normalizeJoyIdPublicKey(key.public_key)===publicKey)
  if (!bound) throw new Error('Signing key does not belong to this JoyID wallet.')
  // Reconstruct allowed fields. The SDK spreads signature JSON after challenge;
  // forwarding arbitrary properties could replace the server's challenge.
  const clean = { signType: ccc.SignerSignType.JoyId, identity: JSON.stringify({ publicKey, keyType: identity.keyType }), signature: JSON.stringify({ alg: proof.alg, message: proof.message, signature: proof.signature }) }
  if (!await ccc.Signer.verifyMessage(message, clean)) throw new Error('JoyID did not authorize this exact intent.')
  return owner.script.hash()
}

export function paymentIntent(origin: string, owner: string, treasury: string, paymentHash: string, amount: bigint, maxFee: bigint) {
  if (new URL(origin).origin !== origin) throw new Error('Use an exact Tap origin.')
  const expiresAt = Date.now() + 5 * 60_000, nonce = randomBytes(32).toString('hex')
  return { nonce, expiresAt, message: JSON.stringify({ protocol: 'tap.payment.intent.v1', network: 'testnet', origin, owner, treasury, paymentHash, amount: String(amount), maxFee: String(maxFee), nonce, expiresAt }) }
}
