import type { Wallet } from './wallet'
import { navigate } from './navigation'
import type { AppPath } from './navigation'
import WalletPage from './WalletPage'
import { TreasuryContent } from './TreasuryPanel'
import { useTreasuries } from './useTreasuries'
import { useBrowserTreasuries } from './useBrowserTreasuries'
import type { TreasuryManager } from './treasuryManager'
import { treasuryStorageMode } from './treasuryStorageMode'
import { useTreasuryDraft } from './treasuryDraft'

interface WorkspaceProps {
  wallet: Wallet; pathname: string; setupTarget: HTMLDivElement | null; onNavigate: (path: AppPath) => void
}

export default function TreasuryWorkspace({ storageMode = treasuryStorageMode, onNavigate = navigate, ...props }: Omit<WorkspaceProps, 'onNavigate'> & {
  onNavigate?: (path: AppPath) => void; storageMode?: 'browser' | 'chain'
}) {
  const Workspace = storageMode === 'browser' ? BrowserWorkspace : ChainWorkspace
  return <Workspace key={`${storageMode}:${props.wallet.client.addressPrefix}:${props.wallet.address}`} {...props} onNavigate={onNavigate} />
}

function BrowserWorkspace(props: WorkspaceProps) {
  const draft = useTreasuryDraft()
  const treasury = useBrowserTreasuries(props.wallet, () => {
    draft.reset()
    if (props.pathname === '/wallet/setup') props.onNavigate('/wallet')
  })
  return <WorkspaceView {...props} treasury={{ ...treasury, storageMode: 'browser' }} />
}

function ChainWorkspace(props: WorkspaceProps) {
  const draft = useTreasuryDraft()
  const treasury = useTreasuries(props.wallet, () => {
    draft.reset()
    if (props.pathname === '/wallet/setup') props.onNavigate('/wallet')
  })
  return <WorkspaceView {...props} treasury={{ ...treasury, storageMode: 'chain' }} />
}

function WorkspaceView({ wallet, pathname, setupTarget, onNavigate, treasury }: WorkspaceProps & { treasury: TreasuryManager }) {
  const draft = useTreasuryDraft()
  const { registerSuspension, reset } = draft
  const scrollOffset = useRef(0)
  const lastField = useRef<HTMLElement | null>(null)
  const draftRevision = useRef(draft.revision)
  const currentTreasury = useRef(treasury)
  useLayoutEffect(() => { currentTreasury.current = treasury })
  useLayoutEffect(() => {
    registerSuspension(() => {
      scrollOffset.current = setupTarget?.scrollTop ?? 0
      currentTreasury.current.cancelSetup()
    })
    return () => { registerSuspension(null); reset() }
  }, [registerSuspension, reset, setupTarget])
  const creationPending = treasury.storageMode === 'chain' && treasury.pending.some(record => record.action === 'create')
  useEffect(() => {
    if (creationPending) reset()
  }, [creationPending, reset])
  const changePage = (path: AppPath) => {
    if (path !== '/wallet/setup' && pathname === '/wallet/setup') { draft.requestExit(path); return }
    if (path === '/wallet/setup' && draft.confirmation) { draft.resume(); return }
    treasury.cancelReview()
    onNavigate(path)
  }
  const setupRoute = pathname === '/wallet/setup'
  const setupOpen = setupRoute && !draft.suspended
  useLayoutEffect(() => {
    if (draftRevision.current !== draft.revision) {
      draftRevision.current = draft.revision
      scrollOffset.current = 0
      lastField.current = null
    }
    if (setupOpen && setupTarget) {
      setupTarget.scrollTo({ top: scrollOffset.current, behavior: 'instant' })
      const field = lastField.current?.isConnected ? lastField.current : setupTarget.querySelector<HTMLInputElement>('input')
      field?.focus({ preventScroll: true })
    }
  }, [setupOpen, setupTarget, draft.revision])
  return <>
    <WalletPage wallet={wallet} treasury={treasury} onNavigate={changePage} setupOpen={setupOpen} />
    {setupRoute && setupTarget && createPortal(<div key={draft.revision} className="treasury-setup-page" onChangeCapture={draft.markDirty} onFocusCapture={event => {
      if (event.target instanceof HTMLElement && event.target.matches('input, select, textarea')) lastField.current = event.target
    }} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        changePage('/wallet')
      }
    }}>
      <TreasuryContent wallet={wallet} treasury={treasury} mode="setup" onNavigate={changePage} />
    </div>, setupTarget)}
  </>
}
import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
