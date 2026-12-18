import { useCallback, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { navigate } from './navigation'
import type { AppPath } from './navigation'
import { TreasuryDraftContext } from './treasuryDraft'

export default function TreasuryDraftProvider({ children, onNavigate = navigate }: { children: ReactNode; onNavigate?: (path: AppPath) => void }) {
  const [dirty, setDirty] = useState(false)
  const [suspended, setSuspended] = useState(false)
  const [revision, setRevision] = useState(0)
  const [configId, setConfigId] = useState<string | null>(null)
  const [configView, setConfigView] = useState<'settings' | 'receive' | 'send' | 'history'>('settings')
  const destination = useRef<AppPath>('/wallet')
  const suspend = useRef<(() => void) | null>(null)
  const reset = useCallback(() => { setDirty(false); setSuspended(false); setConfigId(null); setRevision(value => value + 1) }, [])
  const registerSuspension = useCallback((callback: (() => void) | null) => { suspend.current = callback }, [])

  return <TreasuryDraftContext.Provider value={{
    dirty, suspended, confirmation: suspended && dirty, revision, reset, registerSuspension,
    configId, configView, openConfig: (id, view = 'settings') => { setConfigView(view); setConfigId(id) },
    markDirty: () => setDirty(true),
    requestExit: (path = '/wallet') => {
      if (configId !== null) { suspend.current?.(); setConfigId(null); onNavigate(path); return }
      suspend.current?.()
      if (dirty) {
        destination.current = path
        setSuspended(true)
      } else onNavigate(path)
    },
    resume: () => setSuspended(false),
    quit: () => { suspend.current?.(); reset(); onNavigate(destination.current) },
  }}>{children}</TreasuryDraftContext.Provider>
}
