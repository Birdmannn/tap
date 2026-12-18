// Test-only dependency injection. This entry is never imported by the app or build.
import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ccc } from '@ckb-ccc/core'
import { JoyId } from '@ckb-ccc/joy-id'
import Header from '../../src/Header'
import TreasuryWorkspace from '../../src/TreasuryWorkspace'
import HomeGuide from '../../src/HomeGuide'
import TreasuryDraftProvider from '../../src/TreasuryDraftProvider'
import { useTreasuryDraft } from '../../src/treasuryDraft'
import { isWalletPath, usePageScroll } from '../../src/navigation'
import type { AppPath } from '../../src/navigation'
import type { Wallet } from '../../src/wallet'
import { parseAmount } from '../../src/treasury'
import type {FundingPlan} from '../../src/treasury'
import { buildEnforcedCreation, decodeReserve } from '../../src/enforcedTreasury'
import reserveBinaryURL from '../../contracts/artifacts/tap-reserve?url&inline'
import { requiredEnforcedConfig } from '../../src/enforcedConfig'
import type { TreasuryRecipient } from '../../src/treasuryRecipient'
import type {TreasuryActivity} from '../../src/treasuryActivity'
import '../../src/index.css'
import '../../src/App.css'

const client = new ccc.ClientPublicTestnet({ url: 'http://127.0.0.1:1', fallbacks: [] })
const known = client.getKnownScript.bind(client)
const proxy = await known(ccc.KnownScript.OutputTypeProxyLock)
const binary = '0x01020304'
const config = requiredEnforcedConfig()
const reserveBinary = ccc.hexFrom(new Uint8Array(await (await fetch(reserveBinaryURL)).arrayBuffer()))
let proxyValid = true
client.getKnownScript = async script => script === ccc.KnownScript.OutputTypeProxyLock ? ccc.ScriptInfo.from({ ...proxy, codeHash: ccc.hashCkb(binary) }) : known(script)
const owner = await ccc.Address.fromKnownScript(client, ccc.KnownScript.JoyId, `0x0000${'22'.repeat(20)}`)
const ownerAddress = owner.toString()
let connection: { address: string; publicKey: ccc.Hex; keyType: string } | undefined = { address: ownerAddress, publicKey: `0x04${'11'.repeat(64)}`, keyType: 'main_key' }
const signer = new JoyId.CkbSigner(client, 'Tap treasury test', '', 'https://testnet.joyid.dev', undefined, {
  get: async () => connection,
  set: async (_, value) => { connection = value },
})
await signer.isConnected()
const funding = ccc.Cell.from({ outPoint: { txHash: `0x${'11'.repeat(32)}`, index: 0 }, cellOutput: { lock: owner.script, capacity: parseAmount('1000000') }, outputData: '0x' })
const proxyCode = ccc.Cell.from({ outPoint: proxy.cellDeps[0].cellDep.outPoint, cellOutput: { lock: owner.script, capacity: parseAmount('5000') }, outputData: binary })
const code = ccc.Cell.from({outPoint:config.deployment.outPoint,cellOutput:{lock:owner.script,capacity:parseAmount('100000')},outputData:reserveBinary})
const serializeCell = (cell: ccc.Cell) => JSON.stringify(cell, (_, value) => typeof value === 'bigint' ? ccc.numToHex(value) : value)
type Saved = { cells: string[]; transactions: Record<string, { raw: string; committed: boolean }>; submissions: string[] }
const saved: Saved = JSON.parse(sessionStorage.getItem('tap-test-ledger') || 'null') || { cells: [serializeCell(funding)], transactions: {}, submissions: [] }
let cells = saved.cells.map(cell => ccc.Cell.from(JSON.parse(cell)))
function persist() { saved.cells = cells.map(cell => serializeCell(cell)); sessionStorage.setItem('tap-test-ledger', JSON.stringify(saved)) }
let loseNextResponse = false
client.getCellLiveNoCache = async value => {
  const point = ccc.OutPoint.from(value)
  if (point.eq(code.outPoint)) return proxyValid ? code : undefined
  if (point.eq(proxyCode.outPoint)) return proxyCode
  return cells.find(cell => cell.outPoint.eq(point))
}
client.getCell = async point => cells.find(cell => cell.outPoint.eq(ccc.OutPoint.from(point)))
client.getFeeRate = async () => new URLSearchParams(location.search).get('fee')==='high'?10000n:1000n
let discoveryCalls = 0
let walletReadError:string|undefined
let walletReadsHeld=false
const heldWalletReads:(()=>void)[]=[]
const find = async function* (query: ccc.ClientIndexerSearchKeyLike) {
  discoveryCalls++
  const mode = new URLSearchParams(location.search).get('load')
  if (mode === 'timeout') await new Promise(() => {})
  if (mode === 'empty') await new Promise(resolve => setTimeout(resolve, 500))
  const lock = ccc.Script.from(query.script)
  for (const cell of cells) {
    const actual=query.scriptType==='type'?cell.cellOutput.type:cell.cellOutput.lock
    if (!actual || actual.codeHash!==lock.codeHash || actual.hashType!==lock.hashType || (query.scriptSearchMode==='prefix'?!actual.args.startsWith(lock.args):actual.args!==lock.args)) continue
    if (query.filter?.scriptLenRange && cell.cellOutput.type) continue
    if (query.filter?.outputDataLenRange && cell.outputData !== '0x') continue
    yield cell
  }
}
client.findCells = find
client.findCellsOnChain = async function* (query) {
  const walletRead=query.scriptType==='lock'&&ccc.Script.from(query.script).eq(owner.script)
  if(walletRead&&walletReadsHeld)await new Promise<void>(resolve=>heldWalletReads.push(resolve))
  if(walletRead&&walletReadError)throw new Error(walletReadError)
  yield* find(query)
}
client.getCellDeps = async (...infos) => infos.flat().map(info => ccc.CellDepInfo.from(info).cellDep)
client.sendTransactionNoCache = async value => {
  const tx = ccc.Transaction.from(value)
  saved.submissions.push(tx.hash())
  saved.transactions[tx.hash()] = { raw: tx.stringify(), committed: false }
  persist()
  if (loseNextResponse) { loseNextResponse = false; throw new Error('The response was lost after acceptance') }
  return tx.hash()
}
const header=ccc.ClientBlockHeader.from({compactTarget:0,dao:{c:0,ar:0,s:0,u:0},epoch:[0,0,1],extraHash:'0x'+'00'.repeat(32),hash:`0x${'99'.repeat(32)}`,nonce:0,number:100,parentHash:`0x${'99'.repeat(32)}`,proposalsHash:'0x'+'00'.repeat(32),timestamp:160000,transactionsRoot:'0x'+'00'.repeat(32),version:0})
let tipNumber=106
client.getTipHeader=async()=>ccc.ClientBlockHeader.from({...header,number:tipNumber})
client.getHeaderByHash=async()=>header
client.getHeaderByNumberNoCache=async()=>header
client.getTransactionNoCache = async hash => {
  const stored = saved.transactions[ccc.hexFrom(hash)]
  return stored ? ccc.ClientTransactionResponse.from({ transaction: JSON.parse(stored.raw), status: stored.committed ? 'committed' : 'pending', blockHash: stored.committed ? `0x${'99'.repeat(32)}` : undefined, blockNumber: stored.committed ? 100 : undefined }) : undefined
}

// Isolated service protocol fixture. The production bundle never imports this
// entry. Its chain and service state deliberately live only in this test page.
const needsRead=new URLSearchParams(location.search).get('setup')==='read-pending'
let serviceReadReady=!needsRead
let nodeReadError:string|undefined
let setupChecksHeld=false
const heldSetupChecks:(()=>void)[]=[]
let serviceReady=!['pending','read-pending'].includes(new URLSearchParams(location.search).get('setup')??'')
let activityOverride:Partial<TreasuryActivity>={}
let sharedBalance='0'
let sharedBalanceError:string|undefined
let activityReadsHeld=new URLSearchParams(location.search).get('walletData')==='held'
let spendableReadsHeld=activityReadsHeld
const heldActivityReads:(()=>void)[]=[],heldSpendableReads:(()=>void)[]=[]
const nativeFetch=window.fetch.bind(window)
window.fetch=async(input,options)=>{
  const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href)
  if(new URLSearchParams(location.search).get('service')==='external')return nativeFetch(input,options)
  const setupMatch=url.pathname.match(/^\/v1\/treasuries\/(0x[0-9a-f]{64})\/setup$/)
  if(setupMatch&&options?.method==='POST'&&setupChecksHeld)await new Promise<void>(resolve=>heldSetupChecks.push(resolve))
  if(!setupMatch&&!['/v1/wallet/setups','/v1/wallet/treasuries','/v1/wallet/balance','/v1/node-balance/quote','/v1/node-balance/connect'].includes(url.pathname))return nativeFetch(input,options)
  if(url.pathname==='/v1/wallet/treasuries'&&activityReadsHeld)await new Promise<void>(resolve=>heldActivityReads.push(resolve))
  if(url.pathname==='/v1/wallet/balance'&&spendableReadsHeld)await new Promise<void>(resolve=>heldSpendableReads.push(resolve))
  if(url.pathname==='/v1/wallet/balance'&&sharedBalanceError)return new Response(JSON.stringify({error:sharedBalanceError}),{status:504,headers:{'Content-Type':'application/json'}})
  if(url.pathname==='/v1/wallet/treasuries'){
    const activities=cells.filter(c=>c.cellOutput.type?.codeHash===config.deployment.codeHash).map(cell=>{
      const state=decodeReserve(cell.outputData),remaining=String(state.flow.balance),totalDeposited=String(state.flow.balance+state.flow.credit+state.flow.released)
      return {treasury:cell.cellOutput.type!.hash(),owner:state.owner,stateRef:`${cell.outPoint.txHash}:${cell.outPoint.index}`,updatedAt:Date.now(),active:false,phase:'waiting',payment:'0',interval:state.plan.interval,totalDeposited,remaining,remainingSalary:remaining,totalSiphoned:'0',rewards:'0',...activityOverride}
    })
    return new Response(JSON.stringify({activities}),{headers:{'Content-Type':'application/json'}})
  }
  const setups=cells.filter(c=>c.cellOutput.type?.codeHash===config.deployment.codeHash).map(cell=>{
    const state=decodeReserve(cell.outputData),treasury=cell.cellOutput.type!.hash()
    const personal=state.plan.recipient?.mode==='node',ready=serviceReady&&(!personal||serviceReadReady)
    return {treasury,owner:state.owner,recipient:state.plan.recipient??{mode:'tap'},status:ready?'ready':serviceReady?'balance-approval':'channel-pending',ready,channelReady:serviceReady,balanceReady:serviceReadReady,message:ready?'treasury ready':serviceReady?'channel ready; connect your node balance to finish setup':'waiting for channel acceptance and funding confirmation'}
  })
  if(url.pathname==='/v1/node-balance/quote'){
    const input=JSON.parse(options!.body as string),account=setups.find(s=>s.treasury===input.treasury)!,nonce='77'.repeat(32),expiresAt=Date.now()+300000
    return new Response(JSON.stringify({nonce,expiresAt,message:JSON.stringify({protocol:'tap.node.balance.v1',network:'testnet',origin:location.origin,owner:input.owner,treasury:input.treasury,publicKey:account.recipient.mode==='node'?account.recipient.publicKey:'',nonce,expiresAt})}))
  }
  if(url.pathname==='/v1/node-balance/connect'){
    if(nodeReadError)return new Response(JSON.stringify({error:nodeReadError}),{status:400})
    serviceReadReady=true;const account=setups.find(s=>s.recipient.mode==='node')!;return new Response(JSON.stringify({publicKey:account.recipient.mode==='node'?account.recipient.publicKey:'',token:'88'.repeat(32),expiresAt:Date.now()+900000}))
  }
  const body=setupMatch?setups.find(s=>s.treasury===setupMatch[1]):url.pathname.endsWith('/setups')?{setups}:{source:url.searchParams.get('source')??'tap',amount:url.searchParams.get('source')==='tap'?sharedBalance:'0',asset:'ckb',updatedAt:Date.now()}
  return new Response(JSON.stringify(body??{error:'Treasury not confirmed'}),{status:body?200:404,headers:{'Content-Type':'application/json'}})
}

declare global {
  interface Window {
    tapTreasuryTest: {
      serviceReady: (ready:boolean)=>void
      confirmations: (count:number)=>void
      rejectNodeRead: (message:string|undefined)=>void
      holdSetupChecks: (hold:boolean)=>void
      waitingSetupChecks: ()=>number
      activity: (value:Partial<TreasuryActivity>)=>void
      sharedBalance: (value:string)=>void
      sharedBalanceError: (value:string|undefined)=>void
      holdActivityReads: (hold:boolean)=>void
      holdSpendableReads: (hold:boolean)=>void
      walletFunds: (value:string)=>void
      walletReadError: (value:string|undefined)=>void
      holdWalletReads: (hold:boolean)=>void
      waitingWalletReads: ()=>number
      seed: (name: string, recipient?:TreasuryRecipient,plan?:Partial<FundingPlan>) => Promise<void>
      confirm: () => void
      deposit: (amount: string) => Promise<void>
      discoveryCalls: () => number
      submissions: () => string[]
      failDeployment: () => void
      loseResponse: () => void
      disconnect: () => Promise<void>
    }
  }
}
window.tapTreasuryTest = {
  serviceReady:ready=>{serviceReady=ready},
  confirmations:count=>{tipNumber=99+count},
  rejectNodeRead:message=>{nodeReadError=message},
  holdSetupChecks:hold=>{setupChecksHeld=hold;if(!hold)heldSetupChecks.splice(0).forEach(resume=>resume())},
  waitingSetupChecks:()=>heldSetupChecks.length,
  activity:value=>{activityOverride=value},
  sharedBalance:value=>{sharedBalance=value},
  sharedBalanceError:value=>{sharedBalanceError=value},
  holdActivityReads:hold=>{activityReadsHeld=hold;if(!hold)heldActivityReads.splice(0).forEach(resume=>resume())},
  holdSpendableReads:hold=>{spendableReadsHeld=hold;if(!hold)heldSpendableReads.splice(0).forEach(resume=>resume())},
  walletReadError:value=>{walletReadError=value},
  holdWalletReads:hold=>{walletReadsHeld=hold;if(!hold)heldWalletReads.splice(0).forEach(resume=>resume())},
  waitingWalletReads:()=>heldWalletReads.length,
  walletFunds:value=>{
    cells=cells.filter(cell=>!cell.cellOutput.lock.eq(owner.script)||cell.cellOutput.type||cell.outputData!=='0x')
    cells.push(ccc.Cell.from({outPoint:{txHash:ccc.hashCkb(new TextEncoder().encode(`wallet funding ${Date.now()} ${value}`)),index:0},cellOutput:{lock:owner.script,capacity:parseAmount(value)},outputData:'0x'}))
    persist()
  },
  async seed(name,recipient={mode:'tap'},plan={}) {
    const beneficiary=await ccc.Address.fromString(config.beneficiary,client)
    const built=await buildEnforcedCreation(signer,{name,initialDeposit:parseAmount('1000').toString(),payment:parseAmount('10').toString(),interval:86400,startMode:'cap',startAt:0,destroyAt:null,savings:null,wait:{seconds:2592000,rate:'100'},recipient,...plan},beneficiary.script,config.deployment)
    saved.transactions[built.transaction.hash()]={raw:built.transaction.stringify(),committed:false}
    window.tapTreasuryTest.confirm()
  },
  confirm() {
    for (const [hash, transaction] of Object.entries(saved.transactions)) {
      if (transaction.committed) continue
      const tx = ccc.Transaction.from(JSON.parse(transaction.raw))
      cells = cells.filter(cell => !tx.inputs.some(input => input.previousOutput.eq(cell.outPoint)))
      cells.push(...tx.outputs.map((output, index) => ccc.Cell.from({ outPoint: { txHash: hash, index }, cellOutput: output, outputData: tx.outputsData[index] })))
      transaction.committed = true
    }
    persist()
  },
  async deposit(amount) {
    const state = cells.find(cell => cell.cellOutput.type?.codeHash===config.deployment.codeHash && decodeReserve(cell.outputData).owner===owner.script.hash())!
    const lock = state.cellOutput.lock
    cells.push(ccc.Cell.from({ outPoint: { txHash: `0x${'55'.repeat(32)}`, index: cells.length }, cellOutput: { lock, capacity: parseAmount(amount) }, outputData: '0x' }))
    persist()
  },
  discoveryCalls: () => discoveryCalls,
  submissions: () => [...saved.submissions],
  failDeployment: () => { proxyValid = false },
  loseResponse: () => { loseNextResponse = true },
  disconnect: async () => {},
}

export function Harness() {
  const [setupTarget, setSetupTarget] = useState<HTMLDivElement | null>(null)
  const [pathname, setPathname] = useState(() => new URLSearchParams(location.search).get('page') || '/wallet')
  const onNavigate = (path: AppPath) => {
    const url = new URL(location.href)
    if ((url.searchParams.get('page') || '/wallet') === path) return
    url.searchParams.set('page', path)
    history.pushState(null, '', url)
    window.dispatchEvent(new PopStateEvent('popstate'))
    setPathname(path)
  }
  useEffect(() => {
    const syncPath = () => setPathname(new URLSearchParams(location.search).get('page') || '/wallet')
    window.addEventListener('popstate', syncPath)
    return () => window.removeEventListener('popstate', syncPath)
  }, [])
  const [address, setAddress] = useState<string | null>(ownerAddress)
  usePageScroll(pathname, Boolean(address))
  const [notice, setNotice] = useState('')
  const [noticeTone, setNoticeTone] = useState<Wallet['noticeTone']>('success')
  const [error, setError] = useState('')
  const [feedbackId, setFeedbackId] = useState(0)
  const dismissFeedback = useCallback(() => { setNotice(''); setError('') }, [])
  const disconnect = useCallback(async () => { await signer.disconnect(); setAddress(null) }, [])
  useEffect(() => { window.tapTreasuryTest.disconnect = disconnect }, [disconnect])
  const wallet: Wallet = {
    address, signer: address ? signer : undefined, client, restoring: false, connecting: false, notice, error, feedbackId, noticeTone,
    connectWallet: async () => undefined,
    disconnect,
    dismissFeedback,
    notify: (message, kind = 'notice') => { setNotice(kind !== 'error' ? message : ''); setNoticeTone(kind === 'info' ? 'info' : 'success'); setError(kind === 'error' ? message : ''); setFeedbackId(id => id + 1) },
  }
  return <TreasuryDraftProvider onNavigate={onNavigate}><FixturePage wallet={wallet} pathname={pathname} setupTarget={setupTarget} setupRef={setSetupTarget} onNavigate={onNavigate} /></TreasuryDraftProvider>
}

export function FixturePage({ wallet, pathname, setupTarget, setupRef, onNavigate }: { wallet: Wallet; pathname: string; setupTarget: HTMLDivElement | null; setupRef: (element: HTMLDivElement | null) => void; onNavigate: (path: AppPath) => void }) {
  const draft = useTreasuryDraft()
  const configOpen = isWalletPath(pathname) && Boolean(wallet.address) && draft.configId !== null
  return <div className={`shell${isWalletPath(pathname) ? ' shell-wallet' : ''}${(pathname === '/wallet/setup' || configOpen) && wallet.address && !draft.suspended ? ' shell-setup' : ''}${configOpen ? ' shell-config' : ''}`}><Header wallet={wallet} pathname={pathname} setupRef={setupRef} onNavigate={onNavigate} /><main>{wallet.address ? (isWalletPath(pathname) ? <TreasuryWorkspace wallet={wallet} pathname={pathname} setupTarget={setupTarget} onNavigate={onNavigate} /> : <HomeGuide wallet={wallet} />) : <p>Disconnected</p>}<footer>Tap</footer></main></div>
}
createRoot(document.getElementById('root')!).render(<Harness />)
