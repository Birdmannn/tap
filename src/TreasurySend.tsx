import { useEffect,useLayoutEffect,useRef,useState } from 'react'
import { ArrowLeft,ArrowUp,Check,LoaderCircle } from 'lucide-react'
import { ccc } from '@ckb-ccc/core'
import { JoyIdA } from '@ckb-ccc/joy-id/advanced'
import { buildJoyIDURL,DappRequestType,openPopup } from '@joyid/common'
import type { TreasuryAccount } from './treasury'
import { formatAmount,parseAmount } from './treasury'
import type { Wallet } from './wallet'
import { joyIdURL } from './wallet'
import { paySalary,quoteSalary,salaryBalance } from './depositApi'
import type { SalaryBalance,SalaryPayment,SalaryQuote } from './depositApi'
import {useHeaderErrors} from './useHeaderErrors'

export default function TreasurySend({wallet,accounts,onClose}:{wallet:Wallet;accounts:TreasuryAccount[];onClose:()=>void}){
  const panel=useRef<HTMLElement>(null),live=useRef(true),lock=useRef(false)
  const [selected,setSelected]=useState(accounts[0]?.state.cellOutput.type?.hash()??''),[balance,setBalance]=useState<SalaryBalance|null>(null),[invoice,setInvoice]=useState(''),[fee,setFee]=useState('0'),[quote,setQuote]=useState<SalaryQuote|null>(null),[payment,setPayment]=useState<SalaryPayment|null>(null),[busy,setBusy]=useState(false),[problem,setProblem]=useState('')
  const savedKey=`tap.payment.intent.v1:${wallet.address}`
  useHeaderErrors([problem],wallet.notify,savedKey)
  const account=accounts.find(a=>a.state.cellOutput.type?.hash()===selected)
  useLayoutEffect(()=>{panel.current?.closest('.header-setup-surface')?.scrollTo({top:0,behavior:'instant'});panel.current?.querySelector('button')?.focus({preventScroll:true})},[])
  useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
  useEffect(()=>{
    if(!selected||!wallet.address)return
    const abort=new AbortController(),owner=wallet.address
    const refresh=()=>{void salaryBalance(selected,owner,abort.signal).then(value=>{setBalance(value);setProblem('')}).catch(error=>{if(!abort.signal.aborted)setProblem(error instanceof Error?error.message:'The salary balance is unavailable.')})}
    refresh();const timer=setInterval(refresh,5000)
    return()=>{abort.abort();clearInterval(timer)}
  },[selected,wallet.address])
  async function prepare(){
    if(lock.current||!wallet.address||!selected)return
    lock.current=true;setBusy(true);setProblem('');setPayment(null)
    try{
      const maxFee=fee==='0'?'0':parseAmount(fee).toString()
      const next=await quoteSalary(wallet.address,selected,invoice.trim(),maxFee)
      const intent=JSON.parse(next.message)
      if(intent.protocol!=='tap.payment.intent.v1'||intent.network!=='testnet'||intent.origin!==location.origin||intent.owner!==wallet.address||intent.treasury!==selected||intent.maxFee!==maxFee||!/^0x[0-9a-f]{64}$/.test(intent.paymentHash)||typeof intent.amount!=='string'||!/^\d+$/.test(intent.amount)||BigInt(intent.amount)<=0n||intent.nonce!==next.nonce||!/^[0-9a-f]{64}$/.test(next.nonce)||intent.expiresAt!==next.expiresAt||next.expiresAt<=Date.now())throw new Error('The payment quote did not match this request.')
      if(live.current)setQuote(next)
    }catch(error){if(live.current)setProblem(error instanceof Error?error.message:'Unable to prepare payment.')}
    finally{lock.current=false;if(live.current)setBusy(false)}
  }
  async function submitSignature(challenge:SalaryQuote,signature:ccc.Signature){
    // Save before POST: uncertain replies reuse this signed intent and hash.
    sessionStorage.setItem(savedKey,JSON.stringify({quote:challenge,signature}))
    const result=await paySalary(challenge.nonce,signature)
    if(live.current){setPayment(result);setQuote(null)}
    if(result.status==='succeeded'){sessionStorage.removeItem(savedKey);wallet.notify('fiber payment sent')}
    else if(result.status==='failed'){sessionStorage.removeItem(savedKey);wallet.notify('fiber payment failed; salary remains available','error')}
    else wallet.notify('fiber payment pending; check the same payment','info')
  }
  function approve(){
    if(lock.current||!quote||!wallet.signer||!wallet.address)return
    if(quote.expiresAt<=Date.now()){setProblem('This quote expired. Review the invoice again.');setQuote(null);return}
    // Open the popup synchronously for Safari, as treasury approvals do.
    const popup=openPopup('')
    if(!popup){setProblem('Allow JoyID popups and try again.');return}
    const signer=wallet.signer,challenge=quote,owner=wallet.address
    lock.current=true;setBusy(true);setProblem('')
    void(async()=>{
      try{
        const response=await JoyIdA.createPopup(buildJoyIDURL({name:'Tap — Treasury Allowance Protocol',logo:new URL('/brand/tap-black.png',location.origin).href,joyidAppURL:joyIdURL,redirectURL:location.href,challenge:challenge.message,isData:false,address:owner},'popup','/sign-message'),{joyidAppURL:joyIdURL,popup,type:DappRequestType.SignMessage,timeoutInSeconds:180})
        const proof=response as {alg:number;message:string;signature:string}
        if(!live.current || await signer.getRecommendedAddress()!==owner)throw new Error('The connected wallet or payment panel changed.')
        await submitSignature(challenge,{signType:ccc.SignerSignType.JoyId,identity:await signer.getIdentity(),signature:JSON.stringify({alg:proof.alg,message:proof.message,signature:proof.signature})})
      }catch(error){if(live.current)setProblem(error instanceof Error?error.message:'Payment outcome is uncertain. Check the saved payment before sending another.')}
      finally{popup.close();lock.current=false;if(live.current)setBusy(false)}
    })()
  }
  async function retry(){
    if(lock.current)return
    lock.current=true;setBusy(true)
    try{const saved=JSON.parse(sessionStorage.getItem(savedKey)??'null');if(!saved)throw new Error('No saved signed payment to check.');await submitSignature(saved.quote,saved.signature)}
    catch(error){if(live.current)setProblem(error instanceof Error?error.message:'Unable to check payment.')}
    finally{lock.current=false;if(live.current)setBusy(false)}
  }
  const intent=quote?JSON.parse(quote.message) as {amount:string;maxFee:string}:null
  return <section ref={panel} className="treasury-panel treasury-config-panel treasury-send-panel" aria-label="Send earned salary">
    <div className="treasury-section-heading treasury-section-heading-review"><button type="button" className="header-mark header-icon form-action-icon" aria-label="Close send" title="back" onClick={onClose}><ArrowLeft strokeWidth={2.5}/></button><h2>Send</h2></div>
    <div className="treasury-form treasury-flow-form">
      <div className="flow-field"><label htmlFor="salary-treasury">Treasury</label><p className="flow-help">Spend already earned salary. Tap supplies Fiber liquidity and reclaims its advance through later treasury releases.</p><select id="salary-treasury" value={selected} disabled={busy||Boolean(quote)} onChange={event=>{setSelected(event.target.value);setBalance(null)}}>{accounts.map(a=><option key={a.id} value={a.state.cellOutput.type!.hash()}>{a.plan.name}</option>)}</select></div>
      <p className="flow-help" role="status">available: {balance?formatAmount(balance.spendable):'…'} CKB</p>
      {intent?<><p>{formatAmount(intent.amount)} CKB · maximum fee {formatAmount(intent.maxFee)} CKB</p><p className="flow-help">Approve this exact payment in JoyID. The payment and fee budget must fit your earned balance.</p><div className="flow-form-actions"><button type="button" className="header-mark header-icon form-action-icon" aria-label="approve Fiber payment" title="approve payment" onClick={approve} disabled={busy}>{busy?<LoaderCircle className="wallet-spinner" strokeWidth={2.5}/>:<Check strokeWidth={2.5}/>}</button><button type="button" className="secondary" onClick={()=>setQuote(null)} disabled={busy}>back</button></div></>:<form onSubmit={event=>{event.preventDefault();void prepare()}}>
        <div className="flow-field"><label htmlFor="salary-invoice">Fiber invoice</label><p className="flow-help">Paste a fixed-amount testnet CKB invoice from the recipient. Any amount within your earned balance can be paid, including a final remainder.</p><textarea id="salary-invoice" required value={invoice} onChange={event=>setInvoice(event.target.value)} disabled={busy} rows={3}/></div>
        <div className="flow-field"><label htmlFor="salary-fee">Maximum routing fee (CKB)</label><p className="flow-help">Reserved with the payment. Only the actual fee is charged. Zero permits a fee-free route.</p><input id="salary-fee" inputMode="decimal" value={fee} required disabled={busy} onChange={event=>{if(/^\d*(?:\.\d{0,8})?$/.test(event.target.value))setFee(event.target.value)}}/></div>
        <div className="receive-generate"><button type="submit" className="header-mark header-icon form-action-icon" aria-label="review Fiber payment" title="review payment" disabled={busy||!account}>{busy?<LoaderCircle className="wallet-spinner" strokeWidth={2.5}/>:<ArrowUp strokeWidth={2.5}/>}</button><p className="flow-help">review payment</p></div>
      </form>}
      {payment&&<p className="flow-help" role="status">{payment.status} · {payment.hash}</p>}
      <button type="button" className="secondary" onClick={()=>void retry()} disabled={busy}>check saved payment</button>
      <p className="flow-help">Payments need an available route and sufficient Tap liquidity. Pending outcomes remain reserved; checking reuses the same payment.</p>
    </div>
  </section>
}
