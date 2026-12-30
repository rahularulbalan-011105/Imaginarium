import { memo, useEffect } from 'react'
import CxIcon from '../ui/CxIcon.jsx'
import { useUiStore } from '../../stores/uiStore.js'
import { useElectronicsStore, isHandWrittenCode } from '../../stores/electronicsStore.js'
import { NAV, locatePanel, defaultPanelOf } from './nav.js'
import { openBattle } from '../battle/battleNav.js'

// Remembers the last panel used under each parent, so returning to CAD lands
// on the same tab the user left (session-only, module scope).
const lastPanelOf = {}
const RAIL_ICON = { cad: 'cad', elec: 'electronics', code: 'code', battle: 'battle' }

/** Level-1 navigation: the five parents. Always visible, narrow. */
function NavRail() {
  const activePanel = useUiStore((s) => s.activePanel)
  const panelOpen   = useUiStore((s) => s.panelOpen)
  const { parent: activeParent } = locatePanel(activePanel)
  lastPanelOf[activeParent.id] = activePanel

  const open = (p) => {
    // Battle has no side panel: the tab opens the full-screen battle setup at
    // once, and leaving it puts this editor back exactly as it is now.
    if (p.id === 'battle') { openBattle(); return }
    const ui = useUiStore.getState()
    // Clicking the section you're already in closes its panel; again reopens it.
    // (Code has no side panel, so there it stays.)
    if (p.id === activeParent.id && ui.panelOpen && !ui.railHidden) { if (p.id !== 'code') ui.setPanelOpen(false); return }
    ui.setRailHidden(false)
    // Code opens where the program lives: C++ when it was written in C++.
    if (p.id === 'code' && isHandWrittenCode(useElectronicsStore.getState())) { ui.setActivePanel('code'); return }
    ui.setActivePanel(lastPanelOf[p.id] ?? defaultPanelOf(p))
  }

  const hidden = useUiStore((s) => s.railHidden)
  useEffect(() => {
    const onKey = (e) => {
      // Only from the workspace itself, so Tab still moves between fields and buttons.
      const el = document.activeElement
      if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || (el && el !== document.body && el.tagName !== 'CANVAS')) return
      if (document.querySelector('[aria-modal="true"]')) return
      e.preventDefault()
      useUiStore.getState().toggleClean()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (hidden) {
    return (
      <nav aria-label="Main navigation" className="rail-pill">
        {NAV.filter((p) => !p.hidden).map((p) => (
          <button key={p.id} data-tour={`nav-${p.id}`} onClick={() => open(p)} title={p.label} aria-label={p.label}
            aria-pressed={p.id === activeParent.id}><CxIcon glyph={RAIL_ICON[p.id]} size={32} /></button>
        ))}
        <button className="rail-chevron" onClick={() => useUiStore.getState().toggleClean()} title="Show the side bar (Tab)" aria-label="Show the side bar">‹</button>
      </nav>
    )
  }

  return (
    <nav aria-label="Main navigation"
      className="shrink-0 w-[74px] flex flex-col items-stretch gap-0.5 py-2 px-1.5 overflow-y-auto"
      style={{ background: 'rgb(var(--g-900))', borderLeft: '1px solid rgb(var(--g-700))' }}>
      {NAV.filter((p) => !p.hidden).map((p) => {
        const active = p.id === activeParent.id
        const lit = active && panelOpen
        return (
          <button
            key={p.id}
            data-tour={`nav-${p.id}`}
            onClick={() => open(p)}
            title={p.label}
            aria-label={p.label}
            aria-pressed={active}
            className="ui-nav-btn relative w-full flex flex-col items-center justify-center gap-1 py-2 rounded-md"
            style={lit
              ? { background: 'rgb(var(--a-600) / 0.10)', color: 'rgb(var(--a-text))' }
              : active
                ? { color: 'rgb(var(--g-100))' }
                : { color: 'rgb(var(--g-500))' }}
          >
            {lit && <span aria-hidden="true" className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full" style={{ background: 'rgb(var(--a-600))' }} />}
            <CxIcon glyph={RAIL_ICON[p.id]} size={42}
              style={{ transform: lit ? 'scale(1.08)' : 'none', transition: 'transform 120ms' }} />
            <span className={`text-[10.5px] leading-none ${active ? 'font-bold' : 'font-medium'}`}>{p.label}</span>
          </button>
        )
      })}
      <button className="rail-chevron mt-auto" onClick={() => useUiStore.getState().toggleClean()} title="Hide the side bar (Tab)" aria-label="Hide the side bar">›</button>
    </nav>
  )
}

export default memo(NavRail)
