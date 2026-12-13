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
import TreasuryConfiguration from './TreasuryConfiguration'
import TreasuryReceive from './TreasuryReceive'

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
  const configOrigin = useRef<{ id: string; y: number; view: 'settings' | 'receive' } | null>(null)
  const lastField = useRef<HTMLElement | null>(null)
  const draftRevision = useRef(draft.revision)
  const currentTreasury = useRef(treasury)
  useLayoutEffect(() => { currentTreasury.current = treasury })
  useLayoutEffect(() => {
    registerSuspension(() => {
      if (configOrigin.current) {
        // Restore before navigation captures the outgoing route's offset.
        window.scrollTo({ top: configOrigin.current.y, behavior: 'instant' })
        return
      }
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
  const configOpen = draft.configId !== null
  const configuredTreasury = treasury.accounts.find(account => account.id === draft.configId)
  const openConfig = (id: string, view: 'settings' | 'receive' = 'settings') => {
    if (!configOrigin.current) configOrigin.current = { id, y: window.scrollY, view }
    draft.openConfig(id, view)
  }
  useLayoutEffect(() => {
    if (!configOpen && configOrigin.current) {
      const origin = configOrigin.current
      configOrigin.current = null
      window.scrollTo({ top: origin.y, behavior: 'instant' })
      const selector = origin.view === 'receive' ? '.treasury-address-invoice' : '.wallet-treasury-metrics button[aria-controls="header-setup-slot"]'
      document.querySelector<HTMLButtonElement>(`[data-treasury-id="${CSS.escape(origin.id)}"] ${selector}`)?.focus({ preventScroll: true })
    }
  }, [configOpen])
  useEffect(() => {
    if (configOpen && !treasury.loading && !configuredTreasury) draft.requestExit('/wallet')
  }, [configOpen, configuredTreasury, treasury.loading, draft])
  const setupOpen = (setupRoute || configOpen) && !draft.suspended
  useLayoutEffect(() => {
    if (draftRevision.current !== draft.revision) {
      draftRevision.current = draft.revision
      scrollOffset.current = 0
      lastField.current = null
    }
    if (setupOpen && !configOpen && setupTarget) {
      setupTarget.scrollTo({ top: scrollOffset.current, behavior: 'instant' })
      const field = lastField.current?.isConnected ? lastField.current : setupTarget.querySelector<HTMLInputElement>('input')
      field?.focus({ preventScroll: true })
    }
  }, [setupOpen, configOpen, setupTarget, draft.revision])
  return <>
    <WalletPage treasury={treasury} setupOpen={setupOpen} configId={draft.configId} onConfig={openConfig} onReceive={id => openConfig(id, 'receive')} receiveOpen={draft.configView === 'receive'} />
    {configOpen && configuredTreasury && setupTarget && createPortal(<div className="treasury-setup-page" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); draft.requestExit('/wallet') }
    }}>{draft.configView === 'receive' ? <TreasuryReceive key={configuredTreasury.id} treasury={configuredTreasury} preview={treasury.storageMode === 'browser'} notify={wallet.notify} onClose={() => draft.requestExit('/wallet')} /> : <TreasuryConfiguration key={configuredTreasury.id} plan={configuredTreasury.plan}
      address={'previewAddress' in configuredTreasury ? configuredTreasury.previewAddress : configuredTreasury.address}
      preview={treasury.storageMode === 'browser'} onClose={() => draft.requestExit('/wallet')} onReceive={() => openConfig(configuredTreasury.id, 'receive')} />}</div>, setupTarget)}
    {setupRoute && !configOpen && setupTarget && createPortal(<div key={draft.revision} className="treasury-setup-page" onChangeCapture={draft.markDirty} onFocusCapture={event => {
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
