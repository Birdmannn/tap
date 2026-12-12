import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { browserTreasuryPrefix, readBrowserTreasuries, saveBrowserTreasury } from './browserTreasuries'
import type { BrowserTreasury } from './browserTreasuries'
import { validateCreationPlan } from './treasury'
import type { FundingPlan } from './treasury'
import type { Wallet } from './wallet'

export function useBrowserTreasuries(wallet: Wallet, onCreated: (id: string) => void) {
  const owner = wallet.address
  const network = wallet.client.addressPrefix
  const latest = useRef({ wallet, onCreated })
  useLayoutEffect(() => { latest.current = { wallet, onCreated } })
  const [accounts, setAccounts] = useState<BrowserTreasury[]>([])
  const [review, setReview] = useState<FundingPlan | null>(null)
  const reviewRef = useRef<FundingPlan | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)

  const refresh = useCallback(() => {
    if (!owner) return
    try {
      setAccounts(readBrowserTreasuries(owner, network))
      setLoadError(false)
    } catch (cause) {
      setLoadError(true)
      latest.current.wallet.notify(cause instanceof Error ? cause.message : 'Browser storage is unavailable. Allow it and retry.', 'error')
    } finally { setLoading(false) }
  }, [owner, network])

  useEffect(() => {
    // Read and subscribe to the external browser store on mount/scope changes.
    // oxlint-disable-next-line react-hooks/set-state-in-effect
    refresh()
    const update = (event: StorageEvent) => {
      if (owner && (event.key === null || event.key.startsWith(browserTreasuryPrefix(owner, network)))) refresh()
    }
    window.addEventListener('storage', update)
    return () => window.removeEventListener('storage', update)
  }, [owner, network, refresh])

  function cancelReview() { if (!saving.current) { reviewRef.current = null; setReview(null) } }

  function prepare(plan: FundingPlan) {
    if (saving.current || loadError || !owner) return
    try {
      const valid = validateCreationPlan(plan) as FundingPlan
      reviewRef.current = valid
      setReview(valid)
    } catch (cause) { latest.current.wallet.notify(cause instanceof Error ? cause.message : 'Check your treasury details.', 'error') }
  }

  function approve() {
    if (saving.current || !reviewRef.current || !owner || latest.current.wallet.address !== owner) return
    saving.current = true
    setBusy(true)
    try {
      const record = saveBrowserTreasury(owner, network, reviewRef.current)
      reviewRef.current = null
      setReview(null)
      setAccounts(records => [record, ...records.filter(item => item.id !== record.id)])
      latest.current.wallet.notify('Treasury saved in this browser.')
      latest.current.onCreated(record.id)
    } catch (cause) {
      latest.current.wallet.notify(cause instanceof Error ? cause.message : 'The browser could not save your treasury. Allow browser storage and retry.', 'error')
    } finally { saving.current = false; setBusy(false) }
  }

  return { accounts, review, busy, loading, loadError, storageError: loadError, recovering: false,
    refresh, refreshAll: refresh, prepare, approve, cancelReview, cancelSetup: cancelReview }
}
