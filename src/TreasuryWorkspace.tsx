import type { Wallet } from './wallet'
import { navigate } from './navigation'
import type { AppPath } from './navigation'
import WalletPage from './WalletPage'
import { TreasuryContent } from './TreasuryPanel'
import { useTreasuries } from './useTreasuries'

export default function TreasuryWorkspace({ wallet, pathname, setupTarget, onNavigate = navigate }: {
  wallet: Wallet; pathname: string; setupTarget: HTMLDivElement | null; onNavigate?: (path: AppPath) => void
}) {
  const treasury = useTreasuries(wallet, () => {
    if (pathname === '/wallet/setup') onNavigate('/wallet')
  })
  const changePage = (path: AppPath) => {
    treasury.cancelReview()
    onNavigate(path)
  }
  const setupOpen = pathname === '/wallet/setup'
  useLayoutEffect(() => {
    if (setupOpen && setupTarget) {
      setupTarget.scrollTo({ top: 0, behavior: 'instant' })
      setupTarget.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true })
    }
  }, [setupOpen, setupTarget])
  return <>
    <WalletPage wallet={wallet} treasury={treasury} onNavigate={changePage} setupOpen={setupOpen} />
    {setupOpen && setupTarget && createPortal(<div className="treasury-setup-page" onKeyDown={event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        changePage('/wallet')
      }
    }}>
      <button type="button" className="treasury-back-link" onClick={() => changePage('/wallet')}>← wallet</button>
      <TreasuryContent wallet={wallet} treasury={treasury} mode="setup" onNavigate={changePage} />
    </div>, setupTarget)}
  </>
}
import { useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
