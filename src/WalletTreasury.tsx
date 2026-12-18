import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { Activity, ArrowDown, ArrowUp, Check, ClockFading, Copy, createLucideIcon, Droplets, HandCoins, OctagonMinus, OctagonX, Plus, ReceiptText, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { formatAmount, isFundingPlan } from './treasury'
import type { TreasuryPlan } from './treasury'
import type {WalletRuntime} from './useWalletRuntime'
import { formatLifetime } from './treasuryLifetime'
import { activityLifetime,compactLifetime, paymentChange, ratePeriod, ckbValue } from './treasuryDisplay'
import type {TreasuryActivity} from './treasuryActivity'
import type {Wallet} from './wallet'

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

function Ckb({ amount, period }: { amount: bigint; period?: string }) {
  return <><span className="treasury-currency-amount">{ckbValue(amount)}</span><small>CKB{period ? `/${period}` : ''}</small></>
}

function useMetricColumns(){
  const ref=useRef<HTMLDivElement>(null)
  const [columns,setColumns]=useState(6)
  useLayoutEffect(()=>{
    const grid=ref.current
    if(!grid)return
    const measure=()=>{
      let minimum=0
      for(const cell of grid.children){
        const icon=cell.querySelector('svg'),value=cell.querySelector<HTMLElement>('.treasury-metric-value'),amount=value?.querySelector<HTMLElement>('.treasury-currency-amount'),unit=value?.querySelector('small')
        const style=getComputedStyle(cell)
        const valueWidth=amount?Math.max(amount.getBoundingClientRect().width,unit?.getBoundingClientRect().width??0):value?.scrollWidth??0
        minimum=Math.max(minimum,(icon?.getBoundingClientRect().width??0)+(value?parseFloat(style.gap)||0:0)+valueWidth+parseFloat(style.paddingLeft)+parseFloat(style.paddingRight)+2)
      }
      const next=[6,3,2,1].find(count=>grid.clientWidth/count>=minimum)??1
      setColumns(prior=>prior===next?prior:next)
    }
    const observer=new ResizeObserver(measure)
    observer.observe(grid)
    for(const content of grid.querySelectorAll('.treasury-metric-content'))observer.observe(content)
    const mutations=new MutationObserver(measure)
    mutations.observe(grid,{childList:true,subtree:true,characterData:true})
    document.fonts.addEventListener('loadingdone',measure)
    measure()
    return()=>{observer.disconnect();mutations.disconnect();document.fonts.removeEventListener('loadingdone',measure)}
  },[])
  return {ref,columns}
}

export interface ListedTreasury {
  id: string
  address: string
  plan: TreasuryPlan
  preview: boolean
  activity?: TreasuryActivity
}

export default function WalletTreasury({ treasury, notify, onConfig, configOpen, onReceive, receiveOpen = false, onHistory, historyOpen = false }: { treasury: ListedTreasury; notify:Wallet['notify']; onConfig: (id: string) => void; configOpen: boolean; onReceive?: (id: string) => void; receiveOpen?: boolean; onHistory?:(id:string)=>void;historyOpen?:boolean }) {
  const { id, address, plan, preview, activity } = treasury
  const metrics=useMetricColumns()
  const waterDelay=useMemo(()=>`-${Array.from(id).reduce((sum,char)=>sum+char.charCodeAt(0),0)%137/10}s`,[id])
  const active = !preview && activity?.active === true
  const rate = BigInt(activity?.payment??'0')
  const period = ratePeriod(activity?.interval ?? plan.interval)
  const siphoned = activity?BigInt(activity.totalSiphoned):undefined
  const savingsChange = paymentChange(plan,activity?BigInt(activity.remainingSalary):undefined,activity?.phase==='salary'?rate:undefined)
  const chainNote=activity?.chainUpdatedAt&&activity.updatedAt-activity.chainUpdatedAt>30_000?' chain details are from the last observed state while tap reconnects; verified salary totals continue updating.':''
  const statusTooltip = (!activity?'treasury activity is being read from the payment service.':active
    ? `this treasury is active and pays ${formatAmount(rate)} CKB per ${period}.`
    : 'this treasury is inactive. payments start after confirmed funding and the configured start conditions, and stop when its available funds are depleted.')+chainNote
  const totalDeposited=BigInt(activity?.totalDeposited??'0')
  const remainingShare = activity
    ? totalDeposited>0n?Number(BigInt(activity.remaining)*1_000_000n/totalDeposited)/1_000_000:0
    : null
  const balanceTooltip = remainingShare === null
    ? 'treasury balances are being read from the payment service.'
    : `${formatAmount(BigInt(activity!.remaining))} CKB of ${formatAmount(totalDeposited)} CKB in total deposits has not yet been siphoned. the grey bar shows that remaining share.`
  const lifetimeEstimate = useMemo(() => activity?activityLifetime(plan,activity):null, [plan,activity])
  const savings = isFundingPlan(plan) ? plan.savings : null
  const lifetimeTooltip = lifetimeEstimate&&activity?`the expected lifetime is ${formatLifetime(lifetimeEstimate)}, based on ${formatAmount(BigInt(activity.remainingSalary))} CKB still available for future payments and the ${activity.phase==='fallback'?'fallback':'configured'} payment schedule. this estimate updates with deposits and payments, assumes no further deposits or fees, and excludes any waiting time.`:'the expected lifetime is being calculated from the live treasury balance.'
  const destruction = plan.destroyAt === null ? 'this treasury cannot be destroyed.' : `this treasury is set to allow destruction from ${new Date(plan.destroyAt * 1000).toLocaleString()}. destruction is not available yet.`
  const savingsTooltip = savings
    ? `the payment change is ${savingsChange} compared with the starting payment, which is the 0% baseline. payments ${savings.curve === 'steep' ? 'decrease quickly at first, then more slowly' : 'decrease in proportion to the remaining balance'}. ${savings.mode === 'dynamic' ? 'new deposits can increase payments.' : 'payments stay at or below the starting amount.'}`
    : 'the payment change is 0% because savings are off and payments stay at the fixed amount you chose.'
  const salaryDestination=isFundingPlan(plan)&&plan.recipient?.mode==='node'?'in successful payments to your node':'credited to your Tap wallet'
  const siphonedTooltip = siphoned!==undefined?`the total siphoned is ${formatAmount(siphoned)} CKB ${salaryDestination}. ${balanceTooltip}`:'the total siphoned is being read from verified salary records.'
  const rewardsTooltip = activity?`this treasury has ${formatAmount(BigInt(activity.rewards))} CKB in rewards.`:'treasury rewards are being read from the payment service.'

  return <li data-treasury-id={id} className="wallet-treasury-grid" aria-busy={!activity} aria-label={`Treasury ${plan.name}`}>
    <TreasuryAddress notify={notify} animateOnMount className="wallet-treasury-address-row" address={address} preview={preview} onReceive={onReceive ? () => onReceive(id) : undefined} receiveOpen={receiveOpen} />
    <div className="wallet-treasury-identity">
      <h2 className="wallet-treasury-name"><span>{plan.name}</span>{onHistory&&<button type="button" className="header-mark header-icon treasury-history-button" aria-label={`view deposits for ${plan.name}`} title="deposit history" aria-controls="header-setup-slot" aria-expanded={historyOpen} onClick={()=>onHistory(id)}><ReceiptText strokeWidth={2.5} aria-hidden="true"/></button>}</h2>
      <div className="wallet-treasury-status"><Metric clickTooltip mark={<TapMark active={active} />} value={active ? <Ckb amount={rate} period={period} /> : undefined} tooltip={statusTooltip} /></div>
    </div>
    <div ref={metrics.ref} className="wallet-treasury-metrics" data-columns={metrics.columns} style={{'--treasury-metric-columns':metrics.columns} as CSSProperties} aria-label="Treasury summary">
      <Metric clickTooltip icon={ClockFading} value={lifetimeEstimate?compactLifetime(lifetimeEstimate):undefined} tooltip={lifetimeTooltip} />
      <Metric clickTooltip icon={plan.destroyAt === null ? OctagonMinus : OctagonX} value={plan.destroyAt === null ? 'never' : new Date(plan.destroyAt * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} tooltip={destruction} />
      <Metric clickTooltip icon={Pocket} value={!savings||activity?savingsChange:undefined} tooltip={savingsTooltip} />
      <Metric clickTooltip icon={Droplets} value={siphoned!==undefined?<Ckb amount={siphoned} />:undefined} className="treasury-siphoned-icon" tooltip={siphonedTooltip}>
        {remainingShare!==null&&<span className="treasury-remaining-fill" aria-hidden="true" style={{ transform: `scaleX(${remainingShare})`,'--water-delay':waterDelay } as CSSProperties} />}
      </Metric>
      <Metric clickTooltip icon={HandCoins} value={activity?<Ckb amount={BigInt(activity.rewards)} />:undefined} tooltip={rewardsTooltip} />
      <Metric hideTooltip icon={Settings2} tooltip="view the saved settings for this treasury." onClick={() => onConfig(id)} expanded={configOpen} controls="header-setup-slot" />
    </div>
  </li>
}

export function SpendableBalance({ runtime, onCreate, canCreate, onSend, canSend,onReceive }: { runtime?:WalletRuntime; onCreate: () => void; canCreate: boolean; onSend:()=>void; canSend:boolean;onReceive?:()=>void }) {
  const [copiedNode, setCopiedNode] = useState('')
  useEffect(() => {
    if (!copiedNode) return
    const timer = setTimeout(() => setCopiedNode(''), 2000)
    return () => clearTimeout(timer)
  }, [copiedNode])
  async function copyNode() {
    if (!runtime?.personal) return
    const key = runtime.source
    try {
      await navigator.clipboard.writeText(key)
      setCopiedNode(key)
      runtime.notify('node public key copied')
    } catch { runtime.notify('copy failed', 'error') }
  }
  const nodePrompt = 'connect your node to read its spendable balance'
  const problem = runtime?.problem.toLowerCase() ?? ''
  const connectionPrompt = problem.trim().replace(/[.!?]+$/, '') === nodePrompt
  const nodeDisconnected = runtime?.personal && (!runtime.readAuthorized || connectionPrompt)
  const showConnect = runtime?.personal && !runtime.readAuthorized
  const balanceTooltip = nodeDisconnected ? 'use the link icon to approve balance access in joyid.' : runtime?.personal ? 'your node’s spendable CKB across all ready channels, excluding locked and outgoing pending funds. the last received balance is kept while tap reconnects.' : 'earned CKB available in your Tap wallet. unreleased treasury funds are excluded.'
  return <section className="wallet-spendable" aria-label="Total spendable balance">
    <span className="wallet-spendable-label">total spendable balance</span>
    <div className="wallet-spendable-row">
      <div className="wallet-spendable-value"><span>{runtime?.balance?formatAmount(runtime.balance.amount):'0'}</span><span>CKB</span><span className="wallet-spendable-info"><Metric icon={Activity} tooltip={balanceTooltip} />{showConnect&&<NodeBalanceButton connecting={runtime.connecting} onClick={()=>runtime.connect()} />}</span></div>
      <div className="wallet-spendable-actions" role="group" aria-label="Balance actions">
        <button type="button" className="header-mark header-icon" aria-label="new treasury" title="new treasury" disabled={!canCreate} onClick={onCreate}><Plus strokeWidth={2.5} aria-hidden="true" /></button>
        <button type="button" className="header-mark header-icon" aria-label="send" title="send" aria-disabled={!canSend} onClick={canSend?onSend:undefined}><ArrowUp strokeWidth={2.5} aria-hidden="true" /></button>
        <button type="button" className="header-mark header-icon" aria-label="receive" title="receive" aria-disabled={!onReceive} onClick={onReceive}><ArrowDown strokeWidth={2.5} aria-hidden="true" /></button>
      </div>
    </div>
    {runtime&&(runtime.sources.length>1||!runtime.personal||nodeDisconnected)&&<div className="wallet-balance-source">
      {runtime.sources.length>1?<><div className="wallet-balance-picker"><label>balance source<select aria-label="Balance source" value={runtime.source} onChange={event=>runtime.selectSource(event.target.value)}>{runtime.sources.map(source=><option key={source} value={source}>{source==='tap'?'Tap wallet':`your node · ${source.slice(0,10)}…${source.slice(-6)}`}</option>)}</select></label>{runtime.personal&&<button type="button" className="wallet-node-copy" aria-label="copy node public key" title="copy node public key" onClick={()=>void copyNode()}>{copiedNode===runtime.source?<Check strokeWidth={2.5} aria-hidden="true"/>:<Copy strokeWidth={2.5} aria-hidden="true"/>}</button>}</div>{nodeDisconnected&&<span>{nodePrompt}</span>}</>:nodeDisconnected?<span>{nodePrompt}</span>:!runtime.personal?<span>Tap wallet</span>:null}
    </div>}
  </section>
}
