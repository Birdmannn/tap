import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, LogIn, LogOut } from 'lucide-react'
import type { Wallet } from './wallet'

export default function Header({ wallet }: { wallet: Wallet }) {
  const [activeItem, setActiveItem] = useState<'about' | null>(null)
  const [compact, setCompact] = useState(() => window.scrollY > 24)
  const headerRef = useRef<HTMLElement>(null)
  const expanded = activeItem !== null

  useEffect(() => {
    let wasCompact = window.scrollY > 24
    const onScroll = () => {
      const nextCompact = window.scrollY > 24
      setCompact(nextCompact)
      if (nextCompact !== wasCompact) setActiveItem(null)
      wasCompact = nextCompact
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) setActiveItem(null)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [])

  return <div className="header-space">
    <div className={`header-backdrop${expanded ? ' header-backdrop-visible' : ''}`} aria-hidden="true" />
    <header
      ref={headerRef}
      className={`app-header${expanded ? ' app-header-expanded' : ''}${compact ? ' app-header-compact' : ''}`}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') setActiveItem(null)
      }}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setActiveItem(null)
      }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          setActiveItem(null)
          event.preventDefault()
        }
      }}
    >
      <div className="header-top">
        <button
          type="button"
          className="header-mark"
          aria-label="About Tap"
          aria-expanded={activeItem === 'about'}
          aria-controls="header-panel"
          onPointerEnter={event => {
            if (event.pointerType === 'mouse') setActiveItem('about')
          }}
          onFocus={event => {
            if (event.currentTarget.matches(':focus-visible')) setActiveItem('about')
          }}
          onClick={() => setActiveItem(item => item === 'about' ? null : 'about')}
        ><span aria-hidden="true">i</span></button>
        <button
          type="button"
          className="header-mark header-wallet"
          aria-label={wallet.address ? 'Disconnect wallet' : 'Connect wallet'}
          title={wallet.address ? 'disconnect wallet' : 'connect wallet'}
          disabled={wallet.connecting}
          aria-busy={wallet.connecting}
          onPointerEnter={event => {
            if (event.pointerType === 'mouse') setActiveItem(null)
          }}
          onFocus={event => {
            if (event.currentTarget.matches(':focus-visible')) setActiveItem(null)
          }}
          onClick={() => {
            setActiveItem(null)
            if (wallet.address) wallet.disconnect()
            else void wallet.connectWallet()
          }}
        >{wallet.connecting ? <LoaderCircle className="wallet-spinner" strokeWidth={2.5} aria-hidden="true" /> : wallet.address ? <LogOut strokeWidth={2.5} aria-hidden="true" /> : <LogIn strokeWidth={2.5} aria-hidden="true" />}</button>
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
        </div>
      </div>
    </header>
  </div>
}
