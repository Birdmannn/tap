import { useEffect } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { Wallet } from './wallet'
import { feedbackDuration, feedbackMessage } from './feedback'
import { useTreasuryDraft } from './treasuryDraft'

export default function WalletFeedback({ wallet }: { wallet: Wallet }) {
  const draft = useTreasuryDraft()
  const confirmation = draft.confirmation
  const message = confirmation ? 'quitting? you will lose all changes.' : feedbackMessage(wallet)
  const { connecting, feedbackId, dismissFeedback } = wallet
  useEffect(() => {
    if (confirmation || connecting || !message) return
    const timer = window.setTimeout(dismissFeedback, feedbackDuration(message))
    return () => window.clearTimeout(timer)
  }, [confirmation, connecting, message, feedbackId, dismissFeedback])
  if (!message) return null
  const tone = confirmation ? ' wallet-feedback-confirmation' : wallet.error ? ' wallet-feedback-error' : wallet.notice ? ` wallet-feedback-${wallet.noticeTone}` : ''
  return <div className={`wallet-feedback app-toast${tone}`} role={!confirmation && wallet.error ? 'alert' : 'status'}>
    {!confirmation && wallet.connecting && <LoaderCircle className="wallet-spinner" size={18} aria-hidden="true" />}
    <span>{message}</span>
    {confirmation && <div className="wallet-feedback-actions">
      <button type="button" onClick={draft.resume}>back to editing</button>
      <button type="button" onClick={draft.quit}>quit</button>
    </div>}
  </div>
}
