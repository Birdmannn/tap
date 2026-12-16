import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ccc } from '@ckb-ccc/core'
import type { Wallet } from './wallet'
import { joyIdURL } from './wallet'
import { loadTreasuries, prepareTreasury, validateCreationPlan } from './treasury'
import type { TreasuryAccount, TreasuryPlan, TreasuryReview } from './treasury'
import { pendingStoragePrefix, readPending, removePending, writePending } from './treasuryPending'
import type { PendingTreasury } from './treasuryPending'
import { requestTreasurySignature } from './treasurySigning'
import { requiredEnforcedConfig } from './enforcedConfig'
import {ensureTreasurySetup} from './depositApi'
import {submitSavedTreasury,TreasurySubmissionError} from './treasurySubmission'
import type {SubmissionDiagnostic} from './treasurySubmission'
import {useHeaderErrors} from './useHeaderErrors'
import { treasuryDiscovery, treasuryDiscoveryInterval } from './treasuryDiscoveryCache'

function errorMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : 'The treasury request failed. Please try again.'
  if (/popup closed|cancelled|canceled|user.*reject|user.*denied|reject.*user/i.test(message)) return 'JoyID approval was cancelled. Nothing new was sent.'
  if (/failed to fetch|network(error| request| connection)|HTTP \d|ECONN|websocket|timeout|timed out/i.test(message)) return 'CKB could not be reached. Tap will keep checking; any saved transaction remains available.'
  return message.length > 240 ? 'The treasury request failed. Refresh and check its saved transaction status before trying again.' : message
}

export function useTreasuries(wallet: Wallet, onCreated?: (id: string) => void) {
  const { signer, address: owner, client } = wallet
  const [discovery] = useState(() => treasuryDiscovery(signer, owner))
  const latest = useRef(wallet)
  const creationCallback = useRef(onCreated)
  useLayoutEffect(() => { latest.current = wallet; creationCallback.current = onCreated })
  const mounted = useRef(false)
  const lock = useRef(false)
  const setupGeneration = useRef(0)
  const approvalAbort = useRef<AbortController | null>(null)
  const setupPhase = useRef<'preparing' | 'signing' | 'submitting' | null>(null)
  const checking = useRef(false)
  const loadingRef = useRef(false)
  const initialLoad = useRef(discovery.accounts === undefined)
  const records = useRef<PendingTreasury[]>([])
  const submissionErrorsRef=useRef<Record<string,SubmissionDiagnostic>>({})
  const [submissionErrors,setSubmissionErrors]=useState<Record<string,SubmissionDiagnostic>>({})
  const [accounts, setAccounts] = useState<TreasuryAccount[]>(() => discovery.accounts ?? [])
  const [pending, setPending] = useState<PendingTreasury[]>([])
  const [statuses, setStatuses] = useState<Record<string, string>>({})
  const [review, setReview] = useState<TreasuryReview | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(client.addressPrefix === 'ckt' && !discovery.attempted && discovery.accounts === undefined)
  const [loadError, setLoadError] = useState(Boolean(discovery.problem) && discovery.accounts === undefined)
  const [loadProblem,setLoadProblem]=useState(discovery.problem)
  useHeaderErrors([loadProblem],wallet.notify,owner??'')
  const [storageError, setStorageError] = useState(false)
  const [recovering, setRecovering] = useState(true)
  const current = useCallback(() => mounted.current && latest.current.address === owner && latest.current.signer === signer, [owner, signer])

  const refresh = useCallback(async (quiet = false): Promise<TreasuryAccount[] | undefined> => {
    if (!signer || !owner || !current() || loadingRef.current) return
    loadingRef.current = true
    const showLoading = !quiet || (!discovery.attempted && discovery.accounts === undefined)
    if (showLoading) setLoading(true)
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      if (!discovery.request) {
        discovery.request = Promise.resolve().then(async () => {
          try {
            requiredEnforcedConfig()
            const result = await Promise.race([
              loadTreasuries(signer),
              new Promise<never>((_, reject) => {
                timeout = setTimeout(() => reject(new Error('Treasury request timed out after 20 seconds. Please try again.')), 20_000)
              }),
            ])
            discovery.accounts = result
            discovery.problem = ''
            return result
          } catch (cause) {
            discovery.problem = errorMessage(cause)
            throw cause
          } finally {
            clearTimeout(timeout)
            discovery.attempted = true
            discovery.checkedAt = Date.now()
            discovery.request = undefined
          }
        })
      }
      const result = await discovery.request
      if (!current()) return
      if (initialLoad.current && !result.length) latest.current.notify('No treasuries found', 'info')
      initialLoad.current = false
      setAccounts(result)
      setLoadError(false)
      setLoadProblem('')
      return result
    } catch (cause) {
      if (current()) {
        if (showLoading) setLoadError(true)
        setLoadProblem(errorMessage(cause))
      }
    } finally {
      loadingRef.current = false
      if (showLoading && current()) setLoading(false)
    }
  }, [signer, owner, current, discovery])

  useEffect(() => {
    mounted.current = true
    const onStorage = (event: StorageEvent) => {
      if (owner && event.key?.startsWith(pendingStoragePrefix(owner, client))) {
        try { records.current = readPending(owner, client); setPending(records.current); setStorageError(false) }
        catch { setStorageError(true) }
      }
    }
    window.addEventListener('storage', onStorage)
    if (owner && signer && client.addressPrefix === 'ckt') {
      try {
        records.current = readPending(owner, client)
        setPending(records.current)
      } catch {
        setStorageError(true)
      }
      // A shared lookup can finish between this mount's render and effect.
      // Adopt that result instead of leaving its initial spinner running.
      if (discovery.accounts !== undefined) {
        setAccounts(discovery.accounts)
        initialLoad.current = false
      }
      if (discovery.attempted) {
        setLoading(false)
        setLoadError(Boolean(discovery.problem) && discovery.accounts === undefined)
        setLoadProblem(discovery.problem)
      }
      if (discovery.request || !discovery.attempted || Date.now() - discovery.checkedAt >= treasuryDiscoveryInterval) void refresh(true)
    }
    setRecovering(false)
    return () => { mounted.current = false; window.removeEventListener('storage', onStorage) }
  }, [owner, signer, client, refresh, discovery])

  useEffect(() => {
    if (!owner || !signer || client.addressPrefix !== 'ckt') return
    const update = () => { if (document.visibilityState === 'visible' && !lock.current && Date.now() - discovery.checkedAt >= treasuryDiscoveryInterval) void refresh(true) }
    const timer = window.setInterval(update, treasuryDiscoveryInterval)
    window.addEventListener('focus', update)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update) }
  }, [owner, signer, client, refresh, discovery])

  const checkPending = useCallback(async (quiet = false) => {
    if (!owner || !current() || checking.current || !records.current.length) return
    checking.current = true
    try {
      const committed: PendingTreasury[] = []
      const tip=await client.getTipHeader()
      for (const record of records.current) {
        const response = await client.getTransactionNoCache(record.hash)
        if (!current()) return
        if(response&&['pending','proposed','committed'].includes(response.status)){delete submissionErrorsRef.current[record.hash];setSubmissionErrors({...submissionErrorsRef.current})}
        if (response?.status === 'committed' && response.blockHash && response.transaction.hash() === record.hash) {
          const header=await client.getHeaderByHash(response.blockHash)
          if(!current())return
          const canonical=header&&(await client.getHeaderByNumberNoCache(header.number))?.hash===response.blockHash
          if(!canonical){setStatuses(status=>({...status,[record.hash]:'checking canonical chain confirmations…'}));continue}
          const count=tip.number>=header.number?tip.number-header.number+1n:0n
          const confirmations=Number(count>6n?6n:count)
          // Keep the last known setup stage visible while refreshing it. A new
          // poll is not a return to the initial provisioning stage.
          setStatuses(status=>confirmations===6&&status[record.hash]?.startsWith('6/6 confirmations')?status:{...status,[record.hash]:`${confirmations}/6 confirmations${confirmations===6?' · preparing treasury setup':''}`})
          if(confirmations===6)committed.push(record)
        } else {
          setStatuses(status => ({ ...status, [record.hash]: response?.status === 'rejected' ? `Not accepted: ${response.reason || 'check your transaction before retrying.'}` : response?.status === 'pending' || response?.status === 'proposed' ? '0/6 confirmations' : submissionErrorsRef.current[record.hash]?.message || 'Not found yet. You can retry this same signed transaction.' }))
        }
      }
      if (committed.length) {
        const live = await refresh(true)
        if (!current() || !live) return
        const settled:PendingTreasury[]=[]
        for(const record of committed){
          const account=live.find(account=>account.id===record.id)
          if(!account)continue
          try{
            const setup=await ensureTreasurySetup(account.state.cellOutput.type!.hash())
            if(!current())return
            if(setup.treasury!==account.state.cellOutput.type!.hash()||setup.owner!==account.reserve?.owner)throw new Error('Treasury setup ownership did not match.')
            if(setup.ready)settled.push(record)
            else setStatuses(status=>({...status,[record.hash]:`6/6 confirmations · ${setup.message.toLowerCase()}`}))
          }catch{
            if(current())setStatuses(status=>({...status,[record.hash]:'6/6 confirmations · waiting for the Tap setup service; your transaction will not be sent again.'}))
          }
        }
        if (settled.length) {
          removePending(owner, client, settled.map(record => record.hash))
          const remaining = readPending(owner, client)
          records.current = remaining
          setPending(remaining)
          latest.current.notify(settled.some(record => record.action === 'return') ? 'Test CKB returned to your JoyID wallet.' : live.some(account => settled.some(record => record.id === account.id) && account.reserve) ? 'Treasury ready.' : 'Treasury setup confirmed. Salary limits are not active yet.')
          for (const record of settled) if (record.action === 'create') creationCallback.current?.(record.id)
        }
      }
    } catch (cause) {
      if (current() && !quiet) latest.current.notify(errorMessage(cause), 'error')
    } finally { checking.current = false }
  }, [owner, client, current, refresh])

  useEffect(() => {
    if (!pending.length) return
    void checkPending(true)
    const timer = window.setInterval(() => void checkPending(true), 8000)
    return () => window.clearInterval(timer)
  }, [pending.length, checkPending])

  async function prepare(plan: TreasuryPlan) {
    if (!signer || !owner || lock.current || storageError || recovering) return
    lock.current = true
    const generation = ++setupGeneration.current
    setupPhase.current = 'preparing'
    setBusy(true)
    setReview(null)
    try {
      const result = await prepareTreasury(signer, plan)
      if (current() && generation === setupGeneration.current) setReview(result)
    } catch (cause) {
      if (current() && generation === setupGeneration.current) latest.current.notify(errorMessage(cause), 'error')
    } finally {
      if (generation === setupGeneration.current) { setupPhase.current = null; lock.current = false; if (current()) setBusy(false) }
    }
  }

  async function broadcast(record: PendingTreasury, generation?: number) {
    if (!owner || !signer || !current() || !await signer.isConnected() || (await signer.getRecommendedAddress()).toLowerCase() !== owner.toLowerCase()) throw new Error('The connected wallet changed. Nothing new was sent.')
    if (!current()) throw new Error('The connected wallet changed. Nothing new was sent.')
    if (generation !== undefined && generation !== setupGeneration.current) return
    // Persist the exact signed bytes before the first network request. A retry
    // always uses this hash, never a freshly built treasury creation transaction.
    const existing = readPending(owner, client)
    if (existing.length >= 100 && !existing.some(item => item.hash === record.hash)) throw new Error('Check and confirm your pending transactions before creating another treasury.')
    try { writePending(owner, client, [record]) }
    catch { throw new Error('Transaction recovery could not be secured. Nothing was sent. Free some device storage and try again.') }
    const merged = readPending(owner, client)
    records.current = merged
    if (current()) { setPending(merged); setReview(null) }
    if (generation !== undefined) setupPhase.current = 'submitting'
    let sent: string
    // Custom TYPE_ID outputs need the RPC's general output policy. Consensus
    // script verification still runs normally; cap the fee rate explicitly.
    try { sent = await submitSavedTreasury(client,ccc.Transaction.from(JSON.parse(record.transaction)),record.hash,{owner:record.owner,reviewedFee:record.reviewedFee}) }
    catch(cause) {
      if(cause instanceof TreasurySubmissionError&&current()){
        submissionErrorsRef.current[record.hash]=cause.diagnostic
        setSubmissionErrors({...submissionErrorsRef.current})
        setStatuses(status=>({...status,[record.hash]:cause.diagnostic.message}))
      }
      throw cause
    }
    if (sent !== record.hash) throw new Error('The node returned an unexpected transaction ID. Check the saved transaction before retrying.')
    if (current()) {
      setStatuses(status => ({ ...status, [record.hash]: '0/6 confirmations' }))
      latest.current.notify('Transaction sent. Waiting for confirmation.')
      void checkPending(true)
    }
  }

  function approve() {
    if (!review || review.action !== 'create' || !signer || !owner || lock.current || !current() || review.owner !== owner || storageError || recovering) return
    try { validateCreationPlan(review.plan) }
    catch (cause) { latest.current.notify(errorMessage(cause), 'error'); return }
    lock.current = true
    const generation = ++setupGeneration.current
    setupPhase.current = 'signing'
    const abort = new AbortController()
    approvalAbort.current = abort
    setBusy(true)
    const approvedReview = review
    // Open JoyID during the click, before any awaits, for Safari popup support.
    const signature = requestTreasurySignature(approvedReview, joyIdURL, abort.signal)
    void (async () => {
      try {
        const transaction = await signature
        if (!current() || generation !== setupGeneration.current) return
        validateCreationPlan(approvedReview.plan)
        const record: PendingTreasury = { hash: transaction.hash(), owner, id: approvedReview.id, action: approvedReview.action, transaction: transaction.stringify(),reviewedFee:String(approvedReview.fee) }
        await broadcast(record, generation)
      } catch (cause) {
        if (current() && generation === setupGeneration.current) latest.current.notify(errorMessage(cause), 'error')
      } finally {
        if (generation === setupGeneration.current) { setupPhase.current = null; approvalAbort.current = null; lock.current = false; if (current()) setBusy(false) }
      }
    })()
  }

  async function retry(record: PendingTreasury) {
    if (lock.current || !current()) return
    if (record.action !== 'create') {
      latest.current.notify('Treasuries are view-only. This action is not available.', 'error')
      return
    }
    lock.current = true
    setBusy(true)
    try {
      const response = await client.getTransactionNoCache(record.hash)
      if (response?.status === 'committed' || response?.status === 'pending' || response?.status === 'proposed') {
        await checkPending()
      } else {
        const transaction = ccc.Transaction.from(JSON.parse(record.transaction))
        if (transaction.outputs[0]?.type?.codeHash !== requiredEnforcedConfig().deployment.codeHash) throw new Error('This pending transaction uses the retired treasury setup. Check its chain status before creating a new commitment.')
        await broadcast(record)
      }
    } catch (cause) {
      if (current()) latest.current.notify(errorMessage(cause), 'error')
    } finally {
      lock.current = false
      if (current()) setBusy(false)
    }
  }

  return { accounts, pending, statuses, submissionErrors, review, busy, loading, loadError, storageError, recovering, prepare, approve, retry, refresh, checkPending,
    refreshAll: async () => { await checkPending(); await refresh() },
    cancelReview: () => { if (!lock.current) setReview(null) },
    cancelSetup: () => {
      // Submitted transactions and recovery retries are durable operations,
      // not unsaved form edits. Keep their guards and pending records intact.
      if (setupPhase.current === 'submitting' || (lock.current && setupPhase.current === null)) return
      setupGeneration.current++
      approvalAbort.current?.abort()
      approvalAbort.current = null
      setupPhase.current = null
      lock.current = false
      setBusy(false)
      setReview(null)
    },
  }
}
