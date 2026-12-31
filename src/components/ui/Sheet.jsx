import { useEffect, useRef } from 'react'
import { Z } from './zIndex.js'
import Icon from './Icon.jsx'

// The one dialog box. Every blocking popup is a Sheet, so they all share the same
// title, text, close button and button row (styles: "Popups" in globals.css).
//
//   <Sheet title="Shortcuts" onClose={close}>…</Sheet>
//   <Sheet title="Clear everything?" text="…" foot={<><button className="pop-btn">Cancel</button>…</>} />
//
// Buttons go in `foot`: .pop-btn, with .pop-btn-primary or .pop-btn-danger for the main one, last.
// Without `onClose` it cannot be closed (no ×, Esc or outside click).

const WIDTH = { sm: 400, md: 520, lg: 680, xl: 920 }
const openSheets = []   // Esc closes only the one on top

export default function Sheet({ title, text, children, foot, onClose, size = 'sm', z = Z.modal, solid = false, role = 'dialog', ...rest }) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const me = {}
    openSheets.push(me)
    const onKey = (e) => {
      if (e.key !== 'Escape' || !closeRef.current || openSheets.at(-1) !== me) return
      e.stopImmediatePropagation()
      closeRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => { openSheets.splice(openSheets.indexOf(me), 1); window.removeEventListener('keydown', onKey, true) }
  }, [])

  return (
    <div className={`sheet-wrap ${solid ? 'sheet-solid' : 'sheet-dim'}`} style={{ zIndex: z }} {...rest}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.() }}>
      <div className="sheet" role={role} aria-modal="true" aria-label={title} style={{ maxWidth: WIDTH[size] }}>
        <div className="sheet-head">
          <h2 className="pop-title">{title}</h2>
          {onClose && <button type="button" className="pop-close" onClick={onClose} aria-label="Close" title="Close (Esc)"><Icon name="close" size={16} /></button>}
        </div>
        {(text || children) && <div className="sheet-body">{text && <div className="pop-text">{text}</div>}{children}</div>}
        {foot && <div className="sheet-foot">{foot}</div>}
      </div>
    </div>
  )
}
