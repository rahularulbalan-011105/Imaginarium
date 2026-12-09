import { useEffect, useState } from 'react'
import { useOnboardingStore } from '../../onboarding/onboardingStore.js'
import { useUiStore } from '../../stores/uiStore.js'
import { TOUR_STEPS } from '../../onboarding/tourSteps.js'

// Guided product tour. Highlights real DOM elements (found by their data-tour
// attribute) with a spotlight + an explanatory card. Switching the visible
// panel uses the same setActivePanel action a normal tab click uses — it does
// not alter any panel logic. Purely presentational.

const CARD_W = 320

export default function ProductTour() {
  const active = useOnboardingStore((s) => s.tourActive)
  const step   = useOnboardingStore((s) => s.tourStep)
  const next   = useOnboardingStore((s) => s.nextTourStep)
  const prev   = useOnboardingStore((s) => s.prevTourStep)
  const end    = useOnboardingStore((s) => s.endTour)
  const setActivePanel = useUiStore((s) => s.setActivePanel)

  const [rect, setRect] = useState(null)
  const total = TOUR_STEPS.length
  const current = TOUR_STEPS[step]

  // Make the target panel visible before measuring it.
  useEffect(() => {
    if (!active || !current) return
    if (current.panel) setActivePanel(current.panel)
  }, [active, step, current, setActivePanel])

  // Measure the highlighted element (re-measure on resize / scroll).
  useEffect(() => {
    if (!active || !current) return
    let raf1 = 0, raf2 = 0, timer = 0
    const measure = (doScroll) => {
      const el = document.querySelector(`[data-tour="${current.selector}"]`)
      if (el && doScroll) { try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }) } catch { /* noop */ } }
      setRect(el ? el.getBoundingClientRect() : null)
    }
    const track = () => measure(false)
    raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => measure(true)) })
    timer = setTimeout(() => measure(true), 140)   // allow the panel switch to settle, then scroll into view
    window.addEventListener('resize', track)
    window.addEventListener('scroll', track, true)
    return () => {
      cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); clearTimeout(timer)
      window.removeEventListener('resize', track)
      window.removeEventListener('scroll', track, true)
    }
  }, [active, step, current])

  // Keyboard: Esc exits, arrows navigate.
  useEffect(() => {
    if (!active) return
    const onKey = (e) => {
      if (e.key === 'Escape')      { e.preventDefault(); end() }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step + 1 >= total ? end() : next() }
      else if (e.key === 'ArrowLeft')  { e.preventDefault(); prev() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, step, total, next, prev, end])

  if (!active || !current) return null

  const isLast = step >= total - 1

  // Position the card next to the target, clamped on-screen.
  let cardStyle
  if (rect) {
    const wide = rect.width > window.innerWidth * 0.6
    let top, left
    if (wide) {
      // Big targets (header, viewport) → place card below.
      top  = rect.bottom + 16
      left = rect.left
    } else {
      const spaceRight = window.innerWidth - rect.right
      const placeLeft  = spaceRight < CARD_W + 24 && rect.left > CARD_W + 24
      left = placeLeft ? rect.left - CARD_W - 16 : rect.right + 16
      top  = rect.top
    }
    top  = Math.min(Math.max(16, top), window.innerHeight - 300)
    left = Math.min(Math.max(16, left), window.innerWidth - CARD_W - 16)
    cardStyle = { top, left, width: CARD_W }
  } else {
    cardStyle = { top: '50%', left: '50%', transform: 'translate(-50%,-50%)', width: CARD_W }
  }

  return (
    <div className="fixed inset-0 z-[120]">
      {/* Spotlight + dimmer (box-shadow makes everything outside the hole dark) */}
      {rect ? (
        <div
          className="absolute rounded-lg pointer-events-none transition-all duration-200"
          style={{
            top: rect.top - 6, left: rect.left - 6,
            width: rect.width + 12, height: rect.height + 12,
            boxShadow: '0 0 0 9999px rgba(0,0,0,0.66)',
            border: '2px solid rgb(var(--a-500) / 0.9)',
          }}
        />
      ) : (
        <div className="absolute inset-0 bg-black/66 pointer-events-none" />
      )}

      {/* Explanation card */}
      <div className="absolute sheet cx-card" style={cardStyle}>
        <div className="cx-card-head">
          <span>{step + 1} of {total}</span>
          <button onClick={end} className="cx-card-text-btn">Skip</button>
        </div>
        <h3 className="cx-pop-title">{current.title}</h3>
        <p className="cx-card-body">{current.text}</p>
        <div className="cx-card-bar"><div style={{ width: `${((step + 1) / total) * 100}%` }} /></div>
        <div className="flex items-center justify-between gap-2">
          <button onClick={prev} disabled={step === 0} className="cx-card-quiet">Back</button>
          <button onClick={() => (isLast ? end() : next())} className="cx-card-main">{isLast ? 'Finish' : 'Next'}</button>
        </div>
      </div>
    </div>
  )
}
