import { createContext, useContext } from 'react'
import type { AppPath } from './navigation'

export interface TreasuryDraftGuard {
  configId: string | null
  configView: 'settings' | 'receive' | 'send' | 'history'
  openConfig: (id: string, view?: 'settings' | 'receive' | 'send' | 'history') => void
  dirty: boolean
  suspended: boolean
  confirmation: boolean
  revision: number
  markDirty: () => void
  requestExit: (path?: AppPath) => void
  resume: () => void
  quit: () => void
  reset: () => void
  registerSuspension: (callback: (() => void) | null) => void
}

export const TreasuryDraftContext = createContext<TreasuryDraftGuard | null>(null)

export function useTreasuryDraft() {
  const guard = useContext(TreasuryDraftContext)
  if (!guard) throw new Error('Treasury draft provider is missing.')
  return guard
}
