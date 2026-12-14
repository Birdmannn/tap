import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, Copy, FileText } from 'lucide-react'
import AddressReveal from './AddressReveal'

export default function TreasuryAddress({ address, preview = false, className = '', onReceive, receiveOpen = false, animateOnMount = false }: { address: string; preview?: boolean; className?: string; onReceive?: () => void; receiveOpen?: boolean; animateOnMount?: boolean }) {
  const textRef = useRef<HTMLSpanElement>(null)
  const [display, setDisplay] = useState(address)
  const [measured, setMeasured] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState(false)
  const copying = useRef(false)

  useLayoutEffect(() => {
    const text = textRef.current
    if (!text) return
    const probe = document.createElement('span')
    // Keep font measurement independent of the header's scale/zoom transition.
    probe.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;white-space:pre;width:max-content;padding:0;margin:0;border:0;pointer-events:none'
    probe.setAttribute('aria-hidden', 'true')
    document.body.append(probe)
    const widthOf = (value: string) => {
      probe.textContent = value
      return probe.getBoundingClientRect().width
    }
    const measure = () => {
      setMeasured(true)
      const styles = getComputedStyle(text)
      // Non-default ligature settings can make computed `font` empty. Copy
      // longhands so the probe never falls back to the body's smaller font.
      probe.style.fontFamily = styles.fontFamily
      probe.style.fontSize = styles.fontSize
      probe.style.fontStyle = styles.fontStyle
      probe.style.fontWeight = styles.fontWeight
      probe.style.fontStretch = styles.fontStretch
      probe.style.fontVariantCaps = styles.fontVariantCaps
      probe.style.fontVariantLigatures = styles.fontVariantLigatures
      probe.style.fontVariantNumeric = styles.fontVariantNumeric
      probe.style.letterSpacing = styles.letterSpacing
      probe.style.textTransform = styles.textTransform
      probe.style.fontKerning = styles.fontKerning
      probe.style.fontFeatureSettings = styles.fontFeatureSettings
      probe.style.fontVariationSettings = styles.fontVariationSettings
      const padding = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight)
      const border = parseFloat(styles.borderLeftWidth) + parseFloat(styles.borderRightWidth)
      // Computed width retains subpixels; clientWidth rounds and can clip the tail.
      const width = parseFloat(styles.width) - (styles.boxSizing === 'border-box' ? padding + border : 0)
      if (widthOf(address) <= width) { setDisplay(address); return }
      // Use the available character budget for the prefix and final six characters.
      const tail = address.slice(-6)
      let low = 0
      let high = Math.max(0, address.length - 6)
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if (widthOf(`${address.slice(0, middle)}...${tail}`) <= width) low = middle
        else high = middle - 1
      }
      setDisplay(`${address.slice(0, low)}...${tail}`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(text)
    document.fonts.addEventListener('loadingdone', measure)
    return () => { observer.disconnect(); document.fonts.removeEventListener('loadingdone', measure); probe.remove() }
  }, [address])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    if (copying.current) return
    copying.current = true
    setError(false)
    try { await navigator.clipboard.writeText(address); setCopied(true) }
    catch { setCopied(false); setError(true) }
    finally { copying.current = false }
  }

  const truncated = display.includes('...')
  const prefix = truncated ? display.slice(0, display.indexOf('...')) : display

  return <div className={`treasury-address-cell${onReceive ? ' treasury-address-with-receive' : ''} ${className}`}>
    <span ref={textRef} className="wallet-treasury-address" aria-label={address} title={preview ? `preview only · ${address}` : address}>
      {animateOnMount ? <AddressReveal key={address} prefix={prefix} tail={truncated ? address.slice(-6) : undefined} ready={measured} /> : <>
        <span className="treasury-address-prefix">{prefix}</span>
        {truncated && <><span className="treasury-address-ellipsis">...</span><span className="treasury-address-tail">{address.slice(-6)}</span></>}
      </>}
    </span>
    <button type="button" className={`treasury-address-copy${copied ? ' treasury-address-copied' : ''}`} aria-label={copied ? 'treasury address copied' : 'copy treasury address'} onClick={() => void copy()}>
      <span className="treasury-address-copy-icon" aria-hidden="true"><Copy strokeWidth={2.5} /></span>
      <span className="treasury-address-check-icon" aria-hidden="true"><Check strokeWidth={2.5} /></span>
      {error && <span className="treasury-address-copy-error" role="alert">copy failed. please try again.</span>}
    </button>
    {onReceive && <button type="button" className="treasury-address-invoice" aria-label="receive into this treasury with Fiber" title="fiber invoice" aria-controls="header-setup-slot" aria-expanded={receiveOpen} onClick={onReceive}><FileText strokeWidth={2.5} aria-hidden="true" /></button>}
    <span className="sr-only" role="status">{copied ? 'treasury address copied' : ''}</span>
  </div>
}
