export type TreasuryRecipient = { mode: 'tap' } | { mode: 'node'; publicKey: string }

// Validate the compressed secp256k1 point, not just a hex-shaped string.
export function nodePublicKey(value: string): string {
  const key = value.trim().replace(/^0x/i, '').toLowerCase()
  if (!/^(02|03)[0-9a-f]{64}$/.test(key)) throw new Error('Enter a compressed Fiber node public key: 02 or 03 followed by 64 hex characters.')
  const p = (1n << 256n) - (1n << 32n) - 977n, x = BigInt(`0x${key.slice(2)}`)
  if (x >= p) throw new Error('This is not a valid Fiber node public key.')
  const rhs = (x * x % p * x + 7n) % p
  let power = (p + 1n) / 4n, base = rhs, y = 1n
  while (power) { if (power & 1n) y = y * base % p; base = base * base % p; power >>= 1n }
  if (y * y % p !== rhs) throw new Error('This is not a valid Fiber node public key.')
  return `0x${key}`
}

export function validateRecipient(value: TreasuryRecipient): TreasuryRecipient {
  if (!value || typeof value !== 'object') throw new Error('Choose a recipient option.')
  if (value.mode === 'tap' && !('publicKey' in value)) return { mode: 'tap' }
  if (value.mode === 'node' && typeof value.publicKey === 'string') return { mode: 'node', publicKey: nodePublicKey(value.publicKey) }
  throw new Error('Choose a recipient option and supply a valid node public key when required.')
}
