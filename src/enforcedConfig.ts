import type { ReserveDeployment } from './enforcedTreasury'

export function enforcedConfig(): { deployment: ReserveDeployment; beneficiary: string } | undefined {
  const env = import.meta.env ?? {}
  const codeHash = env.VITE_TAP_RESERVE_CODE_HASH?.trim(), txHash = env.VITE_TAP_RESERVE_TX_HASH?.trim(), index = env.VITE_TAP_RESERVE_OUTPUT_INDEX?.trim(), beneficiary = env.VITE_TAP_FIBER_FUNDING_ADDRESS?.trim()
  if (![codeHash, txHash, index, beneficiary].some(Boolean)) return
  if (!/^0x[0-9a-f]{64}$/i.test(codeHash ?? '') || !/^0x[0-9a-f]{64}$/i.test(txHash ?? '') || !/^(0|[1-9]\d*)$/.test(index ?? '') || Number(index) > 0xffff_ffff || !beneficiary?.startsWith('ckt1')) throw new Error('Configure the complete verified testnet reserve deployment and Fiber funding address.')
  return { deployment: { network: 'testnet', codeHash: codeHash!, outPoint: { txHash: txHash!, index: Number(index) } }, beneficiary }
}
