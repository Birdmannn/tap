import { ArrowUpRight, Plus, RefreshCw, RotateCcw } from 'lucide-react'
import type { Wallet } from './wallet'
import { explorerURL, network } from './wallet'
import { formatAmount, intervals, isFundingPlan } from './treasury'
import TreasurySetupForm from './TreasurySetupForm'
import type { TreasuryPlan, TreasuryReview } from './treasury'
import type { useTreasuries } from './useTreasuries'
import type { AppPath } from './navigation'
import { useTreasuryDraft } from './treasuryDraft'

function cadence(seconds: number) {
  const named = Object.entries(intervals).find(([, value]) => value === seconds)
  return named ? `Every ${named[0]}` : `Every ${seconds.toLocaleString()} seconds`
}

function PlanFacts({ plan }: { plan: TreasuryPlan }) {
  return <>
    {isFundingPlan(plan) ? <>
      <div><dt>Initial deposit minimum</dt><dd>{formatAmount(plan.initialDeposit)} CKB</dd></div>
      <div><dt>Starting payment per delivery</dt><dd>{formatAmount(plan.payment)} CKB</dd></div>
      <div><dt>Planned start</dt><dd>{plan.startMode === 'cap' ? 'When the deposit minimum is reached' : `After ${new Date(plan.startAt * 1000).toLocaleString()} and the deposit minimum`}</dd></div>
      <div><dt>Savings</dt><dd>{plan.savings ? `${plan.savings.mode} · ${plan.savings.curve === 'steep' ? 'steep, then steady' : 'linear'}` : 'Off · fixed payments'}</dd></div>
      {plan.savings && <div><dt>Minimum payment per delivery</dt><dd>{formatAmount(plan.savings.minimum)} CKB</dd></div>}
    </> : <>
      <div><dt>Expected payment (original plan)</dt><dd>{formatAmount(plan.budget)} CKB</dd></div>
      <div><dt>Planned salary per day</dt><dd>{formatAmount(plan.daily)} CKB</dd></div>
      <div><dt>Planned start</dt><dd>{plan.startAt ? new Date(plan.startAt * 1000).toLocaleString() : 'When funded'}</dd></div>
    </>}
    <div><dt>Planned delivery</dt><dd>{cadence(plan.interval)}</dd></div>
    <div><dt>Destruction plan</dt><dd>{plan.destroyAt === null ? 'Never' : `After ${new Date(plan.destroyAt * 1000).toLocaleString()}`}</dd></div>
  </>
}

function Review({ review, busy, onApprove, onBack }: { review: TreasuryReview; busy: boolean; onApprove: () => void; onBack: () => void }) {
  return <section className="treasury-review" aria-labelledby="treasury-review-title">
    <span className="treasury-kicker">review</span>
    <h3 id="treasury-review-title">{review.action === 'create' ? 'Check your treasury setup.' : 'Return your test CKB.'}</h3>
    <dl className="treasury-facts">
      <div><dt>Treasury</dt><dd>{review.plan.name}</dd></div>
      {review.action === 'create' ? <>
        <PlanFacts plan={review.plan} />
        <div><dt>CKB held for setup</dt><dd>{formatAmount(review.storage)} CKB</dd></div>
      </> : <div><dt>Returning to JoyID, after the fee</dt><dd>{formatAmount(review.returning - review.fee)} CKB</dd></div>}
      <div><dt>Network fee</dt><dd>{formatAmount(review.fee)} CKB</dd></div>
    </dl>
    <p>{review.action === 'create' ? 'This transaction records your plan on CKB testnet. After confirmation, you can share its address to receive your contract payment.' : 'Your treasury identity and plan stay in place. The test CKB in this treasury returns to your JoyID wallet.'}</p>
    <p className="treasury-review-note">Salary limits and automatic payments are not active. This setup remains under your control.</p>
    <div className="treasury-actions">
      <button className="primary" disabled={busy} onClick={onApprove}>{busy ? 'Waiting for JoyID…' : 'Approve in JoyID'}</button>
      <button className="secondary" disabled={busy} onClick={onBack}>Back</button>
    </div>
  </section>
}

export function TreasuryContent({ wallet, treasury, mode, onNavigate }: {
  wallet: Wallet; treasury: ReturnType<typeof useTreasuries>; mode: 'wallet' | 'setup'; onNavigate: (path: AppPath) => void
}) {
  const draft = useTreasuryDraft()
  const editing = mode === 'setup' && !treasury.recovering && !treasury.pending.some(record => record.action === 'create')
  async function copyAddress(address: string) {
    try { await navigator.clipboard.writeText(address); wallet.notify('Treasury address copied.') }
    catch { wallet.notify('Copy failed. Select and copy the treasury address.', 'error') }
  }

  return <section className="treasury-panel" aria-labelledby="treasuries-title">
    <div className="treasury-section-heading">
      <div>{mode === 'wallet' && <span className="treasury-kicker">your next rhythm</span>}<h2 id="treasuries-title">{mode === 'setup' ? 'New treasury' : 'Treasuries'}</h2></div>
      {network === 'testnet' && <div className="treasury-actions">
        {mode === 'setup' ? <button type="button" className="header-mark header-icon form-action-icon" aria-label="reset" title="reset" disabled={treasury.busy || (!editing && !treasury.review)} onClick={() => { treasury.cancelReview(); draft.reset() }}><RotateCcw strokeWidth={2.5} aria-hidden="true" /></button>
          : <button className="secondary treasury-icon-button" aria-label="Refresh treasuries" title="refresh treasuries" disabled={treasury.loading || treasury.busy} onClick={() => void treasury.refreshAll()}><RefreshCw size={17} aria-hidden="true" /></button>}
        {mode === 'wallet' && treasury.accounts.length > 0 && <button className="primary" disabled={treasury.busy || treasury.storageError || treasury.pending.some(record => record.action === 'create')} onClick={() => onNavigate('/wallet/setup')}><Plus size={17} aria-hidden="true" />New treasury</button>}
      </div>}
    </div>
    <div className="treasury-stage-note">
      <strong>{network === 'testnet' ? 'Testnet setup · owner controlled' : 'Treasury setup is available on testnet.'}</strong>
      <p>{network === 'testnet' ? 'Created treasuries are view-only in Tap. Your destruction plan is saved with the treasury. On-chain restrictions, salary limits, and Fiber payments are still being built. Only testnet CKB is supported.' : 'Salary enforcement is still being built. Mainnet treasury creation is not available yet.'}</p>
    </div>
    {treasury.storageError && <p className="treasury-empty">Saved transaction history needs attention. Keep this browser data and check your CKB activity before trying another setup.</p>}
    {mode === 'setup' && (editing || treasury.review) && network === 'testnet' && <TreasurySetupForm
      busy={treasury.busy} blocked={treasury.storageError}
      review={treasury.review ? <Review review={treasury.review} busy={treasury.busy} onApprove={treasury.approve} onBack={treasury.cancelReview} /> : null}
      onPrepare={plan => { void treasury.prepare(plan) }} onCancel={() => onNavigate('/wallet')}
      onError={message => wallet.notify(message, 'error')}
    />}
    {treasury.pending.length > 0 && <div className="treasury-pending-list" aria-label="Transactions awaiting confirmation">
      {treasury.pending.map(record => <article className="treasury-pending" key={record.hash}>
        <h3>{record.action === 'create' ? 'Creating your treasury' : 'Returning test CKB'}</h3>
        <p>{treasury.statuses[record.hash] || 'Checking transaction status.'}</p>
        <a className="treasury-transaction-link" href={`${explorerURL}/transaction/${record.hash}`} target="_blank" rel="noopener noreferrer">View transaction <ArrowUpRight size={14} aria-hidden="true" /></a>
        <div className="treasury-actions"><button className="secondary" disabled={treasury.busy} onClick={() => void treasury.checkPending()}>Check status</button>{record.action === 'create' && <button className="secondary" disabled={treasury.busy} onClick={() => void treasury.retry(record)}>Retry same transaction</button>}</div>
      </article>)}
    </div>}
    {mode === 'wallet' && <div className="treasury-list" aria-busy={treasury.loading}>
      {treasury.accounts.map(account => <article className="treasury-account" key={account.id} aria-label={`Treasury ${account.plan.name}`}>
        <span className="treasury-kicker">setup confirmed</span><h3>{account.plan.name}</h3>
        <dl className="treasury-facts">
          <div><dt>Confirmed CKB received</dt><dd>{formatAmount(account.balance)} CKB</dd></div>
          <PlanFacts plan={account.plan} />
        </dl>
        <label className="wallet-address-label">Treasury testnet address<span className="wallet-address">{account.address}</span></label>
        <div className="treasury-actions">
          <button className="secondary" onClick={() => void copyAddress(account.address)}>Copy treasury address</button>
          <a className="secondary" href={`${explorerURL}/address/${account.address}`} target="_blank" rel="noopener noreferrer">View treasury <ArrowUpRight size={14} aria-hidden="true" /></a>
        </div>
      </article>)}
    </div>}
    {mode === 'wallet' && network === 'testnet' && !treasury.accounts.length && !treasury.pending.length && <p className="treasury-empty">{treasury.loading ? 'Looking for your treasuries…' : treasury.loadError ? 'Treasury list unavailable. Use refresh to try again.' : 'Your confirmed treasuries will appear here.'}</p>}
  </section>
}
