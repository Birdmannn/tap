import { useEffect, useRef } from 'react'
import { LoaderCircle } from 'lucide-react'
import type { Wallet } from './wallet'
import { feedbackDuration, feedbackMessage } from './feedback'
import { useTreasuryDraft } from './treasuryDraft'

export default function WalletFeedback({ wallet, paused = false }: { wallet: Wallet; paused?: boolean }) {
  const draft = useTreasuryDraft()
  const confirmation = draft.confirmation
  const message = confirmation ? 'quitting? you will lose all changes.' : feedbackMessage(wallet)
  const { connecting, feedbackId, dismissFeedback } = wallet
  const deadline = useRef(0)
  useEffect(() => {
    deadline.current = Date.now() + feedbackDuration(message)
  }, [message, feedbackId])
  useEffect(() => {
    if (confirmation || connecting || !message || paused) return
    const remaining = deadline.current - Date.now()
    const timer = window.setTimeout(dismissFeedback, remaining > 0 ? remaining : 500)
    return () => window.clearTimeout(timer)
  }, [confirmation, connecting, message, feedbackId, dismissFeedback, paused])
  const tone = confirmation ? ' wallet-feedback-confirmation' : wallet.error ? ' wallet-feedback-error' : wallet.notice ? ` wallet-feedback-${wallet.noticeTone}` : ''
  return <div className={`wallet-feedback-slot${message ? ' wallet-feedback-slot-visible' : ''}`} aria-hidden={!message}>
    {message && <div className={`wallet-feedback app-toast${tone}`} role={!confirmation && wallet.error ? 'alert' : 'status'}>
      {!confirmation && wallet.connecting && <LoaderCircle className="wallet-spinner" size={18} aria-hidden="true" />}
      <span>{message}</span>
      {confirmation && <div className="wallet-feedback-actions">
        <button type="button" onClick={draft.resume}>back to editing</button>
        <button type="button" onClick={draft.quit}>quit</button>
      </div>}
    </div>}
  </div>
}
