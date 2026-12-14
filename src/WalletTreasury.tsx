import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Activity, ArrowDown, ArrowUp, ClockFading, createLucideIcon, Droplets, HandCoins, OctagonMinus, OctagonX, Plus, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { formatAmount, isFundingPlan } from './treasury'
import type { TreasuryPlan } from './treasury'
import type {WalletRuntime} from './useWalletRuntime'
import { estimateLifetime, formatLifetime } from './treasuryLifetime'
import { compactLifetime, paymentChange, ratePeriod, usdValue } from './treasuryDisplay'

// Original Lucide Pocket, absent from the installed package's exports.
// https://github.com/lucide-icons/lucide/blob/0.468.0/icons/pocket.svg
const Pocket = createLucideIcon('Pocket', [
  ['path', { d: 'M4 3h16a2 2 0 0 1 2 2v6a10 10 0 0 1-10 10A10 10 0 0 1 2 11V5a2 2 0 0 1 2-2z', key: 'outline' }],
  ['polyline', { points: '8 10 12 14 16 10', key: 'fold' }],
])
import TreasuryAddress from './TreasuryAddress'
import NodeBalanceButton from './NodeBalanceButton'

function Metric({ icon: Icon, mark, value, tooltip, onClick, expanded, controls, clickTooltip = false, hideTooltip = false, className = '', children }: {
  icon?: LucideIcon; mark?: ReactNode; value?: ReactNode; tooltip: string; onClick?: () => void; expanded?: boolean; controls?: string; clickTooltip?: boolean; hideTooltip?: boolean; className?: string; children?: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !buttonRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const contents = <>{children}<span className="treasury-metric-content">{mark ?? (Icon && <Icon strokeWidth={2.5} aria-hidden="true" />)}{value !== undefined && <span className="treasury-metric-value" aria-hidden="true">{value}</span>}</span>{!hideTooltip && <span className="treasury-metric-tooltip" role="tooltip" id={id}>{tooltip}</span>}</>
  const props = { className: `treasury-metric-icon${clickTooltip ? ' treasury-metric-click' : ''} ${className}`, 'aria-label': tooltip, 'aria-describedby': hideTooltip ? undefined : id }
  return onClick || clickTooltip
    ? <button {...props} ref={buttonRef} type="button" onClick={onClick ?? (() => setOpen(value => !value))} aria-expanded={clickTooltip ? open : expanded} aria-controls={clickTooltip ? id : controls}
      data-tooltip-open={clickTooltip ? open : undefined}
      onPointerLeave={event => { if (event.pointerType === 'mouse') setOpen(false) }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}
      onKeyDown={event => { if (event.key === 'Escape' && open) { setOpen(false); event.stopPropagation() } }}
    >{contents}</button>
    : <span {...props} tabIndex={0}>{contents}</span>
}

function TapMark({ active }: { active: boolean }) {
  return <span className={`treasury-tap-mark${active ? ' treasury-tap-mark-active' : ''}`} aria-hidden="true">
    <img src="/brand/tap-black.png" alt="" />
    {!active && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      {/* Offset the clearing stroke to the left; the right edge joins the logo. */}
      <path d="m2 2 20 20" transform="translate(-.707 .707)" stroke="#f8f8f8" strokeWidth="4.5" />
      <path d="m2 2 20 20" />
    </svg>}
  </span>
}

function Usd({ text, period }: { text: string; period?: string }) {
  return <>{text}<small>USD{period ? `/${period}` : ''}</small></>
}

export interface ListedTreasury {
  id: string
  address: string
  plan: TreasuryPlan
  preview: boolean
  funding?: { remaining: bigint; totalDeposited: bigint }
  usdPerCkb?: number
  activity?: { active: boolean; payment: bigint; totalSiphoned: bigint; rewards: bigint; interval?: number }
}

export default function WalletTreasury({ treasury, onConfig, configOpen, onReceive, receiveOpen = false }: { treasury: ListedTreasury; onConfig: (id: string) => void; configOpen: boolean; onReceive?: (id: string) => void; receiveOpen?: boolean }) {
  const { id, address, plan, preview, funding, activity, usdPerCkb } = treasury
  const active = !preview && activity?.active === true
  const rate = usdValue(active ? activity.payment : 0n, usdPerCkb)
  const period = ratePeriod(activity?.interval ?? plan.interval)
  const siphoned = usdValue(activity?.totalSiphoned, usdPerCkb)
  const rewards = usdValue(activity?.rewards ?? 0n, usdPerCkb)
  const savingsChange = paymentChange(plan, funding?.remaining, activity?.payment)
  const statusTooltip = active
    ? `this treasury is active and pays ${rate.pending ? 'an amount awaiting USD valuation' : `${rate.text} USD`} per ${period}.${rate.pending ? ' the displayed 0 USD is a placeholder until pricing is connected.' : ''}`
    : `this treasury is inactive, so its siphon rate is 0 USD/${period}. payments start after confirmed funding and the configured start conditions.`
  const remainingShare = funding && funding.totalDeposited > 0n && funding.remaining >= 0n && funding.remaining <= funding.totalDeposited
    ? Number(funding.remaining * 10_000n / funding.totalDeposited) / 10_000
    : null
  const balanceTooltip = remainingShare === null
    ? 'the full grey bar is a visual placeholder until the remaining balance is available.'
    : `this treasury has ${formatAmount(funding!.remaining)} CKB remaining, or ${Math.round(remainingShare * 100)}% of its total deposits.`
  const lifetimeEstimate = useMemo(() => estimateLifetime(plan), [plan])
  const lifetime = formatLifetime(lifetimeEstimate)
  const savings = isFundingPlan(plan) ? plan.savings : null
  const lifetimeTooltip = `the expected lifetime is ${lifetime} after payments start, based on ${formatAmount(isFundingPlan(plan) ? plan.initialDeposit : plan.budget)} CKB of starting funds. this estimate assumes no further deposits or fees and excludes any waiting time before payments start.`
  const destruction = plan.destroyAt === null ? 'this treasury cannot be destroyed.' : `this treasury is set to allow destruction from ${new Date(plan.destroyAt * 1000).toLocaleString()}. destruction is not available yet.`
  const savingsTooltip = savings
    ? `the payment change is ${savingsChange} compared with the starting payment, which is the 0% baseline. ${funding === undefined && activity === undefined ? 'the starting baseline is shown until balance tracking is connected. ' : ''}payments ${savings.curve === 'steep' ? 'decrease quickly at first, then more slowly' : 'decrease in proportion to the remaining balance'}. ${savings.mode === 'dynamic' ? 'new deposits can increase payments.' : 'payments stay at or below the starting amount.'}`
    : 'the payment change is 0% because savings are off and payments stay at the fixed amount you chose.'
  const siphonedTooltip = activity
    ? `the total siphoned is ${siphoned.pending ? 'awaiting USD valuation; 0 USD is a placeholder' : `${siphoned.text} USD`}. ${balanceTooltip}`
    : `the total siphoned is not available yet because payment history is not connected. the displayed 0 USD is a placeholder. ${balanceTooltip}`
  const rewardsTooltip = activity?.rewards
    ? `this treasury has ${rewards.pending ? 'rewards awaiting USD valuation; 0 USD is a placeholder' : `${rewards.text} USD in rewards`}.`
    : 'this treasury has no rewards yet, so its rewards value is 0 USD.'

  return <li data-treasury-id={id} className="wallet-treasury-grid" aria-label={`Treasury ${plan.name}`}>
    <TreasuryAddress animateOnMount className="wallet-treasury-address-row" address={address} preview={preview} onReceive={onReceive ? () => onReceive(id) : undefined} receiveOpen={receiveOpen} />
    <div className="wallet-treasury-identity">
      <h2 className="wallet-treasury-name">{plan.name}</h2>
      <div className="wallet-treasury-status"><Metric clickTooltip mark={<TapMark active={active} />} value={active ? <Usd text={rate.text} period={period} /> : undefined} tooltip={statusTooltip} /></div>
    </div>
    <div className="wallet-treasury-metrics" aria-label="Treasury summary">
      <Metric clickTooltip icon={ClockFading} value={compactLifetime(lifetimeEstimate)} tooltip={lifetimeTooltip} />
      <Metric clickTooltip icon={plan.destroyAt === null ? OctagonMinus : OctagonX} value={plan.destroyAt === null ? 'never' : new Date(plan.destroyAt * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} tooltip={destruction} />
      <Metric clickTooltip icon={Pocket} value={savingsChange} tooltip={savingsTooltip} />
      <Metric clickTooltip icon={Droplets} value={<Usd text={siphoned.text} />} className="treasury-siphoned-icon" tooltip={siphonedTooltip}>
        <span className="treasury-remaining-fill" aria-hidden="true" style={{ transform: `scaleX(${remainingShare ?? 1})` }} />
      </Metric>
      <Metric clickTooltip icon={HandCoins} value={<Usd text={rewards.text} />} tooltip={rewardsTooltip} />
      <Metric hideTooltip icon={Settings2} tooltip="view the saved settings for this treasury." onClick={() => onConfig(id)} expanded={configOpen} controls="header-setup-slot" />
    </div>
  </li>
}

export function SpendableBalance({ runtime, onCreate, canCreate, onSend, canSend }: { runtime?:WalletRuntime; onCreate: () => void; canCreate: boolean; onSend:()=>void; canSend:boolean }) {
  const nodePrompt = 'connect your node to read its spendable balance'
  const problem = runtime?.problem.toLowerCase() ?? ''
  const connectionPrompt = problem.trim().replace(/[.!?]+$/, '') === nodePrompt
  const nodeDisconnected = runtime?.personal && (!runtime.readAuthorized || connectionPrompt)
  const showConnect = runtime?.personal && (!runtime.readAuthorized || Boolean(problem))
  const balanceTooltip = nodeDisconnected ? 'use the link icon to approve balance access in joyid.' : problem ? `${runtime?.balance ? 'the last received balance is shown. ' : ''}${problem}` : runtime?.personal ? 'your node’s spendable CKB across all ready channels, excluding locked and outgoing pending funds. updated about once per second.' : 'earned CKB available in your Tap wallet. unreleased treasury funds are excluded.'
  return <section className="wallet-spendable" aria-label="Total spendable balance">
    <span className="wallet-spendable-label">total spendable balance</span>
    <div className="wallet-spendable-row">
      <div className="wallet-spendable-value"><span>{runtime?.balance?formatAmount(runtime.balance.amount):'0'}</span><span>CKB</span><span className="wallet-spendable-info"><Metric icon={Activity} tooltip={balanceTooltip} />{showConnect&&<NodeBalanceButton connecting={runtime.connecting} onClick={()=>runtime.connect()} />}</span></div>
      <div className="wallet-spendable-actions" role="group" aria-label="Balance actions">
        <button type="button" className="header-mark header-icon" aria-label="new treasury" title="new treasury" disabled={!canCreate} onClick={onCreate}><Plus strokeWidth={2.5} aria-hidden="true" /></button>
        <button type="button" className="header-mark header-icon" aria-label="send" title="send" aria-disabled={!canSend} onClick={canSend?onSend:undefined}><ArrowUp strokeWidth={2.5} aria-hidden="true" /></button>
        <button type="button" className="header-mark header-icon" aria-label="receive" title="receive" aria-disabled="true"><ArrowDown strokeWidth={2.5} aria-hidden="true" /></button>
      </div>
    </div>
    {runtime&&(runtime.sources.length>1||!runtime.personal||nodeDisconnected||Boolean(problem&&!connectionPrompt))&&<div className="wallet-balance-source">
      {runtime.sources.length>1?<><label>balance source<select aria-label="Balance source" value={runtime.source} onChange={event=>runtime.selectSource(event.target.value)}>{runtime.sources.map(source=><option key={source} value={source}>{source==='tap'?'Tap wallet':`your node · ${source.slice(0,10)}…${source.slice(-6)}`}</option>)}</select></label>{nodeDisconnected&&<span>{nodePrompt}</span>}</>:nodeDisconnected?<span>{nodePrompt}</span>:!runtime.personal?<span>Tap wallet</span>:null}
      {problem&&!connectionPrompt&&<p className="flow-help" role="status">{problem}</p>}
    </div>}
  </section>
}
