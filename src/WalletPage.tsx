import type { Wallet } from './wallet'
import { network } from './wallet'
import WalletControls from './WalletControls'
import { TreasuryContent } from './TreasuryPanel'
import type { TreasuryManager } from './treasuryManager'
import type { AppPath } from './navigation'

export default function WalletPage({ wallet, treasury, onNavigate, setupOpen = false }: { wallet: Wallet; treasury: TreasuryManager; onNavigate: (path: AppPath) => void; setupOpen?: boolean }) {
  const pending = treasury.storageMode === 'chain' && treasury.pending.length > 0
  const gated = (treasury.storageMode === 'browser' || network === 'testnet') && !treasury.accounts.length && !pending
  const gateState = treasury.loading ? 'loading' : treasury.loadError ? 'retry' : 'commence'
  return <>
    <div className={`wallet-body${gated ? ' wallet-body-gated' : ''}`} aria-busy={gated && treasury.loading} inert={setupOpen} aria-hidden={setupOpen}>
      <div className="wallet-content" inert={gated} aria-hidden={gated}>
        <section className="wallet-page-card" aria-label="Connected wallet"><WalletControls wallet={wallet} /></section>
        <TreasuryContent wallet={wallet} treasury={treasury} mode="wallet" onNavigate={onNavigate} />
      </div>
      {gated && <>
        <div className="wallet-frost" aria-hidden="true" />
        {!setupOpen && <div className="wallet-gate-control">
          <div className={`wallet-gate-state${gateState === 'loading' ? ' wallet-gate-state-active' : ''}`} aria-hidden={gateState !== 'loading'} inert={gateState !== 'loading'}>
            <div role="status" aria-label="Loading treasuries"><img className="treasury-loading-logo" src="/brand/tap-black.png" alt="" /><span className="sr-only">Loading treasuries…</span></div>
          </div>
          <div className={`wallet-gate-state${gateState === 'retry' ? ' wallet-gate-state-active' : ''}`} aria-hidden={gateState !== 'retry'} inert={gateState !== 'retry'}>
            <button className="primary" onClick={() => void treasury.refresh()}>retry</button>
          </div>
          {gateState === 'commence' && <div className="wallet-gate-state wallet-gate-state-active">
            <button className="primary wallet-commence" disabled={treasury.busy || treasury.storageError || treasury.recovering} onClick={() => onNavigate('/wallet/setup')}>commence</button>
          </div>}
        </div>}
      </>}
    </div>
  </>
}
