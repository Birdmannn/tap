import type { Wallet } from './wallet'
import { navigate } from './navigation'
import type { AppPath } from './navigation'
import WalletPage from './WalletPage'
import { TreasuryContent } from './TreasuryPanel'
import { useTreasuries } from './useTreasuries'
import type { TreasuryManager } from './treasuryManager'
import { useTreasuryDraft } from './treasuryDraft'
import TreasuryConfiguration from './TreasuryConfiguration'
import TreasuryReceive from './TreasuryReceive'
import TreasurySend from './TreasurySend'
import {useWalletRuntime} from './useWalletRuntime'

interface WorkspaceProps {
  wallet: Wallet; pathname: string; setupTarget: HTMLDivElement | null; onNavigate: (path: AppPath) => void
}

export default function TreasuryWorkspace({ onNavigate = navigate, ...props }: Omit<WorkspaceProps, 'onNavigate'> & {
  onNavigate?: (path: AppPath) => void
}) {
  return <ChainWorkspace key={`${props.wallet.client.addressPrefix}:${props.wallet.address}`} {...props} onNavigate={onNavigate} />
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
  const runtime=useWalletRuntime(wallet,treasury.accounts)
  const { registerSuspension, reset } = draft
  const scrollOffset = useRef(0)
  const configOrigin = useRef<{ id: string; y: number; view: 'settings' | 'receive' | 'send' } | null>(null)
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
  const creationPending = treasury.pending.some(record => record.action === 'create')
  const canCreate = !treasury.loading && !treasury.busy && !treasury.storageError && !treasury.recovering && !creationPending
  const startTreasury = () => {
    if (!canCreate) return
    if (draft.confirmation) draft.resume()
    else { treasury.cancelSetup(); draft.reset() }
    onNavigate('/wallet/setup')
  }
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
  const sending = configOpen && draft.configView === 'send'
  const spendableAccounts = treasury.accounts.filter(account=>account.reserve && account.reserve.plan.recipient?.mode!=='node')
  const openSend = () => {
    if (!spendableAccounts.length) return
    configOrigin.current = {id:'tap:send',y:window.scrollY,view:'send'}
    draft.openConfig('tap:send','send')
  }
  const configuredTreasury = treasury.accounts.find(account => account.id === draft.configId)
  const openConfig = (id: string, view: 'settings' | 'receive' | 'send' = 'settings') => {
    if (!configOrigin.current) configOrigin.current = { id, y: window.scrollY, view }
    draft.openConfig(id, view)
  }
  useLayoutEffect(() => {
    if (!configOpen && configOrigin.current) {
      const origin = configOrigin.current
      configOrigin.current = null
      window.scrollTo({ top: origin.y, behavior: 'instant' })
      const selector = origin.view === 'receive' ? '.treasury-address-invoice' : '.wallet-treasury-metrics button[aria-controls="header-setup-slot"]'
      if(origin.view==='send'){document.querySelector<HTMLButtonElement>('.wallet-spendable-actions button[aria-label="send"]')?.focus({preventScroll:true});return}
      document.querySelector<HTMLButtonElement>(`[data-treasury-id="${CSS.escape(origin.id)}"] ${selector}`)?.focus({ preventScroll: true })
    }
  }, [configOpen])
  useEffect(() => {
    if (configOpen && !sending && !treasury.loading && !configuredTreasury) draft.requestExit('/wallet')
  }, [configOpen, sending, configuredTreasury, treasury.loading, draft])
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
    <WalletPage runtime={runtime} treasury={treasury} setupOpen={setupOpen} configId={draft.configId} onConfig={openConfig} onReceive={id => openConfig(id, 'receive')} receiveOpen={draft.configView === 'receive'} onCreate={startTreasury} canCreate={canCreate} onSend={openSend} canSend={runtime.source==='tap'&&spendableAccounts.some(account=>runtime.setups[account.state.cellOutput.type!.hash()]?.ready)} />
    {configOpen && (configuredTreasury || sending) && setupTarget && createPortal(<div className="treasury-setup-page" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); draft.requestExit('/wallet') }
    }}>{sending ? <TreasurySend wallet={wallet} accounts={spendableAccounts} onClose={()=>draft.requestExit('/wallet')} /> : configuredTreasury && (draft.configView === 'receive' ? <TreasuryReceive key={configuredTreasury.id} treasury={configuredTreasury} notify={wallet.notify} onClose={() => draft.requestExit('/wallet')} /> : <TreasuryConfiguration key={configuredTreasury.id} plan={configuredTreasury.plan}
      address={configuredTreasury.address} enforced={Boolean(configuredTreasury.reserve)}
      onClose={() => draft.requestExit('/wallet')} onReceive={() => openConfig(configuredTreasury.id, 'receive')} />)}</div>, setupTarget)}
    {setupRoute && !configOpen && setupTarget && createPortal(<div key={draft.revision} className="treasury-setup-page" onChangeCapture={draft.markDirty} onFocusCapture={event => {
      if (event.target instanceof HTMLElement && event.target.matches('input, select, textarea')) lastField.current = event.target
    }} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        changePage('/wallet')
      }
    }}>
      <TreasuryContent runtime={runtime} wallet={wallet} treasury={treasury} mode="setup" onNavigate={changePage} />
    </div>, setupTarget)}
  </>
}
import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
