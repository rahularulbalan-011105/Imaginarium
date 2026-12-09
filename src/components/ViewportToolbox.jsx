import { memo } from 'react'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { patchManager } from '../managers/PatchManager.js'
import { useToolsStore } from '../stores/toolsStore.js'
import { showAttachToast, hideAttachToast } from '../managers/attach.js'
import TrixIcon, { TRIX } from './ui/TrixIcon.jsx'
import ToolPopover from './ui/ToolPopover.jsx'
import { toggleHoleTool } from '../managers/holeTool.js'
import { clearModel } from '../managers/editActions.js'
import { askConfirm } from './ui/dialog.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// ViewportToolbox — the editing toolbar docked at the top-left of the 3D view
// (Tinkercad-style: one quiet row of icon buttons, grouped by hairlines, names
// in tooltips). It holds only the tools used constantly while modeling:
//
//   Select (Tinkercad handles) · Move · Rotate · Scale | Attach · Extrude · Slice · Hole | Workplane · Ruler · Note | Clear | Snap ▾
//   (the Snap menu holds move/turn snap steps, guides, center lines, grid, axes and tool names)
//
// PRESENTATION ONLY: every control calls the same store action it always did.
// ─────────────────────────────────────────────────────────────────────────────

const TRANSFORM_MODES = [
  { mode: 'handles',   label: 'Select', icon: 'pointer', key: 'Q', desc: 'drag a part to move it; white squares resize, the cone lifts, curved arrows turn' },
  { mode: 'translate', label: 'Move',   icon: 'move',   key: 'W', desc: 'drag the arrows to move the selected part' },
  { mode: 'rotate',    label: 'Rotate', icon: 'rotate', key: 'E', desc: 'drag the rings to turn the selected part' },
  { mode: 'scale',     label: 'Scale',  icon: 'scale',  key: 'R', desc: 'drag the handles to resize the selected part' },
]

const TRANSLATE_STEPS = [0, 0.5, 1, 2]
const ROTATE_STEPS    = [0, 15, 45, 90]
const cycle = (arr, cur) => arr[(arr.indexOf(cur) + 1) % arr.length] ?? arr[0]
// Trix-style tool tile, black & white: a black tile with a white glyph; the
// active tool / a switched-on setting flips to the Trix "selected" look
// (white tile, black glyph, black rim).
// `label` = the short name shown under the tile when "Show tool names" is on;
// `title` = the tooltip (hover AND keyboard focus), which names the shortcut.
function Tool({ icon, label, color, onClick, title, active, dataTour, badge, setting, labels, disabled }) {
  return (
    <button onClick={onClick} disabled={disabled} data-tip={title} aria-label={title} aria-pressed={!!active} data-tour={dataTour}
      data-labeled={labels ? 'true' : undefined} data-setting={setting ? '' : undefined} className="trix-tool">
      {/* Current tool = accent; settings (snap/grid…) = black when on, grey when off. */}
      <TrixIcon glyph={icon} color={color} size={labels ? 24 : 27}
        mono selected={!setting && !!active} muted={!!setting && !active} />
      {labels && <span className="trix-tool-label">{label}</span>}
      {badge != null && <span className="trix-badge">{badge}</span>}
    </button>
  )
}

// Workplane / Ruler / Note: each arms a one-click pick in the viewport
// (Viewport.handleClick). A second click on an armed tool disarms it; a set
// workplane or ruler shows a small reset badge.
function DesignTools({ labels }) {
  const pickMode = useToolsStore(s => s.pickMode)
  const workplane = useToolsStore(s => s.workplane)
  const ruler = useToolsStore(s => s.ruler)
  const setPickMode = useToolsStore(s => s.setPickMode)
  const setWorkplane = useToolsStore(s => s.setWorkplane)
  const setRuler = useToolsStore(s => s.setRuler)
  return (
    <>
      <Tool icon="layers" label="Workplane" labels={labels} color={TRIX.orange} active={pickMode === 'workplane' || !!workplane} dataTour="tool-workplane"
        onClick={() => (workplane && pickMode !== 'workplane' ? setWorkplane(null) : setPickMode('workplane'))}
        badge={workplane ? '×' : null}
        title={workplane ? 'Workplane is on a face: click to put it back on the floor'
          : pickMode === 'workplane' ? 'Click any face to put the workplane on it (Esc to cancel)'
          : 'Workplane: click, then click a face. New shapes are created on that face'} />
      <Tool icon="sliders" label="Ruler" labels={labels} color={TRIX.orange} active={pickMode === 'ruler' || !!ruler} dataTour="tool-ruler"
        onClick={() => (ruler && pickMode !== 'ruler' ? setRuler(null) : setPickMode('ruler'))}
        badge={ruler ? '×' : null}
        title={ruler ? 'Remove the ruler' : pickMode === 'ruler' ? 'Click where the ruler should start'
          : 'Ruler: place it, then select an object to read and type exact positions and sizes'} />
      <Tool icon="edit" label="Note" labels={labels} color={TRIX.orange} active={pickMode === 'note'} dataTour="tool-note"
        onClick={() => setPickMode('note')}
        title={pickMode === 'note' ? 'Click where the note should be pinned' : 'Note: pin a text note to a spot in the design'} />
    </>
  )
}

const Sep = () => <span className="trix-tool-sep" aria-hidden="true" />

// Snap menu rows: a step picker and an on/off switch.
function MenuSeg({ label, value, steps, fmt, onChange }) {
  return (
    <div>
      <div className="tool-popover-label">{label}</div>
      <div className="ui-seg" role="radiogroup" aria-label={label}>
        {steps.map((v) => (
          <button key={v} role="radio" aria-checked={value === v} aria-selected={value === v} onClick={() => onChange(v)}>{fmt(v)}</button>
        ))}
      </div>
    </div>
  )
}
function MenuToggle({ label, keys, on, onClick }) {
  return (
    <button className="tool-popover-row" role="switch" aria-checked={!!on} onClick={onClick}>
      <span className="flex-1 text-left">{label}</span>
      {keys && <kbd>{keys}</kbd>}
      <span className="tool-switch" data-on={on ? 'true' : undefined} aria-hidden="true" />
    </button>
  )
}

function ViewportToolbox() {
  const gridVisible       = useSceneStore((s) => s.gridVisible)
  const axesVisible       = useSceneStore((s) => s.axesVisible)
  const toggleGrid        = useSceneStore((s) => s.toggleGrid)
  const toggleAxes        = useSceneStore((s) => s.toggleAxes)
  const transformMode     = useUiStore((s) => s.transformMode)
  const setTransformMode  = useUiStore((s) => s.setTransformMode)
  const surfaceToolActive = useUiStore((s) => s.surfaceToolActive)
  const setSurfaceTool    = useUiStore((s) => s.setSurfaceTool)
  const extrudeToolActive = useUiStore((s) => s.extrudeToolActive)
  const setExtrudeTool    = useUiStore((s) => s.setExtrudeTool)
  const sliceToolActive   = useUiStore((s) => s.sliceToolActive)
  const setSliceTool      = useUiStore((s) => s.setSliceTool)
  const snapTranslate     = useUiStore((s) => s.snapTranslate)
  const setSnapTranslate  = useUiStore((s) => s.setSnapTranslate)
  const snapRotateDeg     = useUiStore((s) => s.snapRotateDeg)
  const setSnapRotateDeg  = useUiStore((s) => s.setSnapRotateDeg)
  const smartGuides       = useUiStore((s) => s.smartGuides)
  const showFront         = useUiStore((s) => s.showFront)
  const setShowFront      = useUiStore((s) => s.setShowFront)
  const setSmartGuides    = useUiStore((s) => s.setSmartGuides)
  const holeToolActive    = useUiStore((s) => s.holeToolActive)
  const centerLines       = useUiStore((s) => s.centerLines)
  const setCenterLines    = useUiStore((s) => s.setCenterLines)
  const patchCount        = Object.keys(useSurfaceStore((s) => s.patches)).length
  const labels            = useUiStore((s) => s.toolLabels)
  const setLabels         = useUiStore((s) => s.setToolLabels)
  const simActive         = useUiStore((s) => s.simActive)
  const partCount         = useSceneStore((s) => s.objects.length)

  const handleClear = async () => {
    const sure = await askConfirm({
      title: 'Clear the whole model?',
      message: `This removes all ${partCount === 1 ? '1 part' : `${partCount} parts`}, including hidden and locked ones, with their wiring. Your code stays. Undo brings the model back.`,
      ok: 'Clear model', danger: true,
    })
    if (sure) { patchManager.clearExtrudeHover(); clearModel() }
  }

  const handleSurfaceTool = () => {
    if (!surfaceToolActive) { setExtrudeTool(false); setSliceTool(false); patchManager.clearExtrudeHover() }
    setSurfaceTool(!surfaceToolActive)
  }
  const handleExtrudeTool = () => {
    if (!extrudeToolActive) { setSurfaceTool(false); setSliceTool(false) }
    else patchManager.clearExtrudeHover()
    setExtrudeTool(!extrudeToolActive)
  }
  const handleSliceTool = () => {
    if (!sliceToolActive) {
      setSurfaceTool(false); setExtrudeTool(false); patchManager.clearExtrudeHover()
      // Slicing needs a shape to cut: say so instead of opening the tool.
      if (!useSceneStore.getState().selectedId) { showAttachToast('Select the object to slice first.'); return }
      hideAttachToast()
    }
    setSliceTool(!sliceToolActive)
  }

  return (
    <div
      data-tour="toolbar"
      role="toolbar"
      aria-label="Edit tools"
      className="trix-tray absolute z-[25] top-3 left-3 pointer-events-auto"
    >
      {TRANSFORM_MODES.map(({ mode, label, icon, key, desc }) => (
        <Tool key={mode} dataTour={`mode-${mode}`} icon={icon} label={label} labels={labels} color={TRIX.purple} active={transformMode === mode}
          onClick={() => setTransformMode(mode)} title={`${label} (${key}): ${desc}`} />
      ))}
      <Sep />
      <Tool icon="surface" label="Attach" labels={labels} color={TRIX.pink} active={surfaceToolActive} onClick={handleSurfaceTool} dataTour="tool-surface"
        badge={patchCount > 0 ? patchCount : null}
        title={surfaceToolActive ? 'Stop attaching' : 'Attach: click a face on each part to stick them together'} />
      <Tool icon="extrude" label="Extrude" labels={labels} color={TRIX.pink} active={extrudeToolActive} onClick={handleExtrudeTool}
        title={extrudeToolActive ? 'Stop extruding' : 'Extrude: click a face and pull it out'} />
      <Tool icon="slice" label="Slice" labels={labels} color={TRIX.pink} active={sliceToolActive} onClick={handleSliceTool}
        title={sliceToolActive ? 'Stop slicing' : 'Slice: draw a line across a shape to cut it in two'} />
      <Tool icon="hole" label="Hole" labels={labels} color={TRIX.pink} active={holeToolActive} dataTour="tool-hole"
        onClick={() => { patchManager.clearExtrudeHover(); toggleHoleTool() }}
        title={holeToolActive ? 'Close the hole tool' : 'Hole: select a model, then click on it to cut holes'} />
      <Sep />
      <DesignTools labels={labels} />
      <Sep />
      <Tool icon="trash" label="Clear" labels={labels} color={TRIX.red} dataTour="tool-clear" onClick={handleClear}
        disabled={!partCount || simActive} title="Clear: remove the whole model at once" />
      <Sep />
      <ToolPopover id="snap-menu" width={252} button={(open, toggle) => (
        <Tool icon="magnet" label="Snap" labels={labels} active={open}
          badge={snapTranslate > 0 ? snapTranslate : null} onClick={toggle}
          title="Snap, guides, center lines, grid and axes" />
      )}>
        <div className="flex flex-col gap-3">
          <MenuSeg label="Move snap" value={snapTranslate} steps={TRANSLATE_STEPS} fmt={(v) => (v ? `${v}` : 'Off')} onChange={setSnapTranslate} />
          <MenuSeg label="Turn snap" value={snapRotateDeg} steps={ROTATE_STEPS} fmt={(v) => (v ? `${v}°` : 'Off')} onChange={setSnapRotateDeg} />
          <div className="flex flex-col">
            <MenuToggle label="Alignment guides" on={smartGuides} onClick={() => setSmartGuides(!smartGuides)} />
            <MenuToggle label="Center lines" on={centerLines} onClick={() => setCenterLines(!centerLines)} />
            <MenuToggle label="Grid" keys="G" on={gridVisible} onClick={toggleGrid} />
            <MenuToggle label="Axes" keys="A" on={axesVisible} onClick={toggleAxes} />
            <MenuToggle label="Robot front arrow" on={showFront} onClick={() => setShowFront(!showFront)} />
            <MenuToggle label="Tool names" on={labels} onClick={() => setLabels(!labels)} />
          </div>
        </div>
      </ToolPopover>
    </div>
  )
}

// Memoized: rendered with no props inside Viewport, which re-renders on every
// object change (mesh sync). Without this, each drag frame re-rendered it.
export default memo(ViewportToolbox)
