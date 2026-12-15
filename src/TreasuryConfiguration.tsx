import { useLayoutEffect, useRef } from 'react'
import { ArrowLeft } from 'lucide-react'
import TreasuryReviewGrid from './TreasuryReviewGrid'
import TreasuryAddress from './TreasuryAddress'
import type { TreasuryPlan } from './treasury'
import type {Wallet} from './wallet'

export default function TreasuryConfiguration({ plan, address, enforced, notify, onClose, onReceive }: { plan: TreasuryPlan; address: string; enforced: boolean; notify:Wallet['notify']; onClose: () => void; onReceive?: () => void }) {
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
      <TreasuryAddress address={address} notify={notify} onReceive={onReceive} />
      <TreasuryReviewGrid plan={plan} />
      <p>{enforced ? 'Recorded on CKB testnet. This commitment is view-only; only earned salary can be released. Fiber payments depend on the operator and available channel liquidity.' : 'Legacy owner-controlled setup. Salary enforcement and automatic payments are unavailable for this address.'}</p>
    </div>
  </section>
}
