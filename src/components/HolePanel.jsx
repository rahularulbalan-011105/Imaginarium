import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { sceneManager } from '../managers/SceneManager.js'
import { visibleBox } from '../managers/attach.js'
import { applyHoles, pendingHoles, setHoleSettings } from '../managers/holeTool.js'
import { useHoleDragMessage } from '../managers/holeDrag.js'
import { HOLE_SHAPES } from '../utils/holeShapes.js'

// Controls of the Hole tool — a card that floats beside the model being cut
// (to its right, or its left when there is no room), joined to it by a thin
// line: hole shape, width, depth, Apply Hole and Done. It follows the model
// and the camera. Same look as the Slide / Rotate card (AttachAdjust): the
// theme's hud-card, segmented picker and round buttons.
const round = (v) => Math.round(v * 100) / 100
const CARD_W = 264
const GAP = 84       // between the model's outline and the card: room for size labels
const RAIL = 220      // the tool column on the left of the view
const CUBE = { w: 150, h: 170 }   // the view cube, top right

// One small outline per hole shape, for the segmented picker.
const SHAPE_ICON = {
  round: <circle cx="10" cy="10" r="6.5" />,
  square: <rect x="3.5" y="3.5" width="13" height="13" rx="1.5" />,
  hexagon: <path d="M6.2 3.5h7.6L17.6 10l-3.8 6.5H6.2L2.4 10z" />,
  triangle: <path d="M10 3.5l7 12.5H3z" />,
  slot: <rect x="2" y="6" width="16" height="8" rx="4" />,
}

const fieldCls = 'w-full h-8 rounded-[10px] px-2 text-[12.5px] text-center bg-[rgb(var(--g-800))] border border-[rgb(var(--g-700))] outline-none focus:border-orange-500'

function Field({ label, children }) {
  return (
    <label className="flex-1 flex flex-col gap-1 min-w-0">
      <span className="text-[11px] font-medium text-[rgb(var(--g-500))] pl-1">{label}</span>
      {children}
    </label>
  )
}

export default function HolePanel() {
  const targetId = useUiStore((s) => s.holeTargetId)
  const shape = useUiStore((s) => s.holeShape)
  const width = useUiStore((s) => s.holeWidth)
  const depth = useUiStore((s) => s.holeDepth)
  const setHoleTool = useUiStore((s) => s.setHoleTool)
  const objects = useSceneStore((s) => s.objects)
  const selected = useSceneStore((s) => s.objects.find((o) => o.id === s.selectedId))
  const target = objects.find((o) => o.id === targetId)
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)
  const dragMessage = useHoleDragMessage((s) => s.message)
  const cardRef = useRef(null)
  const lineRef = useRef(null)
  const dotRef = useRef(null)

  // The newest word wins: a drag's result replaces what Apply Hole said.
  useEffect(() => { setMessage(dragMessage) }, [dragMessage])
  useEffect(() => () => useHoleDragMessage.setState({ message: null }), [])

  // The model was deleted, or undo took it away: the tool has nothing to work on.
  useEffect(() => { if (!target) setHoleTool(false) }, [target, setHoleTool])
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) setHoleTool(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setHoleTool])

  // Keep the card beside the model. Only the model's outline is followed (not
  // its holes), so resizing or dragging a hole never moves the card under the
  // pointer; moving the model, orbiting or zooming does.
  const hasTarget = !!target
  useEffect(() => {
    if (!hasTarget) return
    let frame, last = ''
    const corner = new THREE.Vector3()
    const place = () => {
      frame = requestAnimationFrame(place)
      const el = cardRef.current, host = el?.parentElement, line = lineRef.current, dot = dotRef.current
      if (!el || !host || !line || !dot) return
      const box = visibleBox([targetId])
      const cam = sceneManager.camera, w = host.clientWidth, h = host.clientHeight
      const cw = el.offsetWidth, ch = el.offsetHeight
      const key = [...cam.matrixWorld.elements, ...cam.projectionMatrix.elements, w, h, cw, ch,
        ...(box.isEmpty() ? [] : [...box.min.toArray(), ...box.max.toArray()])].map((v) => v.toFixed(3)).join()
      if (key === last) return
      last = key

      // The model's outline on screen.
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, behind = false
      if (!box.isEmpty()) {
        for (let i = 0; i < 8; i++) {
          corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam)
          if (corner.z > 1) behind = true
          const x = ((corner.x + 1) / 2) * w, y = ((1 - corner.y) / 2) * h
          left = Math.min(left, x); right = Math.max(right, x)
          top = Math.min(top, y); bottom = Math.max(bottom, y)
        }
      }
      const onScreen = !box.isEmpty() && !behind && right > 0 && left < w && bottom > 0 && top < h
      const cy = Math.min(Math.max((top + bottom) / 2, 8), h - 8)
      const clampY = (y) => Math.min(Math.max(y, 8), h - ch - 8)

      let x, y, side = null
      if (onScreen && right + GAP + cw <= w - 8) {
        x = right + GAP; side = 'right'
      } else if (onScreen && left - GAP - cw >= RAIL) {
        x = left - GAP - cw; side = 'left'
      }
      if (side) {
        y = clampY(cy - ch / 2)
        // Under the view cube: drop below it.
        if (x + cw > w - CUBE.w && y < CUBE.h) y = clampY(CUBE.h)
      } else {
        // The model fills the view or is off screen: the lower right corner.
        x = w - cw - 12; y = h - ch - 40
      }
      el.style.left = `${x}px`
      el.style.top = `${y}px`

      // The thin line from the model's side to the card.
      if (side) {
        const ax = side === 'right' ? right : left
        const bx = side === 'right' ? x : x + cw
        const by = Math.min(Math.max(cy, y + 18), y + ch - 18)
        line.setAttribute('x1', ax); line.setAttribute('y1', cy)
        line.setAttribute('x2', bx); line.setAttribute('y2', by)
        dot.setAttribute('cx', ax); dot.setAttribute('cy', cy)
        line.style.display = dot.style.display = ''
      } else {
        line.style.display = dot.style.display = 'none'
      }
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [hasTarget, targetId])

  if (!target) return null
  const hole = selected?.isHole ? selected : null
  const count = pendingHoles(targetId, objects).length
  const shownShape = hole?.holeShape ?? shape
  const shownWidth = hole ? round(Math.abs(hole.scale.x) * 2) : width

  const change = (patch) => { setMessage(null); setHoleSettings(patch) }
  const apply = async () => {
    setBusy(true)
    setMessage(null)
    await new Promise((r) => setTimeout(r, 20))   // let "Cutting…" paint first
    try {
      const res = await applyHoles(targetId)
      setMessage(res.message)
    } catch (e) {
      // e.g. the cutting code failed to load: say so instead of hanging on "Cutting…"
      console.error('[hole] apply failed:', e)
      setMessage('The hole could not be cut. Nothing was changed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <svg className="absolute inset-0 w-full h-full pointer-events-none z-[25]" aria-hidden="true">
        <line ref={lineRef} stroke="#F97316" strokeWidth="1.5" strokeDasharray="4 3" style={{ display: 'none' }} />
        <circle ref={dotRef} r="4" fill="#F97316" stroke="#fff" strokeWidth="1.5" style={{ display: 'none' }} />
      </svg>
      <div ref={cardRef} role="group" aria-label="Hole tool"
        className="hud-card absolute z-[26] flex flex-col gap-2.5 select-none"
        style={{ left: -9999, top: 0, width: CARD_W }}
        onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
        <span className="text-[12px] leading-snug text-center text-[rgb(var(--g-400))] px-1" aria-live="polite">
          {message ?? (count
            ? 'Drag a hole to move it, or resize and turn it. Click the model to add another.'
            : `Click on ${target.name} to place a hole. Drag a hole to move it.`)}
        </span>
        <div className="ui-seg" role="radiogroup" aria-label="Hole shape">
          {HOLE_SHAPES.map((s) => (
            <button key={s.id} role="radio" aria-checked={shownShape === s.id} aria-selected={shownShape === s.id}
              aria-label={s.label} title={s.label} className="flex items-center justify-center"
              onClick={() => change({ holeShape: s.id })}>
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
                {SHAPE_ICON[s.id]}
              </svg>
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <Field label="Width">
            <input type="number" min="0.1" step="0.1" className={fieldCls} value={shownWidth}
              onChange={(e) => { const v = parseFloat(e.target.value); if (v > 0) change({ holeWidth: v }) }} />
          </Field>
          <Field label="Depth">
            <input type="number" min="0.1" step="0.1" className={fieldCls} value={depth ?? ''} placeholder="Through"
              title="Leave empty to cut right through the model"
              onChange={(e) => { const v = parseFloat(e.target.value); change({ holeDepth: v > 0 ? v : null }) }} />
          </Field>
        </div>
        <div className="flex gap-2 pt-0.5">
          <button onClick={apply} disabled={busy || !count}
            className="hud-btn hud-btn-primary flex-1 !h-9 !text-[13px] disabled:opacity-40 disabled:cursor-not-allowed">
            {busy ? 'Cutting…' : `Apply Hole${count ? ` (${count})` : ''}`}
          </button>
          <button onClick={() => setHoleTool(false)} className="hud-btn !h-9 !text-[13px]">Done</button>
        </div>
      </div>
    </>
  )
}
