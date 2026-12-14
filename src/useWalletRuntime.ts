import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react'
import {ccc} from '@ckb-ccc/core'
import {JoyIdA} from '@ckb-ccc/joy-id/advanced'
import {buildJoyIDURL,DappRequestType,openPopup} from '@joyid/common'
import {joyIdURL} from './wallet'
import {nodeReadSession,rememberNodeRead} from './nodeReadSession'
import type {Wallet} from './wallet'
import type {TreasuryAccount} from './treasury'
import {connectNodeRead,ensureTreasurySetup,quoteNodeRead,walletBalance,walletSetups} from './depositApi'
import type {TreasurySetupStatus,WalletBalance} from './depositApi'

export function useWalletRuntime(wallet:Wallet,accounts:TreasuryAccount[]){
  const latest=useRef({wallet,accounts}),popup=useRef<Window|null>(null),mounted=useRef(true)
  useLayoutEffect(()=>{latest.current={wallet,accounts}})
  const [setups,setSetups]=useState<Record<string,TreasurySetupStatus>>({}),[setupError,setSetupError]=useState('')
  const [selected,setSelected]=useState(''),[balance,setBalance]=useState<WalletBalance|null>(null),[issue,setIssue]=useState({source:'',message:''}),[connecting,setConnecting]=useState(false)
  const [sessions,setSessions]=useState<Record<string,{token:string;expiresAt:number}>>({})
  const nodes=[...new Set(accounts.flatMap(a=>a.reserve?.plan.recipient?.mode==='node'?[a.reserve.plan.recipient.publicKey]:[]))]
  const sources=[...(accounts.some(a=>a.reserve&&a.reserve.plan.recipient?.mode!=='node')?['tap']:[]),...nodes]
  const source=sources.includes(selected)?selected:nodes[0]??'tap'
  const accountKey=accounts.filter(a=>a.reserve).map(a=>a.state.cellOutput.type!.hash()).sort().join(',')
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
  const session=sessions[source]??nodeReadSession(wallet.address??'',source)
  useEffect(()=>{
    const abort=new AbortController();let timer:ReturnType<typeof setTimeout>,running=false
    const sync=async()=>{
      if(running)return
      if(document.visibilityState==='hidden'){timer=setTimeout(()=>void sync(),1000);return}
      running=true
      try{
        if(!wallet.address||!accountKey)return
        if(source!=='tap'&&(!session||session.expiresAt<=Date.now()))throw new Error('Connect your node to read its spendable balance.')
        const next=await walletBalance(wallet.address,source,session?.token,abort.signal)
        if(next.source!==source||next.asset!=='ckb'||!/^\d+$/.test(next.amount)||!Number.isSafeInteger(next.updatedAt))throw new Error('The balance response did not match this wallet.')
        if(!abort.signal.aborted){setBalance(next);setProblem('')}
      }catch(error){if(!abort.signal.aborted)setProblem(error instanceof Error?error.message:'Live balance is unavailable.')}
      finally{running=false;if(!abort.signal.aborted)timer=setTimeout(()=>void sync(),1000)}
    }
    void sync()
    const focus=()=>{clearTimeout(timer);if(!abort.signal.aborted)void sync()}
    window.addEventListener('focus',focus);document.addEventListener('visibilitychange',focus)
    return()=>{abort.abort();clearTimeout(timer);window.removeEventListener('focus',focus);document.removeEventListener('visibilitychange',focus)}
  },[wallet.address,source,session,accountKey,setProblem])
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;popup.current?.close()}},[])
  function connect(target=source,onConnected?:()=>void){
    if(connecting||target==='tap'||!wallet.signer||!wallet.address)return
    const account=accounts.find(a=>a.reserve?.plan.recipient?.mode==='node'&&a.reserve.plan.recipient.publicKey===target)
    if(!account)return
    const opened=openPopup('');if(!opened){const message='allow joyid popups to connect your node.';setProblem(message);wallet.notify(message,'error');return}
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
        setSessions(previous=>({...previous,[target]:approved}));latest.current.wallet.notify('node balance connected')
        onConnected?.()
      }catch(error){opened.close();const message=error instanceof Error?error.message:'Node connection failed.';if(mounted.current){setProblem(message);latest.current.wallet.notify(message,'error')}}
      finally{opened.close();popup.current=null;if(mounted.current)setConnecting(false)}
    })()
  }
  return {setups,setupError,source,sources,selectSource:setSelected,balance:balance?.source===source?balance:null,problem,connecting,connect,readAuthorized:source==='tap'||Boolean(session),personal:source!=='tap'}
}
export type WalletRuntime=ReturnType<typeof useWalletRuntime>
