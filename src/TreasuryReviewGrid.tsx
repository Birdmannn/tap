import { ArrowDownToLine, CalendarClock, Coins, Droplet, Hourglass, Infinity as InfinityIcon, Play, Repeat2, TrendingDown, Vault, Wallet, Network } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { formatAmount, intervals, isFundingPlan } from './treasury'
import type { TreasuryPlan } from './treasury'

interface ReviewTile {
  label: string
  value: ReactNode
  detail: ReactNode
  icon: LucideIcon
  motion: 'turn' | 'drop' | 'slide' | 'pulse'
}

function duration(seconds: number) {
  const [unit, size] = seconds % 86400 === 0 ? ['day', 86400] as const : seconds % 3600 === 0 ? ['hour', 3600] as const : ['minute', 60] as const
  const count = seconds / size
  return `${count} ${unit}${count === 1 ? '' : 's'}`
}

export default function TreasuryReviewGrid({ plan }: { plan: TreasuryPlan }) {
  const funding = isFundingPlan(plan)
  const namedInterval = Object.entries(intervals).find(([, value]) => value === plan.interval)
  const tiles: ReviewTile[] = [
    { label: 'Treasury', value: plan.name, detail: 'The name of this treasury.', icon: Vault, motion: 'pulse' },
    {
      label: funding ? 'Initial deposit minimum' : 'Expected payment',
      value: `${formatAmount(funding ? plan.initialDeposit : plan.budget)} CKB`,
      detail: funding ? 'The balance that activates your normal plan.' : 'The expected budget in this original plan.',
      icon: ArrowDownToLine, motion: 'drop',
    },
    {
      label: funding ? 'Starting payment per delivery' : 'Planned salary per day',
      value: `${formatAmount(funding ? plan.payment : plan.daily)} CKB`,
      detail: funding ? 'Your starting amount for each delivery.' : 'The original daily rate, spread across deliveries.',
      icon: Coins, motion: 'drop',
    },
    {
      label: 'Planned delivery',
      value: namedInterval ? `Every ${namedInterval[0]}` : `Every ${plan.interval.toLocaleString()} seconds`,
      detail: 'One full interval after activation, then each interval.', icon: Repeat2, motion: 'turn',
    },
    {
      label: 'Planned start',
      value: plan.startAt ? new Date(plan.startAt * 1000).toLocaleString() : funding ? 'When the deposit minimum is reached' : 'When funded',
      detail: plan.startAt ? 'The normal plan also waits for its funding minimum.' : 'The normal payment clock starts once funded.',
      icon: Play, motion: 'slide',
    },
    {
      label: 'Wait from first deposit', value: funding && plan.wait ? duration(plan.wait.seconds) : 'Not configured',
      detail: funding && plan.wait ? 'If funding stays below the minimum, tiny fallback payments follow this wait.' : 'This original plan has no waiting fallback.',
      icon: Hourglass, motion: 'turn',
    },
    {
      label: 'Fallback while minimum is unmet',
      value: funding && plan.wait ? `${formatAmount(plan.wait.rate)}% of remaining funds per minute` : 'Not configured',
      detail: funding && plan.wait ? 'Fallback rounding floor: 0.00000001 CKB per minute. Stops once funded.' : 'No fallback is added to this original plan.',
      icon: Droplet, motion: 'drop',
    },
    {
      label: 'Savings',
      value: funding && plan.savings ? `${plan.savings.mode} · ${plan.savings.curve === 'steep' ? 'steep, then steady' : 'linear'}` : 'Off · fixed payments',
      detail: funding && plan.savings ? `Minimum payment per delivery: ${formatAmount(plan.savings.minimum)} CKB.` : 'The chosen payment amount stays fixed.',
      icon: TrendingDown, motion: 'pulse',
    },
    {
      label: 'Destruction plan', value: plan.destroyAt === null ? 'Never' : `After ${new Date(plan.destroyAt * 1000).toLocaleString()}`,
      detail: plan.destroyAt === null ? 'No destruction date is set for this treasury.' : 'Your earliest chosen destruction date.',
      icon: plan.destroyAt === null ? InfinityIcon : CalendarClock, motion: 'pulse',
    },
  ]
  if (funding && plan.recipient) tiles.push(
    { label: 'Recipient', value: plan.recipient.mode === 'node' ? 'My Fiber node' : 'Tap wallet', detail: plan.recipient.mode === 'node' ? 'Automatic delivery of earned salary using Tap liquidity, including a smaller final payment. Tap covers routing fees up to 0.1%; treasury reimbursements happen in batches.' : 'Tap holds released salary in its shared node and tracks your spending balance.', icon: Wallet, motion: 'slide' },
    { label: 'Receiving node', value: plan.recipient.mode === 'node' ? plan.recipient.publicKey : 'Tap-operated shared node', detail: plan.recipient.mode === 'node' ? 'The full saved destination public key. Delivery requires a usable channel route.' : 'No separate user node is created.', icon: Network, motion: 'pulse' },
    { label: 'Deposit routes', value: 'On-chain or Fiber', detail: 'Fiber invoices are linked to this treasury. Paid invoices await on-chain funding; deposits do not become spendable salary immediately.', icon: ArrowDownToLine, motion: 'drop' },
  )
  return <dl className="treasury-review-grid" aria-label="Treasury plan details">
    {tiles.map(({ label, value, detail, icon: Icon, motion }, index) => <div className={`review-detail review-motion-${motion}`} key={label} tabIndex={0} style={{ '--review-index': index } as CSSProperties}>
      <dt><span className="review-detail-icon" aria-hidden="true"><Icon strokeWidth={2.5} /></span><span>{label}</span></dt>
      <dd><span className="review-detail-value">{value}</span><span className="review-detail-description">{detail}</span></dd>
    </div>)}
  </dl>
}
