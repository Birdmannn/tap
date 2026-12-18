import { useEffect, useState } from 'react'
import Header from './Header'
import { network, useJoyId } from './wallet'
import HomeGuide from './HomeGuide'
import TreasuryWorkspace from './TreasuryWorkspace'
import TreasuryDraftProvider from './TreasuryDraftProvider'
import { useTreasuryDraft } from './treasuryDraft'
import { isWalletPath, navigate, usePageScroll, usePathname } from './navigation'
import './App.css'

function App() {
  return <TreasuryDraftProvider><TapApp /></TreasuryDraftProvider>
}

function TapApp() {
  const draft = useTreasuryDraft()
  const connection = useJoyId()
  const pathname = usePathname()
  const [setupTarget, setSetupTarget] = useState<HTMLDivElement | null>(null)
  const { address, restoring } = connection
  const walletPath = isWalletPath(pathname)
  usePageScroll(pathname, !walletPath || Boolean(address))
  useEffect(() => {
    if (pathname !== '/' && !walletPath) navigate('/', true)
    else if (walletPath && !restoring && !address) navigate('/', true)
  }, [pathname, walletPath, restoring, address])
  const wallet = {
    ...connection,
    connectWallet: async () => {
      const connected = await connection.connectWallet()
      if (connected) navigate('/wallet')
      return connected
    },
  }
  const configOpen = walletPath && Boolean(address) && draft.configId !== null
  return <div className={`shell${walletPath ? ' shell-wallet' : ''}${(pathname === '/wallet/setup' || configOpen) && address && !draft.suspended ? ' shell-setup' : ''}${configOpen ? ' shell-config' : ''}`}>
    <Header wallet={wallet} pathname={pathname} setupRef={setSetupTarget} />
    <main>
      {walletPath ? (wallet.address ? <TreasuryWorkspace key={wallet.address} wallet={wallet} pathname={pathname} setupTarget={setupTarget} /> : <div className="wallet-body wallet-body-gated" aria-busy="true"><div className="wallet-frost" aria-hidden="true" /><div className="wallet-gate-control"><div className="wallet-gate-state wallet-gate-state-active" role="status" aria-label="Loading wallet"><img className="treasury-loading-logo" src="/brand/tap-black.png" alt="" /><span className="sr-only">loading wallet…</span></div></div></div>) : <>
        <div className="heading"><div><h1><img className="heading-logo" src="/brand/tap-black.png" alt="" />Your income, <span className="heading-italic">on your terms.</span></h1><p>Turn contract earnings into a salary you pay yourself.</p></div><span className="badge">CKB {network.toUpperCase()}</span></div>
        <HomeGuide wallet={wallet} />
      </>}
      <footer><span>Built for the space between contracts.</span><span className="footer-brand"><img src="/brand/tap-white.svg" alt="" />Tap · Treasury Allowance Protocol</span></footer>
    </main>
  </div>
}
export default App
