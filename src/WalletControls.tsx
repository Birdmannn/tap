import type { Wallet } from './wallet'
import { LoaderCircle, LogIn, LogOut } from 'lucide-react'
import { explorerURL, network } from './wallet'

export default function WalletControls({ wallet, compact = false }: { wallet: Wallet; compact?: boolean }) {
  async function copyAddress() {
    if (!wallet.address) return
    try { await navigator.clipboard.writeText(wallet.address); wallet.notify('Address copied.') }
    catch { wallet.notify('Copy failed. Select and copy your wallet address.', 'error') }
  }

  if (compact) {
    const label = wallet.address ? 'Disconnect' : wallet.restoring ? 'Checking JoyID…' : wallet.connecting ? 'Connecting to JoyID…' : 'Connect with JoyID'
    const Icon = wallet.connecting || wallet.restoring ? LoaderCircle : wallet.address ? LogOut : LogIn
    return <div className="guide-wallet">
      <button
        type="button"
        className="primary guide-wallet-icon"
        aria-label={label}
        title={label}
        disabled={wallet.connecting || wallet.restoring}
        aria-busy={wallet.connecting || wallet.restoring}
        onClick={() => { if (wallet.address) void wallet.disconnect(); else void wallet.connectWallet() }}
      ><Icon className={wallet.connecting || wallet.restoring ? 'wallet-spinner' : undefined} size={22} strokeWidth={2.5} aria-hidden="true" /></button>
    </div>
  }

  return <div className="guide-wallet">
    {wallet.address ? <>
      <div className="guide-connection-state"><span aria-hidden="true" />Connected with JoyID · CKB {network}</div>
      <label className="wallet-address-label">Your wallet address<span className="wallet-address" data-testid="wallet-address">{wallet.address}</span></label>
      <div className="wallet-actions">
        <button className="secondary" onClick={() => void copyAddress()}>Copy address</button>
        <a className="secondary" href={`${explorerURL}/address/${wallet.address}`} target="_blank" rel="noopener noreferrer">View on explorer ↗</a>
        <button className="secondary" onClick={() => void wallet.disconnect()}>Disconnect</button>
      </div>
    </> : <button className="primary" disabled={wallet.connecting || wallet.restoring} onClick={() => void wallet.connectWallet()}>{wallet.restoring ? 'Checking JoyID…' : wallet.connecting ? 'Connecting to JoyID…' : 'Connect with JoyID'}</button>}
  </div>
}
