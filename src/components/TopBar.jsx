import { memo, useEffect, useRef } from 'react'
import { useWindowCentre } from '../utils/useWindowCentre.js'

// "Click an object…" pill: centred over the middle of the grid (where the green
// axis line is), and re-placed when the Design panel opens/closes or the window resizes.
function ToolHint() {
  const ref = useRef(null)
  useWindowCentre(ref, 12, 'grid')
  return <div ref={ref} className="toolhint">Click an object to see its tools</div>
}
import { useShallow } from 'zustand/react/shallow'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useToolsStore } from '../stores/toolsStore.js'
import { patchManager } from '../managers/PatchManager.js'
import * as edit from '../managers/editActions.js'
import { reshapeKeepingBase } from '../managers/floor.js'
import { recordSnapshot } from '../managers/history/editorDispatch.js'
import {
  showAttachToast, hideAttachToast, unstick,
  attachmentOf, putOnShaft, isShaftMotor, isHorn, partsOn, hasRoom, slotsOn, partsFor, addPartToShaft,
  startShaftPick, confirmShaftPick, cancelShaftPick,
} from '../managers/attach.js'
import { flipOnShaft } from '../managers/shaftAdjust.js'
import { startCut, cutNow, cancelCut } from '../managers/cutMerge.js'
import { toggleHoleTool, holeTargetProblem } from '../managers/holeTool.js'
import { sliceTargetProblem } from '../managers/sliceTarget.js'
import { isShapeType, COLOURED_PARTS, PART_SETTINGS } from './selectionKinds.js'
import { noResize } from '../managers/HandlesManager.js'
import { outsideDesign, inWorkspace } from './outsideDesign.js'
import { locatePanel } from './shell/nav.js'
import ToolPopover from './ui/ToolPopover.jsx'
import CxIcon from './ui/CxIcon.jsx'
import { askConfirm } from './ui/dialog.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// TopBar — the one tool bar, a 3-column grid of named tiles in the top-left
// corner of the 3D view: it shows only what applies to what is selected,
// and only while designing (Build and Code have none of it). Moving, resizing, turning (and sliding /
// spinning on a shaft) are done with the handles on the object itself.
// ─────────────────────────────────────────────────────────────────────────────

const SWATCHES = ['#8726F6', '#FF2191', '#FF2C11', '#FF7104', '#FFC21A', '#1ECE21', '#0E9AAA', '#19BCCF', '#2FADE7', '#2926DC', '#f4f4f5', '#27272a']
const TRANSLATE_STEPS = [0, 0.5, 1, 2]
const ROTATE_STEPS = [0, 15, 45, 90]
function Btn({ glyph, swatch, label, title, onClick, active, primary, badge, dataTour, disabled }) {
  return (
    <button onClick={onClick} data-tour={dataTour} aria-label={label} title={title && title !== label ? `${label}: ${title}` : label}
      data-words={!glyph && swatch === undefined ? '' : undefined} data-swatch={swatch !== undefined ? '' : undefined}
      aria-pressed={active ? true : undefined} className="topbar-btn" data-primary={primary ? '' : undefined}
      disabled={disabled || undefined} aria-disabled={disabled ? true : undefined} style={disabled ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}>
      {glyph && <CxIcon glyph={glyph} size={28} />}
      {swatch !== undefined && <span className="topbar-swatch" style={{ background: swatch }} />}
      {swatch === undefined && <span className="topbar-label">{label}</span>}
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

// The words of a 3D text, changed live as you type; one undo step per edit.
function TextField({ obj, close }) {
  const ref = useRef(null)
  const changed = useRef(false)
  useEffect(() => {
    ref.current?.focus(); ref.current?.select()
    // On unmount, not on blur: a click in the 3D view closes the popover first.
    return () => { if (changed.current) { changed.current = false; recordSnapshot('Text') } }
  }, [])
  return (
    <input ref={ref} type="text" className="shape-input" aria-label="Words" placeholder="Type here…" value={obj.textContent ?? ''}
      onChange={(e) => { changed.current = true; reshapeKeepingBase(obj.id, { textContent: e.target.value }) }}
      onKeyDown={(e) => { if (e.key === 'Enter') close(); if (e.key !== 'Escape') e.stopPropagation() }} />
  )
}
function TextMenu({ obj }) {
  const asked = useUiStore((s) => s.textEditId === obj.id)
  useEffect(() => { if (asked) useUiStore.getState().setTextEditId(null) }, [asked])
  return (
    <ToolPopover id="text-menu" width={228} openSignal={asked} button={(open, toggle) => (
      <Btn glyph="edit" label="Edit text" title="Change the words (or double-click the text)" active={open} onClick={toggle} />
    )}>
      {(close) => <TextField obj={obj} close={close} />}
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

/** A selected motor / servo: attach wheels or parts to it, or reach the ones it has. */
function MotorButton({ motor }) {
  const word = isHorn(motor) ? 'part' : 'wheel'
  const on = partsOn(motor.id)
  const select = (id) => useSceneStore.getState().selectObject(id)
  const attach = !hasRoom(motor) ? null : isHorn(motor) ? (
    <Btn glyph="hornAttach" label="Attach part" title="Pick the spot on a part that goes on this shaft" primary onClick={() => startShaftPick(motor.id)} />
  ) : (
    <ToolPopover id="motor-menu" width={220} button={(open, toggle) => (
      <Btn glyph="wheelAttach" label={`Attach ${word}`} primary active={open} onClick={toggle} />
    )}>
      <div className="flex flex-col">
        <button data-close className="tool-popover-row" onClick={() => addPartToShaft(motor)}>+ New {word}</button>
        {partsFor(motor).map((p) => <button key={p.id} data-close className="tool-popover-row" onClick={() => putOnShaft(p.id, motor.id)}>{p.name}</button>)}
      </div>
    </ToolPopover>
  )
  if (!on.length) return attach
  // A one-shaft motor holds exactly one thing: its two actions sit on the bar.
  if (slotsOn(motor) === 1) {
    return (
      <>
        <Btn glyph="edit" label={`Edit ${on[0].name}`} title="Select the part on this shaft" onClick={() => select(on[0].id)} />
        <Btn glyph="takeoff" label="Detach" onClick={() => unstick([on[0].id])} />
      </>
    )
  }
  return (
    <>
      {attach}
      <ToolPopover id="shaft-parts" width={250} button={(open, toggle) => (
        <Btn glyph="layers" label={`On shaft (${on.length})`} title="What is on this motor" active={open} onClick={toggle} />
      )}>
        <div className="flex flex-col max-h-64 overflow-y-auto">
          {on.map((p) => (
            <div key={p.id} className="flex items-center gap-1">
              <button data-close className="tool-popover-row flex-1 min-w-0 text-left" title={`Select ${p.name}`} onClick={() => select(p.id)}><span className="truncate">{p.name}</span></button>
              <button className="ui-btn !h-7 !px-2 text-[11.5px] shrink-0" onClick={() => unstick([p.id])}>Detach</button>
            </div>
          ))}
        </div>
      </ToolPopover>
    </>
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

/** Remove every part, after asking. Undo brings them back. */
async function confirmClearAll() {
  const count = useSceneStore.getState().objects.length
  const sure = await askConfirm({
    title: 'Clear everything?',
    message: `This removes ${count === 1 ? 'the 1 part' : `all ${count} parts`} in the project, including hidden and locked ones, with their wiring. Your code stays. Undo brings it all back.`,
    ok: 'Clear all', danger: true,
  })
  if (!sure) return
  patchManager.clearExtrudeHover()
  const tools = useToolsStore.getState()
  tools.clearPickMode()
  tools.setRuler(null)
  edit.clearModel()
}

function TopBar() {
  const objs = useSceneStore(useShallow((s) => selectedIdsOf(s).map((id) => s.objects.find((o) => o.id === id)).filter(Boolean)))
  const anyParts = useSceneStore((s) => s.objects.length > 0)
  const anyHidden = useSceneStore((s) => s.objects.some((o) => o.visible === false))
  const clip = edit.useClipboard((s) => s.count)
  const simActive = useUiStore((s) => s.simActive)
  const shaftPick = useUiStore((s) => s.shaftPick)
  const surfaceOn = useUiStore((s) => s.surfaceToolActive)
  const sliceOn = useUiStore((s) => s.sliceToolActive)
  const holeOn = useUiStore((s) => s.holeToolActive)
  const cardOpen = useUiStore((s) => s.cardOpen || s.inspectorMore)
  const away = useUiStore(outsideDesign)
  const fullScreen = useUiStore(inWorkspace)
  const section = useUiStore((s) => locatePanel(s.activePanel).parent.id)
  const appSettings = useUiStore((s) => s.panelOpen && s.activePanel === 'settings')
  const patchCount = Object.keys(useSurfaceStore((s) => s.patches)).length
  // Re-render when attachments / bonds / the part list change.
  useRigidStore((s) => s.bonds)
  useElectronicsStore((s) => s.attachments)
  useSceneStore((s) => s.objects)
  // Going to Electronics or Code closes whatever was working in Design; clicking
  // a part afterwards brings its tools back.
  const lastSection = useRef(section)
  useEffect(() => {
    const changed = lastSection.current !== section
    lastSection.current = section
    if (!changed || (section !== 'elec' && section !== 'code')) return
    const ui = useUiStore.getState()
    ui.setSurfaceTool(false); ui.setSliceTool(false); ui.setHoleTool(false)
    useToolsStore.getState().clearPickMode()
    useSceneStore.getState().clearSelection()
  }, [section])
  // Hidden on the full-screen views, and on another section until a part is clicked.
  if (simActive || fullScreen || (away && !objs.length)) return null
  if (shaftPick) {
    const motor = useSceneStore.getState().objects.find((o) => o.id === shaftPick.motorId)
    const word = motor?.type === 'stepper' ? 'stepper' : 'servo'
    return (
      <div className="toolrail">
        <div data-tour="toolbar" role="toolbar" aria-label="Edit tools" className="topbar">
          {!shaftPick.hit && <span className="pick-banner" role="status">Now click a spot on a glowing part</span>}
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
  // Inside the Hole tool a selected hole is placed, moved and resized there,
  // not by the Cut shapes flow.
  const cutting = !!one?.isHole && !holeOn
  const holeable = !!one && !holeTargetProblem(one)
  const paintable = objs.filter((o) => (isShapeType(o.type) && !o.isHole) || COLOURED_PARTS.has(o.type))
  const hasCard = n > 1 ? paintable.length > 0 : one && (isShapeType(one.type) || COLOURED_PARTS.has(one.type) || PART_SETTINGS.has(one.type))
  // Only what makes sense for the thing that is selected.
  const isShape = !!one && isShapeType(one.type)
  // Slice works on the one selected model only; off (greyed) otherwise, unless it is open (to close it).
  const sliceable = !sliceTargetProblem(one)
  const fixable = !!one && !isShape && one.type !== 'wheel' && !isShaftMotor(one)   // boards, sensors, casters

  const toggleSlice = () => {
    const ui = useUiStore.getState()
    if (!sliceOn) {
      ui.setSurfaceTool(false); ui.setExtrudeTool(false); patchManager.clearExtrudeHover()
      // Only one selected, editable model can be sliced.
      const problem = sliceTargetProblem(one)
      if (problem) { showAttachToast(problem); return }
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

  // Hole tool: pick a model, click on it to place holes, then Apply Hole (HolePanel).
  const holeBtn = (
    <Btn key="hole" glyph="hole" label="Hole" dataTour="tool-hole" active={holeOn}
      title={holeOn ? 'Close the hole tool' : 'Click on the model to place holes, then Apply Hole to cut them'}
      onClick={() => { patchManager.clearExtrudeHover(); toggleHoleTool() }} />
  )

  // A CAD shape: its tools sit straight on the bar, settings open in the card.
  const compact = isShape && !onShaft && !cutting && !holeOn

  let selection = null
  if (holeOn) {
    selection = [holeBtn]
  } else if (cutting) {
    selection = [
      <Btn key="cutnow" glyph="scissors" label="Cut now" title="Cut this shape out of the one it overlaps" primary onClick={() => cutNow(one.id)} />,
      <Btn key="cancel" label="Cancel" title="Turn it back into a solid shape" onClick={() => cancelCut(one.id)} />,
    ]
  } else if (compact) {
    selection = [
      one.type === 'text' && <TextMenu key={`text-${one.id}`} obj={one} />,
      paintable.length > 0 && <ColourMenu key="colour" parts={paintable} />,
      <Btn key="cut" glyph="cutShapes" label="Cut shapes" dataTour="tool-cut" title="Use this shape to cut a hole in another shape" onClick={() => startCut(one.id)} />,
      holeable && holeBtn,
      <Btn key="slice" glyph="slice" label="Slice" title={sliceable || sliceOn ? 'Draw a line across the shape to cut it in two' : sliceTargetProblem(one)} active={sliceOn} disabled={!sliceable && !sliceOn} onClick={toggleSlice} />,
      <Btn key="attach" glyph="attach" label="Attach" dataTour="tool-surface" title="Click a face on each part to stick them together"
        active={surfaceOn} badge={patchCount > 0 ? patchCount : null} onClick={toggleAttach} />,
      stuck && <Btn key="unstick" glyph="unstick" label="Split" title="Let go of the other part" onClick={() => unstick([one.id])} />,
      <Btn key="dup" glyph="copy" label="Duplicate" onClick={edit.duplicateSelection} />,
      <Btn key="settings" glyph="sliders" label="Advanced" title="Size, colour and more" active={cardOpen} onClick={toggleCard} />,
    ].filter(Boolean)
  } else if (n) {
    selection = [
      one?.type === 'text' && <TextMenu key={`text-${one.id}`} obj={one} />,
      paintable.length > 0 && <ColourMenu key="colour" parts={paintable} />,
      !onShaft && <Btn key="copy" glyph="copy" label="Duplicate" onClick={edit.duplicateSelection} />,
      holeable && holeBtn,
      one && isShaftMotor(one) && <MotorButton key="motor" motor={one} />,
      onShaft && <Btn key="flip" glyph="flip" label="Flip" title="Face it the other way on the shaft" onClick={() => flipOnShaft(one.id)} />,
      onShaft && <Btn key="off" glyph="takeoff" label="Detach" title="Take it off the shaft" onClick={() => unstick([one.id])} />,
      stuck && <Btn key="unstick" glyph="unstick" label="Split" onClick={() => unstick([one.id])} />,
    ].filter(Boolean)
  }

  return (
    <>
    {!n && !anyParts && !surfaceOn && !holeOn && <ToolHint />}
    <div className="toolrail">
    <div data-tour="toolbar" role="toolbar" aria-label="Edit tools" aria-orientation="vertical" className="topbar">
      {one && !onShaft && !one.locked && !cutting && <><ModeSwitch part={one} /><Sep /></>}
      {selection && <>{selection}{!compact && <Sep />}</>}
      {clip > 0 && !n && <Btn glyph="paste" label="Paste" onClick={edit.paste} />}
      {!cutting && !onShaft && !compact && !holeOn && (sliceOn || isShape) && (
        <>
          <Btn glyph="cutShapes" label="Cut shapes" dataTour="tool-cut" title="Use a shape to cut a hole in another shape" onClick={() => startCut(one?.id)} />
          <Btn glyph="slice" label="Slice" title={sliceable || sliceOn ? 'Draw a line across a shape to cut it in two' : sliceTargetProblem(one)} active={sliceOn} disabled={!sliceable && !sliceOn} onClick={toggleSlice} />
        </>
      )}
      {!cutting && !onShaft && !compact && !holeOn && (surfaceOn || isShape || fixable) && (
        <Btn glyph="attach" label="Attach" dataTour="tool-surface" title="Click a face on each part to stick them together"
          active={surfaceOn} badge={patchCount > 0 ? patchCount : null} onClick={toggleAttach} />
      )}
      {/* Snap is one setting for the whole workspace: only in the nothing-selected bar. */}
      {!n && <SnapMenu />}
      {!n && <Btn glyph="gear" label="Settings" title="Theme, grid, performance" active={appSettings}
        onClick={() => { const ui = useUiStore.getState(); if (appSettings) ui.setPanelOpen(false); else ui.setActivePanel('settings') }} />}
      {!n && anyParts && !surfaceOn && <Btn glyph="trash" label="Clear all" title="Remove every part from the project" onClick={confirmClearAll} />}
      {anyHidden && <Btn glyph="eye" label="Show all" onClick={edit.showAll} />}
      {hasCard && !cutting && !compact && !holeOn && <Btn glyph="sliders" label="Advanced" title="Size, colour and more" active={cardOpen} onClick={toggleCard} />}
    </div>
    </div>
    </>
  )
}

export default memo(TopBar)
