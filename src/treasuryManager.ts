import type { useTreasuries } from './useTreasuries'
import type { useBrowserTreasuries } from './useBrowserTreasuries'

export type TreasuryManager =
  | (ReturnType<typeof useTreasuries> & { storageMode: 'chain' })
  | (ReturnType<typeof useBrowserTreasuries> & { storageMode: 'browser' })
