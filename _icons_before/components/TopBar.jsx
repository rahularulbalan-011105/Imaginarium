import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { patchManager } from '../managers/PatchManager.js'
import * as edit from '../managers/editActions.js'
import { recordSnapshot } from '../managers/history/editorDispatch.js'
import {
  showAttachToast, hideAttachToast, stickSelection, mountPair, mountSelection, unstick,
  attachmentOf, putOnShaft, isShaftMotor, isHorn, partOn, partsFor, addPartToShaft,
  startShaftPick, confirmShaftPick, cancelShaftPick,
} from '../managers/attach.js'
import { flipOnShaft } from '../managers/shaftAdjust.js'
import { startCut, cutNow, cancelCut } from '../managers/cutMerge.js'
import { isShapeType, COLOURED_PARTS, PART_SETTINGS } from './selectionKinds.js'
import { noResize } from '../managers/HandlesManager.js'
import ToolPopover from './ui/ToolPopover.jsx'
import TrixIcon from './ui/TrixIcon.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// TopBar — the one tool bar, centred in the top navigation (Canva-like): it shows
// only what applies to what is selected. Moving, resizing, turning (and sliding /
// spinning on a shaft) are done with the handles on the object itself.
// ─────────────────────────────────────────────────────────────────────────────

const SWATCHES = ['#8726F6', '#FF2191', '#FF2C11', '#FF7104', '#FFC21A', '#1ECE21', '#0E9AAA', '#19BCCF', '#2FADE7', '#2926DC', '#f4f4f5', '#27272a']
const TRANSLATE_STEPS = [0, 0.5, 1, 2]
const ROTATE_STEPS = [0, 15, 45, 90]
const ALIGN_ROWS = [
  ['x', 'Left to right', ['Left', 'Centre', 'Right']],
  ['z', 'Back to front', ['Back', 'Centre', 'Front']],
  ['y', 'Up and down', ['Bottom', 'Middle', 'Top']],
]

function Btn({ glyph, swatch, label, title, onClick, active, primary, badge, dataTour }) {
  return (
    <button onClick={onClick} data-tour={dataTour} aria-label={label} title={title ?? label}
      aria-pressed={active ? true : undefined} className="topbar-btn" data-primary={primary ? '' : undefined}>
      {glyph && <TrixIcon glyph={glyph} size={21} mono selected={!!active} />}
      {swatch !== undefined && <span className="topbar-swatch" style={{ background: swatch }} />}
      <span className="topbar-label">{label}</span>
      {badge != null && <span className="trix-badge">{badge}</span>}
    </button>
  )
}
const Sep = () => <span className="topbar-sep" aria-hidden="true" />

function ColourMenu({ parts }) {
  const updateObject = useSceneStore((s) => s.updateObject)
  const first = parts[0].color ?? '#888888'
  const setAll = (color) => { for (const o of parts) updateObject(o.id, { color }) }
  return (
    <ToolPopover id="colour-menu" width={228} button={(open, toggle) => (
      <Btn swatch={first} label="Color" active={open} onClick={toggle} />
    )}>
      <div className="grid grid-cols-6 gap-1.5">
        {SWATCHES.map((c) => (
          <button key={c} data-close title={c} aria-label={`Color ${c}`} onClick={() => { setAll(c); recordSnapshot('Colour') }}
            className="h-7 rounded-md" style={{ background: c, boxShadow: 'inset 0 0 0 1px rgb(0 0 0 / 0.12)' }} />
        ))}
      </div>
      <label className="mt-2 flex items-center gap-2 text-[11px] cursor-pointer">
        <input type="color" value={first} onChange={(e) => setAll(e.target.value)} onBlur={() => recordSnapshot('Colour')}
          className="w-6 h-6 rounded border-0 p-0 bg-transparent cursor-pointer" />
        Pick any color
      </label>
    </ToolPopover>
  )
}

const MODES = [
  ['translate', 'Move', 'move', 'Drag the arrows, or drag the part itself (W)'],
  ['rotate', 'Spin', 'rotate', 'Drag a ring: red, green or blue spins it a different way (E)'],
  ['handles', 'Resize', 'scale', 'Drag a white square to make it bigger or smaller (R)'],
]
function ModeSwitch({ part }) {
  const mode = useUiStore((s) => s.transformMode)
  const setMode = useUiStore((s) => s.setTransformMode)
  const fixed = noResize(part)
  // None looks picked while Attach / Slice is working; picking one ends that tool.
  const busy = useUiStore((s) => s.surfaceToolActive || s.sliceToolActive)
  const choose = (m) => {
    const ui = useUiStore.getState()
    ui.setSurfaceTool(false); ui.setSliceTool(false)
    setMode(m)
  }
  const current = busy ? null : mode === 'rotate' ? 'rotate' : mode === 'translate' || fixed ? 'translate' : 'handles'
  return MODES.filter(([m]) => !(fixed && m === 'handles')).map(([m, label, glyph, title]) => (
    <Btn key={m} glyph={glyph} label={label} title={title} dataTour={`mode-${m}`} active={current === m} onClick={() => choose(m)} />
  ))
}

/** A selected motor / servo: attach a wheel or an arm to it, or reach the one it has. */
function MotorButton({ motor }) {
  const word = isHorn(motor) ? 'part' : 'wheel'
  const on = partOn(motor.id)
  if (on) {
    return (
      <>
        <Btn glyph="cpu" label={`Edit ${on.name}`} title="Select the part on this shaft" onClick={() => useSceneStore.getState().selectObject(on.id)} />
        <Btn glyph="ungroup" label="Take off" onClick={() => unstick([on.id])} />
      </>
    )
  }
  if (isHorn(motor)) {
    return <Btn glyph="cpu" label="Attach part" title="Pick the spot on a part that goes on this shaft" primary onClick={() => startShaftPick(motor.id)} />
  }
  return (
    <ToolPopover id="motor-menu" width={220} button={(open, toggle) => (
      <Btn glyph="cpu" label={`Attach ${word}`} primary active={open} onClick={toggle} />
    )}>
      <div className="flex flex-col">
        <button data-close className="tool-popover-row" onClick={() => addPartToShaft(motor)}>+ New {word}</button>
        {partsFor(motor).map((p) => <button key={p.id} data-close className="tool-popover-row" onClick={() => putOnShaft(p.id, motor.id)}>{p.name}</button>)}
      </div>
    </ToolPopover>
  )
}

// Small pictures so the two kinds of cutting can't be mistaken for each other.
const ART = {
  // two shapes: one takes a bite out of the other
  cutShapes: <><path d="M3 8h17v5a6 6 0 0 0 0 12v1H3z" fill="currentColor" fillOpacity=".18" /><circle cx="22" cy="19" r="7" strokeDasharray="3 3" /></>,
  // one shape, split by a line
  slice: <><rect x="5" y="9" width="22" height="18" rx="2" fill="currentColor" fillOpacity=".18" /><path d="M20 3L12 31" strokeDasharray="3 3" /></>,
}
function Item({ glyph, art, label, hint, onClick }) {
  return (
    <button data-close className="topbar-item" onClick={onClick}>
      {art
        ? <svg width="30" height="30" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">{ART[art]}</svg>
        : <TrixIcon glyph={glyph} size={22} mono />}
      <span className="flex flex-col text-left">
        <span className="topbar-item-label">{label}</span>
        {hint && <span className="topbar-item-hint">{hint}</span>}
      </span>
    </button>
  )
}

function MenuSeg({ label, value, steps, fmt, onChange }) {
  return (
    <div>
      <div className="tool-popover-label">{label}</div>
      <div className="ui-seg" role="radiogroup" aria-label={label}>
        {steps.map((v) => <button key={v} role="radio" aria-checked={value === v} aria-selected={value === v} onClick={() => onChange(v)}>{fmt(v)}</button>)}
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

function SnapMenu() {
  const ui = useUiStore(useShallow((s) => ({
    snapTranslate: s.snapTranslate, setSnapTranslate: s.setSnapTranslate, snapRotateDeg: s.snapRotateDeg, setSnapRotateDeg: s.setSnapRotateDeg,
    smartGuides: s.smartGuides, setSmartGuides: s.setSmartGuides, centerLines: s.centerLines, setCenterLines: s.setCenterLines,
  })))
  const gridVisible = useSceneStore((s) => s.gridVisible)
  const axesVisible = useSceneStore((s) => s.axesVisible)
  const toggleGrid = useSceneStore((s) => s.toggleGrid)
  const toggleAxes = useSceneStore((s) => s.toggleAxes)
  return (
    <ToolPopover id="snap-menu" width={252} button={(open, toggle) => (
      <Btn glyph="magnet" label="Snap" title="Snap, guides, center lines, grid and axes" active={open} onClick={toggle} />
    )}>
      <div className="flex flex-col gap-3">
        <MenuSeg label="Move snap" value={ui.snapTranslate} steps={TRANSLATE_STEPS} fmt={(v) => (v ? `${v}` : 'Off')} onChange={ui.setSnapTranslate} />
        <MenuSeg label="Turn snap" value={ui.snapRotateDeg} steps={ROTATE_STEPS} fmt={(v) => (v ? `${v}°` : 'Off')} onChange={ui.setSnapRotateDeg} />
        <div className="flex flex-col">
          <MenuToggle label="Alignment guides" on={ui.smartGuides} onClick={() => ui.setSmartGuides(!ui.smartGuides)} />
          <MenuToggle label="Center lines" on={ui.centerLines} onClick={() => ui.setCenterLines(!ui.centerLines)} />
          <MenuToggle label="Grid" keys="G" on={gridVisible} onClick={toggleGrid} />
          <MenuToggle label="Axes" keys="A" on={axesVisible} onClick={toggleAxes} />
        </div>
      </div>
    </ToolPopover>
  )
}

function TopBar() {
  const objs = useSceneStore(useShallow((s) => selectedIdsOf(s).map((id) => s.objects.find((o) => o.id === id)).filter(Boolean)))
  const anyHidden = useSceneStore((s) => s.objects.some((o) => o.visible === false))
  const clip = edit.useClipboard((s) => s.count)
  const simActive = useUiStore((s) => s.simActive)
  const shaftPick = useUiStore((s) => s.shaftPick)
  const surfaceOn = useUiStore((s) => s.surfaceToolActive)
  const sliceOn = useUiStore((s) => s.sliceToolActive)
  const cardOpen = useUiStore((s) => s.cardOpen || s.inspectorMore)
  const patchCount = Object.keys(useSurfaceStore((s) => s.patches)).length
  // Re-render when attachments / bonds / the part list change.
  useRigidStore((s) => s.bonds)
  useElectronicsStore((s) => s.attachments)
  useSceneStore((s) => s.objects)
  if (simActive) return null
  if (shaftPick) {
    const motor = useSceneStore.getState().objects.find((o) => o.id === shaftPick.motorId)
    const word = motor?.type === 'stepper' ? 'stepper' : 'servo'
    return (
      <div className="topbar-row">
        <div data-tour="toolbar" role="toolbar" aria-label="Edit tools" className="topbar">
          {!shaftPick.hit && <span className="pick-banner" role="status">👆 Now click a spot on a glowing part</span>}
          {shaftPick.hit && <span className="pick-banner" role="status">Good! Now press “Attach to {word}”</span>}
          {shaftPick.hit && <Btn label={`Attach to ${word}`} primary onClick={confirmShaftPick} />}
          <Btn label="Cancel" onClick={cancelShaftPick} />
        </div>
      </div>
    )
  }

  const n = objs.length
  const one = n === 1 ? objs[0] : null
  const onShaft = one && attachmentOf(one.id)?.kind === 'shaft'
  const stuck = one && attachmentOf(one.id)?.kind === 'bond'
  const cutting = !!one?.isHole
  const paintable = objs.filter((o) => (isShapeType(o.type) && !o.isHole) || COLOURED_PARTS.has(o.type))
  const hasCard = n > 1 ? paintable.length > 0 : one && (isShapeType(one.type) || COLOURED_PARTS.has(one.type) || PART_SETTINGS.has(one.type))
  const mount = mountPair(objs)
  // Only what makes sense for the thing that is selected.
  const isShape = !!one && isShapeType(one.type)
  const fixable = !!one && !isShape && one.type !== 'wheel' && !isShaftMotor(one)   // boards, sensors, casters

  const toggleSlice = () => {
    const ui = useUiStore.getState()
    if (!sliceOn) {
      ui.setSurfaceTool(false); ui.setExtrudeTool(false); patchManager.clearExtrudeHover()
      if (!one) { showAttachToast('Click the object to slice first.'); return }
      hideAttachToast()
    }
    ui.setSliceTool(!sliceOn)
  }
  const toggleAttach = () => {
    const ui = useUiStore.getState()
    if (!surfaceOn) { ui.setExtrudeTool(false); ui.setSliceTool(false); patchManager.clearExtrudeHover() }
    ui.setSurfaceTool(!surfaceOn)
  }
  const toggleCard = () => {
    const ui = useUiStore.getState()
    if (cardOpen) ui.setInspectorMore(false)
    ui.setCardOpen(!cardOpen)
  }

  // A CAD shape has the most actions, so its bar folds them into two menus.
  const compact = isShape && !onShaft && !cutting
  const grouped = Array.isArray(one?.groupMembers) && one.groupMembers.length > 0

  let selection = null
  if (cutting) {
    selection = [
      <Btn key="cutnow" glyph="slice" label="Cut now" title="Cut this shape out of the one it overlaps" primary onClick={() => cutNow(one.id)} />,
      <Btn key="cancel" label="Cancel" title="Turn it back into a solid shape" onClick={() => cancelCut(one.id)} />,
      <Btn key="del" glyph="trash" label="Delete" onClick={edit.deleteSelection} />,
    ]
  } else if (compact) {
    selection = [
      paintable.length > 0 && <ColourMenu key="colour" parts={paintable} />,
      <ToolPopover key="tools" id="tools-menu" width={250} button={(open, toggle) => (
        <Btn glyph="slice" label="Tools ▾" dataTour="tool-menu" active={open || sliceOn || surfaceOn} onClick={toggle} />
      )}>
        <div className="flex flex-col">
          <Item art="cutShapes" label="Cut shapes" hint="2 shapes: this one cuts the other" onClick={() => startCut(one.id)} />
          <Item art="slice" label="Slice" hint={sliceOn ? 'Click to stop slicing' : '1 shape: draw a line to split it'} onClick={toggleSlice} />
          <Item glyph="surface" label="Attach" hint={surfaceOn ? 'Click to stop attaching' : 'Stick two faces together'} onClick={toggleAttach} />
          {stuck && <Item glyph="ungroup" label="Unstick" hint="Let go of the other part" onClick={() => unstick([one.id])} />}
          {grouped && <Item glyph="ungroup" label="Ungroup" hint="Get the separate shapes back" onClick={edit.ungroupSelection} />}
        </div>
      </ToolPopover>,
      <ToolPopover key="more" id="more-menu" width={200} button={(open, toggle) => (
        <button className="topbar-btn" aria-label="More" title="Copy, delete and settings" aria-pressed={open || cardOpen || undefined} onClick={toggle}>⋯</button>
      )}>
        <div className="flex flex-col">
          <Item glyph="paste" label="Copy" onClick={edit.duplicateSelection} />
          <Item glyph="trash" label="Delete" onClick={edit.deleteSelection} />
          <Item glyph="magnet" label={cardOpen ? 'Hide settings' : 'Settings'} onClick={toggleCard} />
        </div>
      </ToolPopover>,
    ].filter(Boolean)
  } else if (n) {
    selection = [
      paintable.length > 0 && <ColourMenu key="colour" parts={paintable} />,
      !onShaft && <Btn key="copy" glyph="paste" label="Copy" title="Make a copy" onClick={edit.duplicateSelection} />,
      <Btn key="del" glyph="trash" label="Delete" onClick={edit.deleteSelection} />,
      one && isShaftMotor(one) && <MotorButton key="motor" motor={one} />,
      onShaft && <Btn key="flip" glyph="rotate" label="Flip" title="Face it the other way on the shaft" onClick={() => flipOnShaft(one.id)} />,
      onShaft && <Btn key="off" glyph="ungroup" label="Take off" title="Take it off the shaft" onClick={() => unstick([one.id])} />,
      stuck && <Btn key="unstick" glyph="ungroup" label="Unstick" onClick={() => unstick([one.id])} />,
      mount && !mount.shaft && <Btn key="mount" glyph="cpu" label="Mount" onClick={mountSelection} />,
      n >= 2 && <Btn key="group" glyph="group" label="Merge" title="Join the selected shapes into one" onClick={edit.groupSelection} />,
      n >= 2 && <Btn key="stick" glyph="link" label="Stick" title="Join them where they are, so they move as one" onClick={stickSelection} />,
      n >= 2 && (
        <ToolPopover key="align" id="align-menu" width={262} button={(open, toggle) => <Btn glyph="align" label="Align" active={open} onClick={toggle} />}>
          <div className="flex flex-col gap-2">
            {ALIGN_ROWS.map(([axis, label, names]) => (
              <div key={axis}>
                <div className="tool-popover-label">{label}</div>
                <div className="grid grid-cols-3 gap-1">
                  {['min', 'center', 'max'].map((w, i) => <button key={w} data-close className="ui-btn" style={{ height: 28 }} onClick={() => edit.alignSelection(axis, w)}>{names[i]}</button>)}
                </div>
              </div>
            ))}
          </div>
        </ToolPopover>
      ),
      Array.isArray(one?.groupMembers) && one.groupMembers.length > 0 && <Btn key="ungroup" glyph="ungroup" label="Ungroup" onClick={edit.ungroupSelection} />,
    ].filter(Boolean)
  }

  return (
    <div className="topbar-row">
    <div data-tour="toolbar" role="toolbar" aria-label="Edit tools" className="topbar">
      {one && !onShaft && !one.locked && !cutting && <><ModeSwitch part={one} /><Sep /></>}
      {selection && <>{selection}{!compact && <Sep />}</>}
      {clip > 0 && !n && <Btn glyph="paste" label="Paste" onClick={edit.paste} />}
      {!n && !surfaceOn && <span className="topbar-hint">Click an object to see its tools</span>}
      {!cutting && !onShaft && !compact && (sliceOn || isShape) && (
        <>
          <Btn glyph="slice" label="Cut shapes" dataTour="tool-cut" title="Use a shape to cut a hole in another shape" onClick={() => startCut(one?.id)} />
          <Btn glyph="edit" label="Slice" title="Draw a line across a shape to cut it in two" active={sliceOn} onClick={toggleSlice} />
        </>
      )}
      {!cutting && !onShaft && !compact && (surfaceOn || isShape || fixable) && (
        <Btn glyph="surface" label="Attach" dataTour="tool-surface" title="Click a face on each part to stick them together"
          active={surfaceOn} badge={patchCount > 0 ? patchCount : null} onClick={toggleAttach} />
      )}
      {/* Snap is one setting for the whole workspace: only in the nothing-selected bar. */}
      {!n && <SnapMenu />}
      {anyHidden && <Btn glyph="eye" label="Show all" onClick={edit.showAll} />}
      {hasCard && !cutting && !compact && <button className="topbar-btn" aria-label="More settings" title="More settings" aria-pressed={cardOpen || undefined} onClick={toggleCard}>⋯</button>}
    </div>
    </div>
  )
}

export default memo(TopBar)
