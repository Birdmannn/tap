import { useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowUpRight, LoaderCircle, Plus, RefreshCw } from 'lucide-react'
import type { Wallet } from './wallet'
import { explorerURL, network } from './wallet'
import { formatAmount, intervals, parseAmount } from './treasury'
import type { TreasuryReview } from './treasury'
import type { useTreasuries } from './useTreasuries'
import type { AppPath } from './navigation'

function cadence(seconds: number) {
  const named = Object.entries(intervals).find(([, value]) => value === seconds)
  return named ? `Every ${named[0]}` : `Every ${seconds.toLocaleString()} seconds`
}

function Review({ review, busy, onApprove, onBack }: { review: TreasuryReview; busy: boolean; onApprove: () => void; onBack: () => void }) {
  return <section className="treasury-review" aria-labelledby="treasury-review-title">
    <span className="treasury-kicker">review</span>
    <h3 id="treasury-review-title">{review.action === 'create' ? 'Check your treasury setup.' : 'Return your test CKB.'}</h3>
    <dl className="treasury-facts">
      <div><dt>Treasury</dt><dd>{review.plan.name}</dd></div>
      {review.action === 'create' ? <>
        <div><dt>Expected payment</dt><dd>{formatAmount(review.plan.budget)} CKB</dd></div>
        <div><dt>Planned salary per day</dt><dd>{formatAmount(review.plan.daily)} CKB</dd></div>
        <div><dt>Planned delivery</dt><dd>{cadence(review.plan.interval)}</dd></div>
        <div><dt>Planned start</dt><dd>{review.plan.startAt ? new Date(review.plan.startAt * 1000).toLocaleString() : 'When funded'}</dd></div>
        <div><dt>Destruction plan</dt><dd>{review.plan.destroyAt === null ? 'Never' : `After ${new Date(review.plan.destroyAt * 1000).toLocaleString()}`}</dd></div>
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
  const editing = mode === 'setup' && !treasury.recovering && !treasury.pending.some(record => record.action === 'create')
  const [name, setName] = useState('')
  const [budget, setBudget] = useState('')
  const [daily, setDaily] = useState('')
  const [frequency, setFrequency] = useState('day')
  const [customInterval, setCustomInterval] = useState('60')
  const [starts, setStarts] = useState('')
  const [destruction, setDestruction] = useState('never')
  const [ends, setEnds] = useState('')

  function reviewSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      const startAt = starts ? Math.floor(new Date(starts).getTime() / 1000) : 0
      if (starts && (!Number.isSafeInteger(startAt) || startAt <= Math.floor(Date.now() / 1000))) throw new Error('Choose a future start time, or leave it blank.')
      const destroyAt = destruction === 'never' ? null : Math.floor(new Date(ends).getTime() / 1000)
      if (destroyAt !== null && (!Number.isSafeInteger(destroyAt) || destroyAt <= Math.floor(Date.now() / 1000))) throw new Error('Choose a future destruction date, or select never.')
      void treasury.prepare({
        name, budget: parseAmount(budget).toString(), daily: parseAmount(daily).toString(),
        interval: frequency === 'custom' ? Number(customInterval) : intervals[frequency as keyof typeof intervals], startAt, destroyAt,
      })
    } catch (cause) { wallet.notify(cause instanceof Error ? cause.message : 'Check your treasury details.', 'error') }
  }

  async function copyAddress(address: string) {
    try { await navigator.clipboard.writeText(address); wallet.notify('Treasury address copied.') }
    catch { wallet.notify('Copy failed. Select and copy the treasury address.', 'error') }
  }

  return <section className="treasury-panel" aria-labelledby="treasuries-title">
    <div className="treasury-section-heading">
      <div>{mode === 'wallet' && <span className="treasury-kicker">your next rhythm</span>}<h2 id="treasuries-title">{mode === 'setup' ? 'New treasury' : 'Treasuries'}</h2></div>
      {network === 'testnet' && <div className="treasury-actions">
        <button className="secondary treasury-icon-button" aria-label="Refresh treasuries" title="refresh treasuries" disabled={treasury.loading || treasury.busy} onClick={() => void treasury.refreshAll()}><RefreshCw size={17} aria-hidden="true" /></button>
        {mode === 'wallet' && treasury.accounts.length > 0 && <button className="primary" disabled={treasury.busy || treasury.storageError || treasury.pending.some(record => record.action === 'create')} onClick={() => onNavigate('/wallet/setup')}><Plus size={17} aria-hidden="true" />New treasury</button>}
      </div>}
    </div>
    <div className="treasury-stage-note">
      <strong>{network === 'testnet' ? 'Testnet setup · owner controlled' : 'Treasury setup is available on testnet.'}</strong>
      <p>{network === 'testnet' ? 'Created treasuries are view-only in Tap. Your destruction plan is saved with the treasury. On-chain restrictions, salary limits, and Fiber payments are still being built. Only testnet CKB is supported.' : 'Salary enforcement is still being built. Mainnet treasury creation is not available yet.'}</p>
    </div>
    {treasury.storageError && <p className="treasury-empty">Saved transaction history needs attention. Keep this browser data and check your CKB activity before trying another setup.</p>}
    {mode === 'setup' && (treasury.review ? <Review review={treasury.review} busy={treasury.busy} onApprove={treasury.approve} onBack={treasury.cancelReview} /> : editing && network === 'testnet' && <form className="treasury-form" aria-label="New treasury" onSubmit={reviewSetup}>
      <h3>A place for your next payment.</h3>
      <p>These details become public on CKB testnet.</p>
      <label htmlFor="treasury-name">Treasury name<input id="treasury-name" autoComplete="off" maxLength={64} required value={name} onChange={event => setName(event.target.value)} placeholder="A name you will recognise" disabled={treasury.busy} /></label>
      <div className="treasury-form-grid">
        <label htmlFor="treasury-budget">Expected payment (CKB)<input id="treasury-budget" inputMode="decimal" autoComplete="off" required value={budget} onChange={event => setBudget(event.target.value)} placeholder="1000" disabled={treasury.busy} /></label>
        <label htmlFor="treasury-daily">Salary per day (CKB)<input id="treasury-daily" inputMode="decimal" autoComplete="off" required value={daily} onChange={event => setDaily(event.target.value)} placeholder="10" disabled={treasury.busy} /></label>
        <label htmlFor="treasury-frequency">Delivery frequency<select id="treasury-frequency" value={frequency} onChange={event => setFrequency(event.target.value)} disabled={treasury.busy}>
          {Object.keys(intervals).map(interval => <option value={interval} key={interval}>Every {interval}</option>)}<option value="custom">Custom interval</option>
        </select></label>
        {frequency === 'custom' ? <label htmlFor="treasury-custom">Seconds between deliveries<input id="treasury-custom" type="number" min={1} max={31_536_000} step={1} required value={customInterval} onChange={event => setCustomInterval(event.target.value)} disabled={treasury.busy} /></label> : null}
      </div>
      <label htmlFor="treasury-start">Planned start (optional)<input id="treasury-start" type="datetime-local" value={starts} onChange={event => setStarts(event.target.value)} disabled={treasury.busy} /><small>Leave blank to plan for a start when the treasury is funded.</small></label>
      <label htmlFor="treasury-lifespan">Treasury lifespan<select id="treasury-lifespan" aria-label="Treasury lifespan" aria-describedby="treasury-lifespan-help" value={destruction} onChange={event => setDestruction(event.target.value)} disabled={treasury.busy}>
        <option value="never">Never destroy</option><option value="date">Set a destruction date</option>
      </select><small id="treasury-lifespan-help">The treasury is view-only after creation. Choose never to keep destruction permanently unavailable in Tap.</small></label>
      {destruction === 'date' && <label htmlFor="treasury-destroy-at">Earliest destruction date<input id="treasury-destroy-at" aria-label="Earliest destruction date" aria-describedby="treasury-destruction-help" type="datetime-local" required value={ends} onChange={event => setEnds(event.target.value)} disabled={treasury.busy} /><small id="treasury-destruction-help">Destruction cannot be requested before this date. Destruction itself is not enabled yet.</small></label>}
      <p className="treasury-review-note">Choosing a faster frequency spreads the same daily salary into smaller payments.</p>
      <div className="treasury-actions"><button className="primary" disabled={treasury.busy || treasury.storageError} type="submit">{treasury.busy ? <><LoaderCircle className="wallet-spinner" size={16} aria-hidden="true" />Preparing review…</> : 'Review setup'}</button><button className="secondary" type="button" disabled={treasury.busy} onClick={() => onNavigate('/wallet')}>Cancel</button></div>
    </form>)}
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
          <div><dt>Planned salary per day</dt><dd>{formatAmount(account.plan.daily)} CKB</dd></div>
          <div><dt>Planned delivery</dt><dd>{cadence(account.plan.interval)}</dd></div>
          <div><dt>Destruction plan</dt><dd>{account.plan.destroyAt === null ? 'Never' : `After ${new Date(account.plan.destroyAt * 1000).toLocaleString()}`}</dd></div>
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
