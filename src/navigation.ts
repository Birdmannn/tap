import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'

export type AppPath = '/' | '/wallet' | '/wallet/setup'

export function isWalletPath(pathname: string) { return pathname === '/wallet' || pathname === '/wallet/setup' }

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange)
  return () => window.removeEventListener('popstate', onChange)
}

export function usePathname() {
  return useSyncExternalStore(subscribe, () => window.location.pathname)
}

type ScrollPosition = { x: number; y: number }
const scrollStorageKey = 'tap.scroll-positions.v1'

export function usePageScroll(pathname: string, ready: boolean) {
  // Creation is an overlay on the wallet, sharing its background scroll.
  const pagePath = pathname === '/wallet/setup' ? '/wallet' : pathname
  const positions = useRef<Record<string, ScrollPosition>>({})
  const currentPath = useRef(pathname)
  const restoring = useRef(true)

  useLayoutEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(scrollStorageKey) ?? '{}')
      for (const path of ['/', '/wallet', '/wallet/setup']) {
        const position = saved?.[path]
        if (Number.isFinite(position?.x) && position.x >= 0 && Number.isFinite(position?.y) && position.y >= 0) positions.current[path] = position
      }
    } catch { /* Keep scroll memory in this app instance if storage is unavailable. */ }
    const previousRestoration = history.scrollRestoration
    history.scrollRestoration = 'manual'

    const remember = () => {
      if (!restoring.current) positions.current[currentPath.current] = { x: window.scrollX, y: window.scrollY }
    }
    const persist = () => {
      remember()
      try { sessionStorage.setItem(scrollStorageKey, JSON.stringify(positions.current)) } catch { /* In-memory positions still work. */ }
    }
    const beforeNavigation = () => {
      persist()
      restoring.current = true
    }
    window.addEventListener('scroll', remember, { passive: true })
    // Capture before the route subscription renders and replaces the old page.
    window.addEventListener('popstate', beforeNavigation, true)
    window.addEventListener('pagehide', persist)
    return () => {
      persist()
      history.scrollRestoration = previousRestoration
      window.removeEventListener('scroll', remember)
      window.removeEventListener('popstate', beforeNavigation, true)
      window.removeEventListener('pagehide', persist)
    }
  }, [])

  useLayoutEffect(() => {
    restoring.current = true
    currentPath.current = pagePath
    if (!ready) return
    const position = positions.current[pagePath] ?? { x: 0, y: 0 }
    let cancelled = false
    const inputEvents = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const
    // ResizeObserver runs after layout and before paint, so a newly loaded
    // wallet list can resume its offset without first painting at the top.
    const observer = new ResizeObserver(restore)
    function stop() {
      observer.disconnect()
      for (const event of inputEvents) window.removeEventListener(event, cancelRestore)
    }
    function restore() {
      if (cancelled) return
      window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' })
      const reached = Math.abs(window.scrollX - position.x) < 1 && Math.abs(window.scrollY - position.y) < 1
      // Keep the saved target while async treasury loading temporarily makes
      // the page too short. A clamped zero must not overwrite the last offset.
      if (reached && document.fonts.status !== 'loading') {
        cancelled = true
        restoring.current = false
        stop()
      }
    }
    function cancelRestore(event: Event) {
      // A route change should preserve a still-pending target, not capture its
      // temporary clamped position just before beforeNavigation runs.
      if (event.target instanceof Element && event.target.closest('a[href]') && (event.type === 'pointerdown' || event.type === 'touchstart' || (event instanceof KeyboardEvent && event.key === 'Enter'))) return
      cancelled = true
      restoring.current = false
      stop()
    }
    for (const event of inputEvents) window.addEventListener(event, cancelRestore, { passive: true })
    observer.observe(document.documentElement)
    observer.observe(document.body)
    restore()
    void document.fonts.ready.then(restore)
    return () => {
      cancelled = true
      stop()
    }
  }, [pathname, pagePath, ready])
}

export function navigate(path: AppPath, replace = false) {
  if (window.location.pathname === path) return
  if (replace) window.history.replaceState(null, '', path)
  else window.history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
