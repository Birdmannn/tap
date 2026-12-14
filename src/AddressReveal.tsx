import { useLayoutEffect, useRef } from 'react'

const TYPE_DELAY = 34
const SCRAMBLE_DELAY = 24
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export default function AddressReveal({ prefix, tail, ready }: { prefix: string; tail?: string; ready: boolean }) {
  const root = useRef<HTMLSpanElement>(null)
  const finished = useRef(false)
  const began = useRef(false)

  useLayoutEffect(() => {
    const element = root.current
    if (!element || !ready) return
    const slots = [...element.querySelectorAll<HTMLElement>('[data-address-glyph]')]
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    const settle = () => {
      cancelAnimationFrame(frame)
      for (const slot of slots) if (slot.textContent !== slot.dataset.addressGlyph) slot.textContent = slot.dataset.addressGlyph!
      finished.current = true
      element.dataset.revealing = 'false'
    }
    if (finished.current || began.current || motion.matches) { settle(); return }

    // Pick nine distinct letters per position, excluding the final character.
    // Timing is shared by prefix, ellipsis and tail: the dots consume one typing
    // position, appear together, and never enter the scrambling sequence.
    const random = slots.map(slot => {
      const letters = [...LETTERS].filter(letter => letter !== slot.dataset.addressGlyph!.toUpperCase())
      for (let i = letters.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[letters[i], letters[j]] = [letters[j], letters[i]]
      }
      return letters.slice(0, 9)
    })
    const steps = slots.map(() => -1)
    const changedAt = slots.map(() => 0)
    for (const slot of slots) slot.textContent = ''
    let started: number | undefined
    element.dataset.revealing = 'true'
    const tick = (time: number) => {
      began.current = true
      started ??= time
      let complete = true
      slots.forEach((slot, index) => {
        const elapsed = time - started! - index * TYPE_DELAY
        const dots = slot.dataset.addressGlyph === '...'
        if (elapsed >= 0 && steps[index] < 9 && (steps[index] < 0 || time - changedAt[index] >= SCRAMBLE_DELAY)) {
          // Advance at most once per painted frame. A slow frame must not skip
          // any of the nine random letters before the tenth, final character.
          const step = dots ? 9 : steps[index] + 1
          slot.textContent = step === 9 ? slot.dataset.addressGlyph! : random[index][step]
          steps[index] = step; changedAt[index] = time
        }
        if (steps[index] < 9) complete = false
      })
      if (complete) settle()
      else frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    const preferenceChanged = () => { if (motion.matches) settle() }
    motion.addEventListener('change', preferenceChanged)
    return () => { cancelAnimationFrame(frame); motion.removeEventListener('change', preferenceChanged) }
  }, [prefix, tail, ready])

  const characters = (values: string[], start: number) => values.map((value, index) => <span className="address-reveal-character" data-final-character={value} key={start + index}>
    <span className="address-reveal-glyph" data-address-glyph={value} />
  </span>)

  return <span ref={root} className="address-reveal" aria-hidden="true">
    <span className="treasury-address-prefix">{characters([...prefix], 0)}</span>
    {tail !== undefined && <><span className="treasury-address-ellipsis">{characters(['...'],prefix.length)}</span><span className="treasury-address-tail">{characters([...tail],prefix.length + 1)}</span></>}
  </span>
}
