import { useId, useMemo } from 'react'
import type { ReactNode } from 'react'
import { Activity, CirclePause, Droplets, Gift, Hourglass, OctagonMinus, OctagonX, PiggyBank, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { formatAmount, isFundingPlan } from './treasury'
import type { TreasuryPlan } from './treasury'
import { estimateLifetime, formatLifetime } from './treasuryLifetime'

function Metric({ icon: Icon, tooltip, onClick, expanded, controls, className = '', children }: {
  icon: LucideIcon; tooltip: string; onClick?: () => void; expanded?: boolean; controls?: string; className?: string; children?: ReactNode
}) {
  const id = useId()
  const contents = <>{children}<Icon strokeWidth={2.5} aria-hidden="true" /><span className="treasury-metric-tooltip" role="tooltip" id={id}>{tooltip}</span></>
  const props = { className: `treasury-metric-icon ${className}`, 'aria-label': tooltip, 'aria-describedby': id }
  return onClick
    ? <button {...props} type="button" onClick={onClick} aria-expanded={expanded} aria-controls={controls}>{contents}</button>
    : <span {...props} tabIndex={0}>{contents}</span>
}

export interface ListedTreasury {
  id: string
  address: string
  plan: TreasuryPlan
  preview: boolean
  funding?: { remaining: bigint; totalDeposited: bigint }
}

export default function WalletTreasury({ treasury, onConfig, configOpen }: { treasury: ListedTreasury; onConfig: (id: string) => void; configOpen: boolean }) {
  const { id, address, plan, preview, funding } = treasury
  const remainingShare = funding && funding.totalDeposited > 0n && funding.remaining >= 0n && funding.remaining <= funding.totalDeposited
    ? Number(funding.remaining * 10_000n / funding.totalDeposited) / 10_000
    : null
  const siphonedTooltip = remainingShare === null
    ? 'the total siphoned is not available yet because payment history is not connected. the full grey bar is a visual placeholder.'
    : `this treasury has ${formatAmount(funding!.remaining)} CKB remaining, or ${Math.round(remainingShare * 100)}% of its total deposits.`
  const lifetime = useMemo(() => formatLifetime(estimateLifetime(plan)), [plan])
  const savings = isFundingPlan(plan) ? plan.savings : null
  const lifetimeTooltip = `the expected lifetime is ${lifetime} after payments start, based on ${formatAmount(isFundingPlan(plan) ? plan.initialDeposit : plan.budget)} CKB of starting funds. this estimate assumes no further deposits or fees and excludes any waiting time before payments start.`
  const destruction = plan.destroyAt === null ? 'this treasury cannot be destroyed.' : `this treasury is set to allow destruction from ${new Date(plan.destroyAt * 1000).toLocaleString()}. destruction is not available yet.`
  const savingsTooltip = savings
    ? `savings are enabled. payments ${savings.curve === 'steep' ? 'decrease quickly at first, then more slowly' : 'decrease in proportion to the remaining balance'}. ${savings.mode === 'dynamic' ? 'new deposits can increase payments.' : 'payments stay at or below the starting amount.'} the minimum payment is ${formatAmount(savings.minimum)} CKB per delivery.`
    : 'savings are off, so payments stay at the fixed amount you chose.'

  return <li data-treasury-id={id} className="wallet-treasury-grid" aria-label={`Treasury ${plan.name}`}>
    <div className="wallet-treasury-address-row"><span className="wallet-treasury-address" title={preview ? `preview only · ${address}` : address}>{address}</span></div>
    <div className="wallet-treasury-identity">
      <h2 className="wallet-treasury-name">{plan.name}</h2>
      <div className="wallet-treasury-status"><Metric icon={CirclePause} tooltip={preview ? 'inactive: browser-saved plan. This preview address cannot receive funds.' : 'inactive: automatic disbursements are not enabled yet.'} /></div>
    </div>
    <div className="wallet-treasury-metrics" aria-label="Treasury summary">
      <Metric icon={Hourglass} tooltip={lifetimeTooltip} />
      <Metric icon={plan.destroyAt === null ? OctagonMinus : OctagonX} tooltip={destruction} />
      <Metric icon={PiggyBank} tooltip={savingsTooltip} />
      <Metric icon={Droplets} className="treasury-siphoned-icon" tooltip={siphonedTooltip}>
        <span className="treasury-remaining-fill" aria-hidden="true" style={{ transform: `scaleX(${remainingShare ?? 1})` }} />
      </Metric>
      <Metric icon={Gift} tooltip="this treasury has no rewards yet." />
      <Metric icon={Settings2} tooltip="view the saved settings for this treasury." onClick={() => onConfig(id)} expanded={configOpen} controls="header-setup-slot" />
    </div>
  </li>
}

export function SpendableBalance() {
  return <section className="wallet-spendable" aria-label="Total spendable balance">
    <span className="wallet-spendable-label">total spendable balance</span>
    <div className="wallet-spendable-value"><span>0</span><span>USD</span><span className="wallet-spendable-info"><Metric icon={Activity} tooltip="Showing 0 USD until the spendable payment balance and its USD valuation are connected. Treasury funding and planned income are not spendable balance." /></span></div>
  </section>
}
