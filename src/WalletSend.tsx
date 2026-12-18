import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,Check,LoaderCircle,Plus,RotateCcw} from 'lucide-react'
import {ccc} from '@ckb-ccc/core'
import {JoyIdA} from '@ckb-ccc/joy-id/advanced'
import {buildJoyIDURL,DappRequestType,openPopup} from '@joyid/common'
import {joyIdURL} from './wallet'
import type {Wallet} from './wallet'
import {quoteWalletPayment,payWalletPayment,cancelWalletQuote} from './depositApi'
import type {SalaryQuote} from './depositApi'
import type {WalletPaymentKind,WalletPaymentIntent,WalletTransfer} from './walletTransfer'
import {parseAmount,formatAmount} from './treasury'
import {nodePublicKey} from './treasuryRecipient'
import TapSelect from './TapSelect'
import {useHeaderErrors} from './useHeaderErrors'
import {walletTransferStatus} from './walletTransferStatus'

export default function WalletSend({wallet,source,onClose}:{wallet:Wallet;source:string;onClose:()=>void}){
  const panel=useRef<HTMLElement>(null),alive=useRef(true),lock=useRef(false)
  const savedKey=`tap.wallet.payment.v1:${wallet.address}:${source}`
  const [kind,setKind]=useState<WalletPaymentKind>('invoice'),[destination,setDestination]=useState(''),[amount,setAmount]=useState(''),[fee,setFee]=useState('0'),[quote,setQuote]=useState<SalaryQuote|null>(null),[payment,setPayment]=useState<WalletTransfer|null>(null),[busy,setBusy]=useState(false),[pollProblem,setPollProblem]=useState(''),[recovery,setRecovery]=useState(()=>Boolean(sessionStorage.getItem(savedKey)))
  useHeaderErrors([pollProblem],wallet.notify,savedKey)
  const reportProblem=(message:string)=>wallet.notify(message,'error')
  useLayoutEffect(()=>{panel.current?.closest('.header-setup-surface')?.scrollTo({top:0,behavior:'instant'});panel.current?.querySelector('button')?.focus({preventScroll:true})},[])
  useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
  useEffect(()=>()=>{if(quote&&(JSON.parse(quote.message) as WalletPaymentIntent).withdrawal&&!sessionStorage.getItem(savedKey))void cancelWalletQuote(quote.nonce).catch(()=>{})},[quote,savedKey])
  async function editQuote(){
    if(!quote||lock.current)return
    lock.current=true;setBusy(true)
    try{if((JSON.parse(quote.message) as WalletPaymentIntent).withdrawal)await cancelWalletQuote(quote.nonce);setQuote(null)}catch(error){reportProblem(error instanceof Error?error.message:'The quote could not be reset.')}finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  async function prepare(){
    if(lock.current||!wallet.address||recovery)return
    lock.current=true;setBusy(true)
    try{
      const maxFee=kind==='onchain'&&source==='tap'?'0':fee==='0'?'0':String(parseAmount(fee)),target=kind==='keysend'?nodePublicKey(destination.trim()):destination.trim(),value=kind!=='invoice'?String(parseAmount(amount)):undefined
      const next=await quoteWalletPayment({owner:wallet.address,source,kind,destination:target,amount:value,maxFee}),intent=JSON.parse(next.message) as WalletPaymentIntent
      const routeMatches=kind==='onchain'?intent.kind==='invoice'&&intent.withdrawal?.address===target&&intent.withdrawal.amount===value&&/^0x[0-9a-f]{64}$/.test(intent.withdrawal.transactionHash):intent.kind===kind&&intent.destination===target
      if(intent.protocol!=='tap.wallet.payment.v1'||intent.network!=='testnet'||intent.origin!==location.origin||intent.owner!==wallet.address||intent.source!==source||!routeMatches||intent.maxFee!==maxFee||(value&&intent.amount!==value)||!/^\d+$/.test(intent.amount)||BigInt(intent.amount)<=0n||intent.nonce!==next.nonce||intent.expiresAt!==next.expiresAt||next.expiresAt<=Date.now())throw new Error('Payment quote did not match the requested source, recipient or amount.')
      if(alive.current)setQuote(next)
    }catch(error){if(alive.current)reportProblem(error instanceof Error?error.message:'Unable to review payment.')}
    finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  async function submit(challenge:SalaryQuote,signature:ccc.Signature,quiet=false){
    sessionStorage.setItem(savedKey,JSON.stringify({quote:challenge,signature}));if(alive.current)setRecovery(true)
    const response=await payWalletPayment(challenge.nonce,signature)
    const result={...response,withdrawal:response.withdrawal??Boolean((JSON.parse(challenge.message) as WalletPaymentIntent).withdrawal)}
    if(result.id!==challenge.nonce||result.source!==source)throw new Error('Payment response did not match this wallet.')
    if(alive.current){setPayment(result);setQuote(null)}
    if(['succeeded','failed'].includes(result.status)){sessionStorage.removeItem(savedKey);if(alive.current)setRecovery(false);wallet.notify(walletTransferStatus(result),result.status==='succeeded'?'notice':'error')}
    else if(!quiet)wallet.notify(walletTransferStatus(result),'info')
  }
  function approve(){
    if(lock.current||!quote||!wallet.signer||!wallet.address)return
    const popup=openPopup('');if(!popup){reportProblem('Allow JoyID popups and try again.');return}
    const challenge=quote,owner=wallet.address,signer=wallet.signer
    lock.current=true;setBusy(true)
    void(async()=>{try{
      const result=await JoyIdA.createPopup(buildJoyIDURL({name:'Tap — Treasury Allowance Protocol',joyidAppURL:joyIdURL,redirectURL:location.href,challenge:challenge.message,isData:false,address:owner},'popup','/sign-message'),{joyidAppURL:joyIdURL,popup,type:DappRequestType.SignMessage,timeoutInSeconds:180})
      if(!alive.current||await signer.getRecommendedAddress()!==owner)throw new Error('The wallet or payment panel changed.')
      await submit(challenge,{signType:ccc.SignerSignType.JoyId,identity:await signer.getIdentity(),signature:JSON.stringify({alg:result.alg,message:result.message,signature:result.signature})})
    }catch(error){if(alive.current)reportProblem(error instanceof Error?error.message:'Payment outcome is uncertain. Check the same saved payment.')}finally{popup.close();lock.current=false;if(alive.current)setBusy(false)}})()
  }
  async function check(quiet=false){
    if(lock.current)return
    lock.current=true;setBusy(true)
    try{const saved=JSON.parse(sessionStorage.getItem(savedKey)??'null');if(!saved){if(quiet){if(alive.current)setRecovery(false);return}throw new Error('Saved payment is unavailable.')}await submit(saved.quote,saved.signature,quiet);if(alive.current)setPollProblem('')}catch(error){if(alive.current){const message=error instanceof Error?error.message:'Payment status is unavailable.';if(quiet)setPollProblem(message);else reportProblem(message)}}
    finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  function startNewPayment(){
    if(lock.current||busy)return
    // Keep the saved record for recovery on reopen. This only lets the user
    // prepare another distinct payment in the current panel.
    setPollProblem('')
    setRecovery(false)
  }
  const latestCheck=useRef(check)
  useLayoutEffect(()=>{latestCheck.current=check})
  useEffect(()=>{
    if(!recovery)return
    const initial=setTimeout(()=>{void latestCheck.current(true)},0)
    const timer=setInterval(()=>{void latestCheck.current(true)},5000)
    return()=>{clearTimeout(initial);clearInterval(timer)}
  },[recovery,savedKey])
  const intent=quote?JSON.parse(quote.message) as WalletPaymentIntent:null
  return <section ref={panel} className="treasury-panel treasury-config-panel wallet-transfer-panel" aria-label="Send wallet funds"><div className="treasury-section-heading treasury-section-heading-review"><button type="button" className="header-mark header-icon form-action-icon flow-back-icon" aria-label="Close wallet send" title="back" onClick={onClose}><ArrowLeft strokeWidth={2.5}/></button><h2>Send</h2></div>
    <div className="treasury-form treasury-flow-form"><p className="flow-help">Send CKB from {source==='tap'?'your Tap wallet':'your selected Fiber node'}. Every payment requires your approval in JoyID.</p>
      {intent?<><p>{formatAmount(intent.amount)} CKB · maximum fee {formatAmount(intent.maxFee)} CKB</p><p className="wallet-receive-detail">{intent.withdrawal?.address??intent.destination}</p>{intent.withdrawal&&<p className="flow-help">Tap will send this amount on-chain after receiving your Fiber payment or reserving your Tap balance. Tap pays the CKB network fee. The channel stays open; the payout waits for chain confirmation.</p>}
        <div className="flow-form-actions wallet-transfer-actions">
          <div>
            <button type="button" className="header-mark header-icon form-action-icon flow-back-icon" aria-label="back to wallet payment" title="back" disabled={busy} onClick={()=>void editQuote()}><ArrowLeft strokeWidth={2.5}/></button>
            <p className="flow-help">back</p>
          </div>
          <div>
            <button type="button" className="header-mark header-icon form-action-icon flow-review-icon" aria-label="approve wallet payment" title="approve payment" disabled={busy} onClick={approve}>{busy?<LoaderCircle className="wallet-spinner" strokeWidth={2.5}/>:<Check strokeWidth={2.5}/>}</button>
            <p className="flow-help">approve payment</p>
          </div>
        </div>
      </>:recovery?<div className="flow-form-actions wallet-transfer-actions">
        <div>
          <button type="button" className="header-mark header-icon form-action-icon" aria-label="check saved payment" title="check saved payment" disabled={busy} onClick={()=>void check()}>{busy?<LoaderCircle className="wallet-spinner" strokeWidth={2.5}/>:<RotateCcw strokeWidth={2.5}/>}</button>
          <p className="flow-help">check saved payment</p>
        </div>
        <div>
          <button type="button" className="header-mark header-icon form-action-icon flow-review-icon" aria-label="new payment" title="new payment" disabled={busy} onClick={startNewPayment}><Plus strokeWidth={2.5}/></button>
          <p className="flow-help">start a new payment</p>
        </div>
      </div>:<form onSubmit={event=>{event.preventDefault();void prepare()}}>
        <div className="flow-field"><label htmlFor="wallet-send-kind">Send with</label><p className="flow-help" id="wallet-send-kind-help">Paste a text invoice, enter a node public key for keysend, or withdraw to a CKB address.</p><TapSelect id="wallet-send-kind" aria-describedby="wallet-send-kind-help" value={kind} onChange={value=>{setKind(value as WalletPaymentKind);setDestination('')}} disabled={busy} options={[{value:'invoice',label:'Fiber invoice'},{value:'keysend',label:'Fiber keysend'},{value:'onchain',label:'On-chain CKB'}]}/></div>
        <div className="flow-field"><label htmlFor="wallet-send-destination">{kind==='invoice'?'Invoice':kind==='onchain'?'CKB address':'Receiving public key'}</label><textarea id="wallet-send-destination" value={destination} onChange={event=>setDestination(event.target.value)} disabled={busy} rows={3}/></div>
        {kind!=='invoice'&&<div className="flow-field"><label htmlFor="wallet-send-amount">Amount (CKB)</label><input id="wallet-send-amount" inputMode="decimal" value={amount} disabled={busy} onChange={event=>{if(/^\d*(?:\.\d{0,8})?$/.test(event.target.value))setAmount(event.target.value)}}/></div>}
        <div className="flow-field"><label htmlFor="wallet-send-fee">Maximum routing fee (CKB)</label><p className="flow-help">The amount plus this maximum must fit your spendable balance. Only the actual routing fee is charged.</p><input id="wallet-send-fee" inputMode="decimal" value={fee} disabled={busy} onChange={event=>{if(/^\d*(?:\.\d{0,8})?$/.test(event.target.value))setFee(event.target.value)}}/></div>
        <div className="flow-form-actions wallet-transfer-actions">
          <div>
            <button type="submit" className="header-mark header-icon form-action-icon flow-review-icon" aria-label="review wallet payment" title="review payment" disabled={busy}>{busy?<LoaderCircle className="wallet-spinner" strokeWidth={2.5}/>:<Check strokeWidth={2.5}/>}</button>
            <p className="flow-help">review payment</p>
          </div>
        </div>
      </form>}
      {payment&&payment.status!=='failed'&&<p className="flow-help wallet-receive-detail" role="status">{walletTransferStatus(payment)}{payment.transactionHash?` · ${payment.transactionHash}`:''}</p>}
    </div></section>
}
