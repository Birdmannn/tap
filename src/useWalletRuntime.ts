import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ccc} from '@ckb-ccc/core'
import {JoyIdA} from '@ckb-ccc/joy-id/advanced'
import {buildJoyIDURL,DappRequestType,openPopup} from '@joyid/common'
import {joyIdURL} from './wallet'
import {nodeReadSession,rememberNodeRead,renewNodeRead,forgetNodeReads,subscribeNodeReads} from './nodeReadSession'
import type {Wallet} from './wallet'
import type {TreasuryAccount} from './treasury'
import {connectNodeRead,ensureTreasurySetup,quoteNodeRead,walletBalance,walletSetups,walletTreasuries,TapApiError} from './depositApi'
import type {TreasurySetupStatus,WalletBalance} from './depositApi'
import type {TreasuryActivity} from './treasuryActivity'

export function useWalletRuntime(wallet:Wallet,accounts:TreasuryAccount[]){
  const latest=useRef({wallet,accounts}),popup=useRef<Window|null>(null),mounted=useRef(true)
  useLayoutEffect(()=>{latest.current={wallet,accounts}})
  const [setups,setSetups]=useState<Record<string,TreasurySetupStatus>>({}),[setupError,setSetupError]=useState('')
  const [selected,setSelected]=useState(''),[balance,setBalance]=useState<WalletBalance|null>(null),[issue,setIssue]=useState({source:'',message:''}),[connecting,setConnecting]=useState(false)
  const [readRevision,setReadRevision]=useState(0)
  useEffect(()=>subscribeNodeReads(()=>setReadRevision(value=>value+1)),[])
  const [activityState,setActivityState]=useState<{owner:string;records:Record<string,TreasuryActivity>;error:string}>({owner:'',records:{},error:''})
  const nodes=[...new Set(accounts.flatMap(a=>a.reserve?.plan.recipient?.mode==='node'?[a.reserve.plan.recipient.publicKey]:[]))]
  const sources=[...(accounts.length?['tap']:[]),...nodes]
  const source=sources.includes(selected)?selected:nodes[0]??'tap'
  const accountKey=accounts.filter(a=>a.reserve).map(a=>a.state.cellOutput.type!.hash()).sort().join(',')
  useEffect(()=>{
    const abort=new AbortController();let timer:ReturnType<typeof setTimeout>,running=false
    const sync=async()=>{
      if(running)return
      if(document.visibilityState==='hidden'){timer=setTimeout(()=>void sync(),3000);return}
      running=true
      try{
        const current=latest.current
        if(!current.wallet.address||!accountKey)return
        const result=await walletTreasuries(current.wallet.address,abort.signal)
        if(!Array.isArray(result.activities))throw new Error('Treasury activity is unavailable.')
        const records:Record<string,TreasuryActivity>={}
        for(const activity of result.activities){
          const account=current.accounts.find(a=>a.state.cellOutput.type?.hash()===activity.treasury)
          if(!account||activity.owner!==account.reserve?.owner)throw new Error('Treasury activity ownership did not match.')
          const amounts=[activity.payment,activity.totalDeposited,activity.remaining,activity.remainingSalary,activity.totalSiphoned,activity.rewards]
          if(amounts.some(v=>typeof v!=='string'||!/^\d{1,20}$/.test(v)||BigInt(v)>(1n<<64n)-1n)||typeof activity.active!=='boolean'||!['waiting','salary','fallback'].includes(activity.phase)||!Number.isSafeInteger(activity.interval)||activity.interval<=0||!Number.isSafeInteger(activity.updatedAt)||(activity.chainUpdatedAt!==undefined&&(!Number.isSafeInteger(activity.chainUpdatedAt)||activity.chainUpdatedAt<=0))||BigInt(activity.remaining)+BigInt(activity.totalSiphoned)!==BigInt(activity.totalDeposited))throw new Error('Treasury activity response is invalid.')
          records[activity.treasury]=activity
        }
        if(!abort.signal.aborted)setActivityState({owner:current.wallet.address,records,error:result.warning??''})
      }catch(error){if(!abort.signal.aborted)setActivityState(prior=>({owner:wallet.address??'',records:prior.owner===wallet.address?prior.records:{},error:error instanceof Error?error.message:'Treasury activity could not be refreshed.'}))}
      finally{running=false;if(!abort.signal.aborted)timer=setTimeout(()=>void sync(),3000)}
    }
    if(accountKey)void sync()
    const focus=()=>{clearTimeout(timer);if(!abort.signal.aborted&&accountKey)void sync()}
    window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus)
    return()=>{abort.abort();clearTimeout(timer);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)}
  },[accountKey,wallet.address])
  useEffect(()=>{
    const abort=new AbortController();let timer:ReturnType<typeof setTimeout>
    const sync=async()=>{
      try{
        const current=latest.current
        if(!current.wallet.address)return
        const response=await walletSetups(current.wallet.address,abort.signal),known=new Set<string>()
        for(const state of response.setups){
          const account=current.accounts.find(a=>a.state.cellOutput.type?.hash()===state.treasury)
          if(!account||state.owner!==account.reserve?.owner)continue
          known.add(state.treasury)
          if(!abort.signal.aborted)setSetups(previous=>({...previous,[state.treasury]:state}))
        }
        for(const account of current.accounts){
          if(!account.reserve)continue
          const hash=account.state.cellOutput.type!.hash()
          if(known.has(hash))continue
          const state=await ensureTreasurySetup(hash,abort.signal)
          if(state.treasury!==hash||state.owner!==account.reserve.owner)throw new Error('Treasury setup ownership did not match.')
          if(!abort.signal.aborted)setSetups(previous=>({...previous,[hash]:state}))
        }
        if(!abort.signal.aborted)setSetupError('')
      }catch(error){if(!abort.signal.aborted)setSetupError(error instanceof Error?error.message:'Treasury setup service is unavailable.')}
      finally{if(!abort.signal.aborted)timer=setTimeout(()=>void sync(),2000)}
    }
    if(accountKey)void sync()
    return()=>{abort.abort();clearTimeout(timer)}
  },[accountKey,wallet.address])
  const problem=issue.source===source?issue.message:''
  const setProblem=useCallback((message:string)=>setIssue({source,message}),[source])
  const session=nodeReadSession(wallet.address??'',source)
  useEffect(()=>{
    const abort=new AbortController();let timer:ReturnType<typeof setTimeout>,running=false
    const sync=async()=>{
      if(running)return
      if(document.visibilityState==='hidden'){timer=setTimeout(()=>void sync(),1000);return}
      running=true
      try{
        if(!wallet.address||!accountKey)return
        const current=nodeReadSession(wallet.address,source)
        if(source!=='tap'&&!current){setBalance(null);throw new Error('Connect your node to read its spendable balance.')}
        const next=await walletBalance(wallet.address,source,current?.token,abort.signal)
        if(next.source!==source||next.asset!=='ckb'||!/^\d+$/.test(next.amount)||!Number.isSafeInteger(next.updatedAt))throw new Error('The balance response did not match this wallet.')
        if(current&&!abort.signal.aborted&&!renewNodeRead(wallet.address,source,current.token,next.sessionExpiresAt??current.expiresAt))return
        if(!abort.signal.aborted){setBalance(next);setProblem('')}
      }catch(error){if(!abort.signal.aborted){
        if(error instanceof TapApiError&&error.status===401){forgetNodeReads(wallet.address,source);setBalance(null);setProblem('Connect your node to read its spendable balance.')}
        else setProblem(error instanceof Error?error.message:'Live balance is unavailable.')
      }}
      finally{running=false;if(!abort.signal.aborted)timer=setTimeout(()=>void sync(),1000)}
    }
    void sync()
    const focus=()=>{clearTimeout(timer);if(!abort.signal.aborted)void sync()}
    window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus)
    return()=>{abort.abort();clearTimeout(timer);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)}
  },[wallet.address,source,readRevision,accountKey,setProblem])
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;popup.current?.close()}},[])
  function connect(target=source,onConnected?:()=>void){
    if(connecting||target==='tap'||!wallet.signer||!wallet.address)return
    const account=accounts.find(a=>a.reserve?.plan.recipient?.mode==='node'&&a.reserve.plan.recipient.publicKey===target)
    if(!account)return
    const opened=openPopup('');if(!opened){wallet.notify('allow joyid popups to connect your node.','error');return}
    popup.current=opened;setConnecting(true);setProblem('')
    const owner=wallet.address,signer=wallet.signer,treasury=account.state.cellOutput.type!.hash()
    void(async()=>{
      try{
        const quote=await quoteNodeRead(owner,treasury)
        const intent=JSON.parse(quote.message)
        if(intent.protocol!=='tap.node.balance.v1'||intent.origin!==location.origin||intent.network!=='testnet'||intent.owner!==owner||intent.treasury!==treasury||intent.publicKey!==target||intent.nonce!==quote.nonce||intent.expiresAt!==quote.expiresAt||quote.expiresAt<=Date.now())throw new Error('Node read approval does not match this wallet.')
        const identity=await signer.getIdentity()
        const result=await JoyIdA.createPopup(buildJoyIDURL({name:'Tap — Treasury Allowance Protocol',joyidAppURL:joyIdURL,redirectURL:location.href,challenge:quote.message,isData:false,address:owner},'popup','/sign-message'),{joyidAppURL:joyIdURL,popup:opened,type:DappRequestType.SignMessage,timeoutInSeconds:180})
        if(!mounted.current||latest.current.wallet.address!==owner||latest.current.wallet.signer!==signer)throw new Error('Wallet changed; connect again.')
        const approved=await connectNodeRead(quote.nonce,{signType:ccc.SignerSignType.JoyId,identity,signature:JSON.stringify({alg:result.alg,message:result.message,signature:result.signature})})
        if(approved.publicKey!==target||!/^[0-9a-f]{64}$/.test(approved.token))throw new Error('Node read session did not match.')
        if(!mounted.current)return
        rememberNodeRead(owner,approved)
        setSelected(target)
        latest.current.wallet.notify('node balance connected')
        onConnected?.()
      }catch(error){opened.close();const message=error instanceof Error?error.message:'Node connection failed.';if(mounted.current)latest.current.wallet.notify(message,'error')}
      finally{opened.close();popup.current=null;if(mounted.current)setConnecting(false)}
    })()
  }
  const activities=activityState.owner===wallet.address?activityState.records:{}
  const currentBalance=balance?.source===source?balance:null
  const readAuthorized=source==='tap'||Boolean(session)
  // Keep the initial veil until every displayed treasury and the selected
  // balance have arrived. Retain existing data during background polling.
  // A personal node awaiting approval must leave its connect control usable.
  const loading=Boolean(accountKey)&&(accounts.some(account=>account.reserve&&(!setups[account.state.cellOutput.type!.hash()]||!activities[account.state.cellOutput.type!.hash()]))||(readAuthorized&&!currentBalance))
  return {setups,setupError,activities,activityError:activityState.owner===wallet.address?activityState.error:'',source,sources,selectSource:setSelected,balance:currentBalance,loading,problem,connecting,connect,readAuthorized,personal:source!=='tap',notify:wallet.notify}
}
export type WalletRuntime=ReturnType<typeof useWalletRuntime>
