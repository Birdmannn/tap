import { useState } from 'react'
import type { FormEvent, InputHTMLAttributes, ReactNode } from 'react'
import { Check, ChevronDown, LoaderCircle, X } from 'lucide-react'
import { formatAmount, intervals, parseAmount } from './treasury'
import type { FundingPlan, SavingsPolicy } from './treasury'
import { paymentForBalance } from './treasuryFlow'

function Choices<T extends string>({ title, help, name, value, options, disabled, onChange }: {
  title: string; help: string; name: string; value: T; disabled: boolean; onChange: (value: T) => void
  options: { value: T; label: string; help: string }[]
}) {
  return <fieldset className="flow-choices" aria-describedby={`${name}-help`}>
    <legend>{title}</legend>
    <p className="flow-help" id={`${name}-help`}>{help}</p>
    <div className="flow-choice-options">{options.map(option => <label className="flow-choice" key={option.value}>
      <input type="radio" name={name} value={option.value} aria-label={option.label} checked={value === option.value} disabled={disabled} onChange={() => onChange(option.value)} />
      <span className="flow-choice-copy"><span className="flow-choice-title">{option.label}<span className="flow-choice-dot" aria-hidden="true" /></span><small>{option.help}</small></span>
    </label>)}</div>
  </fieldset>
}

function Field({ id, label, help, children }: { id: string; label: string; help: string; children: ReactNode }) {
  return <div className="flow-field"><label htmlFor={id}>{label}</label><p className="flow-help" id={`${id}-help`}>{help}</p>{children}</div>
}

function NumericInput({ integer = false, onValueChange, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value'> & {
  value: string; integer?: boolean; onValueChange: (value: string) => void
}) {
  return <input {...props} type="text" inputMode={integer ? 'numeric' : 'decimal'} pattern={integer ? '[0-9]+' : '[0-9]+([.][0-9]{1,8})?'} onChange={event => {
    const value = event.currentTarget.value
    // Reject invalid edits (including paste), rather than silently changing an
    // amount such as "1e3" into "13". Empty/unfinished decimals remain editable.
    if ((integer ? /^\d*$/ : /^\d*(?:\.\d{0,8})?$/).test(value)) onValueChange(value)
  }} />
}

function curveData(deposit: string, payment: string, minimum: string, mode: SavingsPolicy['mode'], curve: SavingsPolicy['curve']) {
  try {
    const reference = parseAmount(deposit)
    const start = parseAmount(payment)
    const floor = parseAmount(minimum)
    const plan: FundingPlan = { name: 'Curve', initialDeposit: reference.toString(), payment: start.toString(), interval: 1, startMode: 'cap', startAt: 0, savings: { mode, curve, minimum: floor.toString() }, destroyAt: null }
    const points = Array.from({ length: 61 }, (_, i) => {
      const balance = reference - (reference - floor) * BigInt(i) / 60n
      const amount = paymentForBalance(plan, balance)
      return `${20 + i * 6},${124 - Number(amount) / Number(start) * 96}`
    }).join(' ')
    return { points, floorY: 124 - Number(floor) / Number(start) * 96, half: formatAmount(paymentForBalance(plan, reference / 2n)) }
  } catch { return null }
}

function CurvePreview({ deposit, payment, minimum, mode, curve }: { deposit: string; payment: string; minimum: string; mode: SavingsPolicy['mode']; curve: SavingsPolicy['curve'] }) {
  const data = curveData(deposit, payment, minimum, mode, curve)
  if (!data) return <p className="flow-preview-empty">Enter your deposit minimum, starting payment and minimum payment to see the curve.</p>
  return <figure className="flow-curve-preview" aria-label="Payment curve preview">
    <div className="flow-curve-heading"><span>{curve === 'linear' ? 'a steady slope.' : 'a softer landing.'}</span><span>{mode}</span></div>
    <svg viewBox="0 0 400 156" role="img" aria-label={`${curve} payment curve, flattening at the minimum payment`}>
      <line x1="20" y1="124" x2="380" y2="124" className="flow-chart-axis" />
      <line x1="20" y1={data.floorY} x2="380" y2={data.floorY} className="flow-chart-floor" />
      <polyline points={data.points} className="flow-chart-curve" />
      <circle cx="20" cy="28" r="4" fill="currentColor" />
      <text x="20" y="150">at the deposit minimum</text><text x="380" y="150" textAnchor="end">near empty</text>
    </svg>
    <figcaption>At half your initial deposit minimum, the payment would be <strong>{data.half} CKB</strong> per delivery. The dotted line is your minimum payment; the final payment can be smaller if less remains.</figcaption>
  </figure>
}

export default function TreasurySetupForm({ busy, blocked, review, onPrepare, onCancel, onError }: {
  busy: boolean; blocked: boolean; review: ReactNode; onPrepare: (plan: FundingPlan) => void; onCancel: () => void; onError: (message: string) => void
}) {
  const [name, setName] = useState('')
  const [deposit, setDeposit] = useState('')
  const [payment, setPayment] = useState('')
  const [frequency, setFrequency] = useState('day')
  const [customInterval, setCustomInterval] = useState('60')
  const [startMode, setStartMode] = useState<FundingPlan['startMode']>('cap')
  const [starts, setStarts] = useState('')
  const [savings, setSavings] = useState(false)
  const [savingsMode, setSavingsMode] = useState<SavingsPolicy['mode']>('capped')
  const [curve, setCurve] = useState<SavingsPolicy['curve']>('linear')
  const [minimum, setMinimum] = useState('')
  const [destruction, setDestruction] = useState('never')
  const [ends, setEnds] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    try {
      const startAt = startMode === 'time' ? Math.floor(new Date(starts).getTime() / 1000) : 0
      if (startMode === 'time' && (!Number.isSafeInteger(startAt) || startAt <= Math.floor(Date.now() / 1000))) throw new Error('Choose a future start time.')
      const destroyAt = destruction === 'never' ? null : Math.floor(new Date(ends).getTime() / 1000)
      if (destroyAt !== null && (!Number.isSafeInteger(destroyAt) || destroyAt <= Math.floor(Date.now() / 1000))) throw new Error('Choose a future destruction date, or select never.')
      onPrepare({
        name, initialDeposit: parseAmount(deposit).toString(), payment: parseAmount(payment).toString(),
        interval: frequency === 'custom' ? Number(customInterval) : intervals[frequency as keyof typeof intervals],
        startMode, startAt, destroyAt,
        savings: savings ? { mode: savingsMode, curve, minimum: parseAmount(minimum).toString() } : null,
      })
    } catch (cause) { onError(cause instanceof Error ? cause.message : 'Check your treasury details.') }
  }

  if (review) return review
  return <form className="treasury-form treasury-flow-form" aria-label="New treasury" onSubmit={submit}>
    <p className="flow-intro">A little now. A little later.<span>Set the rhythm your income will follow. Your plan is public on CKB testnet.</span></p>
    <section className="flow-section" aria-labelledby="flow-funding-title">
      <span className="flow-section-number" aria-hidden="true">01</span>
      <div className="flow-section-body"><h3 id="flow-funding-title">give it a beginning.</h3>
        <Field id="treasury-name" label="Treasury name" help="A name to help you recognise this treasury. Anyone can read it, so leave out private details.">
          <input id="treasury-name" aria-describedby="treasury-name-help" autoComplete="off" maxLength={64} required value={name} onChange={event => setName(event.target.value)} placeholder="My next chapter" disabled={busy} />
        </Field>
        <Field id="treasury-deposit" label="Initial deposit minimum (CKB)" help="Payments wait until confirmed deposits reach this amount. This starts the plan once; going below it later will not stop payments. Setup storage and fees do not count.">
          <div className="flow-amount"><NumericInput id="treasury-deposit" aria-describedby="treasury-deposit-help" autoComplete="off" required value={deposit} onValueChange={setDeposit} placeholder="1000" disabled={busy} /><span aria-hidden="true">CKB</span></div>
        </Field>
      </div>
    </section>
    <section className="flow-section" aria-labelledby="flow-rhythm-title">
      <span className="flow-section-number" aria-hidden="true">02</span>
      <div className="flow-section-body"><h3 id="flow-rhythm-title">find your rhythm.</h3>
        <div className="treasury-form-grid">
          <Field id="treasury-payment" label="Starting payment (CKB)" help="How much you receive each delivery, not per day. Without savings, this amount stays fixed. It must fit within your deposit minimum.">
            <div className="flow-amount"><NumericInput id="treasury-payment" aria-describedby="treasury-payment-help" autoComplete="off" required value={payment} onValueChange={setPayment} placeholder="10" disabled={busy} /><span aria-hidden="true">CKB</span></div>
          </Field>
          <Field id="treasury-frequency" label="Delivery frequency" help="How often a payment becomes due. The first payment comes one full interval after the plan starts. A faster frequency pays the starting amount more often.">
            <div className="flow-select"><select id="treasury-frequency" aria-describedby="treasury-frequency-help" value={frequency} onChange={event => setFrequency(event.target.value)} disabled={busy}>
              {Object.keys(intervals).map(interval => <option value={interval} key={interval}>Every {interval}</option>)}<option value="custom">Custom interval</option>
            </select><ChevronDown size={16} strokeWidth={2.5} aria-hidden="true" /></div>
          </Field>
        </div>
        {frequency === 'custom' && <Field id="treasury-custom" label="Seconds between deliveries" help="Choose a whole number of seconds, from 1 second to 365 days (31,536,000 seconds).">
          <NumericInput id="treasury-custom" aria-describedby="treasury-custom-help" integer autoComplete="off" required value={customInterval} onValueChange={setCustomInterval} disabled={busy} />
        </Field>}
        <Choices title="Planned start" help="Choose what starts the clock. The initial deposit minimum is required for either option." name="treasury-start-mode" value={startMode} disabled={busy} onChange={setStartMode} options={[
          { value: 'cap', label: 'start-cap', help: 'Start as soon as confirmed funds reach your initial deposit minimum.' },
          { value: 'time', label: 'start time', help: 'Wait for your chosen time and the deposit minimum. If funding arrives late, start then.' },
        ]} />
        {startMode === 'time' && <Field id="treasury-start" label="Start time" help="Choose a future time in your local timezone. No payment is due before this time or before the treasury is funded.">
          <input id="treasury-start" aria-describedby="treasury-start-help" type="datetime-local" required value={starts} onChange={event => setStarts(event.target.value)} disabled={busy} />
        </Field>}
      </div>
    </section>
    <section className="flow-section" aria-labelledby="flow-savings-title">
      <span className="flow-section-number" aria-hidden="true">03</span>
      <div className="flow-section-body"><h3 id="flow-savings-title">make it last.</h3>
        <label className="flow-toggle" htmlFor="treasury-savings"><span>savings</span><input id="treasury-savings" type="checkbox" role="switch" aria-label="Savings" aria-describedby="treasury-savings-help" checked={savings} onChange={event => setSavings(event.target.checked)} disabled={busy} /><span className="flow-toggle-track" aria-hidden="true"><span /></span></label>
        <p className="flow-help" id="treasury-savings-help">Let payments get smaller as your balance falls, and grow again when you add funds. Switch this off for a fixed payment every delivery.</p>
        {savings && <div className="flow-savings-options">
          <Choices title="When more money arrives" help="Your initial deposit minimum is the reference balance. A deposit changes future payments without restarting the clock." name="treasury-savings-mode" value={savingsMode} disabled={busy} onChange={setSavingsMode} options={[
            { value: 'dynamic', label: 'dynamic', help: 'Payments can grow above the starting amount when the balance rises above the deposit minimum.' },
            { value: 'capped', label: 'capped', help: 'Payments can recover as you add funds, but never rise above the starting amount.' },
          ]} />
          <Choices title="Payment curve" help="Choose how payments respond to the remaining balance, rather than a fixed countdown." name="treasury-curve" value={curve} disabled={busy} onChange={setCurve} options={[
            { value: 'linear', label: 'linear', help: 'Payments follow your balance in proportion: half the reference balance means half the starting payment, until the minimum.' },
            { value: 'steep', label: 'steep, then steady', help: 'Payments fall faster at first: half the reference balance means a quarter of the starting payment, until the minimum.' },
          ]} />
          <Field id="treasury-minimum" label="Minimum payment (CKB)" help="The curve levels out here. You receive at least this amount per delivery while enough remains. Choose an amount no higher than your starting payment.">
            <div className="flow-amount"><NumericInput id="treasury-minimum" aria-describedby="treasury-minimum-help" autoComplete="off" required value={minimum} onValueChange={setMinimum} placeholder="1" disabled={busy} /><span aria-hidden="true">CKB</span></div>
          </Field>
          <CurvePreview deposit={deposit} payment={payment} minimum={minimum} mode={savingsMode} curve={curve} />
        </div>}
      </div>
    </section>
    <section className="flow-section" aria-labelledby="flow-lifetime-title">
      <span className="flow-section-number" aria-hidden="true">04</span>
      <div className="flow-section-body"><h3 id="flow-lifetime-title">give it time.</h3>
        <Field id="treasury-lifespan" label="Treasury lifespan" help="Choose never to keep destruction unavailable in Tap, or set the earliest date it may be allowed. This does not set a salary end date. Created treasuries are view-only.">
          <div className="flow-select"><select id="treasury-lifespan" aria-describedby="treasury-lifespan-help" value={destruction} onChange={event => setDestruction(event.target.value)} disabled={busy}>
            <option value="never">Never destroy</option><option value="date">Set a destruction date</option>
          </select><ChevronDown size={16} strokeWidth={2.5} aria-hidden="true" /></div>
        </Field>
        {destruction === 'date' && <Field id="treasury-destroy-at" label="Earliest destruction date" help="Choose a future date after your planned start. Destruction itself is not enabled yet, and this date will be recorded with your plan.">
          <input id="treasury-destroy-at" aria-describedby="treasury-destroy-at-help" type="datetime-local" required value={ends} onChange={event => setEnds(event.target.value)} disabled={busy} />
        </Field>}
      </div>
    </section>
    <div className="treasury-actions flow-form-actions">
      <div><button className="header-mark header-icon form-action-icon flow-review-icon" disabled={busy || blocked} type="submit" aria-label={busy ? 'Preparing review…' : 'Review setup'} title={busy ? 'preparing review…' : 'review setup'} aria-describedby="flow-review-help">{busy ? <LoaderCircle className="wallet-spinner" strokeWidth={2.5} aria-hidden="true" /> : <Check strokeWidth={2.5} aria-hidden="true" />}</button><p id="flow-review-help" className="flow-help">Check your plan, storage cost and fee before approving anything in JoyID.</p></div>
      <div><button className="header-mark header-icon form-action-icon flow-cancel-icon" type="button" aria-label="Cancel" title="cancel" disabled={busy} onClick={onCancel} aria-describedby="flow-cancel-help"><X strokeWidth={2.5} aria-hidden="true" /></button><p id="flow-cancel-help" className="flow-help">Close setup. If you made changes, you can return to them or quit.</p></div>
    </div>
  </form>
}
