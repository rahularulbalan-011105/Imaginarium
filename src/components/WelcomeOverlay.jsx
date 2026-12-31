import { useState } from 'react'
import { useOnboardingStore } from '../onboarding/onboardingStore.js'
import { useOverlay } from './ui/overlay.js'
import { PRESETS, presetThumb, openPreset } from '../utils/presets.js'
import { trackEvent } from '../utils/utmTracking.js'
import Sheet from './ui/Sheet.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// Start screen — what you see on a first visit and after File → New project
// (Tinkercad's "create new design" moment). Three ways in, in order of how much
// help they give: a guided first robot, a starter project to change, or an
// empty workplane. Opening a starter project uses the normal project-load path.
// ─────────────────────────────────────────────────────────────────────────────

export default function WelcomeOverlay() {
  const open       = useOnboardingStore((s) => s.welcomeOpen)
  const close      = useOnboardingStore((s) => s.closeWelcome)
  const startTour  = useOnboardingStore((s) => s.startTour)
  const startCoach = useOnboardingStore((s) => s.startCoach)
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  useOverlay('start-screen', open)

  if (!open) return null

  const pick = async (p) => {
    setBusy(p.file); setErr(null)
    try { await openPreset(p); trackEvent('preset_opened', { preset: p.file, from: 'start' }); close() }
    catch (e) { setErr(`Couldn’t open “${p.label}”: ${e.message}`) }
    setBusy(null)
  }

  return (
    <Sheet title="What do you want to build?" size="xl" z={100} onClose={close}>
      <div className="grid md:grid-cols-[240px_1fr] gap-6 pt-3">
        <div className="flex flex-col gap-2.5">
          <button className="pop-choice pop-choice-primary" onClick={() => { close(); startCoach() }}>
            <span className="pop-label">Build your first robot</span>
            <span className="pop-small">A step-by-step lesson</span>
          </button>
          <button className="pop-choice" onClick={close}>
            <span className="pop-label">Empty project</span>
            <span className="pop-small">Start from nothing</span>
          </button>
          <button className="pop-choice" onClick={() => { close(); startTour() }}>
            <span className="pop-label">Take the tour</span>
            <span className="pop-small">What each part of the screen does</span>
          </button>
        </div>

        <div>
          <div className="pop-label mb-2.5">Ready-made projects</div>
          {err && <div className="pop-error mb-2.5" role="alert">{err}</div>}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
            {PRESETS.map((p) => (
              <button key={p.file} className="pop-choice pop-choice-card" onClick={() => pick(p)} disabled={busy !== null}>
                <img src={presetThumb(p.file)} alt="" loading="lazy" draggable={false} />
                <span className="pop-label">{busy === p.file ? 'Opening…' : p.label}</span>
                <span className="pop-small">{p.blurb}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Sheet>
  )
}
