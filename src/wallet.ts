import {forgetTreasuryDiscovery} from './treasuryDiscoveryCache'
import {forgetNodeReads} from './nodeReadSession'
import {revokeNodeRead} from './depositApi'
import { ccc } from '@ckb-ccc/core'
import { JoyId } from '@ckb-ccc/joy-id'
import { JoyIdA } from '@ckb-ccc/joy-id/advanced'
import { useCallback, useEffect, useRef, useState } from 'react'

const configuredNetwork = (import.meta.env.VITE_CKB_NETWORK ?? 'testnet').trim().toLowerCase()
if (configuredNetwork !== 'mainnet' && configuredNetwork !== 'testnet') {
  throw new Error('VITE_CKB_NETWORK must be mainnet or testnet.')
}
export const network = configuredNetwork
export const joyIdURL = network === 'mainnet' ? 'https://app.joy.id' : 'https://testnet.joyid.dev'
export const explorerURL = network === 'mainnet' ? 'https://explorer.nervos.org' : 'https://pudge.explorer.nervos.org'
export const connectionStorageKey = 'tap.joyid.connections.v1'
const rpcURL = import.meta.env.VITE_CKB_RPC_URL?.trim()
export const client = network === 'mainnet'
  ? new ccc.ClientPublicMainnet({ url: rpcURL || 'https://mainnet.ckb.dev/' })
  : new ccc.ClientPublicTestnet({ url: rpcURL || 'https://testnet.ckb.dev/' })

function makeSigner() {
  return new JoyId.CkbSigner(client, 'Tap — Treasury Allowance Protocol',
    new URL('/brand/tap-black.png', window.location.origin).href,
    joyIdURL, undefined, new JoyIdA.ConnectionsRepoLocalStorage(connectionStorageKey))
}

async function connectedAddress(signer: JoyId.CkbSigner) {
  if (!await signer.isConnected()) throw new Error('JoyID could not confirm the wallet connection.')
  const address = await signer.getInternalAddress()
  if (typeof address !== 'string' || !address.startsWith(`${client.addressPrefix}1`)) {
    throw new Error(`Connect a CKB ${network} wallet.`)
  }
  try { return (await ccc.Address.fromString(address, client)).toString() }
  catch { throw new Error('JoyID returned an invalid CKB address. Please reconnect.') }
}

export function useJoyId() {
  // FON connects this same CCC signer directly from the JoyID action, then
  // keeps it in CCC's connector. Tap only supports JoyID, so no chooser is needed.
  const [joyIdSigner] = useState(makeSigner)
  const [address, setAddress] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(true)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [noticeTone, setNoticeTone] = useState<'success' | 'warning' | 'info'>('success')
  const [feedbackId, setFeedbackId] = useState(0)
  const pending = useRef(false)
  const generation = useRef(0)

  useEffect(() => {
    const request = ++generation.current
    async function restore() {
      try {
        if (await joyIdSigner.isConnected()) {
          const restored = await connectedAddress(joyIdSigner)
          if (generation.current === request) setAddress(restored)
        }
      } catch {
        // A corrupt/stale local entry is not a usable connection. Remove only
        // Tap's own connection record, never other applications' wallet data.
        try { localStorage.removeItem(connectionStorageKey); await joyIdSigner.disconnect() } catch { /* storage may be unavailable */ }
      } finally {
        if (generation.current === request) setRestoring(false)
      }
    }
    void restore()
    // This ref is an operation counter, not a DOM node.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    return () => { generation.current++ }
  }, [joyIdSigner])

  async function connectWallet() {
    if (pending.current || restoring) return
    pending.current = true
    const request = ++generation.current
    setConnecting(true)
    setFeedbackId(id => id + 1)
    setError('')
    setNotice('')
    try {
      // No await, timer, effect or closing animation before connect(): preserve
      // the click's user activation so Safari permits the JoyID popup.
      await joyIdSigner.connect()
      const connected = await connectedAddress(joyIdSigner)
      if (generation.current !== request) return
      setAddress(connected)
      setNotice('JoyID connected.')
      setNoticeTone('success')
      setFeedbackId(id => id + 1)
      return connected
    } catch (cause) {
      try { await joyIdSigner.disconnect() } catch { /* preserve the original connection error */ }
      if (generation.current !== request) return
      setAddress(null)
      setFeedbackId(id => id + 1)
      const message = cause instanceof Error ? cause.message : ''
      if (/cancel|closed|reject|denied/i.test(message)) setError('Wallet connection was cancelled. You can try again.')
      else if (/timeout|timed out/i.test(message)) setError('JoyID did not respond in time. Please try again.')
      else setError(message || 'Unable to connect to JoyID. Allow popups for Tap and try again.')
    } finally {
      pending.current = false
      if (generation.current === request) setConnecting(false)
    }
  }

  async function disconnect() {
    if (pending.current || restoring) return
    ++generation.current
    setError('')
    setNotice('')
    // Clear before awaiting anything so a slow read cannot restore the grant.
    // Server revocation is best effort when the device is offline.
    forgetTreasuryDiscovery(joyIdSigner)
    const nodeReads=forgetNodeReads(address)
    void Promise.allSettled(nodeReads.map(session=>revokeNodeRead(session.token)))
    try {
      await joyIdSigner.disconnect()
      setAddress(null)
      setNotice('joyid disconnected')
      setNoticeTone('warning')
      setFeedbackId(id => id + 1)
    } catch {
      setError('Unable to clear the wallet connection. Please try again.')
      setFeedbackId(id => id + 1)
    }
  }

  const dismissFeedback = useCallback(() => { setError(''); setNotice('') }, [])

  // Restored signer metadata is a wallet preference, not server authentication.
  // Any signature/transaction still requires approval in JoyID itself.
  return { address, restoring, connecting, error, notice, noticeTone, feedbackId, connectWallet, disconnect,
    notify: (message: string, kind: 'notice' | 'error' | 'info' = 'notice') => {
      setFeedbackId(id => id + 1)
      setError(kind === 'error' ? message : '')
      setNotice(kind !== 'error' ? message : '')
      setNoticeTone(kind === 'info' ? 'info' : 'success')
    },
    dismissFeedback,
    signer: address ? joyIdSigner : undefined, client }
}
export type Wallet = ReturnType<typeof useJoyId>
