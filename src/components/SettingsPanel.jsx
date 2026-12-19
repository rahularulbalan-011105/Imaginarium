import { useState } from 'react'
import { useUiStore } from '../stores/uiStore.js'
import { getTheme, toggleTheme } from '../theme/theme.js'
import TrixIcon from './ui/TrixIcon.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// SettingsPanel — only the options a user really needs to change. Everything else
// (grid, axes, center lines, object/surface snap, tool names, performance, plate
// size) runs on the defaults set in uiStore / sceneStore.
// PRESENTATION ONLY: every control calls the existing store action.
// ─────────────────────────────────────────────────────────────────────────────

const TRANSLATE_STEPS = [0, 0.5, 1, 2]
const ROTATE_STEPS    = [0, 15, 45, 90]
const cycle = (arr, cur) => arr[(arr.indexOf(cur) + 1) % arr.length] ?? arr[0]

// A labeled row with a right-aligned toggle/cycle value — in the editor's
// black-and-white Trix style: a black tile when on, grey when off, and the
// hint shown as visible text (a hover-only title was never seen by most users).
function Row({ icon, label, hint, active, valueLabel, onClick }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={!!active}
      className="settings-row w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left transition-colors"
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
  const snapTranslate      = useUiStore((s) => s.snapTranslate)
  const setSnapTranslate   = useUiStore((s) => s.setSnapTranslate)
  const snapRotateDeg      = useUiStore((s) => s.snapRotateDeg)
  const setSnapRotateDeg   = useUiStore((s) => s.setSnapRotateDeg)
  const smartGuides        = useUiStore((s) => s.smartGuides)
  const setSmartGuides     = useUiStore((s) => s.setSmartGuides)
  const printBedVisible    = useUiStore((s) => s.printBedVisible)
  const setPrintBedVisible = useUiStore((s) => s.setPrintBedVisible)

  const [theme, setTheme] = useState(getTheme)

  return (
    <div className="p-2 flex flex-col gap-0.5">
      <Row icon={theme === 'dark' ? 'moon' : 'sun'} label="Theme" hint="Light or dark colours" active
        valueLabel={theme === 'dark' ? 'Dark' : 'Light'} onClick={() => setTheme(toggleTheme())} />
      <Row icon="magnet" label="Move snap" hint="Move parts in fixed steps" active={snapTranslate > 0}
        valueLabel={snapTranslate > 0 ? `${snapTranslate}u` : 'Off'} onClick={() => setSnapTranslate(cycle(TRANSLATE_STEPS, snapTranslate))} />
      <Row icon="rotate" label="Rotate snap" hint="Turn parts in fixed angles" active={snapRotateDeg > 0}
        valueLabel={snapRotateDeg > 0 ? `${snapRotateDeg}°` : 'Off'} onClick={() => setSnapRotateDeg(cycle(ROTATE_STEPS, snapRotateDeg))} />
      <Row icon="guides" label="Smart guides" hint="Line parts up while dragging" active={smartGuides}
        valueLabel={smartGuides ? 'On' : 'Off'} onClick={() => setSmartGuides(!smartGuides)} />
      <Row icon="printer" label="Build plate" hint="Show the 3D printer's plate" active={printBedVisible}
        valueLabel={printBedVisible ? 'On' : 'Off'} onClick={() => setPrintBedVisible(!printBedVisible)} />
    </div>
  )
}
