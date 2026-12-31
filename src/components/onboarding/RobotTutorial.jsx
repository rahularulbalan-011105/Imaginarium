import { useCallback, useEffect, useState } from 'react'
import { useOnboardingStore } from '../../onboarding/onboardingStore.js'
import { useUiStore } from '../../stores/uiStore.js'
import { useOverlayOpen } from '../ui/overlay.js'
import { Z } from '../ui/zIndex.js'
import { ROBOT_TUTORIAL_STEPS as STEPS, WATCH_SECONDS } from '../../onboarding/robotTutorialSteps.js'
import { goToWorkshopSignup } from '../../utils/workshopLogin.js'
import { isCloudMode } from '../../managers/CloudProjectManager.js'
import { hasAccount } from '../../utils/access.js'

// ─────────────────────────────────────────────────────────────────────────────
// RobotTutorial — the hands-on tour a visitor gets after opening a robot from
// the landing page: run it, watch it, stop it, find Starter projects, open
// another robot, then make an account (which opens the dashboard).
//
// It drives nothing itself. Every step waits for the real thing to happen:
//   simulate / watch / stop  →  uiStore.simActive (the real simulation)
//   design                   →  the Design panel scrolled to Starter projects
//   pick                     →  constructa:starter-pick (a starter robot is clicked)
//                               → the site's /signup page, in this same tab
// It greys out the page around the control to use next and bounces an orange
// arrow at it (neither while the robot is being watched). Nothing is blocked:
// clicks go through the grey. It hides while a blocking popup is open.
// ─────────────────────────────────────────────────────────────────────────────

const PAUSE_FOR = ['signup-wall', 'start-screen', 'onboarding-welcome']
const PAD = 6

const byTour = (id) => document.querySelector(`[data-tour="${id}"]`)
const boxOf = (el) => {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 ? { top: r.top, left: r.left, right: r.right, bottom: r.bottom } : null
}

// Starter projects scrolled out of the panel: 'up' or 'down' to get back to it, or null.
function scrollTo() {
  const sec = boxOf(byTour('starter-projects')), panel = boxOf(byTour('panel'))
  if (!sec || !panel) return null
  if (sec.top > panel.bottom - 200) return 'down'
  return sec.bottom < panel.top + 250 ? 'up' : null
}

// The box the arrow points at: the step's first visible target, cut to `clip`.
function holeFor(step) {
  for (const id of step.targets) {
    const el = byTour(id)
    let b = boxOf(el)
    if (!b) continue
    // Behind something (the code editor covers the simulator's Stop): try the next one.
    const front = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2)
    if (!step.clip && front && !el.contains(front)) continue
    if (step.clip) {
      const c = boxOf(byTour(step.clip))
      if (c) b = { top: Math.max(b.top, c.top), left: Math.max(b.left, c.left), right: Math.min(b.right, c.right), bottom: Math.min(b.bottom, c.bottom) }
      if (b.bottom - b.top < 12 || b.right - b.left < 12) continue
    }
    const top = Math.max(0, b.top - PAD), left = Math.max(0, b.left - PAD)
    const right = Math.min(window.innerWidth, b.right + PAD), bottom = Math.min(window.innerHeight, b.bottom + PAD)
    return { id, top, left, width: right - left, height: bottom - top }
  }
  return null
}
const sameHole = (a, b) => a === b || (!!a && !!b && a.id === b.id &&
  Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5)

// Where the arrow goes and which way it points.
const ARROW = 84
const TIP_GAP = 14
function placePointer(hole, scroll) {
  const W = window.innerWidth, H = window.innerHeight
  const clamp = (v, lo, hi) => Math.min(Math.max(lo, v), Math.max(lo, hi))
  const cx = hole.left + hole.width / 2, cy = hole.top + hole.height / 2
  if (scroll === 'up') {
    return { dir: 'up', arrow: { left: clamp(cx - ARROW / 2, 12, W - ARROW - 12), top: clamp(hole.top + 150, 12, H - ARROW - 12) } }
  }
  if (scroll) {
    // "Scroll down": inside the panel, near its bottom, pointing down.
    return { dir: 'down', arrow: { left: clamp(cx - ARROW / 2, 12, W - ARROW - 12), top: clamp(hole.top + hole.height - ARROW - 28, 12, H - ARROW - 12) } }
  }
  if (hole.height > 160) {
    // Tall target (a panel): arrow beside it, pointing sideways.
    const roomLeft = hole.left - ARROW - TIP_GAP - 12 >= 0
    const ay = clamp(cy - ARROW / 2, 12, H - ARROW - 12)
    const ax = roomLeft ? hole.left - ARROW - TIP_GAP : hole.left + hole.width + TIP_GAP
    return { dir: roomLeft ? 'right' : 'left', arrow: { left: ax, top: ay } }
  }
  // Small target (a button): arrow below it pointing up, or above pointing down.
  const below = hole.top + hole.height + TIP_GAP + ARROW <= H - 12
  const ax = clamp(cx - ARROW / 2, 12, W - ARROW - 12)
  const ay = below ? hole.top + hole.height + TIP_GAP : hole.top - TIP_GAP - ARROW
  return { dir: below ? 'up' : 'down', arrow: { left: ax, top: ay } }
}

export default function RobotTutorial() {
  const active = useOnboardingStore((s) => s.robotTutorialActive)
  const stepIx = useOnboardingStore((s) => s.robotTutorialStep)
  const robot  = useOnboardingStore((s) => s.robotTutorialRobot)
  const simActive = useUiStore((s) => s.simActive)
  const paused = useOverlayOpen(PAUSE_FOR)

  const step = STEPS[stepIx] ?? STEPS[0]
  const [hole, setHole] = useState(null)

  const go = useCallback((id) => {
    const i = STEPS.findIndex((s) => s.id === id)
    useOnboardingStore.getState().goRobotTutorialStep(i)
  }, [])

  // Track the target (it moves: panels open, the sim pane slides in).
  useEffect(() => {
    if (!active || paused) return
    const tick = () => setHole((prev) => { const next = holeFor(step); return sameHole(prev, next) ? prev : next })
    tick()
    const t = setInterval(tick, 150)
    window.addEventListener('resize', tick)
    return () => { clearInterval(t); window.removeEventListener('resize', tick) }
  }, [active, paused, step])

  // ── Simulation steps: follow the real simulation state ───────────────────
  useEffect(() => {
    if (!active) return
    if (step.id === 'simulate' && simActive) go('watch')
    else if (step.id === 'watch' && !simActive) go('simulate')     // stopped early: run it again
    else if (step.id === 'stop' && !simActive) go('design')
  }, [active, step.id, simActive, go])

  // Watch: nothing on screen, just count the seconds.
  useEffect(() => {
    if (!active || step.id !== 'watch' || !simActive) return
    const t = setTimeout(() => go('stop'), WATCH_SECONDS * 1000)
    return () => clearTimeout(t)
  }, [active, step.id, simActive, go])

  // ── Design: open it once, advance once Starter projects shows ────────────
  useEffect(() => {
    if (!active || step.id !== 'design') return
    const ui = useUiStore.getState()
    if (ui.railHidden) ui.setRailHidden(false)
    if (!ui.panelOpen || !['library', 'mechanical'].includes(ui.activePanel)) ui.setActivePanel('library')
    const t = setInterval(() => {
      if (boxOf(byTour('starter-projects')) && !scrollTo()) go('pick')
    }, 200)
    return () => clearInterval(t)
  }, [active, step.id, go])

  // Pick: the panel was closed or scrolled away, so there is nothing to point at.
  // Back to the step that leads there, or the arrow would just vanish.
  useEffect(() => {
    if (!active || paused || step.id !== 'pick') return
    const t = setInterval(() => { if (!boxOf(byTour('starter-projects')) || scrollTo()) go('design') }, 400)
    return () => clearInterval(t)
  }, [active, paused, step.id, go])

  // ── A starter robot is clicked (at any step) ──────────────────────────────
  // On trial (no account): the click opens the sign-up page instead of the robot.
  // Opened from the dashboard (Learn → Run a robot): it opens as usual, tour over.
  useEffect(() => {
    if (!active) return
    const onPick = (e) => {
      const { phase } = e.detail || {}
      if (isCloudMode() || hasAccount()) {
        if (phase === 'done') useOnboardingStore.getState().endRobotTutorial()
        return
      }
      if (phase !== 'start') return
      e.preventDefault()
      goToWorkshopSignup()
    }
    window.addEventListener('constructa:starter-pick', onPick)
    return () => window.removeEventListener('constructa:starter-pick', onPick)
  }, [active])

  if (!active || paused || !step.hint || !hole) return null

  const ptr = placePointer(hole, step.arrow === 'scroll' && hole.id === 'panel' ? scrollTo() || 'down' : null)
  const { left: x, top: y, width: w, height: h } = hole
  const label = step.hint.replaceAll('{robot}', robot || 'robot')

  return (
    <div data-testid="robot-tutorial" data-step={step.id} style={{ position: 'fixed', inset: 0, zIndex: Z.coach, pointerEvents: 'none' }}>
      <div className={`rt-dim${simActive ? ' rt-dim-live' : ''}`} data-testid="robot-tutorial-dim" aria-hidden="true"
        style={{ clipPath: `path(evenodd, "M0 0H${window.innerWidth}V${window.innerHeight}H0Z M${x} ${y}h${w}v${h}h${-w}Z")` }} />
      <div className="rt-ring" aria-hidden="true" style={{ left: x, top: y, width: w, height: h }} />
      <div className={`rt-ptr rt-ptr-${ptr.dir}`} data-testid="robot-tutorial-arrow" role="status" aria-label={label}
        style={{ position: 'absolute', left: ptr.arrow.left, top: ptr.arrow.top, width: ARROW, height: ARROW }}>
        <svg viewBox="0 0 48 48" width={ARROW} height={ARROW} className={`rt-ptr-svg rt-ptr-svg-${ptr.dir}`} aria-hidden="true">
          <path d="M24 3 L44 24 H32 V45 H16 V24 H4 Z" fill="#F97316" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  )
}
