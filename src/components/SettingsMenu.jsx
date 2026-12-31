import { useEffect, useRef, useState } from 'react'
import { useOverlay } from './ui/overlay.js'
import Icon from './ui/Icon.jsx'
import SettingsPanel from './SettingsPanel.jsx'

// The gear button in the header + its small popup, only as tall as the settings.
export default function SettingsMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  // Registered as an overlay so the View Cube and part card step aside.
  useOverlay('settings-menu', open)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    // Capture phase: Escape closes this popup only, not the selection behind it.
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label="Settings" title="Settings: theme, snap and more"
        className="w-8 h-8 flex items-center justify-center ui-icon-btn">
        <Icon name="gear" size={16} />
      </button>
      {open && (
        <div className="menu menu-drop w-[300px]" role="dialog" aria-label="Settings">
          <div className="pop-title menu-title">Settings</div>
          <SettingsPanel />
        </div>
      )}
    </div>
  )
}
