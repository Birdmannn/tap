import { LoaderCircle } from 'lucide-react'
import type { Wallet } from './wallet'
import { feedbackMessage } from './feedback'

export default function WalletFeedback({ wallet }: { wallet: Wallet }) {
  const message = feedbackMessage(wallet)
  if (!message) return null
  const tone = !wallet.connecting && !wallet.error && wallet.notice ? ` wallet-feedback-${wallet.noticeTone}` : ''
  return <div className={`wallet-feedback${tone}`} role={wallet.error ? 'alert' : 'status'}>
    {wallet.connecting && <LoaderCircle className="wallet-spinner" size={18} aria-hidden="true" />}
    <span>{message}</span>
  </div>
}
