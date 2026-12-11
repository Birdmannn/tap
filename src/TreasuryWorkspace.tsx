import type { Wallet } from './wallet'
import { navigate } from './navigation'
import type { AppPath } from './navigation'
import WalletPage from './WalletPage'
import { TreasuryContent } from './TreasuryPanel'
import { useTreasuries } from './useTreasuries'

export default function TreasuryWorkspace({ wallet, pathname, onNavigate = navigate }: {
  wallet: Wallet; pathname: string; onNavigate?: (path: AppPath) => void
}) {
  const treasury = useTreasuries(wallet, () => {
    if (pathname === '/wallet/setup') onNavigate('/wallet')
  })
  const changePage = (path: AppPath) => {
    treasury.cancelReview()
    onNavigate(path)
  }
  if (pathname === '/wallet/setup') return <div className="treasury-setup-page">
    <button type="button" className="treasury-back-link" onClick={() => changePage('/wallet')}>← wallet</button>
    <TreasuryContent wallet={wallet} treasury={treasury} mode="setup" onNavigate={changePage} />
  </div>
  return <WalletPage wallet={wallet} treasury={treasury} onNavigate={changePage} />
}
