import type { ccc } from '@ckb-ccc/core'
import type { TreasuryAccount } from './treasury'

export interface TreasuryDiscovery {
  accounts?: TreasuryAccount[]
  attempted: boolean
  checkedAt: number
  problem: string
  request?: Promise<TreasuryAccount[]>
}

// Memory only: never treat persisted addresses as current chain results.
// A signer belongs to one client/network; owners remain isolated within it.
const sessions = new WeakMap<ccc.Signer, Map<string, TreasuryDiscovery>>()
export const treasuryDiscoveryInterval = 30_000

export function treasuryDiscovery(signer: ccc.Signer | undefined, owner: string | null): TreasuryDiscovery {
  if (!signer || !owner) return { attempted: false, checkedAt: 0, problem: '' }
  let owners = sessions.get(signer)
  if (!owners) { owners = new Map(); sessions.set(signer, owners) }
  let entry = owners.get(owner)
  if (!entry) { entry = { attempted: false, checkedAt: 0, problem: '' }; owners.set(owner, entry) }
  return entry
}

export function forgetTreasuryDiscovery(signer: ccc.Signer) {
  sessions.delete(signer)
}
