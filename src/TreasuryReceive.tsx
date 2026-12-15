import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, FileText, LoaderCircle, RotateCcw } from 'lucide-react'
import InvoicePreview from './InvoicePreview'
import type { TreasuryAccount } from './treasury'
import type { Wallet } from './wallet'
import { formatAmount, parseAmount } from './treasury'
import { nodePublicKey } from './treasuryRecipient'
import { cancelDepositInvoice, createDepositInvoice, depositInvoiceStatus, receiveInfo } from './depositApi'
import type { DepositInvoice, FiberReceiveInfo } from './depositApi'
import TapSelect from './TapSelect'
import {useHeaderErrors} from './useHeaderErrors'

export default function TreasuryReceive({ treasury, notify, onClose }: { treasury: TreasuryAccount; notify: Wallet['notify']; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null), controller = useRef<AbortController | null>(null), latestNotify = useRef(notify)
  const [info,setInfo] = useState<FiberReceiveInfo | null>(null), [problem,setProblem] = useState(''), [amount,setAmount] = useState(''), [busy,setBusy] = useState(false), [invoice,setInvoice] = useState<DepositInvoice | null>(null)
  const enforced = Boolean(treasury.reserve)
  const typeHash = treasury.state.cellOutput.type?.hash()
  useHeaderErrors([problem],notify,typeHash)
  useLayoutEffect(() => {
    latestNotify.current = notify
  },[notify])
  useLayoutEffect(() => {
    panel.current?.closest('.header-setup-surface')?.scrollTo({top:0,behavior:'instant'})
    panel.current?.querySelector('button')?.focus({preventScroll:true})
  },[])
  useEffect(() => {
    const abort = new AbortController()
    let retry:ReturnType<typeof setTimeout>
    const load=()=>{void receiveInfo(abort.signal).then(data => {
      if (data.network !== 'testnet' || !data.assets?.some(a => a.id === 'ckb')) throw new Error('The receive service is on an unsupported network.')
      data.nodePublicKey = nodePublicKey(data.nodePublicKey)
      setInfo(data)
      setProblem('')
    }).catch(error => { if (!abort.signal.aborted){setProblem(error instanceof Error ? error.message : 'Fiber receiving is unavailable.');retry=setTimeout(load,5000)} })}
    load()
    return () => { abort.abort(); controller.current?.abort();clearTimeout(retry) }
  },[])
  useEffect(() => {
    if (!invoice || ['funded','cancelled'].includes(invoice.status)) return
    const abort = new AbortController()
    const timer = window.setInterval(() => {
      void depositInvoiceStatus(invoice.id,abort.signal).then(next => {
        if (next.id !== invoice.id || next.invoice !== invoice.invoice || next.amount !== invoice.amount || next.asset !== 'ckb') throw new Error('Invoice status did not match this deposit.')
        setInvoice(previous => previous?.id === next.id ? next : previous)
      }).catch(() => { /* Keep the invoice and its last confirmed status during an outage. */ })
    },5000)
    return () => { abort.abort(); clearInterval(timer) }
  },[invoice])
  useEffect(() => {
    if (!enforced || !typeHash) return
    const abort=new AbortController()
    try {
      const saved=JSON.parse(sessionStorage.getItem(`tap.deposit.request.v1:${typeHash}`) ?? 'null') as {id:string;amount:string} | null
      if (saved && typeof saved.id==='string' && /^[1-9]\d*$/.test(saved.amount)) {
        void depositInvoiceStatus(saved.id,abort.signal).then(result=>{
          if(result.id!==saved.id || result.amount!==saved.amount || result.asset!=='ckb' || !result.invoice.startsWith('fibt1'))throw new Error('Saved invoice mismatch.')
          if(result.status!=='funded'){setAmount(formatAmount(saved.amount));setInvoice(result)}
          else sessionStorage.removeItem(`tap.deposit.request.v1:${typeHash}`)
        }).catch(()=>{ /* Retrying the same amount reuses the saved request ID. */ })
      }
    } catch { /* No saved request to resume. */ }
    return()=>abort.abort()
  },[enforced,typeHash])
  async function generate() {
    if (busy || !enforced || !typeHash || !info?.depositsEnabled) return
    try {
      const value = parseAmount(amount).toString(), key = `tap.deposit.request.v1:${typeHash}`
      let saved: {id:string;amount:string} | undefined
      try { saved=invoice && ['cancelled','funded'].includes(invoice.status) ? undefined : JSON.parse(sessionStorage.getItem(key) ?? 'null') } catch { /* Start a new durable request below. */ }
      if (!saved || saved.amount !== value || typeof saved.id !== 'string') saved={id:crypto.randomUUID(),amount:value}
      sessionStorage.setItem(key,JSON.stringify(saved))
      setBusy(true); controller.current=new AbortController()
      const result=await createDepositInvoice(typeHash,saved.id,value,controller.current.signal)
      if (result.id!==saved.id || result.amount!==value || result.asset!=='ckb' || !result.invoice.startsWith('fibt1')) throw new Error('The service returned an unexpected deposit invoice.')
      setInvoice(result); latestNotify.current('fiber invoice generated')
    } catch(error) { if (!controller.current?.signal.aborted) latestNotify.current(error instanceof Error ? error.message : 'Invoice generation failed. Retry the same request.','error') }
    finally { if (!controller.current?.signal.aborted) setBusy(false) }
  }
  async function resetInvoice() {
    if (busy || !invoice || !typeHash) return
    const previous = invoice
    controller.current = new AbortController()
    setBusy(true)
    try {
      if (!['funded','cancelled'].includes(previous.status)) {
        const result = await cancelDepositInvoice(previous.id, controller.current.signal)
        if (result.id !== previous.id || result.invoice !== previous.invoice || result.amount !== previous.amount || result.asset !== previous.asset || result.status !== 'cancelled') throw new Error('Invoice cancellation was not confirmed. Retry reset.')
      }
      sessionStorage.removeItem(`tap.deposit.request.v1:${typeHash}`)
      setInvoice(null)
      latestNotify.current('invoice reset')
      requestAnimationFrame(()=>panel.current?.querySelector<HTMLInputElement>('#receive-amount')?.focus({preventScroll:true}))
    } catch (error) {
      if (!controller.current.signal.aborted) latestNotify.current(error instanceof Error ? error.message : 'Invoice reset failed. Retry reset.', 'error')
    } finally { if (!controller.current.signal.aborted) setBusy(false) }
  }
  const status = invoice?.status === 'cancelled' ? 'invoice cancelled or expired. you can generate another invoice.' : invoice?.status === 'funded' ? 'deposit confirmed on-chain; the treasury will apply its schedule.' : invoice && ['paid','submitting','funding','unknown'].includes(invoice.status) ? 'payment received; waiting for treasury funding confirmation.' : 'waiting for payment.'
  return <section ref={panel} className="treasury-panel treasury-config-panel treasury-receive-panel" aria-label={`Fiber receive for ${treasury.plan.name}`}>
    <div className="treasury-section-heading treasury-section-heading-review"><button type="button" className="header-mark header-icon form-action-icon flow-back-icon" aria-label="Close Fiber receive" title="back" onClick={onClose}><ArrowLeft strokeWidth={2.5} aria-hidden="true" /></button><h2>Receive</h2></div>
    <div className="treasury-form treasury-flow-form">
      <p className="flow-intro">fund your next rhythm.<span>{treasury.plan.name}</span></p>
      <div className="flow-field"><label htmlFor="treasury-receive-node">Tap receiving node</label><p className="flow-help">This is Tap’s shared Fiber node. Generate an invoice below so your payment is assigned to this treasury. Sending to the public key alone does not identify your treasury.</p><output className="receive-public-key" id="treasury-receive-node">{info?.nodePublicKey ?? (problem ? 'unavailable' : 'connecting…')}</output></div>
      <form onSubmit={event => {event.preventDefault();void generate()}} aria-label="Generate treasury invoice">
        <div className="treasury-form-grid">
          <div className="flow-field"><label htmlFor="receive-amount">Amount</label><p className="flow-help">How much to deposit, in the selected token. The invoice must cover the treasury’s minimum on-chain output.</p><input id="receive-amount" inputMode="decimal" autoComplete="off" required value={amount} placeholder="100" onChange={event=>{if (/^\d*(?:\.\d{0,8})?$/.test(event.target.value)) setAmount(event.target.value)}} disabled={busy || Boolean(invoice && !['cancelled','funded'].includes(invoice.status))} /></div>
          <div className="flow-field"><label htmlFor="receive-token">Token</label><p className="flow-help" id="receive-token-help">CKB on testnet is currently supported. Other tokens require matching treasury and channel support.</p><TapSelect id="receive-token" aria-describedby="receive-token-help" value="ckb" onChange={()=>{}} disabled={busy || Boolean(invoice && !['cancelled','funded'].includes(invoice.status))} options={[{value:'ckb',label:'CKB · testnet'}]}/></div>
        </div>
        {!enforced ? <p className="flow-help receive-availability">Fiber deposits require a confirmed salary treasury.</p> : info&&!info.depositsEnabled&&<p className="flow-help receive-availability">Treasury invoice generation is not enabled yet.</p>}
        {(!invoice || ['cancelled','funded'].includes(invoice.status)) && <div className="receive-generate"><button className="header-mark header-icon form-action-icon" type="submit" aria-label="generate invoice" title="generate invoice" disabled={busy || !enforced || !info?.depositsEnabled}>{busy ? <LoaderCircle className="wallet-spinner" strokeWidth={2.5} /> : <FileText strokeWidth={2.5} />}</button><p className="flow-help">generate invoice</p></div>}
      </form>
      {invoice && <div className="receive-invoice"><InvoicePreview key={invoice.id} value={invoice.invoice} label={`${formatAmount(invoice.amount)} CKB invoice`} notify={notify} action={<button type="button" className="header-mark header-icon form-action-icon" aria-label="reset invoice" title="reset invoice" disabled={busy || !['open','cancelled','funded'].includes(invoice.status)} onClick={()=>void resetInvoice()}>{busy ? <LoaderCircle className="wallet-spinner" strokeWidth={2.5} aria-hidden="true" /> : <RotateCcw strokeWidth={2.5} aria-hidden="true" />}</button>} /><p className="flow-help" role="status">{status}</p></div>}
      <p className="flow-help">A paid Fiber invoice waits for on-chain treasury funding. It is not immediately spendable salary.</p>
    </div>
  </section>
}
