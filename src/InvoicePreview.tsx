import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import QRCode from 'qrcode'
import type { Wallet } from './wallet'
import type { ReactNode } from 'react'
import {useHeaderErrors} from './useHeaderErrors'

export default function InvoicePreview({ value, label, notify, action }: { value: string; label: string; notify: Wallet['notify']; action?: ReactNode }) {
  const id = useId()
  const qrBox = useRef<HTMLDivElement>(null)
  const [copied, setCopied] = useState(false)
  const [qrPixels, setQrPixels] = useState<number>()
  const qr = useMemo(() => {
    try {
      const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' })
      let path = ''
      // Draw the encoder's modules directly as vector rows. This avoids bitmap
      // resampling of dense invoices, while retaining a four-module quiet zone.
      for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size;) {
        if (!modules.get(y, x)) { x++; continue }
        const start = x
        while (x < modules.size && modules.get(y, x)) x++
        path += `M${start + 4} ${y + 4}h${x - start}v1h-${x - start}z`
      }
      return { size: modules.size + 8, path }
    } catch { return undefined }
  }, [value])
  useHeaderErrors([!qr?'qr code unavailable. copy the invoice text to pay.':''],notify,value)
  useLayoutEffect(() => {
    const box = qrBox.current
    if (!box || !qr) return
    const observer = new ResizeObserver(([entry]) => {
      const available = Math.min(entry.contentRect.width, entry.contentRect.height)
      const density = window.devicePixelRatio || 1
      // Whole device pixels per module keep small, dense codes sharp.
      setQrPixels(Math.max(1, Math.floor(available * density / qr.size)) * qr.size / density)
    })
    observer.observe(box)
    return () => observer.disconnect()
  }, [qr])
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    try { await navigator.clipboard.writeText(value); setCopied(true); notify('fiber invoice copied') }
    catch { notify('invoice copy failed', 'error') }
  }

  return <>
    <div className="receive-invoice-heading"><label className="receive-invoice-label" htmlFor={id}>{label}</label>{action}</div>
    <div className="receive-invoice-grid" role="group" aria-label="Fiber invoice">
      <div className="treasury-address-cell receive-invoice-text-box">
        <output className="receive-invoice-text" id={id}>{value}</output>
        <button type="button" className={`treasury-address-copy${copied ? ' treasury-address-copied' : ''}`} aria-label={copied ? 'Fiber invoice copied' : 'copy Fiber invoice'} title="copy invoice" onClick={() => void copy()}>
          <span className="treasury-address-copy-icon" aria-hidden="true"><Copy strokeWidth={2.5} /></span>
          <span className="treasury-address-check-icon" aria-hidden="true"><Check strokeWidth={2.5} /></span>
        </button>
      </div>
      <div ref={qrBox} className="receive-invoice-qr">
        {qr ? <svg viewBox={`0 0 ${qr.size} ${qr.size}`} style={{ width: qrPixels, height: qrPixels }} role="img" aria-label="Scannable Fiber invoice" shapeRendering="crispEdges">
          <path fill="#000" d={`M0 0h${qr.size}v${qr.size}H0z`} />
          <path fill="#fff" d={qr.path} />
        </svg> : <p className="flow-help">copy the invoice text to pay.</p>}
      </div>
    </div>
  </>
}
