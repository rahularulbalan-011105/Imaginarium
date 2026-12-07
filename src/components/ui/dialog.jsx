import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { Z } from './zIndex.js'
import { useOverlay } from './overlay.js'

// In-app replacement for window.confirm / window.alert: same look as the rest of
// the editor, never blocks the page, and works where the browser suppresses
// native popups (embedded views, some desktop shells).
//
//   if (!(await askConfirm({ title, message, ok: 'Delete', danger: true }))) return
//   tellUser({ title: 'Nothing to export', message: '…' })

const useDialogStore = create((set) => ({
  current: null,          // { title, message, ok, cancel, danger, alert, resolve }
  open: (d) => set({ current: d }),
  close: () => set({ current: null }),
}))

/** Ask a yes/no question. Resolves true for OK, false for Cancel / Esc / outside click. */
export function askConfirm({ title, message = '', ok = 'OK', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    useDialogStore.getState().current?.resolve(false)   // a newer question replaces an older one
    useDialogStore.getState().open({ title, message, ok, cancel, danger, alert: false, resolve })
  })
}

/** Tell the user something; resolves when they close it. */
export function tellUser({ title, message = '', ok = 'OK' }) {
  return new Promise((resolve) => {
    useDialogStore.getState().current?.resolve(false)
    useDialogStore.getState().open({ title, message, ok, alert: true, resolve })
  })
}

export default function DialogHost() {
  const d = useDialogStore((s) => s.current)
  const close = useDialogStore((s) => s.close)
  const okRef = useRef(null)
  useOverlay('app-dialog', !!d)

  const finish = (value) => { d?.resolve(value); close() }

  useEffect(() => {
    if (!d) return
    okRef.current?.focus()
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); finish(false) }
      else if (e.key === 'Enter') { e.stopPropagation(); finish(true) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [d])   // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) return null
  return (
    <div className="app-dialog-backdrop" style={{ zIndex: Z.modal + 10 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) finish(false) }}>
      <div className="app-dialog" role={d.alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby="app-dialog-title">
        <h2 id="app-dialog-title">{d.title}</h2>
        {d.message && <div className="app-dialog-body">{d.message}</div>}
        <div className="app-dialog-actions">
          {!d.alert && <button className="ui-btn" onClick={() => finish(false)}>{d.cancel}</button>}
          <button ref={okRef} className={d.danger ? 'ui-btn app-dialog-danger' : 'ui-btn ui-btn-primary'} onClick={() => finish(true)}>{d.ok}</button>
        </div>
      </div>
    </div>
  )
}
