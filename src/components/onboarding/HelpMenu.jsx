import { useEffect, useRef, useState } from 'react'
import { useOnboardingStore } from '../../onboarding/onboardingStore.js'
import { openedSignedIn } from '../../managers/CloudProjectManager.js'
import { useOverlay } from '../ui/overlay.js'
import Icon from '../ui/Icon.jsx'
import CxIcon from '../ui/CxIcon.jsx'

// The "?" Help button + dropdown menu in the header.
export default function HelpMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  // While the dropdown is open, register it as an overlay so the View Cube (and
  // any other passive viewport widget) steps aside.
  useOverlay('help-menu', open)

  const startTour      = useOnboardingStore((s) => s.startTour)
  const openShortcuts  = useOnboardingStore((s) => s.openShortcuts)
  const startCoach     = useOnboardingStore((s) => s.startCoach)
  const startRobotTutorial = useOnboardingStore((s) => s.startRobotTutorial)

  useEffect(() => {
    if (!open) return
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  // The guided mission opens this menu at its final step to point at Product Tour.
  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener('constructa:open-learn', onOpen)
    return () => window.removeEventListener('constructa:open-learn', onOpen)
  }, [])

  const Item = ({ glyph, label, sub, onClick, dataTour }) => (
    <button data-tour={dataTour} onClick={() => { onClick(); setOpen(false) }} className="learn-item">
      <CxIcon glyph={glyph} size={34} />
      <span className="min-w-0">
        <span className="learn-label">{label}</span>
        <span className="learn-sub">{sub}</span>
      </span>
    </button>
  )

  return (
    <div className="relative" ref={ref} data-tour="help">
      <button
        onClick={() => setOpen((v) => !v)}
        title="Tutorials, guides & shortcuts"
        aria-expanded={open}
        className="ui-btn ui-btn-quiet"
      >
        <Icon name="help" size={15} />
        Learn
      </button>

      {open && (
        <div className="learn-menu">
          <div className="learn-title">Learn</div>
          {/* Hands-on first: learning by doing in the real workspace beats a tour. */}
          <Item glyph="wheelAttach" label="Build your first robot" sub="A step-by-step lesson" onClick={startCoach} />
          {/* For people trying Constructa; logged-in users have their own robots. */}
          {!openedSignedIn() && (
            <Item glyph="cad" label="Run a robot" sub="Simulate, then open a starter robot" dataTour="menu-robot-tutorial" onClick={() => startRobotTutorial()} />
          )}
          <Item glyph="eye" label="Take the tour" sub="What each part of the screen does" dataTour="menu-tour" onClick={startTour} />
          <Item glyph="sliders" label="Shortcuts" sub="Keys and mouse" onClick={openShortcuts} />
          <button className="learn-discord" onClick={() => window.open('https://discord.gg/QzEJ4Vrgn', '_blank', 'noopener,noreferrer')}>
            Join our Discord
          </button>
        </div>
      )}
    </div>
  )
}
