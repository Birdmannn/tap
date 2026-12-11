import { useEffect } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { Wallet } from './wallet'
import { feedbackDuration, feedbackMessage } from './feedback'

export default function WalletFeedback({ wallet }: { wallet: Wallet }) {
  const message = feedbackMessage(wallet)
  const { connecting, feedbackId, dismissFeedback } = wallet
  useEffect(() => {
    if (connecting || !message) return
    const timer = window.setTimeout(dismissFeedback, feedbackDuration(message))
    return () => window.clearTimeout(timer)
  }, [connecting, message, feedbackId, dismissFeedback])
  if (!message) return null
  const tone = wallet.error ? ' wallet-feedback-error' : wallet.notice ? ` wallet-feedback-${wallet.noticeTone}` : ''
  return <div className={`wallet-feedback app-toast${tone}`} role={wallet.error ? 'alert' : 'status'}>
    {wallet.connecting && <LoaderCircle className="wallet-spinner" size={18} aria-hidden="true" />}
    <span>{message}</span>
  </div>
}
