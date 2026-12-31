import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Z } from './zIndex.js'
import Sheet from './Sheet.jsx'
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

/** Ask for a word (a variable name). Resolves to the text, or null when cancelled. */
export function askText({ title, message = '', value = '', ok = 'OK', cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    useDialogStore.getState().current?.resolve(false)
    useDialogStore.getState().open({ title, message, ok, cancel, text: value, resolve: (v) => resolve(v === false ? null : v) })
  })
}

export default function DialogHost() {
  const d = useDialogStore((s) => s.current)
  const close = useDialogStore((s) => s.close)
  const okRef = useRef(null)
  const [text, setText] = useState('')
  const textRef = useRef('')
  const type = (v) => { textRef.current = v; setText(v) }
  const asksText = d?.text != null
  useOverlay('app-dialog', !!d)

  const finish = (value) => { d?.resolve(value && asksText ? textRef.current.trim() || false : value); close() }

  useEffect(() => {
    if (!d) return
    if (asksText) type(d.text)
    else okRef.current?.focus()
    const onKey = (e) => {
      if (e.key !== 'Enter' || e.target.closest?.('.sheet button')) return   // a focused button handles its own Enter
      e.stopPropagation(); finish(true)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [d])   // eslint-disable-line react-hooks/exhaustive-deps

  if (!d) return null
  return (
    <Sheet title={d.title} text={d.message} z={Z.modal + 10} role={d.alert ? 'alertdialog' : 'dialog'} onClose={() => finish(false)}
      foot={<>
        {!d.alert && <button className="pop-btn" onClick={() => finish(false)}>{d.cancel}</button>}
        <button ref={okRef} className={`pop-btn ${d.danger ? 'pop-btn-danger' : 'pop-btn-primary'}`} onClick={() => finish(true)}>{d.ok}</button>
      </>}>
      {asksText && <input autoFocus className="pop-input" value={text} maxLength={24} aria-label={d.title} onChange={(e) => type(e.target.value)} />}
    </Sheet>
  )
}
