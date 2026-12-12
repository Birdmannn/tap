import { isFundingPlan, validateCreationPlan, validatePlan } from './treasury'
import type { FundingPlan } from './treasury'

export interface BrowserTreasury {
  version: 1
  id: string
  owner: string
  network: string
  createdAt: number
  plan: FundingPlan
}

type BrowserStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const MAX_TREASURIES = 500

export function browserTreasuryPrefix(owner: string, network: string) {
  return `tap.treasury.browser.v1:${network}:${encodeURIComponent(owner)}:`
}

export function readBrowserTreasuries(owner: string, network: string, storage: BrowserStorage = localStorage): BrowserTreasury[] {
  const prefix = browserTreasuryPrefix(owner, network)
  const records: BrowserTreasury[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (!key?.startsWith(prefix)) continue
    const raw = storage.getItem(key)
    if (!raw || raw.length > 16_384) throw new Error('A browser-saved treasury could not be read. Keep your browser data and retry.')
    try {
      const record = JSON.parse(raw) as BrowserTreasury
      if (record.version !== 1 || record.owner !== owner || record.network !== network || typeof record.id !== 'string' || !UUID.test(record.id) || key !== `${prefix}${record.id}` || !Number.isSafeInteger(record.createdAt) || record.createdAt < 0 || record.createdAt > 8_640_000_000_000_000 || !record.plan || !isFundingPlan(record.plan)) throw new Error('Invalid browser treasury')
      records.push({ version: 1, id: record.id, owner, network, createdAt: record.createdAt, plan: validatePlan(record.plan) })
      if (records.length > MAX_TREASURIES) throw new Error('Too many browser treasuries')
    } catch { throw new Error('A browser-saved treasury could not be read. Keep your browser data and retry.') }
  }
  return records.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}

export function saveBrowserTreasury(owner: string, network: string, plan: FundingPlan, storage: BrowserStorage = localStorage): BrowserTreasury {
  if (!owner || !['ckb', 'ckt'].includes(network)) throw new Error('Connect your wallet before saving a treasury.')
  const valid = validateCreationPlan(plan) as FundingPlan
  if (readBrowserTreasuries(owner, network, storage).length >= MAX_TREASURIES) throw new Error('This browser has reached its treasury limit.')
  const record: BrowserTreasury = { version: 1, id: crypto.randomUUID(), owner, network, createdAt: Date.now(), plan: valid }
  const key = `${browserTreasuryPrefix(owner, network)}${record.id}`
  if (storage.getItem(key) !== null) throw new Error('This treasury already exists. Retry saving your plan.')
  const raw = JSON.stringify(record)
  storage.setItem(key, raw)
  if (storage.getItem(key) !== raw) throw new Error('The browser could not keep your treasury. Allow browser storage and retry.')
  return record
}
