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
import WalletSend from './WalletSend'
import WalletReceive from './WalletReceive'
import TreasuryHistory from './TreasuryDepositHistoryPanel'
import {useWalletRuntime} from './useWalletRuntime'
import {useHeaderErrors} from './useHeaderErrors'
import {treasurySetupError} from './treasurySetupStatus'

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
  const needsNode=runtime.problem.toLowerCase().replace(/[.!?]+$/,'')==='connect your node to read its spendable balance'
  useHeaderErrors([
    needsNode?'':runtime.problem,runtime.activityError,runtime.setupError,
    treasury.storageError?'saved transaction status could not be read. check browser storage before submitting another transaction.':'',
    ...Object.values(runtime.setups).map(treasurySetupError),
  ],wallet.notify,`${wallet.address}:${runtime.source}`)
  const { registerSuspension, reset } = draft
  const scrollOffset = useRef(0)
  const configOrigin = useRef<{ id: string; y: number; view: 'settings' | 'receive' | 'send' | 'history' } | null>(null)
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
  const receivingWallet=configOpen&&draft.configId==='tap:wallet:receive'
  const openSend = () => {
    if (!treasury.accounts.length) return
    configOrigin.current = {id:'tap:send',y:window.scrollY,view:'send'}
    draft.openConfig('tap:send','send')
  }
  const openWalletReceive=()=>{configOrigin.current={id:'tap:wallet:receive',y:window.scrollY,view:'receive'};draft.openConfig('tap:wallet:receive','receive')}
  const configuredTreasury = treasury.accounts.find(account => account.id === draft.configId)
  const openConfig = (id: string, view: 'settings' | 'receive' | 'send' | 'history' = 'settings') => {
    if (!configOrigin.current) configOrigin.current = { id, y: window.scrollY, view }
    draft.openConfig(id, view)
  }
  useLayoutEffect(() => {
    if (!configOpen && configOrigin.current) {
      const origin = configOrigin.current
      configOrigin.current = null
      window.scrollTo({ top: origin.y, behavior: 'instant' })
      const selector = origin.view === 'history' ? '.treasury-history-button' : origin.view === 'receive' ? '.treasury-address-invoice' : '.wallet-treasury-metrics button[aria-controls="header-setup-slot"]'
      if(origin.view==='send'){document.querySelector<HTMLButtonElement>('.wallet-spendable-actions button[aria-label="send"]')?.focus({preventScroll:true});return}
      if(origin.id==='tap:wallet:receive'){document.querySelector<HTMLButtonElement>('.wallet-spendable-actions button[aria-label="receive"]')?.focus({preventScroll:true});return}
      document.querySelector<HTMLButtonElement>(`[data-treasury-id="${CSS.escape(origin.id)}"] ${selector}`)?.focus({ preventScroll: true })
    }
  }, [configOpen])
  useEffect(() => {
    if (configOpen && !sending && !receivingWallet && !treasury.loading && !configuredTreasury) draft.requestExit('/wallet')
  }, [configOpen, sending,receivingWallet, configuredTreasury, treasury.loading, draft])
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
    <WalletPage notify={wallet.notify} runtime={runtime} treasury={treasury} setupOpen={setupOpen} configId={draft.configId} onConfig={openConfig} onHistory={id=>openConfig(id,'history')} historyOpen={draft.configView==='history'} onReceive={id => openConfig(id, 'receive')} receiveOpen={draft.configView === 'receive'} onCreate={startTreasury} canCreate={canCreate} onSend={openSend} canSend={treasury.accounts.length>0&&(!runtime.personal||runtime.readAuthorized)} onWalletReceive={openWalletReceive}/>
    {configOpen && (configuredTreasury || sending||receivingWallet) && setupTarget && createPortal(<div className="treasury-setup-page" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); draft.requestExit('/wallet') }
    }}>{sending ? <WalletSend wallet={wallet} source={runtime.source} onClose={()=>draft.requestExit('/wallet')} /> :receivingWallet?<WalletReceive wallet={wallet} source={runtime.source} onClose={()=>draft.requestExit('/wallet')}/>: configuredTreasury && (draft.configView==='history'?<TreasuryHistory key={configuredTreasury.id} treasury={configuredTreasury} wallet={wallet} onClose={()=>draft.requestExit('/wallet')}/>:draft.configView === 'receive' ? <TreasuryReceive key={configuredTreasury.id} treasury={configuredTreasury} notify={wallet.notify} onClose={() => draft.requestExit('/wallet')} /> : <TreasuryConfiguration key={configuredTreasury.id} plan={configuredTreasury.plan}
      address={configuredTreasury.address} enforced={Boolean(configuredTreasury.reserve)} notify={wallet.notify}
      onClose={() => draft.requestExit('/wallet')} onReceive={() => openConfig(configuredTreasury.id, 'receive')} />)}</div>, setupTarget)}
    {setupRoute && !configOpen && setupTarget && createPortal(<div key={draft.revision} className="treasury-setup-page" onChangeCapture={draft.markDirty} onFocusCapture={event => {
      if (event.target instanceof HTMLElement && event.target.matches('input, select, textarea, [role="combobox"]')) lastField.current = event.target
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
