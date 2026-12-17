import { useEffect, useState } from 'react'
import ConstructaLogo from './ConstructaLogo.jsx'
import { getKnownEmail, onEmailChange, setGateEmail, isValidEmail, trackEvent } from '../utils/utmTracking.js'
import { isCloudMode, isReadOnlyView } from '../managers/CloudProjectManager.js'
import { useOnboardingStore } from '../onboarding/onboardingStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useOverlay } from './ui/overlay.js'
import { loginUrlReturningHere } from '../utils/workshopLogin.js'

// ─────────────────────────────────────────────────────────────────────────────
// EmailGate — nobody uses Constructa without an email.
//
// Logged-in users (opened from the dashboard) already have one from their
// Supabase session, so they never see this. Anyone else arriving to BUILD
// (direct ?app=1 links) must enter an email before the workshop unlocks.
//
// Read-only visitors are exempt: opening a community build or a share link
// (?ro=1 / ?share=) is browsing, not building — you can look at what other
// people made without handing over anything. Asking there turned a shared
// link into a wall for the one person it was shared with. The gate returns
// the moment they act on it: Reuse makes a copy of their own, which needs an
// account, and that copy opens editable (no ?ro=1) like any other project.
//
// The email is remembered on this browser and attached to every analytics
// event (utmTracking). Skipped on localhost (dev / benchmarks).
// ─────────────────────────────────────────────────────────────────────────────

const CLOUD_GRACE_MS = 6000   // let a dashboard session hand its email over first
const isLocal = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)

// Visitors may skip the gate and try everything without an email. The choice
// lasts for this tab's session, so it doesn't pop up again on every reload.
const SKIP_KEY = 'constructa:email-gate-skipped'
const wasSkipped = () => { try { return sessionStorage.getItem(SKIP_KEY) === '1' } catch { return false } }

export default function EmailGate() {
  const [email, setEmail] = useState(getKnownEmail)
  const [skipped, setSkipped] = useState(wasSkipped)
  const [armed, setArmed] = useState(() => !isCloudMode())
  const [value, setValue] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => onEmailChange(setEmail), [])
  useEffect(() => {
    if (armed) return
    const t = setTimeout(() => setArmed(true), CLOUD_GRACE_MS)
    return () => clearTimeout(t)
  }, [armed])

  // Trying a robot from the landing page: no pop-up in the way. The trial ends on the sign-up page.
  const trialBoot = useUiStore((s) => s.presetBoot !== null)
  const trial = useOnboardingStore((s) => s.robotTutorialActive)

  const open = !isLocal() && !isReadOnlyView() && armed && !email && !skipped && !trialBoot && !trial
  useOverlay('email-gate', open)
  if (!open) return null

  const skip = () => {
    try { sessionStorage.setItem(SKIP_KEY, '1') } catch { /* private mode: skip for this page only */ }
    // The collector only accepts names on its EVENTS list (docs/utm-collector.gs),
    // so reuse popup_dismiss and tell it apart from the WhatsApp popup via meta.
    trackEvent('popup_dismiss', { popup: 'email_gate' })
    setSkipped(true)
  }

  const submit = (e) => {
    e.preventDefault()
    const v = value.trim()
    if (!isValidEmail(v)) { setErr('Enter a valid email address.'); return }
    setGateEmail(v)
  }

  return (
    <div className="cx-pop-dim" style={{ zIndex: 190 }}>
      <form onSubmit={submit} noValidate className="cx-pop">
        <button type="button" onClick={skip} aria-label="Close" title="Close" className="cx-pop-close">×</button>
        <div className="flex justify-center mb-3"><ConstructaLogo width={140} /></div>
        <h2 className="cx-pop-title">Enter your email to start building</h2>
        <p className="cx-pop-text">We use it to keep track of your progress and send you Constructa updates. No spam.</p>
        <input
          type="email" autoFocus value={value} placeholder="you@email.com" autoComplete="email"
          onChange={(e) => { setValue(e.target.value); setErr('') }}
          className="cx-pop-field" aria-invalid={!!err}
        />
        {err && <div className="cx-pop-error">{err}</div>}
        <button type="submit" className="cx-pop-main">Start building</button>
        <button type="button" onClick={skip} className="cx-pop-link">Continue without email</button>
        <div className="cx-pop-foot">Have an account? <a href={loginUrlReturningHere()}>Log in</a> to open your saved robots.</div>
      </form>
    </div>
  )
}
