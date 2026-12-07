import { memo, useEffect, useRef } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useHistory } from '../hooks/useHistory.js'
import * as edit from '../managers/editActions.js'
import {
  mountPair, mountSelection, attachmentOf, unstick, isElectronicPart,
  visibleBox,
} from '../managers/attach.js'
import { flipOnShaft } from '../managers/shaftAdjust.js'
import { sceneManager } from '../managers/SceneManager.js'
import { screenRect } from '../managers/viewFit.js'
import ToolPopover from './ui/ToolPopover.jsx'
import Icon from './ui/Icon.jsx'
import { isShapeType, COLOURED_PARTS, PART_SETTINGS } from './selectionKinds.js'

// ─────────────────────────────────────────────────────────────────────────────
// ContextBar — the small floating bar beside whatever is selected. Shaping tools
// (Cut, Merge, Align…) are in the top toolbar, ViewportToolbox.
//
//   one object:        Colour · Delete · ⋯
//   on a motor shaft:  Flip · Take off · ⋯
// ─────────────────────────────────────────────────────────────────────────────

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')
const K = isMac ? '⌘' : 'Ctrl+'
const MATERIALS = [['standard', 'Plastic'], ['metallic', 'Metal'], ['transparent', 'Glass']]
const SWATCHES = ['#8726F6', '#FF2191', '#FF2C11', '#FF7104', '#FFC21A', '#1ECE21', '#0E9AAA', '#19BCCF', '#2FADE7', '#2926DC', '#f4f4f5', '#27272a']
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
  const isHole = !!one?.isHole   // holes from older projects can still be turned solid
  const paintable = objs.filter((o) => (isShapeType(o.type) && !o.isHole) || COLOURED_PARTS.has(o.type))
  if (!paintable.length && !isHole) return null

  const same = (k, d) => { const v = paintable[0]?.[k] ?? d; return paintable.every((o) => (o[k] ?? d) === v) ? v : null }
  const color = (same('color', '') ?? '').toLowerCase(), material = same('material', 'standard')
  const setAll = (patch, record = true) => { for (const o of paintable) updateObject(o.id, patch); if (record) snapshot() }

  return (
    <>
      <ToolPopover id="ctx-colour" width={216} button={(open, toggle) => (
        <Btn label="Colour and material" onClick={toggle} active={open}>
          <span className="ctx-swatch" style={{ background: one?.isHole ? 'repeating-linear-gradient(45deg,#9ca3af 0 3px,#e5e7eb 3px 6px)' : (color || 'conic-gradient(#f43f5e,#f59e0b,#22c55e,#3b82f6,#a855f7,#f43f5e)') }} />
        </Btn>
      )}>
        <div className="flex flex-col gap-2.5">
          {isHole && <button className="ui-btn w-full" onClick={() => { toggleHole(one.id); snapshot() }}>Make solid</button>}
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
      // Nothing selected (slicing is still on): sit in the corner.
      let x = 12, y = 84, hide = false
      if (key) {
        const box = visibleBox(key.split(','))
        const r = box.isEmpty() ? null : screenRect(camera, box, W, H)
        if (r) {
          const GAP = 64   // room for the lift cone, rings and size labels
          x = (r.left + r.right) / 2 - w / 2
          y = r.top - GAP - h
          if (y < 84) y = r.bottom + GAP
          x = Math.max(8, Math.min(x, W - w - 8))
          y = Math.max(84, Math.min(y, H - h - 40))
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
  // Re-render when what a part is stuck to changes.
  useRigidStore((s) => s.bonds)
  useElectronicsStore((s) => s.attachments)

  const n = objs.length
  const one = n === 1 ? objs[0] : null
  const mount = mountPair(objs)
  const stuck = one ? attachmentOf(one.id) : null
  const onShaft = stuck?.kind === 'shaft'
  const hasSettings = one && (isShapeType(one.type) || PART_SETTINGS.has(one.type))
  const anyElectronic = objs.some(isElectronicPart)

  if (!n) {
    return (
      <div ref={ref} className="ctx-bar pointer-events-auto">
        <div className="trix-tray"><Btn icon="close" label="Stop slicing" text onClick={() => ui.setSliceTool(false)} /></div>
      </div>
    )
  }

  return (
    <div ref={ref} className="ctx-bar pointer-events-auto" onPointerDown={(e) => e.stopPropagation()}>
      <div role="toolbar" aria-label="Object actions" data-tour="edit-bar" className="trix-tray">
        {onShaft ? (
          <>
            <Btn icon="mirror" label="Flip" text title="Face the other way on the shaft" onClick={() => flipOnShaft(one.id)} />
            <Btn icon="unlock" label="Take off" text title={`Take off ${stuck.name}`} onClick={() => unstick([one.id])} />
          </>
        ) : (
          <>
            <ColourMenu objs={objs} />
            <Btn icon="trash" label="Delete" title="Delete" onClick={edit.deleteSelection} />
          </>
        )}
        <div className="ctx-end">
          <ToolPopover id="ctx-more" width={200} button={(open, toggle) => (
            <Btn label="More" onClick={toggle} active={open}><span className="text-[18px] leading-none">⋯</span></Btn>
          )}>
            <div className="flex flex-col">
              <Row icon="duplicate" label="Duplicate" keys={`${K}D`} onClick={edit.duplicateSelection} />
              {mount && <Row icon="cpu" label="Mount" onClick={mountSelection} />}
              {stuck?.kind === 'bond' && <Row icon="unlock" label="Unstick" onClick={() => unstick([one.id])} />}
              {!anyElectronic && !onShaft && <Row icon="mirror" label="Mirror" onClick={() => edit.mirrorSelection('x')} />}
              <Row icon={one?.locked ? 'unlock' : 'lock'} label={one?.locked ? 'Unlock' : 'Lock'} keys={`${K}L`} onClick={edit.toggleLockSelection} />
              <Row icon="eyeOff" label="Hide" onClick={edit.hideSelection} />
              {hasSettings && <Row icon="sliders" label="Settings" onClick={() => ui.setInspectorMore(true)} />}
              {onShaft && <Row icon="trash" label="Delete" onClick={edit.deleteSelection} />}
            </div>
          </ToolPopover>
        </div>
      </div>
    </div>
  )
}

function ContextBar() {
  const objs = useSceneStore(useShallow((s) => selectedIdsOf(s).map((id) => s.objects.find((o) => o.id === id)).filter(Boolean)))
  const simActive = useUiStore((s) => s.simActive)
  // A tool that is on keeps the bar up, so it can always be switched off.
  const toolOn = useUiStore((s) => s.sliceToolActive)
  if (simActive || (!objs.length && !toolOn)) return null
  return <Bar objs={objs} />
}

export default memo(ContextBar)
