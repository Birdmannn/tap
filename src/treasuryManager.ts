import type { useTreasuries } from './useTreasuries'

export type TreasuryManager = ReturnType<typeof useTreasuries> & { storageMode: 'chain' }
