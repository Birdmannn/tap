import { useLayoutEffect, useRef } from 'react'
import { ArrowLeft } from 'lucide-react'
import TreasuryReviewGrid from './TreasuryReviewGrid'
import TreasuryAddress from './TreasuryAddress'
import type { TreasuryPlan } from './treasury'

export default function TreasuryConfiguration({ plan, address, preview, onClose, onReceive }: { plan: TreasuryPlan; address: string; preview: boolean; onClose: () => void; onReceive?: () => void }) {
  const panelRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    panelRef.current?.closest('.header-setup-surface')?.scrollTo({ top: 0, behavior: 'instant' })
    panelRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }, [])
  return <section ref={panelRef} className="treasury-panel treasury-config-panel" aria-label={`Configuration for ${plan.name}`}>
    <div className="treasury-section-heading treasury-section-heading-review">
      <button type="button" className="header-mark header-icon form-action-icon flow-back-icon" aria-label="Close configuration" title="back" onClick={onClose}><ArrowLeft strokeWidth={2.5} aria-hidden="true" /></button>
      <div><h2>Configuration</h2></div>
    </div>
    <div className="treasury-review">
      <TreasuryAddress address={address} preview={preview} onReceive={onReceive} />
      <TreasuryReviewGrid plan={plan} />
      <p>{preview ? 'Saved in this browser. Preview address only; do not send funds.' : 'Recorded testnet plan. Automatic payments are not active.'}</p>
    </div>
  </section>
}
