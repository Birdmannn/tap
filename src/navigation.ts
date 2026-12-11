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
    currentPath.current = pathname
    if (!ready) return
    const position = positions.current[pathname] ?? { x: 0, y: 0 }
    const restore = () => window.scrollTo({ left: position.x, top: position.y, behavior: 'instant' })
    restore()
    // Font loading can move the browser's scroll anchor a few pixels on reload.
    // Reapply the offset once layout settles, unless the user has taken over.
    if (document.fonts.status !== 'loading') {
      restoring.current = false
      return
    }
    let cancelled = false
    const inputEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    function removeInputListeners() {
      for (const event of inputEvents) window.removeEventListener(event, cancelRestore)
    }
    function cancelRestore() {
      cancelled = true
      restoring.current = false
      removeInputListeners()
    }
    for (const event of inputEvents) window.addEventListener(event, cancelRestore, { passive: true })
    void document.fonts.ready.then(() => {
      if (cancelled) return
      restore()
      restoring.current = false
      removeInputListeners()
    })
    return () => {
      cancelled = true
      removeInputListeners()
    }
  }, [pathname, ready])
}

export function navigate(path: AppPath, replace = false) {
  if (window.location.pathname === path) return
  if (replace) window.history.replaceState(null, '', path)
  else window.history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
