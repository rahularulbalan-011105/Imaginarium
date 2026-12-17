import { lazy, Suspense, memo } from 'react'
import Icon from '../ui/Icon.jsx'
import { useUiStore } from '../../stores/uiStore.js'
import { NAV, locatePanel } from './nav.js'
import PanelErrorBoundary from '../PanelErrorBoundary.jsx'
import PanelHint from '../onboarding/PanelHint.jsx'
import Placeholder from '../ui/Placeholder.jsx'
import { useSimToggle } from '../../managers/simControl.js'
import ObjectList from '../ObjectList.jsx'
import AssetLibrary from '../AssetLibrary.jsx'
import ElectronicsLibrary from '../ElectronicsLibrary.jsx'
import RobotPanel from '../RobotPanel.jsx'
import SimulationPanel from '../SimulationPanel.jsx'
import SettingsPanel from '../SettingsPanel.jsx'

// Heavy, rarely-first-used panels load on demand (Blockly alone is ~1 MB) — so
// opening CAD never pulls Blockly or the physics panel.
const PhysicsPanel = lazy(() => import('../PhysicsPanel.jsx'))
const BattlePanel  = lazy(() => import('../BattlePanel.jsx'))
const PanelFallback = () => <div className="p-4 text-xs" style={{ color: 'rgb(var(--g-500))' }}>Loading…</div>

function Body({ panel }) {
  const setActivePanel = useUiStore((s) => s.setActivePanel)

  switch (panel) {
    case 'library':    return <AssetLibrary />
    case 'objects':    return <ObjectList />

    case 'electronics': return <ElectronicsLibrary />
    case 'mechanical': return <AssetLibrary />            // Mechanical parts are a Library section
    case 'wiring':
    case 'workbench':
      return (
        <Placeholder title="Wiring">
          Your parts stand on a 3D bench in the main area. Point at a pin to see its name, click it, click to add bends, then click another pin. Right-drag to turn the bench, scroll to zoom. Moving a part here doesn't change your design.
        </Placeholder>
      )


    case 'simhome': return <SimHome setActivePanel={setActivePanel} />
    case 'sim':
    case 'physics':
      return (
        <>
          <PanelErrorBoundary label="Simulation"><SimulationPanel /></PanelErrorBoundary>
          <div style={{ borderTop: '1px solid rgb(var(--g-700))' }}>
            <PanelErrorBoundary label="Physics"><Suspense fallback={<PanelFallback />}><PhysicsPanel /></Suspense></PanelErrorBoundary>
          </div>
        </>
      )
    case 'robot':   return <RobotPanel />
    case 'battle':  return <PanelErrorBoundary label="Battle"><Suspense fallback={<PanelFallback />}><BattlePanel /></Suspense></PanelErrorBoundary>
    case 'settings': return <SettingsPanel />
    default:         return <AssetLibrary />
  }
}

// Simulate's landing page. Its main button really starts the simulation (the
// same action as the header's Simulate) — it used to only switch to a tab, so
// "Run" appeared three times without the middle one running anything.
function SimHome({ setActivePanel }) {
  const { simActive, preparing, toggle } = useSimToggle()
  return (
    <Placeholder title="Simulate"
      actions={<>
        <button onClick={toggle} disabled={preparing} className={simActive ? 'ui-btn' : 'ui-btn ui-btn-primary'}>
          {preparing ? 'Starting…' : simActive ? 'Stop simulation' : 'Start simulation'}
        </button>
        <button onClick={() => setActivePanel('robot')} className="ui-btn">Robot settings</button>
        <button onClick={() => setActivePanel('physics')} className="ui-btn">Physics</button>
      </>}>
      Run your robot in a physics world. If it doesn't move the way you expect, check its robot and physics settings.
    </Placeholder>
  )
}

// Block Coding and the C++ editor fill the main workspace; the side panel holds
// the explanation + layout switch (full editor, or split with the 3D view).
/** Level-2 options for the active parent + the active panel's content. */
function ContextPanel({ width }) {
  const activePanel = useUiStore((s) => s.activePanel)
  const setActivePanel = useUiStore((s) => s.setActivePanel)
  const setPanelOpen = useUiStore((s) => s.setPanelOpen)
  const { parent, tab } = locatePanel(activePanel)
  const showTabs = parent.tabs.length > 1

  return (
    <section data-tour="panel" aria-label={`${parent.label} panel`}
      className="ui-context-panel shrink-0 min-h-0 flex flex-col overflow-hidden"
      style={{ width, background: 'rgb(var(--g-900))', borderLeft: '1px solid rgb(var(--g-700))' }}>
      <header className="shrink-0">
        <div className="flex items-center gap-2 h-11 pl-4 pr-2">
          <span className="text-[14px] font-semibold" style={{ color: 'rgb(var(--g-50))' }}>{parent.label}</span>
          <button onClick={() => setPanelOpen(false)} title="Close panel" aria-label="Close panel"
            className="ml-auto w-7 h-7 flex items-center justify-center ui-icon-btn">
            <Icon name="close" size={14} />
          </button>
        </div>
        {showTabs ? (
          <div role="tablist" aria-label={`${parent.label} sections`} className="ui-tabs">
            {parent.tabs.map((t) => {
              const active = tab?.id === t.id
              return (
                <button key={t.id} role="tab" aria-selected={active} data-tour={`tab-${t.panels[0]}`}
                  onClick={() => !active && setActivePanel(t.panels[0])}
                  className="ui-tab">
                  {t.label}
                </button>
              )
            })}
          </div>
        ) : <div style={{ borderBottom: '1px solid rgb(var(--g-700))' }} />}
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto">
        <PanelHint panelId={activePanel} />
        <Body panel={activePanel} />
      </div>
    </section>
  )
}

export default memo(ContextPanel)
export { NAV }
