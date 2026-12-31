import { useEffect, useState } from 'react'
import { isCloudMode, backToDashboard, retrySave, saveNow } from '../managers/CloudProjectManager.js'

// A slim top-center bar shown only when the editor was opened from the dashboard
// (?project=…) or a share link (?share=…). Shows Back-to-Dashboard + live save
// status, or a read-only badge for shared robots.
export default function CloudSaveBar() {
  const [cloud] = useState(() => isCloudMode())
  const [st, setSt] = useState({ status: 'loading', title: '', readOnly: false })

  useEffect(() => {
    if (!cloud) return
    const on = (e) => setSt((prev) => ({ ...prev, ...e.detail }))
    window.addEventListener('constructa:cloud-status', on)
    return () => window.removeEventListener('constructa:cloud-status', on)
  }, [cloud])

  // Ctrl/Cmd+S → save to the cloud now (saveNow self-guards on read-only).
  useEffect(() => {
    if (!cloud) return
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault()
        saveNow()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cloud])

  if (!cloud) return null

  const { status, title, readOnly } = st

  return (
    <div className="save-bar">
      {readOnly ? <span className="pop-label px-2">View only</span> : (
        <>
          <button onClick={backToDashboard} className="pop-btn" title="Save and go to your dashboard">Dashboard</button>
          <button onClick={saveNow} className="pop-btn" title="Save (Ctrl+S)">Save</button>
        </>
      )}

      {title && (
        <span className="pop-label max-w-[180px] truncate">
          {title}
        </span>
      )}

      {!readOnly && <StatusPill status={status} />}
    </div>
  )
}

function StatusPill({ status }) {
  const map = {
    loading: { label: 'Opening…', color: 'var(--g-400)', dot: 'var(--g-400)', spin: true },
    dirty: { label: 'Saving…', color: 'var(--g-300)', dot: 'var(--a-500)', spin: true },
    saving: { label: 'Saving…', color: 'var(--g-300)', dot: 'var(--a-500)', spin: true },
    saved: { label: 'Saved', color: 'var(--g-300)', dot: '34 197 94', check: true },
    error: { label: 'Couldn’t save', color: '248 113 113', dot: '248 113 113' },
    auth: { label: 'You’re logged out', color: '248 113 113', dot: '248 113 113' },
  }
  const s = map[status] || map.loading

  return (
    <span className="flex items-center gap-1.5 px-2 text-[12px]" style={{ color: `rgb(${cssVar(s.color)})` }}>
      {s.check ? (
        <span style={{ color: 'rgb(34 197 94)' }}>✓</span>
      ) : (
        <span
          className={s.spin ? 'inline-block w-2 h-2 rounded-full animate-pulse' : 'inline-block w-2 h-2 rounded-full'}
          style={{ background: `rgb(${cssVar(s.dot)})` }}
        />
      )}
      <span>{s.label}</span>
      {(status === 'error') && (
        <button onClick={retrySave} className="ml-1 underline font-semibold hover:no-underline">
          Retry
        </button>
      )}
      {status === 'auth' && (
        <button onClick={backToDashboard} className="ml-1 underline font-semibold hover:no-underline">
          Log in
        </button>
      )}
    </span>
  )
}

// Accepts either a CSS var name ("var(--g-400)") or a raw "r g b" triple.
function cssVar(v) {
  if (typeof v === 'string' && v.startsWith('var(')) return `var(${v.slice(4, -1)})`
  return v
}
