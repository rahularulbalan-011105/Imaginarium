import { memo, useEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useHistory } from '../hooks/useHistory.js'
import * as edit from '../managers/editActions.js'
import {
  stickSelection, mountPair, mountSelection, attachmentOf, unstick, isElectronicPart,
  visibleBox, showAttachToast, hideAttachToast,
} from '../managers/attach.js'
import { toggleHoleTool } from '../managers/holeTool.js'
import { patchManager } from '../managers/PatchManager.js'
import { sceneManager } from '../managers/SceneManager.js'
import { screenRect } from '../managers/viewFit.js'
import ToolPopover from './ui/ToolPopover.jsx'
import Icon from './ui/Icon.jsx'
import { isShapeType, COLOURED_PARTS, PART_SETTINGS } from './selectionKinds.js'

// ─────────────────────────────────────────────────────────────────────────────
// ContextBar — the floating toolbar beside whatever is selected (as in Canva).
// It shows only what applies to that selection:
//
//   one object:  Colour | Attach · Extrude · Slice · Hole | Duplicate · Delete · ⋯
//   several:     Colour | Group · Stick · Mount · Align | Duplicate · Delete · ⋯
//
// Occasional actions (mirror, lock, hide, settings) sit under ⋯. It follows the
// object on screen and steps aside while the mouse is dragging.
// ─────────────────────────────────────────────────────────────────────────────

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')
const K = isMac ? '⌘' : 'Ctrl+'
const MATERIALS = [['standard', 'Plastic'], ['metallic', 'Metal'], ['transparent', 'Glass']]
const SWATCHES = ['#8726F6', '#FF2191', '#FF2C11', '#FF7104', '#FFC21A', '#1ECE21', '#0E9AAA', '#19BCCF', '#2FADE7', '#2926DC', '#f4f4f5', '#27272a']
const ALIGN_ROWS = [
  ['x', 'Left to right', ['Left', 'Centre', 'Right']],
  ['z', 'Back to front', ['Back', 'Centre', 'Front']],
  ['y', 'Up and down',   ['Bottom', 'Middle', 'Top']],
]

function Btn({ icon, label, text, title, onClick, active, dataTour, children }) {
  return (
    <button className="ctx-btn trix-tool-tip" onClick={onClick} data-tour={dataTour} title={title ?? label}
      aria-label={label} aria-pressed={active === undefined ? undefined : !!active}>
      {children ?? <Icon name={icon} size={17} />}
      {text && <span>{label}</span>}
    </button>
  )
}
const Sep = () => <span className="trix-tool-sep" aria-hidden="true" />

function Row({ icon, label, keys, onClick }) {
  return (
    <button data-close className="tool-popover-row" onClick={onClick}>
      <Icon name={icon} size={15} />
      <span className="flex-1 text-left">{label}</span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  )
}

/** Colour, material and solid/hole for every paintable object in the selection. */
function ColourMenu({ objs }) {
  const updateObject = useSceneStore((s) => s.updateObject)
  const toggleHole = useSceneStore((s) => s.toggleHole)
  const { snapshot } = useHistory()
  const one = objs.length === 1 ? objs[0] : null
  const canHole = one && isShapeType(one.type) && one.type !== 'model'
  const paintable = objs.filter((o) => (isShapeType(o.type) && !o.isHole) || COLOURED_PARTS.has(o.type))
  if (!paintable.length && !canHole) return null

  const same = (k, d) => { const v = paintable[0]?.[k] ?? d; return paintable.every((o) => (o[k] ?? d) === v) ? v : null }
  const color = (same('color', '') ?? '').toLowerCase(), material = same('material', 'standard')
  const setAll = (patch, record = true) => { for (const o of paintable) updateObject(o.id, patch); if (record) snapshot() }
  const setHole = (v) => { if (!!one.isHole !== v) { toggleHole(one.id); snapshot() } }

  return (
    <>
      <ToolPopover id="ctx-colour" width={216} button={(open, toggle) => (
        <Btn label="Colour and material" onClick={toggle} active={open}>
          <span className="ctx-swatch" style={{ background: one?.isHole ? 'repeating-linear-gradient(45deg,#9ca3af 0 3px,#e5e7eb 3px 6px)' : (color || 'conic-gradient(#f43f5e,#f59e0b,#22c55e,#3b82f6,#a855f7,#f43f5e)') }} />
        </Btn>
      )}>
        <div className="flex flex-col gap-2.5">
          {canHole && (
            <div className="ui-seg" role="tablist" aria-label="Solid or hole">
              <button role="tab" aria-selected={!one.isHole} onClick={() => setHole(false)}>Solid</button>
              <button role="tab" aria-selected={!!one.isHole} onClick={() => setHole(true)}
                title="A hole cuts itself out of the shapes you group it with">Hole</button>
            </div>
          )}
          {paintable.length > 0 && (
            <>
              <div className="grid grid-cols-6 gap-1.5">
                {SWATCHES.map((c) => (
                  <button key={c} onClick={() => setAll({ color: c })} title={c} aria-label={`Colour ${c}`} aria-pressed={color === c.toLowerCase()}
                    className="h-6 rounded-full"
                    style={{ background: c, boxShadow: color === c.toLowerCase() ? '0 0 0 2px rgb(var(--g-900)), 0 0 0 4px rgb(var(--a-600))' : 'inset 0 0 0 1px rgb(0 0 0 / 0.12)' }} />
                ))}
              </div>
              <label className="flex items-center gap-2 text-[11.5px] cursor-pointer" style={{ color: 'rgb(var(--g-400))' }}>
                <input type="color" value={color || '#888888'} onChange={(e) => setAll({ color: e.target.value }, false)}
                  onBlur={() => snapshot()} className="w-6 h-6 rounded border-0 p-0 bg-transparent cursor-pointer" />
                Pick any colour
              </label>
              <div className="ui-seg" role="radiogroup" aria-label="Material">
                {MATERIALS.map(([m, label]) => (
                  <button key={m} role="radio" aria-checked={material === m} aria-selected={material === m}
                    onClick={() => { if (material !== m) setAll({ material: m }) }}>{label}</button>
                ))}
              </div>
            </>
          )}
        </div>
      </ToolPopover>
      <Sep />
    </>
  )
}

/** Keep the bar just above the selection (below it when there is no room). */
function useFollow(ref, ids) {
  const key = ids.join(',')
  useEffect(() => {
    let raf = 0, pressed = false, shown = null
    const el = () => ref.current
    const down = (e) => { if (e.target instanceof HTMLCanvasElement) pressed = true }
    const up = () => { pressed = false }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const bar = el()
      const host = bar?.offsetParent
      const camera = sceneManager.camera
      if (!bar || !host || !camera) return
      const W = host.clientWidth, H = host.clientHeight
      const w = bar.offsetWidth, h = bar.offsetHeight
      // Nothing selected (a tool is still on): sit under the top bar.
      let x = 12, y = 68, hide = false
      if (key) {
        const box = visibleBox(key.split(','))
        const r = box.isEmpty() ? null : screenRect(camera, box, W, H)
        if (r) {
          const GAP = 64   // room for the lift cone, rings and size labels
          x = (r.left + r.right) / 2 - w / 2
          y = r.top - GAP - h
          if (y < 68) y = r.bottom + GAP
          x = Math.max(8, Math.min(x, W - w - 8))
          y = Math.max(68, Math.min(y, H - h - 40))
        }
        hide = pressed
      }
      const next = `${Math.round(x)},${Math.round(y)},${hide}`
      if (next === shown) return
      shown = next
      bar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
      bar.style.visibility = hide ? 'hidden' : 'visible'
    }
    tick()
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  })
}

function Bar({ objs }) {
  const ref = useRef(null)
  useFollow(ref, objs.map((o) => o.id))
  const ui = useUiStore()
  const patchCount = Object.keys(useSurfaceStore((s) => s.patches)).length
  // Re-render when what a part is stuck to changes.
  useRigidStore((s) => s.bonds)
  useElectronicsStore((s) => s.attachments)

  const n = objs.length
  const one = n === 1 ? objs[0] : null
  const mount = mountPair(objs)   // two parts, one electronic — or a wheel + a motor
  const canUngroup = Array.isArray(one?.groupMembers) && one.groupMembers.length > 0
  const stuck = one ? attachmentOf(one.id) : null
  const hasSettings = one && (isShapeType(one.type) || PART_SETTINGS.has(one.type))
  const anyElectronic = objs.some(isElectronicPart)

  const attach = () => {
    if (!ui.surfaceToolActive) { ui.setExtrudeTool(false); ui.setSliceTool(false); patchManager.clearExtrudeHover() }
    ui.setSurfaceTool(!ui.surfaceToolActive)
  }
  const extrude = () => {
    if (!ui.extrudeToolActive) { ui.setSurfaceTool(false); ui.setSliceTool(false) }
    else patchManager.clearExtrudeHover()
    ui.setExtrudeTool(!ui.extrudeToolActive)
  }
  const slice = () => {
    if (!ui.sliceToolActive) {
      ui.setSurfaceTool(false); ui.setExtrudeTool(false); patchManager.clearExtrudeHover()
      if (!useSceneStore.getState().selectedId) { showAttachToast('Select the object to slice first.'); return }
      hideAttachToast()
    }
    ui.setSliceTool(!ui.sliceToolActive)
  }
  const hole = () => { patchManager.clearExtrudeHover(); toggleHoleTool() }

  return (
    <div ref={ref} className="ctx-bar pointer-events-auto" onPointerDown={(e) => e.stopPropagation()}>
      <div role="toolbar" aria-label="Object actions" data-tour="edit-bar" className="trix-tray">
        {n > 0 && <ColourMenu objs={objs} />}

        {n >= 2 && <Btn icon="group" label="Group" text title={`Group (${K}G): joins solids, cuts holes`} onClick={edit.groupSelection} />}
        {n >= 2 && <Btn icon="link" label="Stick" text title="Stick together: the parts move as one" onClick={stickSelection} />}
        {mount && <Btn icon="cpu" label="Mount" text title={`Mount ${mount.mover.name} on ${mount.base.name}`} onClick={mountSelection} />}
        {n >= 2 && (
          <ToolPopover id="ctx-align" width={248} button={(open, toggle) => <Btn icon="align" label="Align" onClick={toggle} active={open} />}>
            <div className="flex flex-col gap-2">
              {ALIGN_ROWS.map(([axis, label, names]) => (
                <div key={axis}>
                  <div className="tool-popover-label">{label}</div>
                  <div className="grid grid-cols-3 gap-1">
                    {['min', 'center', 'max'].map((w, i) => (
                      <button key={w} data-close className="ui-btn" style={{ height: 28 }} onClick={() => edit.alignSelection(axis, w)}>{names[i]}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </ToolPopover>
        )}
        {canUngroup && <Btn icon="ungroup" label="Ungroup" text title={`Ungroup (${K}Shift+G)`} onClick={edit.ungroupSelection} />}
        {stuck && <Btn icon="link" label={stuck.kind === 'shaft' ? 'Take off' : 'Unstick'} text title={`Attached to ${stuck.name}`} onClick={() => unstick([one.id])} />}

        <Btn icon="surface" label={patchCount > 0 ? `Attach (${patchCount})` : 'Attach'} dataTour="tool-surface" active={ui.surfaceToolActive} onClick={attach}
          title="Attach: click a face on each part to stick them together" />
        {(n <= 1 && !anyElectronic) && (
          <>
            <Btn icon="extrude" label="Extrude" active={ui.extrudeToolActive} onClick={extrude} title="Extrude: click a face and pull it out" />
            <Btn icon="slice" label="Slice" active={ui.sliceToolActive} onClick={slice} title="Slice: draw a line across the shape to cut it in two" />
          </>
        )}
        {(n <= 1) && <Btn icon="hole" label="Hole" dataTour="tool-hole" active={ui.holeToolActive} onClick={hole} title="Hole: click on the model to cut holes" />}

        {n > 0 && (
          <>
            <Sep />
            <Btn icon="duplicate" label="Duplicate" title={`Duplicate (${K}D)`} onClick={edit.duplicateSelection} />
            <Btn icon="trash" label="Delete" title="Delete" onClick={edit.deleteSelection} />
            <div className="ctx-end">
              <ToolPopover id="ctx-more" width={200} button={(open, toggle) => (
                <Btn label="More" onClick={toggle} active={open}><span className="text-[18px] leading-none">⋯</span></Btn>
              )}>
                <div className="flex flex-col">
                  <Row icon="copy" label="Copy" keys={`${K}C`} onClick={edit.copySelection} />
                  {!anyElectronic && <Row icon="mirror" label="Mirror" onClick={() => edit.mirrorSelection('x')} />}
                  <Row icon={one?.locked ? 'unlock' : 'lock'} label={one?.locked ? 'Unlock' : 'Lock'} keys={`${K}L`} onClick={edit.toggleLockSelection} />
                  <Row icon="eyeOff" label="Hide" onClick={edit.hideSelection} />
                  {hasSettings && <Row icon="sliders" label="Settings" onClick={() => ui.setInspectorMore(true)} />}
                </div>
              </ToolPopover>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function ContextBar() {
  const objs = useSceneStore(useShallow((s) => selectedIdsOf(s).map((id) => s.objects.find((o) => o.id === id)).filter(Boolean)))
  const simActive = useUiStore((s) => s.simActive)
  // A tool that is on keeps the bar up, so it can always be switched off.
  const toolOn = useUiStore((s) => s.surfaceToolActive || s.extrudeToolActive || s.sliceToolActive || s.holeToolActive)
  if (simActive || (!objs.length && !toolOn)) return null
  return <Bar objs={objs} />
}

export default memo(ContextBar)
