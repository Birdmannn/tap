// Test-only wallet/header fixture. It never enters the production bundle.
import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {createPortal} from 'react-dom'
import {ccc} from '@ckb-ccc/core'
import Header from '../../src/Header'
import TreasuryDraftProvider from '../../src/TreasuryDraftProvider'
import {useTreasuryDraft} from '../../src/treasuryDraft'
import TreasurySend from '../../src/TreasurySend'
import WalletPage from '../../src/WalletPage'
import {initialReserve,encodeReserve,reserveScripts} from '../../src/enforcedTreasury'
import type {Wallet} from '../../src/wallet'
import type {TreasuryManager} from '../../src/treasuryManager'
import '../../src/index.css'
import '../../src/App.css'

const client=new ccc.ClientPublicTestnet({url:'http://127.0.0.1:1',fallbacks:[]}),owner=await ccc.Address.fromKnownScript(client,ccc.KnownScript.JoyId,`0x0000${'11'.repeat(20)}`)
const deployment={network:'testnet' as const,codeHash:`0x${'22'.repeat(32)}` as ccc.Hex,outPoint:{txHash:`0x${'33'.repeat(32)}` as ccc.Hex,index:0}}
const scripts=reserveScripts(deployment,owner.script.hash(),`0x${'44'.repeat(32)}`)
const reserve=initialReserve({name:'Earned salary',initialDeposit:'900000000',payment:'500000000',interval:60,startMode:'cap',startAt:0,savings:null,destroyAt:null,wait:{seconds:60,rate:'100'},recipient:{mode:'tap'}},owner.script.hash(),`0x${'55'.repeat(32)}`,100000000000n)
const state=ccc.Cell.from({outPoint:{txHash:`0x${'66'.repeat(32)}`,index:0},cellOutput:{...scripts,capacity:reserve.floor},outputData:encodeReserve(reserve)})
const account={id:'test-salary',address:ccc.Address.fromScript(scripts.lock,client).toString(),lock:scripts.lock,state,plan:reserve.plan,balance:0n,reserve}
export function Page(){
 const draft=useTreasuryDraft(),[target,setTarget]=useState<HTMLDivElement|null>(null),[notice,setNotice]=useState(''),[feedbackId,setFeedbackId]=useState(0)
 const wallet={address:owner.toString(),client,signer:{getRecommendedAddress:async()=>owner.toString(),getIdentity:async()=>JSON.stringify({keyType:'main_key',publicKey:'11'.repeat(64)})},restoring:false,connecting:false,error:'',notice,noticeTone:'success',feedbackId,dismissFeedback:()=>setNotice(''),notify:(message:string)=>{setNotice(message);setFeedbackId(n=>n+1)},disconnect:async()=>{},connectWallet:async()=>undefined} as unknown as Wallet
 const treasury={storageMode:'chain',accounts:[account],loading:false,busy:false,storageError:false,recovering:false,pending:[]} as unknown as TreasuryManager
 const open=draft.configId!==null
 return <div className={`shell shell-wallet${open?' shell-setup shell-config':''}`}><Header wallet={wallet} pathname="/wallet" setupRef={setTarget} onNavigate={()=>{}}/><main><WalletPage treasury={treasury} setupOpen={open} configId={draft.configId} onConfig={()=>{}} onCreate={()=>{}} canCreate={false} onSend={()=>draft.openConfig('tap:send','send')} canSend/>{open&&target&&createPortal(<TreasurySend wallet={wallet} accounts={[account]} onClose={()=>draft.requestExit('/wallet')}/>,target)}<footer>Tap</footer></main></div>
}
createRoot(document.getElementById('root')!).render(<TreasuryDraftProvider onNavigate={()=>{}}><Page/></TreasuryDraftProvider>)
