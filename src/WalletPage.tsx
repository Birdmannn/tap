import type { Wallet } from './wallet'
import { network } from './wallet'
import WalletControls from './WalletControls'

export default function WalletPage({ wallet }: { wallet: Wallet }) {
  return <>
    <div className="heading">
      <div><h1>Your <span className="heading-italic">wallet.</span></h1><p>Your JoyID wallet, connected to Tap.</p></div>
      <span className="badge">CKB {network.toUpperCase()}</span>
    </div>
    <section className="wallet-page-card" aria-label="Connected wallet">
      <WalletControls wallet={wallet} />
    </section>
  </>
}
