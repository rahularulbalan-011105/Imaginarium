import { useState, useEffect } from 'react'
import { submitEmail, getKnownEmail } from '../utils/utmTracking.js'

// ─────────────────────────────────────────────────────────────────────────────
// EmailCapture — a soft, dismissible email prompt with a real value exchange.
//
// Appears the FIRST time the user saves a project (listens for the
// 'constructa:saved' event Header fires) — not a hard gate. On submit the email
// is logged to the analytics Sheet (email_submitted event). Shown once; a
// captured/dismissed choice is remembered in localStorage so it never nags.
// ─────────────────────────────────────────────────────────────────────────────

const KEY = 'email_status_v1'   // 'captured' | 'dismissed'
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function EmailCapture() {
  const [done, setDone] = useState(() => {
    try { return !!localStorage.getItem(KEY) } catch { return false }
  })
  const [visible, setVisible] = useState(false)
  const [email, setEmail] = useState('')
  const [thanks, setThanks] = useState(false)
  const [err, setErr] = useState(false)

  useEffect(() => {
    if (done) return
    const onSaved = () => setVisible(true)
    window.addEventListener('constructa:saved', onSaved)
    return () => window.removeEventListener('constructa:saved', onSaved)
  }, [done])

  if (done || !visible || getKnownEmail()) return null

  const set = (v) => { try { localStorage.setItem(KEY, v) } catch { /* private mode */ } }

  const subscribe = () => {
    if (!EMAIL_RE.test(email.trim())) { setErr(true); return }
    submitEmail(email.trim(), 'save')
    set('captured'); setThanks(true)
    setTimeout(() => { setVisible(false); setDone(true) }, 1800)
  }
  const skip = () => { set('dismissed'); setVisible(false); setDone(true) }

  return (
    <div style={{ position: 'fixed', bottom: 18, right: 18, zIndex: 70, width: 300 }}>
      <div className="cx-pop" style={{ padding: 18 }}>
        {thanks ? (
          <h2 className="cx-pop-title">You're on the list!</h2>
        ) : (
          <>
            <h2 className="cx-pop-title">Project saved</h2>
            <p className="cx-pop-text">Get build tips + new features (weapons, arenas, more). Optional — no spam.</p>
            <input
              type="email" value={email} placeholder="you@email.com"
              onChange={(e) => { setEmail(e.target.value); setErr(false) }}
              onKeyDown={(e) => { if (e.key === 'Enter') subscribe() }}
              className="cx-pop-field" aria-invalid={!!err}
            />
            <button onClick={subscribe} className="cx-pop-main">Get updates</button>
            <button onClick={skip} className="cx-pop-link">No thanks</button>
          </>
        )}
      </div>
    </div>
  )
}
