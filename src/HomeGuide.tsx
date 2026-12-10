import type { ReactNode } from 'react'
import type { Wallet } from './wallet'
import { explorerURL, network } from './wallet'
import { useState } from 'react'

type GuideItem = { title: string; description: string; content?: ReactNode }

function GuideSection({ id, title, introduction, items }: { id: string; title: string; introduction: string; items: GuideItem[] }) {
  return <section className="guide-section" aria-labelledby={`${id}-title`}>
    <div className="guide-section-heading">
      <h2 id={`${id}-title`}>{title}</h2>
      <p>{introduction}</p>
    </div>
    <ol className="guide-list">
      {items.map((item, index) => <li className="guide-row" key={item.title}>
        <span className="guide-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
        <span className="guide-connector" aria-hidden="true" />
        <article className="guide-card" tabIndex={0} aria-labelledby={`${id}-step-${index}`}>
          <h3 id={`${id}-step-${index}`}>{item.title}</h3>
          <p>{item.description}</p>
          {item.content}
        </article>
      </li>)}
    </ol>
  </section>
}

export default function HomeGuide({ wallet }: { wallet: Wallet }) {
  const [copyStatus, setCopyStatus] = useState('')
  async function copyAddress() {
    if (!wallet.address) return
    try { await navigator.clipboard.writeText(wallet.address); setCopyStatus('Address copied.') }
    catch { setCopyStatus('Copy failed. Select and copy the address below.') }
  }
  const walletControls = <div className="guide-wallet">
    {wallet.address ? <>
      <div className="guide-connection-state"><span aria-hidden="true" />Connected with JoyID · CKB {network}</div>
      <label className="wallet-address-label">Your wallet address<span className="wallet-address" data-testid="wallet-address">{wallet.address}</span></label>
      <div className="wallet-actions">
        <button className="secondary" onClick={() => void copyAddress()}>Copy address</button>
        <a className="secondary" href={`${explorerURL}/address/${wallet.address}`} target="_blank" rel="noopener noreferrer">View on explorer ↗</a>
        <button className="secondary" onClick={() => { wallet.disconnect(); setCopyStatus('') }}>Disconnect</button>
      </div>
      {copyStatus && <p role="status" className="hint">{copyStatus}</p>}
    </> : <button className="primary" disabled={wallet.connecting} onClick={() => void wallet.connectWallet()}>{wallet.connecting ? 'Connecting to JoyID…' : 'Connect with JoyID'}</button>}
    {wallet.error && <p role="alert" className="error">{wallet.error}</p>}
    {wallet.connecting && <p role="status" className="hint">Finish connecting in the JoyID window.</p>}
  </div>

  return <div className="home-guide">
    <div className="guide-identity" aria-label="Tap — Treasury Allowance Protocol">
      <span className="guide-wordmark">tap</span>
      <span className="guide-protocol-name">Treasury Allowance Protocol</span>
    </div>
    <GuideSection id="what" title="what?" introduction="One big payment. A little money to live on, regularly." items={[
      { title: 'A place for your work payments.', description: 'Give your client your own Tap payment address. They send your earnings there, ready for your salary.' },
      { title: 'A salary you pay yourself.', description: 'Choose how much money you receive and how often. Get paid in small amounts, even when your work pays in one big lump.' },
      { title: 'Keep tomorrow’s money for tomorrow.', description: 'Your future salary stays set aside. You spend only the money your plan has released, so one payday can last longer.' },
      { title: 'Pay someone from Tap.', description: 'Pay another person or a shop through Fiber, the payment network Tap uses. Spend the salary you have received without moving it to another wallet first.' },
      { title: 'See how long your money will last.', description: 'See what is left, what you have received, and when you will be paid next. Know how many more paydays your money can cover.' },
      { title: 'Ask for extra when life changes.', description: 'A later feature will let you request an advance on your salary or a raise. Clear rules will decide what your remaining money can support. An advance uses money you have set aside. You pay it back, with interest, from later salary.' },
    ]} />
    <GuideSection id="how" title="how?" introduction="This is the journey, from your first payment to your everyday spending." items={[
      { title: 'Connect your wallet.', description: 'A wallet is where you hold and approve payments with your digital money. Use JoyID to connect yours to Tap. Connecting does not move any money.', content: walletControls },
      { title: 'Choose your payday.', description: 'Set how much you want to pay yourself and how often it arrives. Check the plan before you agree to set your money aside.' },
      { title: 'Share your Tap address.', description: 'Your plan gets its own payment address. Copy it and send it to your client, just as you would share payment details. This is separate from your personal wallet address.' },
      { title: 'Let your client pay you.', description: 'Your client sends the agreed payment to that address. Tap waits until it is confirmed, then shows the money received and how long your plan can last.' },
      { title: 'Receive your salary.', description: 'Once your payment setup is ready, Tap sends each allowance to your spending balance on your schedule. Money waiting for a future payday stays in your reserve.' },
      { title: 'Spend it, and keep an eye on your plan.', description: 'Send available money to someone using Fiber. Check your payments and your next payday whenever you like. See which payments have arrived and which are still waiting.' },
    ]} />
    <div className="guide-closing"><span>A steadier rhythm.</span><p>Your future salary stays separate from the money you can spend today.</p></div>
  </div>
}
