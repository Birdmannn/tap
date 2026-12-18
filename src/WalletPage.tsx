import type { TreasuryManager } from './treasuryManager'
import WalletTreasury, { SpendableBalance } from './WalletTreasury'
import { network } from './wallet'
import type {WalletRuntime} from './useWalletRuntime'
import {treasurySetupError} from './treasurySetupStatus'
import type {Wallet} from './wallet'

export default function WalletPage({ runtime, treasury, notify, setupOpen = false, configId, onConfig, onReceive, receiveOpen = false, onHistory, historyOpen = false, onCreate, canCreate, onSend, canSend,onWalletReceive }: { runtime?:WalletRuntime; treasury: TreasuryManager; notify:Wallet['notify']; setupOpen?: boolean; configId: string | null; onConfig: (id: string) => void; onReceive?: (id: string) => void; receiveOpen?: boolean; onHistory?:(id:string)=>void;historyOpen?:boolean; onCreate: () => void; canCreate: boolean; onSend:()=>void; canSend:boolean;onWalletReceive?:()=>void }) {
  const addresses = treasury.accounts.map(account => ({ id: account.id, plan: account.plan, address: account.address, preview: false, activity:runtime?.activities[account.state.cellOutput.type!.hash()] }))
  const empty = network === 'testnet' && addresses.length === 0 && treasury.pending.length === 0
  const loading = treasury.loading || Boolean(runtime?.loading)
  const gated = empty || loading
  const gateState = loading ? 'loading' : treasury.loadError ? 'retry' : 'commence'

  return <div className={`wallet-body wallet-address-body${gated ? ' wallet-body-gated' : ''}`} aria-busy={loading || treasury.recovering} inert={setupOpen} aria-hidden={setupOpen}>
    <div className="wallet-content" inert={gated} aria-hidden={gated}>
    <SpendableBalance runtime={runtime} onCreate={onCreate} canCreate={canCreate} onSend={onSend} canSend={canSend} onReceive={onWalletReceive}/>
    <ul className="wallet-address-list" aria-label="Treasury addresses">
      {addresses.map(account => {
        const stored=treasury.accounts.find(a=>a.id===account.id)!
        const state=runtime?.setups[stored.state.cellOutput.type!.hash()]
        if(runtime&&stored.reserve&&!state?.ready)return <li key={account.id} className="wallet-treasury-pending" aria-label={`Treasury ${account.plan.name}`}>
          <h2 className="wallet-treasury-name">{account.plan.name}</h2>
          <p role="status">setting up · {treasurySetupError(state)?'waiting to reconnect':state?.message||'confirming treasury and preparing your recipient'}</p>
        </li>
        return <WalletTreasury key={account.id} notify={notify} treasury={account} configOpen={!receiveOpen && !historyOpen && configId === account.id} onConfig={onConfig} onHistory={onHistory} historyOpen={historyOpen && configId===account.id} onReceive={onReceive} receiveOpen={receiveOpen && configId === account.id} />
      })}
    </ul>
    </div>
    {gated && <>
      <div className="wallet-frost" aria-hidden="true" />
      {!setupOpen && <div className="wallet-gate-control">
        <div className={`wallet-gate-state${gateState === 'loading' ? ' wallet-gate-state-active' : ''}`} aria-hidden={gateState !== 'loading'} inert={gateState !== 'loading'}>
          <div role="status" aria-label="Loading treasuries"><img className="treasury-loading-logo" src="/brand/tap-black.png" alt="" /><span className="sr-only">Loading treasuries…</span></div>
        </div>
        <div className={`wallet-gate-state${gateState === 'retry' ? ' wallet-gate-state-active' : ''}`} aria-hidden={gateState !== 'retry'} inert={gateState !== 'retry'}>
          <button className="primary" onClick={() => void treasury.refreshAll()}>retry</button>
        </div>
        {gateState === 'commence' && <div className="wallet-gate-state wallet-gate-state-active">
          <button className="primary wallet-commence" disabled={!canCreate} onClick={onCreate}>commence</button>
        </div>}
      </div>}
    </>}
  </div>
}
