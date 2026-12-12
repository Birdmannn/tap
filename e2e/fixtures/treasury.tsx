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
import { decodePlan, parseAmount, treasuryLock } from '../../src/treasury'
import '../../src/index.css'
import '../../src/App.css'

const client = new ccc.ClientPublicTestnet({ url: 'http://127.0.0.1:1', fallbacks: [] })
const known = client.getKnownScript.bind(client)
const proxy = await known(ccc.KnownScript.OutputTypeProxyLock)
const binary = '0x01020304'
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
const funding = ccc.Cell.from({ outPoint: { txHash: `0x${'11'.repeat(32)}`, index: 0 }, cellOutput: { lock: owner.script, capacity: parseAmount('10000') }, outputData: '0x' })
const code = ccc.Cell.from({ outPoint: proxy.cellDeps[0].cellDep.outPoint, cellOutput: { lock: owner.script, capacity: parseAmount('5000') }, outputData: binary })
const serializeCell = (cell: ccc.Cell) => JSON.stringify(cell, (_, value) => typeof value === 'bigint' ? ccc.numToHex(value) : value)
type Saved = { cells: string[]; transactions: Record<string, { raw: string; committed: boolean }>; submissions: string[] }
const saved: Saved = JSON.parse(sessionStorage.getItem('tap-test-ledger') || 'null') || { cells: [serializeCell(funding)], transactions: {}, submissions: [] }
let cells = saved.cells.map(cell => ccc.Cell.from(JSON.parse(cell)))
function persist() { saved.cells = cells.map(cell => serializeCell(cell)); sessionStorage.setItem('tap-test-ledger', JSON.stringify(saved)) }
let loseNextResponse = false
client.getCellLiveNoCache = async value => {
  const point = ccc.OutPoint.from(value)
  if (point.eq(code.outPoint)) return proxyValid ? code : undefined
  return cells.find(cell => cell.outPoint.eq(point))
}
client.getCell = async point => cells.find(cell => cell.outPoint.eq(ccc.OutPoint.from(point)))
client.getFeeRate = async () => 1000n
const find = async function* (query: ccc.ClientIndexerSearchKeyLike) {
  const mode = new URLSearchParams(location.search).get('load')
  if (mode === 'timeout') await new Promise(() => {})
  if (mode === 'empty') await new Promise(resolve => setTimeout(resolve, 500))
  const lock = ccc.Script.from(query.script)
  for (const cell of cells) {
    if (!cell.cellOutput.lock.eq(lock)) continue
    if (query.filter?.scriptLenRange && cell.cellOutput.type) continue
    if (query.filter?.outputDataLenRange && cell.outputData !== '0x') continue
    yield cell
  }
}
client.findCells = find
client.findCellsOnChain = find
client.getCellDeps = async (...infos) => infos.flat().map(info => ccc.CellDepInfo.from(info).cellDep)
client.sendTransactionNoCache = async value => {
  const tx = ccc.Transaction.from(value)
  saved.submissions.push(tx.hash())
  saved.transactions[tx.hash()] = { raw: tx.stringify(), committed: false }
  persist()
  if (loseNextResponse) { loseNextResponse = false; throw new Error('The response was lost after acceptance') }
  return tx.hash()
}
client.getTransactionNoCache = async hash => {
  const stored = saved.transactions[ccc.hexFrom(hash)]
  return stored ? ccc.ClientTransactionResponse.from({ transaction: JSON.parse(stored.raw), status: stored.committed ? 'committed' : 'pending', blockHash: stored.committed ? `0x${'99'.repeat(32)}` : undefined, blockNumber: stored.committed ? 100 : undefined }) : undefined
}

declare global {
  interface Window {
    tapTreasuryTest: {
      confirm: () => void
      deposit: (amount: string) => Promise<void>
      submissions: () => string[]
      failDeployment: () => void
      loseResponse: () => void
      disconnect: () => Promise<void>
    }
  }
}
window.tapTreasuryTest = {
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
    const state = cells.find(cell => cell.cellOutput.type && decodePlan(cell.outputData, owner.script.hash()))!
    const lock = await treasuryLock(client, state.cellOutput.type!)
    cells.push(ccc.Cell.from({ outPoint: { txHash: `0x${'55'.repeat(32)}`, index: cells.length }, cellOutput: { lock, capacity: parseAmount(amount) }, outputData: '0x' }))
    persist()
  },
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
  return <div className={`shell${isWalletPath(pathname) ? ' shell-wallet' : ''}${(pathname === '/wallet/setup' || configOpen) && wallet.address && !draft.suspended ? ' shell-setup' : ''}${configOpen ? ' shell-config' : ''}`}><Header wallet={wallet} pathname={pathname} setupRef={setupRef} onNavigate={onNavigate} /><main>{wallet.address ? (isWalletPath(pathname) ? <TreasuryWorkspace storageMode={new URLSearchParams(location.search).get('storage') === 'browser' ? 'browser' : 'chain'} wallet={wallet} pathname={pathname} setupTarget={setupTarget} onNavigate={onNavigate} /> : <HomeGuide wallet={wallet} />) : <p>Disconnected</p>}<footer>Tap</footer></main></div>
}
createRoot(document.getElementById('root')!).render(<Harness />)
