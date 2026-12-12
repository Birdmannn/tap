import { useLayoutEffect, useRef } from 'react'

interface Snapshot {
  element: HTMLElement
  left: number
  top: number
  width: number
}

export function useTreasuryPageTransition(reviewing: boolean, enabled: boolean) {
  const panelRef = useRef<HTMLElement>(null)
  const previousStage = useRef(reviewing)
  const snapshot = useRef<Snapshot | null>(null)
  const formScroll = useRef(0)
  const finish = useRef<(() => void) | null>(null)

  function capture() {
    finish.current?.()
    snapshot.current = null
    const panel = panelRef.current
    const surface = panel?.closest<HTMLElement>('.header-setup-surface')
    if (!enabled || !panel || !surface) return
    if (!reviewing) formScroll.current = surface.scrollTop
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const bounds = panel.getBoundingClientRect()
    const viewport = surface.getBoundingClientRect()
    const element = panel.cloneNode(true) as HTMLElement
    // This is a decorative outgoing frame, never another interactive form.
    element.inert = true
    element.setAttribute('aria-hidden', 'true')
    for (const node of [element, ...element.querySelectorAll<HTMLElement>('*')]) {
      for (const attribute of ['id', 'for', 'name', 'aria-label', 'aria-labelledby', 'aria-describedby', 'title']) node.removeAttribute(attribute)
      node.removeAttribute('tabindex')
    }
    snapshot.current = { element, left: bounds.left - viewport.left, top: bounds.top - viewport.top, width: bounds.width }
  }

  useLayoutEffect(() => {
    const changed = previousStage.current !== reviewing
    previousStage.current = reviewing
    finish.current?.()
    const panel = panelRef.current
    const surface = panel?.closest<HTMLElement>('.header-setup-surface')
    if (!enabled || !panel || !surface) { snapshot.current = null; return }

    // Review always starts at the top, including an initially mounted review.
    // Status/toast rerenders do not rerun this effect or disturb manual scrolling.
    if (reviewing || changed) surface.scrollTo({ top: reviewing ? 0 : formScroll.current, behavior: 'instant' })
    if (!changed) return
    const outgoing = snapshot.current
    snapshot.current = null
    const focusTarget = reviewing ? panel.querySelector<HTMLElement>('button[aria-label="Back to form"]') : panel.querySelector<HTMLElement>('h2')
    if (focusTarget) {
      if (focusTarget.tagName !== 'BUTTON') focusTarget.tabIndex = -1
      focusTarget.focus({ preventScroll: true })
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof panel.animate !== 'function') return

    const overlay = outgoing ? document.createElement('div') : null
    if (overlay && outgoing) {
      overlay.className = 'setup-transition-snapshot'
      overlay.inert = true
      overlay.setAttribute('aria-hidden', 'true')
      overlay.style.top = `${surface.scrollTop}px`
      Object.assign(outgoing.element.style, { position: 'absolute', left: `${outgoing.left}px`, top: `${outgoing.top}px`, width: `${outgoing.width}px`, margin: '0', pointerEvents: 'none' })
      overlay.append(outgoing.element)
      surface.append(overlay)
    }
    const previousPointerEvents = panel.style.pointerEvents
    const previousOrigin = panel.style.transformOrigin
    panel.style.pointerEvents = 'none'
    const bounds = panel.getBoundingClientRect()
    const viewport = surface.getBoundingClientRect()
    panel.style.transformOrigin = `50% ${viewport.top + surface.clientHeight / 2 - bounds.top}px`
    const exit = overlay?.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.025)' }], { duration: 180, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both' })
    const enter = panel.animate([{ opacity: 0, transform: 'scale(.975)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 380, delay: overlay ? 100 : 0, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both' })
    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      exit?.cancel()
      enter.cancel()
      overlay?.remove()
      panel.style.pointerEvents = previousPointerEvents
      panel.style.transformOrigin = previousOrigin
      if (finish.current === cleanup) finish.current = null
    }
    finish.current = cleanup
    void Promise.allSettled([enter.finished, ...(exit ? [exit.finished] : [])]).then(cleanup)
    return cleanup
  }, [reviewing, enabled])

  useLayoutEffect(() => () => { finish.current?.(); snapshot.current = null }, [])

  return { panelRef, capture }
}
