import { ArrowLeft, ArrowUpRight, LoaderCircle, Plus, RefreshCw, RotateCcw, Save } from 'lucide-react'
import type { Wallet } from './wallet'
import { explorerURL, network } from './wallet'
import { formatAmount, intervals, isFundingPlan } from './treasury'
import TreasurySetupForm from './TreasurySetupForm'
import TreasuryReviewGrid from './TreasuryReviewGrid'
import type { FundingPlan, TreasuryPlan, TreasuryReview } from './treasury'
import type { TreasuryManager } from './treasuryManager'
import type { AppPath } from './navigation'
import { useTreasuryDraft } from './treasuryDraft'
import { useTreasuryPageTransition } from './useTreasuryPageTransition'
import { enforcedConfig } from './enforcedConfig'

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
      {plan.wait && <>
        <div><dt>Wait from first deposit</dt><dd>{plan.wait.seconds % 86400 === 0 ? `${plan.wait.seconds / 86400} days` : plan.wait.seconds % 3600 === 0 ? `${plan.wait.seconds / 3600} hours` : `${plan.wait.seconds / 60} minutes`}</dd></div>
        <div><dt>Fallback while minimum is unmet</dt><dd>{formatAmount(plan.wait.rate)}% of remaining funds per minute</dd></div>
        <div><dt>Fallback rounding floor</dt><dd>0.00000001 CKB per minute</dd></div>
      </>}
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
    <h3 id="treasury-review-title">{review.action === 'create' ? 'Check your treasury setup.' : 'Return your test CKB.'}</h3>
    {review.action === 'create' && <TreasuryReviewGrid plan={review.plan} />}
    <dl className="treasury-facts">
      {review.action !== 'create' && <div><dt>Treasury</dt><dd>{review.plan.name}</dd></div>}
      {review.action === 'create' ? <>
        <div><dt>CKB held for setup</dt><dd>{formatAmount(review.storage)} CKB</dd></div>
      </> : <div><dt>Returning to JoyID, after the fee</dt><dd>{formatAmount(review.returning - review.fee)} CKB</dd></div>}
      <div><dt>Network fee</dt><dd>{formatAmount(review.fee)} CKB</dd></div>
    </dl>
    <p>{review.action === 'create' ? 'This transaction records your plan on CKB testnet. After confirmation, you can share its address to receive your contract payment.' : 'Your treasury identity and plan stay in place. The test CKB in this treasury returns to your JoyID wallet.'}</p>
    <p className="treasury-review-note">{review.enforced ? 'This is an irreversible testnet salary commitment. The reserve cannot be withdrawn or destroyed. Only earned allowances may be released to the Tap-operated Fiber spending wallet below; Tap holds those released funds for payments.' : 'Salary limits and automatic payments are not active. This setup remains under your control.'}</p>
    {review.enforced && <p className="wallet-address">{review.enforced.beneficiary}</p>}
    <div className="treasury-actions">
      <button className="primary" disabled={busy} onClick={onApprove}>{busy ? 'Waiting for JoyID…' : 'Approve in JoyID'}</button>
      <button className="secondary" disabled={busy} onClick={onBack}>Back</button>
    </div>
  </section>
}

function BrowserReview({ plan, busy, onSave, onBack }: { plan: FundingPlan; busy: boolean; onSave: () => void; onBack: () => void }) {
  return <section className="treasury-review" aria-labelledby="browser-review-title">
    <h3 id="browser-review-title">Check your treasury setup.</h3>
    <TreasuryReviewGrid plan={plan} />
    <p>Your treasury details will be saved in this browser, ready to view in your list.</p>
    <p className="treasury-review-note">This saves a plan. A deposit address and automatic payments are not active.</p>
    <div className="treasury-actions flow-form-actions">
      <div><button type="button" className="header-mark header-icon form-action-icon flow-back-icon" aria-label="Back" title="back" aria-describedby="review-back-help" disabled={busy} onClick={onBack}><ArrowLeft strokeWidth={2.5} aria-hidden="true" /></button><p className="flow-help" id="review-back-help">Return to the form and keep your changes.</p></div>
      <div><button type="button" className="header-mark header-icon form-action-icon" aria-label={busy ? 'Saving…' : 'Save treasury'} title={busy ? 'saving…' : 'save treasury'} aria-describedby="review-save-help" disabled={busy} onClick={onSave}>{busy ? <LoaderCircle className="wallet-spinner" strokeWidth={2.5} aria-hidden="true" /> : <Save strokeWidth={2.5} aria-hidden="true" />}</button><p className="flow-help" id="review-save-help">Save this treasury in this browser.</p></div>
    </div>
  </section>
}

export function TreasuryContent({ wallet, treasury, mode, onNavigate }: {
  wallet: Wallet; treasury: TreasuryManager; mode: 'wallet' | 'setup'; onNavigate: (path: AppPath) => void
}) {
  const draft = useTreasuryDraft()
  const browser = treasury.storageMode === 'browser'
  let enforced = false, enforcementError = ''
  if (!browser) try { enforced = Boolean(enforcedConfig()) } catch (error) { enforcementError = error instanceof Error ? error.message : 'The enforced deployment is not configured.' }
  const hasPending = treasury.storageMode === 'chain' && treasury.pending.length > 0
  const creationPending = treasury.storageMode === 'chain' && treasury.pending.some(record => record.action === 'create')
  const available = browser || network === 'testnet'
  const editing = mode === 'setup' && !treasury.recovering && !creationPending
  const reviewing = mode === 'setup' && treasury.review !== null
  const transition = useTreasuryPageTransition(reviewing, mode === 'setup' && !draft.suspended)
  const backToForm = () => { transition.capture(); treasury.cancelReview() }
  async function copyAddress(address: string) {
    try { await navigator.clipboard.writeText(address); wallet.notify('Treasury address copied.') }
    catch { wallet.notify('Copy failed. Select and copy the treasury address.', 'error') }
  }

  return <section ref={transition.panelRef} className="treasury-panel" aria-labelledby="treasuries-title">
    <div className={`treasury-section-heading${reviewing ? ' treasury-section-heading-review' : ''}`}>
      {reviewing && <button type="button" className="header-mark header-icon form-action-icon flow-back-icon" aria-label="Back to form" title="back" disabled={treasury.busy} onClick={backToForm}><ArrowLeft strokeWidth={2.5} aria-hidden="true" /></button>}
      <div><h2 id="treasuries-title">{reviewing ? 'Review' : mode === 'setup' ? 'New treasury' : 'Treasuries'}</h2></div>
      {available && !reviewing && <div className="treasury-actions">
        {mode === 'setup' ? <button type="button" className="header-mark header-icon form-action-icon" aria-label="reset" title="reset" disabled={treasury.busy || (!editing && !treasury.review)} onClick={() => { treasury.cancelReview(); draft.reset() }}><RotateCcw strokeWidth={2.5} aria-hidden="true" /></button>
          : <button className="secondary treasury-icon-button" aria-label="Refresh treasuries" title="refresh treasuries" disabled={treasury.loading || treasury.busy} onClick={() => void treasury.refreshAll()}><RefreshCw size={17} aria-hidden="true" /></button>}
        {mode === 'wallet' && treasury.accounts.length > 0 && <button className="primary" disabled={treasury.busy || treasury.storageError || creationPending} onClick={() => onNavigate('/wallet/setup')}><Plus size={17} aria-hidden="true" />New treasury</button>}
      </div>}
    </div>
    {!(browser && reviewing) && <div className="treasury-stage-note">
      <strong>{browser ? 'Saved in this browser' : enforced ? 'Testnet salary commitment' : network === 'testnet' ? 'Testnet setup · owner controlled' : 'Treasury setup is available on testnet.'}</strong>
      <p>{browser ? 'Treasury details stay on this browser and device. These saved plans do not hold funds or send payments. Clearing browser data removes them.' : enforced ? 'Future salary stays under the CKB contract. Only earned allowances may move to the Tap-operated Fiber wallet. This first version supports plain testnet CKB and never-destroy plans only. Allowances require the funded operator service.' : network === 'testnet' ? 'Created treasuries are view-only in Tap. Your destruction plan is saved with the treasury. On-chain restrictions, salary limits, and Fiber payments are still being built. Only testnet CKB is supported.' : 'Salary enforcement is still being built. Mainnet treasury creation is not available yet.'}</p>
    </div>}
    {treasury.storageError && <p className="treasury-empty">{browser ? 'Browser-saved treasuries could not be read. Allow browser storage and retry.' : 'Saved transaction history needs attention. Keep this browser data and check your CKB activity before trying another setup.'}</p>}
    {enforcementError && <p className="treasury-empty" role="alert">{enforcementError}</p>}
    {mode === 'setup' && (editing || treasury.review) && available && <TreasurySetupForm
      storageMode={treasury.storageMode}
      busy={treasury.busy} blocked={treasury.storageError || Boolean(enforcementError)}
      review={treasury.review ? treasury.storageMode === 'browser'
        ? <BrowserReview plan={treasury.review} busy={treasury.busy} onSave={treasury.approve} onBack={backToForm} />
        : <Review review={treasury.review} busy={treasury.busy} onApprove={treasury.approve} onBack={backToForm} /> : null}
      onPrepare={plan => { transition.capture(); void treasury.prepare(plan) }} onCancel={() => onNavigate('/wallet')}
      onError={message => wallet.notify(message, 'error')}
    />}
    {treasury.storageMode === 'chain' && treasury.pending.length > 0 && <div className="treasury-pending-list" aria-label="Transactions awaiting confirmation">
      {treasury.pending.map(record => <article className="treasury-pending" key={record.hash}>
        <h3>{record.action === 'create' ? 'Creating your treasury' : 'Returning test CKB'}</h3>
        <p>{treasury.statuses[record.hash] || 'Checking transaction status.'}</p>
        <a className="treasury-transaction-link" href={`${explorerURL}/transaction/${record.hash}`} target="_blank" rel="noopener noreferrer">View transaction <ArrowUpRight size={14} aria-hidden="true" /></a>
        <div className="treasury-actions"><button className="secondary" disabled={treasury.busy} onClick={() => void treasury.checkPending()}>Check status</button>{record.action === 'create' && <button className="secondary" disabled={treasury.busy} onClick={() => void treasury.retry(record)}>Retry same transaction</button>}</div>
      </article>)}
    </div>}
    {mode === 'wallet' && treasury.storageMode === 'chain' && <div className="treasury-list" aria-busy={treasury.loading}>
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
    {mode === 'wallet' && treasury.storageMode === 'browser' && <div className="treasury-list" aria-busy={treasury.loading}>
      {treasury.accounts.map(account => <article className="treasury-account treasury-browser-account" data-storage="browser" key={account.id} aria-label={`Treasury ${account.plan.name}`}>
        <span className="treasury-kicker">saved in this browser</span><h3>{account.plan.name}</h3>
        <dl className="treasury-facts"><PlanFacts plan={account.plan} /><div><dt>Saved</dt><dd><time dateTime={new Date(account.createdAt).toISOString()}>{new Date(account.createdAt).toLocaleString()}</time></dd></div></dl>
        <div className="wallet-address-label treasury-preview-address"><span>Tap address · preview only</span><p>For UI design only. Do not send funds to this address.</p><span className="wallet-address">{account.previewAddress}</span></div>
      </article>)}
    </div>}
    {mode === 'wallet' && available && !treasury.accounts.length && !hasPending && <p className="treasury-empty">{treasury.loading ? 'Looking for your treasuries…' : treasury.loadError ? 'Treasury list unavailable. Use refresh to try again.' : browser ? 'Your saved treasuries will appear here.' : 'Your confirmed treasuries will appear here.'}</p>}
  </section>
}
