import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent, RefCallback } from 'react'
import { CircleQuestionMark, LoaderCircle, LogIn, LogOut, Wallet as WalletIcon } from 'lucide-react'
import type { Wallet } from './wallet'
import WalletFeedback from './WalletFeedback'
import { feedbackMessage } from './feedback'
import { isWalletPath, navigate } from './navigation'
import type { AppPath } from './navigation'
import { useTreasuryDraft } from './treasuryDraft'

export default function Header({ wallet, pathname, setupRef, onNavigate = navigate }: { wallet: Wallet; pathname: string; setupRef?: RefCallback<HTMLDivElement>; onNavigate?: (path: AppPath) => void }) {
  const draft = useTreasuryDraft()
  const { feedbackId, connecting, dismissFeedback } = wallet
  const [activeItem, setActiveItem] = useState<'about' | null>(null)
  const [compact, setCompact] = useState(() => window.scrollY > 24)
  const headerRef = useRef<HTMLElement>(null)
  const [hiddenFeedback, setHiddenFeedback] = useState(-1)
  const [hovered, setHovered] = useState(false)
  const pointerWithin = useRef(false)
  const hasFeedback = draft.confirmation || (Boolean(feedbackMessage(wallet)) && wallet.feedbackId !== hiddenFeedback)
  const setupOpen = (pathname === '/wallet/setup' || (isWalletPath(pathname) && draft.configId !== null)) && Boolean(wallet.address) && !draft.suspended
  const expanded = setupOpen || activeItem !== null || hasFeedback
  const lastHeaderRect = useRef<DOMRect | null>(null)
  const lastFooterRect = useRef<DOMRect | null>(null)
  const lastIconHeight = useRef('62.4px')
  const lastHeaderRadius = useRef('31.2px')
  const setupAnimation = useRef<Animation | null>(null)
  const footerAnimation = useRef<Animation | null>(null)
  const motionTargetIconHeight = useRef<number | null>(null)
  const motionDirection = useRef<'opening' | 'closing' | null>(null)
  const previousSetupOpen = useRef(false)

  useLayoutEffect(() => {
    if (!expanded) return
    const main = headerRef.current?.closest('.shell')?.querySelector('main')
    if (!main) return
    const wasInert = main.inert
    main.inert = true
    return () => { main.inert = wasInert }
  }, [expanded])

  useLayoutEffect(() => {
    const header = headerRef.current
    if (!header) return
    const record = () => {
      lastHeaderRect.current = header.getBoundingClientRect()
      lastIconHeight.current = getComputedStyle(header).getPropertyValue('--header-height').trim()
      lastHeaderRadius.current = getComputedStyle(header).borderRadius
      const footer = header.closest('.shell')?.querySelector('footer')
      if (footer) lastFooterRect.current = footer.getBoundingClientRect()
    }
    const observer = new ResizeObserver(record)
    record()
    observer.observe(header)
    return () => {
      observer.disconnect()
      setupAnimation.current?.cancel()
      footerAnimation.current?.cancel()
    }
  }, [])

  useLayoutEffect(() => {
    if (!setupOpen) return
    const shell = headerRef.current?.closest<HTMLElement>('.shell')
    const footer = shell?.querySelector('footer')
    if (!shell || !footer) return
    const measure = () => {
      shell.style.setProperty('--setup-footer-height', `${footer.getBoundingClientRect().height}px`)
      shell.style.setProperty('--setup-viewport-height', `${window.visualViewport?.height ?? window.innerHeight}px`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(footer)
    window.visualViewport?.addEventListener('resize', measure)
    window.addEventListener('resize', measure)
    const previousOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => {
      observer.disconnect()
      window.visualViewport?.removeEventListener('resize', measure)
      window.removeEventListener('resize', measure)
      document.documentElement.style.overflow = previousOverflow
    }
  }, [setupOpen])

  useLayoutEffect(() => {
    const header = headerRef.current
    const shell = header?.closest<HTMLElement>('.shell')
    const footer = shell?.querySelector('footer')
    if (!header || !shell || !footer) return
    const wasSetupOpen = previousSetupOpen.current
    previousSetupOpen.current = setupOpen
    const retargetClose = !setupOpen && motionDirection.current === 'closing' && setupAnimation.current?.playState === 'running'
    if (setupOpen === wasSetupOpen && !retargetClose) return

    const previous = lastHeaderRect.current ?? header.getBoundingClientRect()
    const previousFooter = lastFooterRect.current
    const previousIconHeight = lastIconHeight.current
    const previousRadius = lastHeaderRadius.current
    setupAnimation.current?.cancel()
    footerAnimation.current?.cancel()
    // Measure the destination with CSS transitions disabled. Otherwise a CSS
    // width/grid transition can finish underneath WAAPI, causing an end jump.
    header.classList.add('header-setup-motion')
    const target = header.getBoundingClientRect()
    const targetStyles = getComputedStyle(header)
    const targetIconHeight = targetStyles.getPropertyValue('--header-height').trim()
    const targetRadius = targetStyles.borderRadius
    motionTargetIconHeight.current = Number.parseFloat(targetIconHeight)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      header.classList.remove('header-setup-motion')
      motionDirection.current = null
      setupAnimation.current = null
      return
    }

    motionDirection.current = setupOpen ? 'opening' : 'closing'
    const from = { height: `${previous.height}px`, width: `${previous.width}px`, '--header-height': previousIconHeight, borderRadius: previousRadius }
    const to = { height: `${target.height}px`, width: `${target.width}px`, '--header-height': targetIconHeight, borderRadius: targetRadius }
    // Reverse the geometry, while keeping the responsive easing in both
    // directions. Reversing the easing too leaves opening nearly motionless.
    const timing: KeyframeAnimationOptions = { duration: 650, easing: 'cubic-bezier(.22, 1, .36, 1)' }
    const animation = header.animate([from, to], timing)
    setupAnimation.current = animation
    void animation.finished.then(() => {
      if (setupAnimation.current !== animation) return
      header.classList.remove('header-setup-motion')
      setupAnimation.current = null
      motionDirection.current = null
      lastHeaderRect.current = header.getBoundingClientRect()
      lastIconHeight.current = getComputedStyle(header).getPropertyValue('--header-height').trim()
      lastHeaderRadius.current = getComputedStyle(header).borderRadius
    }).catch(() => {})

    if (previousFooter) {
      const destination = footer.getBoundingClientRect()
      const transform = getComputedStyle(footer).transform
      const baseTransform = transform === 'none' ? '' : transform
      const footerFrom = { transform: `translate(${previousFooter.x - destination.x}px, ${previousFooter.y - destination.y}px) ${baseTransform} scale(${previousFooter.width / destination.width}, ${previousFooter.height / destination.height})`, borderRadius: setupOpen ? '0px' : '0 0 28px 28px', transformOrigin: '0 0' }
      const footerTo = { transform: transform === 'none' ? 'translate(0, 0)' : transform, borderRadius: getComputedStyle(footer).borderRadius, transformOrigin: '0 0' }
      footerAnimation.current = footer.animate([footerFrom, footerTo], timing)
    }
  }, [setupOpen, compact, expanded])

  useLayoutEffect(() => {
    const header = headerRef.current
    const space = header?.parentElement
    if (!header || !space) return
    if (!isWalletPath(pathname)) {
      space.style.removeProperty('--header-rendered-height')
      return
    }
    // Keep the last measured inset while setup/configuration overlays the page.
    // Clearing it here restores the full-height fallback and shifts the body
    // before a compact header has even started its opening animation.
    if (setupOpen) return
    // Reserve only the icon bar. Revealed information and toasts overlay the
    // wallet, just as they do on the home page, without pushing its content.
    let disposed = false
    const measure = () => {
      if (disposed) return
      const height = setupAnimation.current?.playState === 'running' ? motionTargetIconHeight.current : header.querySelector('.header-top')?.getBoundingClientRect().height
      if (height != null) space.style.setProperty('--header-rendered-height', `${height}px`)
    }
    measure()
    void setupAnimation.current?.finished.then(measure).catch(() => {})
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    return () => {
      disposed = true
      observer.disconnect()
    }
  }, [pathname, setupOpen])

  function closePanel() {
    setActiveItem(null)
    setHiddenFeedback(feedbackId)
    if (!connecting) dismissFeedback()
  }

  function followLink(event: MouseEvent<HTMLAnchorElement>, path: AppPath) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    closePanel()
    if (setupOpen) draft.requestExit(path)
    else if (draft.confirmation) draft.requestExit(path)
    else onNavigate(path)
  }

  useEffect(() => {
    let wasCompact = window.scrollY > 24
    let preserveCompact = false
    let scrollIntent = false
    let scrollFrame = 0
    const onScroll = () => {
      if (headerRef.current?.classList.contains('app-header-setup')) return
      // Route changes reset/clamp scroll, especially on the shorter wallet page.
      // Top-of-page momentum must not expand a preserved compact header.
      const nextCompact = window.scrollY > 24
      if (preserveCompact) {
        if (!scrollIntent || !nextCompact) return
        preserveCompact = false
      }
      setCompact(nextCompact)
      if (nextCompact !== wasCompact && !pointerWithin.current) setActiveItem(null)
      wasCompact = nextCompact
    }
    const onNavigation = () => {
      preserveCompact = wasCompact
      scrollIntent = false
      window.cancelAnimationFrame(scrollFrame)
      setActiveItem(null)
    }
    const resumeScroll = () => {
      if (headerRef.current?.classList.contains('app-header-setup')) return
      scrollIntent = true
      if (window.scrollY > 24) preserveCompact = false
      window.cancelAnimationFrame(scrollFrame)
      scrollFrame = window.requestAnimationFrame(onScroll)
    }
    const onScrollKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) return
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select') || (event.key === ' ' && event.target.closest('button, a')))) return
      resumeScroll()
    }
    const onScrollbar = (event: PointerEvent) => {
      if (event.clientX >= document.documentElement.clientWidth || event.clientY >= document.documentElement.clientHeight) resumeScroll()
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('popstate', onNavigation)
    window.addEventListener('wheel', resumeScroll, { passive: true })
    window.addEventListener('touchmove', resumeScroll, { passive: true })
    window.addEventListener('keydown', onScrollKey)
    window.addEventListener('pointerdown', onScrollbar)
    onScroll()
    return () => {
      window.cancelAnimationFrame(scrollFrame)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('popstate', onNavigation)
      window.removeEventListener('wheel', resumeScroll)
      window.removeEventListener('touchmove', resumeScroll)
      window.removeEventListener('keydown', onScrollKey)
      window.removeEventListener('pointerdown', onScrollbar)
    }
  }, [])

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) {
        if (event.target instanceof Element && event.target.closest('.header-backdrop')) return
        setActiveItem(null)
        setHiddenFeedback(feedbackId)
        if (!connecting) dismissFeedback()
        if (setupOpen) {
          setHiddenFeedback(feedbackId)
          draft.requestExit('/wallet')
        }
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [setupOpen, draft, feedbackId, connecting, dismissFeedback])

  return <div className="header-space">
    <div className={`header-backdrop${expanded ? ' header-backdrop-visible' : ''}`} aria-hidden="true"
      onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
      onClick={event => {
        event.preventDefault()
        event.stopPropagation()
        closePanel()
        if (setupOpen) draft.requestExit('/wallet')
      }}
    />
    <header
      ref={headerRef}
      className={`app-header${expanded ? ' app-header-expanded' : ''}${compact ? ' app-header-compact' : ''}${wallet.address ? ' app-header-connected' : ''}${setupOpen ? ' app-header-setup' : ''}`}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse') { pointerWithin.current = true; setHovered(true) }
      }}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') { pointerWithin.current = false; setHovered(false); setActiveItem(null) }
      }}
      onBlur={event => {
        if (!pointerWithin.current && !event.currentTarget.contains(event.relatedTarget)) setActiveItem(null)
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          if (setupOpen) draft.requestExit('/wallet')
          closePanel()
          event.preventDefault()
        }
      }}
    >
      <div className="header-top">
        <button
          type="button"
          className="header-mark"
          aria-label="About Tap"
          aria-expanded={expanded}
          aria-controls="header-panel"
          onPointerEnter={event => {
            if (event.pointerType === 'mouse') setActiveItem('about')
          }}
          onFocus={event => {
            if (event.currentTarget.matches(':focus-visible')) setActiveItem('about')
          }}
          onClick={() => {
            if (expanded) closePanel()
            else setActiveItem('about')
          }}
        ><span aria-hidden="true">i</span></button>
        <nav className="header-actions" aria-label="Primary">
          {wallet.address && <>
            <a
              className="header-mark header-icon"
              href="/wallet"
              aria-label="Wallet"
              title="wallet"
              aria-current={isWalletPath(pathname) ? 'page' : undefined}
              onFocus={() => { if (!pointerWithin.current) setActiveItem(null) }}
              onClick={event => followLink(event, '/wallet')}
            ><WalletIcon strokeWidth={2.5} aria-hidden="true" /></a>
            <a
              className="header-mark header-icon"
              href="/"
              aria-label="Home"
              title="home"
              aria-current={pathname === '/' ? 'page' : undefined}
              onFocus={() => { if (!pointerWithin.current) setActiveItem(null) }}
              onClick={event => followLink(event, '/')}
            ><CircleQuestionMark strokeWidth={2.5} aria-hidden="true" /></a>
          </>}
          <button
            type="button"
            className="header-mark header-icon header-wallet"
            aria-label={wallet.address ? 'Disconnect wallet' : 'Connect wallet'}
            title={wallet.address ? 'disconnect wallet' : 'connect wallet'}
            disabled={wallet.connecting || wallet.restoring}
            aria-busy={wallet.connecting}
            onFocus={event => {
              if (!pointerWithin.current && event.currentTarget.matches(':focus-visible')) setActiveItem(null)
            }}
            onClick={() => {
              setActiveItem(null)
              if (wallet.address) void wallet.disconnect()
              else void wallet.connectWallet()
            }}
          >{wallet.connecting ? <LoaderCircle className="wallet-spinner" strokeWidth={2.5} aria-hidden="true" /> : wallet.address ? <LogOut strokeWidth={2.5} aria-hidden="true" /> : <LogIn strokeWidth={2.5} aria-hidden="true" />}</button>
        </nav>
      </div>
      <div className="header-reveal" aria-hidden={!expanded} inert={!expanded}>
        <div className="header-content" id="header-panel">
          <div className="header-content-row">
            <p>tap: treasury allowance protocol</p>
            <div className="header-socials">
              <span>discord</span>
              <a href="https://github.com/Birdmannn/tap" target="_blank" rel="noopener noreferrer">github</a>
            </div>
          </div>
          {isWalletPath(pathname) && activeItem === 'about' && <p className="wallet-header-description">v1 (hackathon submission): nothing to see here for now.</p>}
          <WalletFeedback wallet={wallet} paused={hovered} />
        </div>
      </div>
      <div ref={setupRef} id="header-setup-slot" className="header-setup-surface" role="region" aria-label={draft.configId !== null ? draft.configView === 'history' ? 'Treasury deposit history' : draft.configView === 'send' ? 'Send earned salary' : draft.configView === 'receive' ? 'Treasury Fiber receive' : 'Treasury configuration' : 'Treasury setup'} aria-hidden={!setupOpen} inert={!setupOpen} />
    </header>
  </div>
}
