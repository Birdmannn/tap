import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ArrowLeft,ArrowUpRight,LoaderCircle,RotateCcw} from 'lucide-react'
import type {TreasuryAccount} from './treasury'
import {formatAmount} from './treasury'
import type {Wallet} from './wallet'
import {explorerURL} from './wallet'
import {treasuryHistory} from './depositApi'
import type {TreasuryDepositHistory,TreasuryDepositEntry} from './treasuryHistory'
import {useHeaderErrors} from './useHeaderErrors'

export default function TreasuryHistory({treasury,wallet,onClose}:{treasury:TreasuryAccount;wallet:Wallet;onClose:()=>void}){
  const panel=useRef<HTMLElement>(null),request=useRef<AbortController|null>(null),retry=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const [history,setHistory]=useState<TreasuryDepositHistory>(),[busy,setBusy]=useState(true),[problem,setProblem]=useState('')
  const hash=treasury.state.cellOutput.type!.hash(),owner=wallet.address!
  useHeaderErrors([problem],wallet.notify,`${owner}:${hash}:history`)
  useLayoutEffect(()=>{
    panel.current?.closest('.header-setup-surface')?.scrollTo({top:0,behavior:'instant'})
    panel.current?.querySelector('button')?.focus({preventScroll:true})
  },[])
  async function load(cursor?:string){
    if(request.current)return
    clearTimeout(retry.current)
    const abort=new AbortController();request.current=abort;setBusy(true)
    try{
      const next=await treasuryHistory(hash,owner,cursor,abort.signal)
      if(abort.signal.aborted)return
      if(next.treasury!==hash||!Array.isArray(next.entries)||next.entries.some(entry=>!validEntry(entry)))throw new Error('Treasury deposit history did not match the request.')
      setHistory(prior=>({...next,entries:cursor?[...new Map([...(prior?.entries??[]),...next.entries].map(entry=>[entry.id,entry])).values()]:next.entries}))
      setProblem('')
    }catch(error){if(!abort.signal.aborted){setProblem(error instanceof Error?error.message:'Treasury history is unavailable.');retry.current=setTimeout(()=>void load(cursor),5000)}}
    finally{if(request.current===abort)request.current=null;if(!abort.signal.aborted)setBusy(false)}
  }
  useEffect(()=>{
    let active=true
    void Promise.resolve().then(()=>{if(active)void load()})
    return()=>{active=false;clearTimeout(retry.current);request.current?.abort();request.current=null}
    // This panel is keyed by treasury; each mount starts a fresh history read.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  },[])
  return <section ref={panel} className="treasury-panel treasury-config-panel treasury-history-panel" aria-label={`Deposits for ${treasury.plan.name}`}>
    <div className="treasury-section-heading treasury-section-heading-review">
      <button type="button" className="header-mark header-icon form-action-icon flow-back-icon" aria-label="Close deposit history" title="back" onClick={onClose}><ArrowLeft strokeWidth={2.5}/></button>
      <div><h2>Deposits</h2></div>
    </div>
    <p className="flow-help">{treasury.plan.name} · incoming funds only</p>
    <div className="treasury-history-toolbar"><p className="flow-help">Fiber payments include their on-chain backing once it arrives. Setup storage and salary payments are excluded.</p><button type="button" className="header-mark header-icon form-action-icon" aria-label="refresh deposit history" title="refresh" disabled={busy} onClick={()=>void load()}>{busy?<LoaderCircle className="wallet-spinner" strokeWidth={2.5}/>:<RotateCcw strokeWidth={2.5}/>}</button></div>
    {!history?<p className="flow-help" role="status">{busy?'reading incoming transactions…':'history could not be loaded. use refresh to try again.'}</p>:<>
      <div className="treasury-history-list" role="list" aria-label="Incoming treasury transactions" aria-busy={busy}>
        {history.entries.map(entry=><article className="treasury-history-entry" role="listitem" key={entry.id}>
          <div className="treasury-history-type"><span>{entry.type}</span><span className="flow-help">{entry.status==='awaiting-backing'?'awaiting on-chain backing':entry.status==='confirmed'?'confirmed':`${Math.min(entry.confirmations,6)}/6 confirmations`}</span></div>
          <div className="treasury-history-amount">+{formatAmount(entry.amount)} <small>CKB</small></div>
          <div className="treasury-history-reference">{entry.transactionHash?<a href={`${explorerURL}/transaction/${entry.transactionHash}`} target="_blank" rel="noopener noreferrer" aria-label={`view ${entry.type} deposit transaction ${entry.transactionHash}`} title={entry.transactionHash}><span>{entry.transactionHash.slice(0,12)}…{entry.transactionHash.slice(-6)}</span><ArrowUpRight size={18} strokeWidth={2.5}/></a>:<span title={entry.paymentHash}>payment · {entry.paymentHash!.slice(0,12)}…{entry.paymentHash!.slice(-6)}</span>}
            {entry.timestamp!==null&&<time dateTime={new Date(entry.timestamp).toISOString()}>{new Date(entry.timestamp).toLocaleString()}</time>}
          </div>
        </article>)}
      </div>
      {!history.entries.length&&<p className="flow-help">{history.nextCursor?'no deposits in this part of the history. load earlier transactions to continue.':'no incoming deposits yet.'}</p>}
      {history.nextCursor&&<button type="button" className="treasury-history-more" disabled={busy} onClick={()=>void load(history.nextCursor)}>load earlier transactions</button>}
    </>}
  </section>
}

function validEntry(entry:TreasuryDepositEntry){
  const validHash=(hash:unknown)=>typeof hash==='string'&&/^0x[0-9a-f]{64}$/i.test(hash)
  return typeof entry.id==='string'&&['onchain','fiber'].includes(entry.type)&&/^\d{1,20}$/.test(entry.amount)&&BigInt(entry.amount)>0n&&['confirmed','confirming','awaiting-backing'].includes(entry.status)&&Number.isSafeInteger(entry.confirmations)&&entry.confirmations>=0&&(entry.timestamp===null||Number.isSafeInteger(entry.timestamp)&&entry.timestamp>0)&&(entry.transactionHash===undefined||validHash(entry.transactionHash))&&(entry.paymentHash===undefined||validHash(entry.paymentHash))&&Boolean(entry.transactionHash||entry.paymentHash)
}
