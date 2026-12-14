import type { ReserveDeployment } from './enforcedTreasury'

export interface EnforcedConfig { deployment: ReserveDeployment; beneficiary: string }

export function enforcedConfig(env: Record<string, string | undefined> = import.meta.env ?? {}): EnforcedConfig | undefined {
  const codeHash = env.VITE_TAP_RESERVE_CODE_HASH?.trim(), txHash = env.VITE_TAP_RESERVE_TX_HASH?.trim(), index = env.VITE_TAP_RESERVE_OUTPUT_INDEX?.trim(), beneficiary = env.VITE_TAP_FIBER_FUNDING_ADDRESS?.trim()
  if (![codeHash, txHash, index, beneficiary].some(Boolean)) return
  if (!/^0x[0-9a-f]{64}$/i.test(codeHash ?? '') || !/^0x[0-9a-f]{64}$/i.test(txHash ?? '') || !/^(0|[1-9]\d*)$/.test(index ?? '') || Number(index) > 0xffff_ffff || !beneficiary?.startsWith('ckt1')) throw new Error('Configure the complete verified testnet reserve deployment and Fiber funding address.')
  return { deployment: { network: 'testnet', codeHash: codeHash as `0x${string}`, outPoint: { txHash: txHash as `0x${string}`, index: Number(index) } }, beneficiary }
}

export function requiredEnforcedConfig(): EnforcedConfig {
  const config = enforcedConfig()
  if (!config) throw new Error('Treasury creation requires the verified salary contract and Tap Fiber funding address.')
  return config
}
