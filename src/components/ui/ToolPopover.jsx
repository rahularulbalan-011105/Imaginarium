import { useEffect, useRef, useState } from 'react'
import { useOverlay } from './overlay.js'

// A small menu that opens under a toolbar button and closes on an outside
// click / Esc / any element marked data-close. `button(open, toggle)` renders
// the trigger so callers keep their own tile look. `children` may be a function
// of close(); `openSignal` opens it from elsewhere whenever it turns truthy.
export default function ToolPopover({ id, disabled, button, children, width, openSignal }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useOverlay(id, open)
  useEffect(() => {
    if (!open) return
    const off = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', off); window.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); window.removeEventListener('keydown', esc) }
  }, [open])
  useEffect(() => { if (openSignal) setOpen(true) }, [openSignal])
  useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  return (
    <div className="relative" ref={ref}>
      {button(open, () => setOpen((o) => !o))}
      {open && (
        <div className="tool-popover" style={{ width }}
          onClick={(e) => { if (e.target.closest('[data-close]')) setOpen(false) }}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  )
}
