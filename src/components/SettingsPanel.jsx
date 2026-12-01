import { useState } from 'react'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { getTheme, toggleTheme } from '../theme/theme.js'
import Icon from './ui/Icon.jsx'
import TrixIcon from './ui/TrixIcon.jsx'
import { sceneManager } from '../managers/SceneManager.js'

// ─────────────────────────────────────────────────────────────────────────────
// SettingsPanel — a consolidated home for workspace settings that were spread
// across the header (theme) and the toolbar (grid / axes / snap / print bed).
// PRESENTATION ONLY: every control calls the SAME existing store action the old
// UI used, so behavior is identical — this only groups them in one place.
// ─────────────────────────────────────────────────────────────────────────────

const TRANSLATE_STEPS = [0, 0.5, 1, 2]
const ROTATE_STEPS    = [0, 15, 45, 90]
const BED_SIZES       = [180, 220, 256, 300]
const cycle = (arr, cur) => arr[(arr.indexOf(cur) + 1) % arr.length] ?? arr[0]

function SectionTitle({ children }) {
  return (
    <div className="text-[10px] font-semibold uppercase tracking-wider mb-1.5" style={{ color: 'rgb(var(--g-500))' }}>
      {children}
    </div>
  )
}

// A labeled row with a right-aligned toggle/cycle value — in the editor's
// black-and-white Trix style: a black tile when on, grey when off, and the
// hint shown as visible text (a hover-only title was never seen by most users).
function Row({ icon, label, hint, active, valueLabel, onClick }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={!!active}
      className="settings-row w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors"
      style={{ color: 'rgb(var(--g-200))' }}
    >
      <TrixIcon glyph={icon} size={26} mono muted={!active} flat />
      <span className="flex-1 min-w-0">
        <span className="block text-[12.5px] font-semibold leading-tight">{label}</span>
        {hint && <span className="block text-[11px] leading-snug mt-0.5" style={{ color: 'rgb(var(--g-400))' }}>{hint}</span>}
      </span>
      <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full shrink-0"
        style={active
          ? { background: 'var(--trix-ink)', color: '#fff' }
          : { background: 'transparent', color: 'rgb(var(--g-400))', boxShadow: 'inset 0 0 0 1.5px rgb(var(--g-600))' }}>
        {valueLabel}
      </span>
    </button>
  )
}

export default function SettingsPanel() {
  const gridVisible = useSceneStore((s) => s.gridVisible)
  const axesVisible = useSceneStore((s) => s.axesVisible)
  const toggleGrid  = useSceneStore((s) => s.toggleGrid)
  const toggleAxes  = useSceneStore((s) => s.toggleAxes)

  const snapTranslate     = useUiStore((s) => s.snapTranslate)
  const setSnapTranslate  = useUiStore((s) => s.setSnapTranslate)
  const snapRotateDeg     = useUiStore((s) => s.snapRotateDeg)
  const setSnapRotateDeg  = useUiStore((s) => s.setSnapRotateDeg)
  const printBedVisible   = useUiStore((s) => s.printBedVisible)
  const setPrintBedVisible= useUiStore((s) => s.setPrintBedVisible)
  const printBedSizeMm    = useUiStore((s) => s.printBedSizeMm)
  const setPrintBedSizeMm = useUiStore((s) => s.setPrintBedSizeMm)
  const smartGuides       = useUiStore((s) => s.smartGuides)
  const toolLabels        = useUiStore((s) => s.toolLabels)
  const centerLines       = useUiStore((s) => s.centerLines)
  const setCenterLines    = useUiStore((s) => s.setCenterLines)
  const autoStick         = useUiStore((s) => s.autoStick)
  const setAutoStick      = useUiStore((s) => s.setAutoStick)
  const setToolLabels     = useUiStore((s) => s.setToolLabels)
  const setSmartGuides    = useUiStore((s) => s.setSmartGuides)
  const snapObject        = useUiStore((s) => s.snapObject)
  const setSnapObject     = useUiStore((s) => s.setSnapObject)
  const snapSurface       = useUiStore((s) => s.snapSurface)
  const setSnapSurface    = useUiStore((s) => s.setSnapSurface)

  const [theme, setTheme] = useState(getTheme)
  const handleToggleTheme = () => setTheme(toggleTheme())

  return (
    <div className="p-3 flex flex-col gap-4">
      {/* ── Appearance ─────────────────────────────────────────────────────── */}
      <div>
        <SectionTitle>Appearance</SectionTitle>
        <Row
          icon={theme === 'dark' ? 'moon' : 'sun'}
          label="Theme"
          hint={theme === 'dark' ? 'Switch to Light mode' : 'Switch to Dark mode'}
          active
          valueLabel={theme === 'dark' ? 'Dark' : 'Light'}
          onClick={handleToggleTheme}
        />
      </div>

      {/* ── Viewport ───────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        <SectionTitle>Viewport</SectionTitle>
        <Row icon="grid" label="Grid" hint="Toggle Grid [G]" active={gridVisible} valueLabel={gridVisible ? 'On' : 'Off'} onClick={toggleGrid} />
        <Row icon="axes" label="Axes" hint="Toggle Axes [A]" active={axesVisible} valueLabel={axesVisible ? 'On' : 'Off'} onClick={toggleAxes} />
      </div>

      {/* ── Snapping ───────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        <SectionTitle>Snapping</SectionTitle>
        <Row icon="magnet" label="Move snap" hint="Cycle: Off / 0.5 / 1 / 2 units" active={snapTranslate > 0}
          valueLabel={snapTranslate > 0 ? `${snapTranslate}u` : 'Off'} onClick={() => setSnapTranslate(cycle(TRANSLATE_STEPS, snapTranslate))} />
        <Row icon="rotate" label="Rotate snap" hint="Cycle: Off / 15° / 45° / 90°" active={snapRotateDeg > 0}
          valueLabel={snapRotateDeg > 0 ? `${snapRotateDeg}°` : 'Off'} onClick={() => setSnapRotateDeg(cycle(ROTATE_STEPS, snapRotateDeg))} />
      </div>

      {/* ── Building ────────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        <SectionTitle>Building</SectionTitle>
        <Row icon="link" label="Stick parts when dropped" hint="Parts stick to what you drop them on and wheels snap onto motor shafts. When off, use Stick or Mount."
          active={autoStick} valueLabel={autoStick ? 'On' : 'Off'} onClick={() => setAutoStick(!autoStick)} />
      </div>

      {/* ── Toolbar ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        <SectionTitle>Toolbar</SectionTitle>
        <Row icon="text" label="Show tool names" hint="Small names under the toolbar buttons (turn off for a compact toolbar)"
          active={toolLabels} valueLabel={toolLabels ? 'On' : 'Off'} onClick={() => setToolLabels(!toolLabels)} />
      </div>

      {/* ── Smart Alignment (guides + magnetic object/surface snapping) ─────── */}
      <div className="flex flex-col gap-1.5">
        <SectionTitle>Smart Alignment</SectionTitle>
        <Row icon="guides" label="Smart guides" hint="Show alignment guide lines + magnetic snapping while dragging"
          active={smartGuides} valueLabel={smartGuides ? 'On' : 'Off'} onClick={() => setSmartGuides(!smartGuides)} />
        <Row icon="axes" label="Center lines" hint="Show the center axes of the selected part (solid) and of the parts you line it up with (dashed)"
          active={centerLines} valueLabel={centerLines ? 'On' : 'Off'} onClick={() => setCenterLines(!centerLines)} />
        <Row icon="layers" label="Object snap" hint="Snap to other objects' centers and edges"
          active={snapObject} valueLabel={snapObject ? 'On' : 'Off'} onClick={() => setSnapObject(!snapObject)} />
        <Row icon="surface" label="Surface snap" hint="Snap one object's face onto another (stacking)"
          active={snapSurface} valueLabel={snapSurface ? 'On' : 'Off'} onClick={() => setSnapSurface(!snapSurface)} />
      </div>

      <PerformanceSection />

      {/* ── 3D Printing ────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        <SectionTitle>3D Printing</SectionTitle>
        <Row icon="printer" label="Build plate" hint="Toggle the 3D-printer build plate" active={printBedVisible}
          valueLabel={printBedVisible ? 'On' : 'Off'} onClick={() => setPrintBedVisible(!printBedVisible)} />
        <Row icon="grid" label="Plate size" hint="Cycle: 180 / 220 / 256 / 300 mm" active={false}
          valueLabel={`${printBedSizeMm}mm`} onClick={() => setPrintBedSizeMm(cycle(BED_SIZES, printBedSizeMm))} />
      </div>
    </div>
  )
}

// ── Performance ──────────────────────────────────────────────────────────────
// Default Auto (detected device profile + adaptive resolution). Everything here
// only trades rendering/telemetry cost — never CAD precision or robot control.
const PROFILE_CYCLE = ['auto', 'low', 'medium', 'high']
const TRI = [null, true, false]                         // auto → on → off
const triLabel = (v) => (v == null ? 'Auto' : v ? 'On' : 'Off')
const SCALE_CYCLE = [null, 0.5, 0.75, 1, 1.25, 1.5, 2]
const TEL_CYCLE = [null, 5, 10, 20]
const cap = (s) => s[0].toUpperCase() + s.slice(1)

function PerformanceSection() {
  const perf = useUiStore((s) => s.perf)
  const setPerf = useUiStore((s) => s.setPerf)
  const [open, setOpen] = useState(false)
  const o = perf.overrides
  const detected = sceneManager.detectedProfile
  const setO = (k, v) => setPerf({ overrides: { [k]: v } })
  return (
    <div className="flex flex-col gap-1.5">
      <SectionTitle>Performance</SectionTitle>
      <Row icon="gauge" label="Profile" active={perf.profile !== 'auto'}
        hint={`Auto picks from this device (detected: ${detected ?? '…'}) and adapts render resolution to keep ~60 FPS`}
        valueLabel={perf.profile === 'auto' ? `Auto (${detected ?? '…'})` : cap(perf.profile)}
        onClick={() => setPerf({ profile: cycle(PROFILE_CYCLE, perf.profile) })} />
      <Row icon="chart" label="Performance overlay" hint="FPS, draw calls, memory, physics cost [F9]" active={perf.overlay}
        valueLabel={perf.overlay ? 'On' : 'Off'} onClick={() => setPerf({ overlay: !perf.overlay })} />
      <button className="text-[10px] text-left px-1 py-0.5" style={{ color: 'rgb(var(--g-500))' }} onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} Advanced
      </button>
      {open && (
        <div className="flex flex-col gap-1.5">
          <Row icon="scale" label="Render scale" hint="Fixed resolution multiplier (Auto = adaptive)" active={o.renderScale != null}
            valueLabel={o.renderScale == null ? 'Auto' : `${o.renderScale}×`} onClick={() => setO('renderScale', cycle(SCALE_CYCLE, o.renderScale ?? null))} />
          <Row icon="sun" label="Shadows" hint="Real-time shadows" active={o.shadows != null}
            valueLabel={triLabel(o.shadows)} onClick={() => setO('shadows', cycle(TRI, o.shadows ?? null))} />
          <Row icon="sparkles" label="Antialiasing" hint="Smooth edges — takes effect after reloading the page" active={o.antialias != null}
            valueLabel={triLabel(o.antialias) + (sceneManager.antialiasPendingReload ? ' · reload' : '')} onClick={() => setO('antialias', cycle(TRI, o.antialias ?? null))} />
          <Row icon="cpu" label="Physics quality" hint="Standard 240 Hz is used on every device. Preview 120 Hz halves the physics CPU cost on slow computers — stable, but a lighter, less precise simulation" active={o.physicsQuality === 'low'}
            valueLabel={o.physicsQuality === 'low' ? 'Preview · 120 Hz' : 'Standard · 240 Hz'} onClick={() => setO('physicsQuality', o.physicsQuality === 'low' ? null : 'low')} />
          <Row icon="chart" label="Telemetry rate" hint="How often the Physics panel refreshes live values" active={o.telemetryHz != null}
            valueLabel={o.telemetryHz == null ? 'Auto' : `${o.telemetryHz} Hz`} onClick={() => setO('telemetryHz', cycle(TEL_CYCLE, o.telemetryHz ?? null))} />
        </div>
      )}
    </div>
  )
}
