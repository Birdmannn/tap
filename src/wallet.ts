import { connect, initConfig } from '@joyid/ckb'
import { parseAddress } from '@nervosnetwork/ckb-sdk-utils'
import { useRef, useState } from 'react'

const configuredNetwork = import.meta.env.VITE_CKB_NETWORK ?? 'testnet'
if (configuredNetwork !== 'mainnet' && configuredNetwork !== 'testnet') {
  throw new Error('VITE_CKB_NETWORK must be mainnet or testnet.')
}
export const network = configuredNetwork
export const joyIdURL = network === 'mainnet' ? 'https://app.joy.id' : 'https://testnet.joyid.dev'
export const explorerURL = network === 'mainnet' ? 'https://explorer.nervos.org' : 'https://pudge.explorer.nervos.org'

initConfig({
  name: 'Tap — Treasury Allowance Protocol',
  logo: new URL('/brand/tap-black.png', window.location.origin).href,
  joyidAppURL: joyIdURL,
  network,
})

export function useJoyId() {
  const [address, setAddress] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)

  async function connectWallet() {
    if (pending.current) return
    pending.current = true
    setConnecting(true)
    setError('')
    try {
      // Invoke immediately in the click event, before any asynchronous work,
      // so Safari can open JoyID's passkey popup with user activation.
      const result = await connect()
      if (!result || typeof result.address !== 'string') throw new Error('JoyID did not return a wallet address.')
      const prefix = network === 'mainnet' ? 'ckb1' : 'ckt1'
      if (!result.address.startsWith(prefix)) throw new Error(`Connect a CKB ${network} wallet.`)
      try { parseAddress(result.address) }
      catch { throw new Error('JoyID returned an invalid CKB address. Please reconnect.') }
      setAddress(result.address)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : ''
      if (/cancel|closed|reject|denied/i.test(message)) setError('Wallet connection was cancelled. You can try again.')
      else if (/timeout|timed out/i.test(message)) setError('JoyID did not respond in time. Please try again.')
      else setError(message || 'Unable to connect to JoyID. Allow popups for Tap and try again.')
    } finally {
      pending.current = false
      setConnecting(false)
    }
  }

  function disconnect() {
    setAddress(null)
    setError('')
  }

  // No address is restored from local storage as proof of a wallet connection.
  // This is a client wallet connection, not server-side session authentication.
  return { address, connecting, error, connectWallet, disconnect }
}
export type Wallet = ReturnType<typeof useJoyId>
