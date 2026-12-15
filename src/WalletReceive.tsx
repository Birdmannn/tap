import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,Copy,FileText,LoaderCircle,RotateCcw} from 'lucide-react'
import type {Wallet} from './wallet'
import type {WalletReceiveInfo,WalletReceiveInvoice} from './walletTransfer'
import {walletReceiveInfo,walletReceiveInvoice,walletInvoiceStatus,resetWalletInvoice} from './depositApi'
import {nodeReadSession} from './nodeReadSession'
import {parseAmount} from './treasury'
import InvoicePreview from './InvoicePreview'

export default function WalletReceive({wallet,source,onClose}:{wallet:Wallet;source:string;onClose:()=>void}){
  const panel=useRef<HTMLElement>(null),alive=useRef(true),lock=useRef(false)
  const [info,setInfo]=useState<WalletReceiveInfo|null>(null),[method,setMethod]=useState('invoice'),[amount,setAmount]=useState(''),[invoice,setInvoice]=useState<WalletReceiveInvoice|null>(null),[busy,setBusy]=useState(false),[problem,setProblem]=useState('')
  const savedKey=`tap.wallet.receive.v1:${wallet.address}:${source}`
  useLayoutEffect(()=>{panel.current?.closest('.header-setup-surface')?.scrollTo({top:0,behavior:'instant'});panel.current?.querySelector('button')?.focus({preventScroll:true})},[])
  useEffect(()=>{
    alive.current=true;const abort=new AbortController()
    if(wallet.address)void walletReceiveInfo(wallet.address,source,nodeReadSession(wallet.address,source)?.token,abort.signal).then(value=>{if(value.source!==source)throw new Error('Receive wallet did not match.');setInfo(value)}).catch(error=>{if(!abort.signal.aborted)setProblem(error instanceof Error?error.message:'Receiving is unavailable.')})
    try{const saved=JSON.parse(sessionStorage.getItem(savedKey)??'null');if(saved?.id)void walletInvoiceStatus(saved.id,abort.signal).then(next=>{if(next.source!==source)throw new Error('Saved receive wallet mismatch.');setInvoice(next);setAmount(saved.amount)}).catch(()=>{})}catch{/* Saved recovery data is optional. */}
    return()=>{alive.current=false;abort.abort()}
  },[wallet.address,source,savedKey])
  useEffect(()=>{
    if(!invoice||['paid','cancelled'].includes(invoice.status))return
    const abort=new AbortController(),timer=setInterval(()=>{void walletInvoiceStatus(invoice.id,abort.signal).then(next=>{if(next.id!==invoice.id||next.invoice!==invoice.invoice||next.amount!==invoice.amount)throw new Error('Receive status changed identity.');setInvoice(next)}).catch(()=>{})},3000)
    return()=>{abort.abort();clearInterval(timer)}
  },[invoice])
  async function generate(){
    if(lock.current||!wallet.address||!info?.canInvoice)return
    lock.current=true;setBusy(true);setProblem('')
    try{
      const value=String(parseAmount(amount)),saved=JSON.parse(sessionStorage.getItem(savedKey)??'null')
      if(saved&&saved.value!==value)throw new Error('Reset the saved invoice before changing its amount.')
      const id=saved?.id??crypto.randomUUID();sessionStorage.setItem(savedKey,JSON.stringify({id,value,amount}))
      const next=await walletReceiveInvoice(wallet.address,source,id,value,nodeReadSession(wallet.address,source)?.token)
      if(next.source!==source||next.amount!==value)throw new Error('Receive invoice did not match.')
      if(alive.current)setInvoice(next)
    }catch(error){const message=error instanceof Error?error.message:'Invoice creation failed.';if(alive.current){setProblem(message);wallet.notify(message,'error')}}
    finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  async function reset(){
    if(lock.current)return
    lock.current=true;setBusy(true)
    try{
      if(invoice?.status==='paid'){sessionStorage.removeItem(savedKey);if(alive.current){setInvoice(null);setProblem('')}return}
      const saved=JSON.parse(sessionStorage.getItem(savedKey)??'null'),id=invoice?.id??saved?.id
      if(id){const result=await resetWalletInvoice(id);if(result.status!=='cancelled')throw new Error('This invoice has been paid or is being received and cannot be reset.')}
      sessionStorage.removeItem(savedKey);if(alive.current){setInvoice(null);setProblem('')}
    }catch(error){if(alive.current)setProblem(error instanceof Error?error.message:'Invoice reset failed.')}
    finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  const copy=async(value:string)=>{try{await navigator.clipboard.writeText(value);wallet.notify('receive details copied')}catch{wallet.notify('copy failed','error')}}
  return <section ref={panel} className="treasury-panel treasury-config-panel wallet-transfer-panel" aria-label="Receive wallet funds">
    <div className="treasury-section-heading treasury-section-heading-review"><button type="button" className="header-mark header-icon form-action-icon flow-back-icon" aria-label="Close wallet receive" title="back" onClick={onClose}><ArrowLeft strokeWidth={2.5}/></button><h2>Receive</h2></div>
    <div className="treasury-form treasury-flow-form">
      <div className="flow-field"><label htmlFor="wallet-receive-method">Receive with</label><p className="flow-help">Receive into {source==='tap'?'your Tap wallet':'your selected node'}. These funds do not enter a salary treasury.</p><select id="wallet-receive-method" value={method} onChange={event=>setMethod(event.target.value)}><option value="invoice">Fiber invoice</option>{info?.keysend&&<option value="keysend">Fiber keysend</option>}{info?.onchainAddress&&<option value="onchain">On-chain CKB</option>}</select></div>
      {info&&<p className="flow-help">{info.help}</p>}
      {method==='invoice'?<>
        {!invoice?<form onSubmit={event=>{event.preventDefault();void generate()}}>
          <div className="flow-field"><label htmlFor="wallet-receive-amount">Amount (CKB)</label><p className="flow-help">The sender will pay this exact amount. Share the invoice text or QR code.</p><input id="wallet-receive-amount" inputMode="decimal" value={amount} onChange={event=>{if(/^\d*(?:\.\d{0,8})?$/.test(event.target.value))setAmount(event.target.value)}} disabled={busy}/></div>
          <div className="flow-form-actions wallet-transfer-actions">
            <div>
              <button type="submit" className="header-mark header-icon form-action-icon" aria-label="generate wallet invoice" title="generate invoice" disabled={busy||!info?.canInvoice}>{busy?<LoaderCircle className="wallet-spinner" strokeWidth={2.5}/>:<FileText strokeWidth={2.5}/>}</button>
              <p className="flow-help">generate invoice</p>
            </div>
          </div>
        </form>:<><InvoicePreview value={invoice.invoice} label="Fiber invoice" notify={wallet.notify} action={<button type="button" className="header-mark header-icon form-action-icon" aria-label={invoice.status==='paid'?'new wallet invoice':'reset wallet invoice'} title={invoice.status==='paid'?'new invoice':'reset'} onClick={()=>void reset()} disabled={busy}><RotateCcw strokeWidth={2.5}/></button>}/><p className="flow-help" role="status">{invoice.status==='paid'?'payment received':invoice.status==='cancelled'?'invoice cancelled':'waiting for payment'}</p></>}
        {info&&!info.canInvoice&&<p className="flow-help" role="status">your node currently permits balance reading only. its operator must enable wallet operations to create invoices.</p>}
      </>:info&&<>
        <div className="flow-field"><label>{method==='keysend'?'Receiving public key':'On-chain funding address'}</label><p className="flow-help">{method==='keysend'?'The sender enters this public key and chooses a CKB amount.':source==='tap'?'This is your Tap wallet deposit address. Deposits are credited after six confirmations and do not enter a salary treasury.':'This address receives on-chain CKB. A deposit here does not immediately increase your channel balance.'}</p><output className="wallet-receive-detail">{method==='keysend'?info.publicKey:info.onchainAddress}</output></div>
        <div className="flow-form-actions wallet-transfer-actions">
          <div>
            <button type="button" className="header-mark header-icon form-action-icon" aria-label="copy wallet receive details" title="copy receive details" onClick={()=>void copy(method==='keysend'?info.publicKey:info.onchainAddress!)}><Copy strokeWidth={2.5}/></button>
            <p className="flow-help">copy {method==='keysend'?'public key':'address'}</p>
          </div>
        </div>
      </>}
      {problem&&<p className="flow-help" role="alert">{problem.toLowerCase()}</p>}
    </div>
  </section>
}
