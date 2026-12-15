import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'

interface SelectOption { value: string; label: string; disabled?: boolean }
interface TapSelectProps {
  id?: string
  value: string
  options: readonly SelectOption[]
  onChange: (value: string) => void
  disabled?: boolean
  'aria-label'?: string
  'aria-describedby'?: string
}

export default function TapSelect({ id, value, options, onChange, disabled = false, ...aria }: TapSelectProps) {
  const generatedId = useId(), triggerId = id ?? generatedId, listId = `${triggerId}-options`
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null)
  const search = useRef({ text: '', at: 0 })
  const [expanded, setExpanded] = useState(false), [active, setActive] = useState(value)
  const [previousDisabled, setPreviousDisabled] = useState(disabled)
  const [placement, setPlacement] = useState({ above: false, height: 320 })
  const open = expanded && !disabled
  const selected = options.find(option => option.value === value)
  const enabled = options.filter(option => !option.disabled)
  const activeIndex = options.findIndex(option => option.value === active)

  if (disabled !== previousDisabled) {
    setPreviousDisabled(disabled)
    if (disabled) setExpanded(false)
  }

  function show(next = selected?.disabled ? enabled[0]?.value : selected?.value ?? enabled[0]?.value) {
    if (disabled || !enabled.length) return
    search.current = { text: '', at: 0 }
    setActive(next ?? enabled[0].value)
    setExpanded(true)
  }

  function choose(next: string) {
    if (disabled || !options.some(option => option.value === next && !option.disabled)) return
    setExpanded(false)
    trigger.current?.focus({ preventScroll: true })
    if (next !== value) onChange(next)
  }

  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setExpanded(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) return
    // Keep the list inside the header's scroll area, including on short screens.
    const position = () => {
      if (!trigger.current) return
      const bounds = trigger.current.getBoundingClientRect()
      const clip = trigger.current.closest('.header-setup-surface')?.getBoundingClientRect()
      const viewport = window.visualViewport
      const top = Math.max(viewport?.offsetTop ?? 0, clip?.top ?? 0)
      const bottom = Math.min((viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight), clip?.bottom ?? innerHeight)
      const below = Math.max(0, bottom - bounds.bottom - 12), above = Math.max(0, bounds.top - top - 12)
      const desired = Math.min(320, options.length * 44 + 16)
      const useAbove = below < desired && above > below
      setPlacement({ above: useAbove, height: Math.min(320, useAbove ? above : below) })
    }
    const scroll = (event: Event) => { if (event.target !== list.current) position() }
    const observer = new ResizeObserver(position)
    if (trigger.current) {
      observer.observe(trigger.current)
      const clip = trigger.current.closest('.header-setup-surface')
      if (clip) observer.observe(clip)
    }
    position()
    window.addEventListener('resize', position)
    document.addEventListener('scroll', scroll, true)
    window.visualViewport?.addEventListener('resize', position)
    window.visualViewport?.addEventListener('scroll', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', scroll, true)
      window.visualViewport?.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('scroll', position)
    }
  }, [open, options.length])

  useLayoutEffect(() => {
    if (!open) return
    const option = list.current?.children[activeIndex] as HTMLElement | undefined
    if (!option || !list.current) return
    // Scroll only the list; scrollIntoView would also move the form/header.
    const optionTop = option.offsetTop, optionBottom = optionTop + option.offsetHeight
    if (optionTop < list.current.scrollTop) list.current.scrollTop = optionTop
    else if (optionBottom > list.current.scrollTop + list.current.clientHeight) list.current.scrollTop = optionBottom - list.current.clientHeight
  }, [open, activeIndex, placement.height])

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setExpanded(false)
      return
    }
    if (event.key === 'Tab') { setExpanded(false); return }
    if (event.altKey || event.ctrlKey || event.metaKey || !enabled.length) return
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      if (event.key === 'Home') { show(enabled[0].value); return }
      if (event.key === 'End') { show(enabled.at(-1)!.value); return }
      if (!open) { show(); return }
      const index = enabled.findIndex(option => option.value === active)
      setActive(enabled[(index + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length].value)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) choose(active)
      else show()
      return
    }
    if (event.key.length === 1) {
      event.preventDefault()
      const now = Date.now(), typed = event.key.toLocaleLowerCase()
      const text = now - search.current.at < 700 ? search.current.text + typed : typed
      search.current = { text, at: now }
      const prefix = [...text].every(character => character === typed) ? typed : text
      const start = open ? enabled.findIndex(option => option.value === active) : enabled.findIndex(option => option.value === value)
      const offset = prefix.length === 1 ? 1 : 0
      const match = Array.from({ length: enabled.length }, (_, index) => enabled[(Math.max(0, start) + index + offset) % enabled.length]).find(option => option.label.toLocaleLowerCase().startsWith(prefix))
      if (match) {
        setActive(match.value)
        setExpanded(true)
      }
    }
  }

  return <div ref={root} className={`flow-select tap-select${open ? ' tap-select-open' : ''}`}>
    <button ref={trigger} id={triggerId} type="button" role="combobox" className="tap-select-trigger"
      {...aria} disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
      aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
      onClick={() => open ? setExpanded(false) : show()} onKeyDown={keyDown}>
      <span>{selected?.label ?? ''}</span><ChevronDown size={16} strokeWidth={2.5} aria-hidden="true" />
    </button>
    {open && <div ref={list} id={listId} role="listbox" aria-labelledby={triggerId}
      className={`tap-select-list${placement.above ? ' tap-select-list-above' : ''}`} style={{ maxHeight: placement.height }}>
      {options.map((option, index) => <div key={option.value} id={`${listId}-${index}`} role="option"
        aria-selected={option.value === value} aria-disabled={option.disabled || undefined} data-active={option.value === active}
        className="tap-select-option" onPointerMove={event => { if (event.pointerType === 'mouse' && !option.disabled) setActive(option.value) }}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(option.value)}>
        <span>{option.label}</span><span className="tap-select-check" aria-hidden="true">{option.value === value && <Check size={16} strokeWidth={2.5} />}</span>
      </div>)}
    </div>}
  </div>
}
