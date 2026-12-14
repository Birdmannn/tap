import { ccc } from '@ckb-ccc/core'
import { addressToScript } from '@nervosnetwork/ckb-sdk-utils'
import { decodePlan, TYPE_ID_CODE_HASH } from './treasury'
import { assertInitialReserveOutput } from './enforcedTreasury'
import { enforcedConfig } from './enforcedConfig'
import type { EnforcedConfig } from './enforcedConfig'

export interface PendingTreasury {
  hash: string
  owner: string
  id: string
  action: 'create' | 'return'
  transaction: string
  reviewedFee?:string
}

export function pendingStoragePrefix(owner: string, client: ccc.Client) { return `tap.treasury.pending.v1:${client.addressPrefix}:${owner}:` }

export function readPending(owner: string, client: ccc.Client, config: EnforcedConfig | undefined = enforcedConfig()): PendingTreasury[] {
  try {
    const prefix = pendingStoragePrefix(owner, client)
    const records: PendingTreasury[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(prefix)) continue
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const record = JSON.parse(raw) as PendingTreasury
      if (key !== `${prefix}${record.hash}`) throw new Error('Pending record key mismatch')
      records.push(record)
    }
    if (records.length > 100) throw new Error('Too many pending records')
    for (const record of records) {
      if (record.owner !== owner || !['create', 'return'].includes(record.action) || typeof record.transaction !== 'string' || record.transaction.length > 300_000) throw new Error('Invalid pending record')
      if(record.reviewedFee!==undefined&&(typeof record.reviewedFee!=='string'||!/^(0|[1-9]\d*)$/.test(record.reviewedFee)||BigInt(record.reviewedFee)>100_000_000n))throw new Error('Invalid reviewed fee')
      const tx = ccc.Transaction.from(JSON.parse(record.transaction))
      const state = tx.outputs[0]
      if (!state || !tx.inputs.length || tx.hash() !== record.hash) throw new Error('Pending transaction mismatch')
      if (state.type?.codeHash === TYPE_ID_CODE_HASH) {
        if (state.type.hashType !== 'type' || state.type.args !== record.id || ccc.Address.fromScript(state.lock, client).toString() !== owner || !decodePlan(tx.outputsData[0], state.lock.hash())) throw new Error('Pending transaction mismatch')
      } else {
        if (!config || record.action !== 'create') throw new Error('Pending enforced treasury has no matching deployment.')
        assertInitialReserveOutput(state, tx.outputsData[0], ccc.Script.from(addressToScript(owner)), record.id as ccc.Hex, ccc.Script.from(addressToScript(config.beneficiary)), config.deployment)
      }
      if (record.action === 'create' && ccc.hashTypeId(tx.inputs[0], 0) !== record.id) throw new Error('Pending identity mismatch')
      if (!tx.getWitnessArgs(0)?.lock || tx.getWitnessArgs(0)?.lock === '0x') throw new Error('Pending signature missing')
    }
    return records
  } catch { throw new Error('The saved transaction history cannot be read. Check your CKB activity before creating another treasury.') }
}

export function writePending(owner: string, client: ccc.Client, records: PendingTreasury[]) {
  // Failure must stop broadcasting: otherwise a lost RPC response is unrecoverable.
  // A separate key per hash avoids overwriting another tab's pending transaction.
  for (const record of records) localStorage.setItem(`${pendingStoragePrefix(owner, client)}${record.hash}`, JSON.stringify(record))
}

export function removePending(owner: string, client: ccc.Client, hashes: string[]) {
  for (const hash of hashes) localStorage.removeItem(`${pendingStoragePrefix(owner, client)}${hash}`)
}
