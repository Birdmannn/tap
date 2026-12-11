import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { CircleQuestionMark, LoaderCircle, LogIn, LogOut, Wallet as WalletIcon } from 'lucide-react'
import type { Wallet } from './wallet'
import WalletFeedback from './WalletFeedback'
import { feedbackMessage } from './feedback'
import { isWalletPath, navigate } from './navigation'
import type { AppPath } from './navigation'

export default function Header({ wallet, pathname }: { wallet: Wallet; pathname: string }) {
  const [activeItem, setActiveItem] = useState<'about' | null>(null)
  const [compact, setCompact] = useState(() => window.scrollY > 24)
  const headerRef = useRef<HTMLElement>(null)
  const [hiddenFeedback, setHiddenFeedback] = useState(-1)
  const hasFeedback = Boolean(feedbackMessage(wallet)) && wallet.feedbackId !== hiddenFeedback
  const expanded = activeItem !== null || hasFeedback

  useLayoutEffect(() => {
    if (!isWalletPath(pathname)) return
    const header = headerRef.current
    const space = header?.parentElement
    if (!header || !space) return
    // Reserve the actual header height so the wallet body keeps its inset
    // while the header resizes or reveals a notification.
    const measure = () => space.style.setProperty('--header-rendered-height', `${header.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    return () => {
      observer.disconnect()
      space.style.removeProperty('--header-rendered-height')
    }
  }, [pathname])

  function closePanel() {
    setActiveItem(null)
    setHiddenFeedback(wallet.feedbackId)
  }

  function followLink(event: MouseEvent<HTMLAnchorElement>, path: AppPath) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    setActiveItem(null)
    navigate(path)
  }

  useEffect(() => {
    let wasCompact = window.scrollY > 24
    let preserveCompact = false
    let scrollIntent = false
    let scrollFrame = 0
    const onScroll = () => {
      // Route changes reset/clamp scroll, especially on the shorter wallet page.
      // Top-of-page momentum must not expand a preserved compact header.
      const nextCompact = window.scrollY > 24
      if (preserveCompact) {
        if (!scrollIntent || !nextCompact) return
        preserveCompact = false
      }
      setCompact(nextCompact)
      if (nextCompact !== wasCompact) setActiveItem(null)
      wasCompact = nextCompact
    }
    const onNavigation = () => {
      preserveCompact = wasCompact
      scrollIntent = false
      window.cancelAnimationFrame(scrollFrame)
      setActiveItem(null)
    }
    const resumeScroll = () => {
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
        setActiveItem(null)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [])

  return <div className="header-space">
    <div className={`header-backdrop${expanded ? ' header-backdrop-visible' : ''}`} aria-hidden="true" />
    <header
      ref={headerRef}
      className={`app-header${expanded ? ' app-header-expanded' : ''}${compact ? ' app-header-compact' : ''}${wallet.address ? ' app-header-connected' : ''}`}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') setActiveItem(null)
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setActiveItem(null)
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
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
              onPointerEnter={event => { if (event.pointerType === 'mouse') setActiveItem(null) }}
              onFocus={() => setActiveItem(null)}
              onClick={event => followLink(event, '/wallet')}
            ><WalletIcon strokeWidth={2.5} aria-hidden="true" /></a>
            <a
              className="header-mark header-icon"
              href="/"
              aria-label="Home"
              title="home"
              aria-current={pathname === '/' ? 'page' : undefined}
              onPointerEnter={event => { if (event.pointerType === 'mouse') setActiveItem(null) }}
              onFocus={() => setActiveItem(null)}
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
            onPointerEnter={event => {
              if (event.pointerType === 'mouse') setActiveItem(null)
            }}
            onFocus={event => {
              if (event.currentTarget.matches(':focus-visible')) setActiveItem(null)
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
          {hasFeedback && <WalletFeedback wallet={wallet} />}
        </div>
      </div>
    </header>
  </div>
}
