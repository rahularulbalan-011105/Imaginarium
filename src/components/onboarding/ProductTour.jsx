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
      {/* Same light fade and orange outline as the Try-free arrow (RobotTutorial). */}
      <div className="rt-dim" aria-hidden="true" style={rect ? { clipPath: `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z M${rect.left - 6} ${rect.top - 6}h${rect.width + 12}v${rect.height + 12}h${-rect.width - 12}Z")` } : undefined} />
      {rect && <div className="rt-ring" aria-hidden="true" style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }} />}

      {/* Explanation card */}
      <div className="absolute sheet pop-card" style={cardStyle}>
        <div className="pop-card-head">
          <span>{step + 1} of {total}</span>
          <button onClick={end} className="pop-link">Skip</button>
        </div>
        <h3 className="pop-title">{current.title}</h3>
        <p className="pop-text">{current.text}</p>
        <div className="pop-bar"><div style={{ width: `${((step + 1) / total) * 100}%` }} /></div>
        <div className="flex items-center justify-between gap-2">
          <button onClick={prev} disabled={step === 0} className="pop-btn">Back</button>
          <button onClick={() => (isLast ? end() : next())} className="pop-btn pop-btn-primary">{isLast ? 'Finish' : 'Next'}</button>
        </div>
      </div>
    </div>
  )
}
