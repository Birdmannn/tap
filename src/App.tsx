import { useEffect } from 'react'
import Header from './Header'
import { network, useJoyId } from './wallet'
import HomeGuide from './HomeGuide'
import WalletPage from './WalletPage'
import { navigate, usePageScroll, usePathname } from './navigation'
import './App.css'

function App() {
  const connection = useJoyId()
  const pathname = usePathname()
  const { address, restoring } = connection
  usePageScroll(pathname, pathname !== '/wallet' || Boolean(address))
  useEffect(() => {
    if (pathname !== '/' && pathname !== '/wallet') navigate('/', true)
    else if (pathname === '/wallet' && !restoring && !address) navigate('/', true)
  }, [pathname, restoring, address])
  const wallet = {
    ...connection,
    connectWallet: async () => {
      const connected = await connection.connectWallet()
      if (connected) navigate('/wallet')
      return connected
    },
  }
  return <div className="shell">
    <Header wallet={wallet} pathname={pathname} />
    <main>
      {pathname === '/wallet' ? (wallet.address ? <WalletPage wallet={wallet} /> : <p className="wallet-loading">Checking JoyID…</p>) : <>
        <div className="heading"><div><h1><img className="heading-logo" src="/brand/tap-black.png" alt="" />Your income, <span className="heading-italic">on your terms.</span></h1><p>Turn contract earnings into a salary you pay yourself.</p></div><span className="badge">CKB {network.toUpperCase()}</span></div>
        <HomeGuide wallet={wallet} />
      </>}
      <footer><span>Built for the space between contracts.</span><span className="footer-brand"><img src="/brand/tap-white.svg" alt="" />Tap · Treasury Allowance Protocol</span></footer>
    </main>
  </div>
}
export default App
