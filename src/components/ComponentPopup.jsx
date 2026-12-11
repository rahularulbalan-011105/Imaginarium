import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { usePhysicsStore } from '../stores/physicsStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { sceneManager } from '../managers/SceneManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { effectiveMass, getMassForObject } from '../managers/physics/MassCalculator.js'
import { getComponentDef } from '../robot/componentRegistry.js'
import { motorMassDelta } from '../utils/motors.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { wheelWorldRadius } from '../utils/wheels.js'
import { jointSummary } from '../utils/jointLoad.js'
import { MOTORS, MOTOR_IDS, motorHostOf, motorOf } from '../utils/motors.js'
import { WEIGHT_OPTIONS, weightOptionOf, physicsPatch } from '../utils/componentSpec.js'

// ─────────────────────────────────────────────────────────────────────────────
// ComponentPopup — the floating properties card that opens next to the selected
// part: name · Part Type · Part weight (4 cards) · Motor (moving parts only:
// 4 cards + live speed / torque / load summary) · Cancel / Apply.
// There is no speed dial: speed and torque come from the chosen motor
// (utils/motors.js) and the load it has to move (utils/jointLoad.js).
//
// Choices are PENDING until Apply. Apply writes obj.physics.mass (kg) and the
// motor's obj.physics.motor through the normal store action + undo snapshot, so
// the drive / articulated physics pick them up the next time Simulate builds
// (the popup is hidden while simulating, like the other inspector). Cancel / ×
// throw the pending choices away. A wheel edits the motor it sits on.
//
// It is white in both themes (fixed colours, like text on the 3D canvas).
// ─────────────────────────────────────────────────────────────────────────────

const ORANGE = '#F97316', ORANGE_BG = '#FFF3E8', ORANGE_BADGE = '#FFE7D2'
const INK = '#111827', MUTED = '#6B7280', LINE = '#E5E7EB', CARD_BG = '#F4F5F7'
const W = 316, GAP = 14, MARGIN = 8

const SHAPE_LABEL = { box: 'Cube', rectprism: 'Long box', cylinder: 'Cylinder', sphere: 'Sphere', cone: 'Cone', plane: 'Plane', torus: 'Torus', capsule: 'Capsule', text: 'Text' }
const prettyType = (t) => String(t ?? 'part').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase())
const partLabel = (o) => SHAPE_LABEL[o.type] ?? getComponentDef(o.type)?.label ?? prettyType(o.type)
const MOTORISH = new Set(['motor', 'motor_bo', 'motor_dc', 'dc_motor', 'motor_enc', 'servo_cr'])

// ── small inline icons (no icon lib in this app) ────────────────────────────
function CubeIcon({ size = 20, color = '#3B82F6' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7z" fill={color} />
      <path d="M12 2.5 20.5 7 12 11.5 3.5 7z" fill="#fff" opacity=".28" />
      <path d="M12 11.5v10" stroke="#000" opacity=".14" strokeWidth="1" />
    </svg>
  )
}
function WeightIcon({ on, tone }) {
  const c = on ? ORANGE : '#8A94A6'
  const fill = on ? '#FDBA74' : ['#CBD5E1', '#B6C0CF', '#A3AFC0', '#8E9BB0'][tone]
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden>
      <path d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7z" fill={fill} stroke={c} strokeWidth="1" strokeLinejoin="round" />
      <path d="M12 2.5 20.5 7 12 11.5 3.5 7z" fill="#fff" opacity=".35" />
    </svg>
  )
}
const LockIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={MUTED} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="5" y="11" width="14" height="9" rx="2" fill={MUTED} stroke="none" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
)

function OptionCard({ on, onClick, icon, label, sub, title }) {
  return (
    <button type="button" role="radio" aria-checked={on} title={title} onClick={onClick}
      className="flex flex-col items-center justify-center rounded-xl transition-colors"
      style={{
        height: 62, padding: '4px 2px', gap: 0, minWidth: 0,
        background: on ? ORANGE_BG : CARD_BG,
        border: `1.5px solid ${on ? ORANGE : 'transparent'}`,
        cursor: 'pointer',
      }}>
      <span style={{ height: 24, display: 'flex', alignItems: 'center' }}>{icon}</span>
      <span style={{ fontSize: 12.5, fontWeight: 500, color: on ? ORANGE : '#374151', lineHeight: 1.2 }}>{label}</span>
      <span style={{ fontSize: 11, color: on ? ORANGE : MUTED, lineHeight: 1.2 }}>{sub}</span>
    </button>
  )
}

const fmtKg = (kg) => `${(Math.round(kg * 100) / 100).toString().replace(/(\.\d)$/, '$10')} kg`
const fmtNum = (v) => (v >= 100 ? String(Math.round(v)) : v >= 10 ? v.toFixed(1) : v.toFixed(2))

/** Real-data context for the motor summary, with the pending weight / motor applied. */
function summaryContext(obj, host, pendKg, pendMotor) {
  const { objects } = useSceneStore.getState()
  const attachments = useElectronicsStore.getState().attachments ?? {}
  const { gravity, rollingFriction } = usePhysicsStore.getState()
  const patched = objects.map((o) => {
    let p = o
    if (o.id === obj.id && pendKg != null) p = { ...p, physics: { ...p.physics, mass: pendKg } }
    if (o.id === host.id && pendMotor != null) p = { ...p, physics: { ...p.physics, motor: pendMotor } }
    return p
  })
  const asm = buildAssemblies().find((a) => a.memberIds.includes(host.id))
  const ctx = {
    objects: patched, memberIds: asm ? asm.memberIds : [host.id], attachments, gravity, rollingFriction,
    bonds: Object.values(useRigidStore.getState().bonds ?? {}), massOf: effectiveMass,
  }
  const wheel = objects.find((o) => o.type === 'wheel' && attachments[o.id] === host.id)
  if (wheel) {
    const mesh = objectManager.getMesh(wheel.id)
    ctx.wheelRadiusM = wheelWorldRadius(wheel, mesh ? mesh.getWorldScale(new THREE.Vector3()) : wheel.scale) / 100
  }
  return ctx
}

function MotorIcon({ on, tone }) {
  const c = on ? ORANGE : '#6B7280', body = on ? '#FDBA74' : ['#CBD5E1', '#B6C0CF', '#8E9BB0', '#A3AFC0'][tone]
  const w = [12, 16, 20, 18][tone]                      // drawn size follows the motor's weight
  return (
    <svg width="34" height="24" viewBox="0 0 34 24" aria-hidden>
      <rect x="4" y={12 - w / 2} width="18" height={w} rx="3" fill={body} stroke={c} strokeWidth="1.2" />
      <rect x="22" y="10" width="9" height="4" rx="1.5" fill={c} />
      <rect x="7" y={12 - w / 2 + 3} width="3" height={w - 6} rx="1" fill="#fff" opacity=".45" />
    </svg>
  )
}
function MotorCard({ m, tone, on, onClick }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} title={`${m.label}: speed ×${m.speed}, torque ×${m.torque} of the part's rated motor`}
      className="flex flex-col rounded-xl text-left transition-colors"
      style={{ padding: '6px 8px', gap: 1, minWidth: 0, background: on ? ORANGE_BG : CARD_BG, border: `1.5px solid ${on ? ORANGE : 'transparent'}`, cursor: 'pointer' }}>
      <span className="flex items-center" style={{ gap: 6 }}>
        <MotorIcon on={on} tone={tone} />
        <span className="truncate" style={{ fontSize: 12.5, fontWeight: 700, color: on ? ORANGE : INK }}>{m.label}</span>
      </span>
      {[['Speed', m.speedText], ['Torque', m.torqueText], ['Weight', m.weightText]].map(([k, v]) => (
        <span key={k} className="flex justify-between" style={{ fontSize: 11, lineHeight: 1.25, color: MUTED }}>
          <span>{k}</span><span style={{ color: on ? ORANGE : '#374151', fontWeight: 500 }}>{v}</span>
        </span>
      ))}
    </button>
  )
}

function ComponentPopup() {
  const obj = useSceneStore((s) => s.objects.find((o) => o.id === s.selectedId))
  const multi = useSceneStore((s) => selectedIdsOf(s).length > 1 || !!s.secondaryId)
  const updateObject = useSceneStore((s) => s.updateObject)
  const simActive = useUiStore((s) => s.simActive)
  const inspectorOpen = useUiStore((s) => s.cardOpen || s.inspectorMore)
  useElectronicsStore((s) => s.attachments)
  useRigidStore((s) => s.bonds)
  const { snapshot } = useHistory()

  const [pendKg, setPendKg] = useState(null)
  const [pendMotor, setPendMotor] = useState(null)
  const [dismissedId, setDismissedId] = useState(null)
  const ref = useRef(null)
  const id = obj?.id

  // A new selection starts clean: pending choices belong to ONE part.
  useEffect(() => { setPendKg(null); setPendMotor(null); setDismissedId(null) }, [id])

  const visible = !!obj && !multi && !simActive && !inspectorOpen && dismissedId !== id && obj.visible !== false
  const attachments = useElectronicsStore((s) => s.attachments)
  const objectsAll = useSceneStore((s) => s.objects)
  // The part whose motor moves this one (null = it cannot move → no Motor section).
  const host = obj ? motorHostOf(obj, objectsAll, attachments) : null

  // ── placement ─────────────────────────────────────────────────────────────
  // The card must never sit on the model. It is placed beside the WHOLE robot
  // (the selected part's assembly), on whichever side / corner of the viewport
  // covers the least of it; it follows the camera, and can be dragged away
  // (a dragged card stays where it was put until another part is selected).
  const manual = useRef(null)
  useEffect(() => { manual.current = null }, [id])

  useLayoutEffect(() => {
    if (!visible) return
    const el = ref.current
    if (!el) return
    const asm = buildAssemblies().find((a) => a.memberIds.includes(id))
    const meshes = (asm && asm.memberIds.length > 1 ? asm.memberIds : [id]).map((m) => objectManager.getMesh(m)).filter(Boolean)
    const box = new THREE.Box3(), tmp = new THREE.Box3(), v = new THREE.Vector3()
    const lastC = new THREE.Matrix4(), lastP = new THREE.Matrix4(), lastM = new THREE.Matrix4()
    let raf = 0, lastKey = '', cached = false, prevPick = null

    const screenRect = (b, pr, cam) => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, front = false
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(cam)
        if (v.z < 1) front = true
        const sx = ((v.x + 1) / 2) * pr.width, sy = ((1 - v.y) / 2) * pr.height
        x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy)
      }
      return { x0, x1, y0, y1, front }
    }
    const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0))

    const tick = () => {
      raf = requestAnimationFrame(tick)
      const cam = sceneManager.camera, parent = el.offsetParent, own = objectManager.getMesh(id)
      if (!cam || !parent || !own) { el.style.visibility = 'hidden'; return }
      const pr = parent.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight
      if (manual.current) {                                     // dragged by the user
        const m = manual.current
        const left = Math.max(MARGIN, Math.min(m.x, pr.width - w - MARGIN)), top = Math.max(MARGIN, Math.min(m.y, pr.height - h - MARGIN))
        el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`; el.style.visibility = 'visible'
        return
      }
      own.updateWorldMatrix(true, false)
      const key = `${pr.width}|${pr.height}|${w}|${h}`
      if (cached && lastM.equals(own.matrixWorld) && lastC.equals(cam.matrixWorld) && lastP.equals(cam.projectionMatrix) && key === lastKey) return
      lastM.copy(own.matrixWorld); lastC.copy(cam.matrixWorld); lastP.copy(cam.projectionMatrix); lastKey = key; cached = true

      box.makeEmpty()
      for (const m of meshes) { m.updateWorldMatrix(true, false); box.union(tmp.setFromObject(m)) }
      const R = screenRect(box, pr, cam)                         // whole robot on screen
      const S = screenRect(tmp.setFromObject(own), pr, cam)      // the selected part
      const clampX = (x) => Math.max(MARGIN, Math.min(x, pr.width - w - MARGIN))
      const clampY = (y) => Math.max(MARGIN, Math.min(y, pr.height - h - MARGIN))
      // Keep-out: the View Cube (top-right) and its toggle must never be covered.
      const kEl = el.offsetParent.querySelector('[data-viewcube]')
      const kb = kEl?.getBoundingClientRect()
      const K = kb ? { x0: kb.left - pr.left - 8, x1: kb.right - pr.left + 8, y0: kb.top - pr.top - 4, y1: kb.bottom - pr.top + 4 } : null
      const rect = (c) => ({ x0: c[0], x1: c[0] + w, y0: c[1], y1: c[1] + h })
      const cy = clampY((S.y0 + S.y1) / 2 - h / 2)
      const cands = {
        right:  [clampX(R.x1 + GAP), cy], left: [clampX(R.x0 - GAP - w), cy],
        partR:  [clampX(S.x1 + GAP), cy], partL: [clampX(S.x0 - GAP - w), cy],
        topR:   [pr.width - w - MARGIN, MARGIN], topL: [MARGIN, MARGIN],
        botR:   [pr.width - w - MARGIN, pr.height - h - MARGIN], botL: [MARGIN, pr.height - h - MARGIN],
      }
      // A spot under the View Cube slides down to just below it.
      if (K) for (const c of Object.values(cands)) if (overlap(rect(c), K) > 0) c[1] = clampY(K.y1 + 4)
      const scoreOf = (c) => overlap(rect(c), R) * 4 + overlap(rect(c), S) * 8 + (K ? overlap(rect(c), K) * 20 : 0)
        + Math.hypot(c[0] + w / 2 - (S.x0 + S.x1) / 2, c[1] + h / 2 - (S.y0 + S.y1) / 2) * 0.05   // closer to the part is nicer
      // The right-hand side is the home position: take the first right-side spot that
      // leaves the robot and the View Cube clear, then the left side; only if every spot
      // covers something, the least-covering one.
      const clear = (c) => overlap(rect(c), R) <= 0.04 * w * h && (!K || overlap(rect(c), K) === 0)
      const ORDER = ['right', 'partR', 'topR', 'botR', 'left', 'partL', 'topL', 'botL']
      let best = ORDER.find((k) => clear(cands[k]))
      if (!best) { let bs = Infinity; for (const k of ORDER) { const sc = scoreOf(cands[k]); if (sc < bs) { bs = sc; best = k } } }
      // Hysteresis: while orbiting, keep the previous spot as long as it is still clear.
      if (prevPick && prevPick !== best && clear(cands[prevPick]) && ORDER.indexOf(prevPick) < 4) best = prevPick
      const [left, top] = cands[best]
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
      el.style.visibility = R.front || S.front ? 'visible' : 'hidden'
      prevPick = best
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [visible, id, pendKg, pendMotor, !!host, objectsAll])

  const startDrag = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return
    const el = ref.current
    if (!el) return
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform) ?? [0, 0, 0]
    const ox = e.clientX - Number(m[1]), oy = e.clientY - Number(m[2])
    const move = (ev) => { manual.current = { x: ev.clientX - ox, y: ev.clientY - oy } }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
    e.preventDefault()
  }

  // Part weight = the part itself (the motor's weight is shown on the Motor cards).
  const savedKg = obj ? effectiveMass(obj) - motorMassDelta(obj) : 0
  const shownKg = pendKg ?? savedKg
  const weightSel = pendKg != null ? (WEIGHT_OPTIONS.find((w) => w.kg === pendKg) ?? null) : weightOptionOf(obj)
  const motorSel = host ? (pendMotor ?? motorOf(host).id) : null

  const sum = useMemo(() => {
    if (!obj || !host || !visible) return null
    try { return jointSummary(pendMotor != null ? { ...host, physics: { ...host.physics, motor: pendMotor } } : host, summaryContext(obj, host, pendKg, pendMotor)) } catch { return null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obj, host, visible, pendKg, pendMotor, objectsAll, attachments])

  if (!visible) return null

  const dirty = pendKg != null || pendMotor != null
  const close = () => { setPendKg(null); setPendMotor(null); setDismissedId(id) }
  const apply = () => {
    if (dirty) {
      // Weight belongs to this part; the motor belongs to the part that holds it (a wheel's host).
      if (pendKg != null) updateObject(id, physicsPatch(obj, { weightKg: pendKg }))
      if (pendMotor != null && host) {
        const fresh = useSceneStore.getState().objects.find((o) => o.id === host.id) ?? host   // after the weight write above
        updateObject(host.id, physicsPatch(fresh, { motor: pendMotor }))
      }
      snapshot('Part properties')
      sceneManager.requestRender()
    }
    setPendKg(null); setPendMotor(null); setDismissedId(id)
  }

  return (
    <div ref={ref} role="dialog" aria-label={`${obj.name} properties`} data-component-popup
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Escape') close(); e.stopPropagation() }}
      className="absolute left-0 top-0 pointer-events-auto select-none"
      style={{
        width: `min(${W}px, calc(100% - ${MARGIN * 2}px))`, zIndex: 26, visibility: 'hidden', willChange: 'transform',
        background: '#fff', color: INK, borderRadius: 18, padding: '12px 14px 12px',
        boxShadow: '0 12px 36px rgba(15,23,42,.16), 0 2px 8px rgba(15,23,42,.08)', border: `1px solid ${LINE}`,
        fontFamily: 'inherit', maxHeight: `calc(100% - ${MARGIN * 2}px)`, overflowY: 'auto',
      }}>
      {/* Header */}
      <div className="flex items-center" style={{ gap: 10, cursor: 'move' }} onPointerDown={startDrag} title="Drag to move">
        <div className="truncate" style={{ fontSize: 16, fontWeight: 700, minWidth: 0 }} title={obj.name}>{obj.name}</div>
        <span style={{ background: ORANGE_BADGE, color: ORANGE, fontSize: 12, fontWeight: 600, padding: '3px 11px', borderRadius: 999, flexShrink: 0 }}>Selected</span>
        <button type="button" onClick={close} aria-label="Close" title="Close (discards changes)"
          className="ml-auto flex items-center justify-center rounded-md" style={{ width: 26, height: 26, color: '#374151', flexShrink: 0 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M17.500 6.500 6.500 17.500M6.500 6.500l11 11" /></svg>
        </button>
      </div>

      {/* Part Type */}
      <div style={{ fontSize: 13, fontWeight: 500, color: MUTED, marginTop: 10 }}>Part Type</div>
      <div className="flex items-center" style={{ gap: 8, marginTop: 4 }}>
        <CubeIcon color={obj.color || '#3B82F6'} />
        <span style={{ fontSize: 15, fontWeight: 700 }}>{partLabel(obj)}</span>
      </div>

      {/* Weight */}
      <div className="flex items-center" style={{ marginTop: 10, gap: 10 }}>
        <span style={{ fontSize: 15, fontWeight: 700 }}>Part weight</span>
        <span className="flex items-center ml-1" style={{ gap: 7, background: CARD_BG, borderRadius: 10, padding: '6px 12px', fontSize: 13, color: '#374151', fontWeight: 500 }}
          title="Mass of this part (the motor weighs extra — see Motor)">
          <LockIcon />{fmtKg(shownKg)}
        </span>
      </div>
      <div role="radiogroup" aria-label="Part weight" className="grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6, marginTop: 7 }}>
        {WEIGHT_OPTIONS.map((w, i) => (
          <OptionCard key={w.id} on={weightSel?.id === w.id} icon={<WeightIcon on={weightSel?.id === w.id} tone={i} />}
            label={w.label} sub={`(${w.kg.toFixed(1)} kg)`} title={`Set this part's mass to ${w.kg} kg`}
            onClick={() => setPendKg(Math.abs(w.kg - savedKg) < 1e-9 ? null : w.kg)} />
        ))}
      </div>

      {/* Motor — only parts that move */}
      {host && (
        <>
          <div className="flex items-center" style={{ marginTop: 10, gap: 8 }}>
            <span style={{ fontSize: 15, fontWeight: 700 }}>Motor</span>
            {host.id !== obj.id && <span className="truncate" style={{ fontSize: 12, color: MUTED }}>runs from {host.name}</span>}
          </div>
          <div role="radiogroup" aria-label="Motor" className="grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, marginTop: 7 }}>
            {MOTOR_IDS.map((k, i) => (
              <MotorCard key={k} m={MOTORS[k]} tone={i} on={motorSel === k}
                onClick={() => setPendMotor(k === motorOf(host).id ? null : k)} />
            ))}
          </div>
          {sum && (
            <div style={{ marginTop: 8, background: CARD_BG, borderRadius: 10, padding: '6px 10px', fontSize: 12 }} aria-live="polite">
              {[
                ['Speed', `${fmtNum(sum.speed)} ${sum.unit}`],
                ['Torque', `${fmtNum(sum.torqueNm)} N·m`],
                ['Total joint load', `${fmtNum(sum.loadKg)} kg · ${fmtNum(sum.loadNm)} N·m`],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between" style={{ lineHeight: 1.5 }}>
                  <span style={{ color: MUTED }}>{k}</span><span style={{ fontWeight: 600, color: sum.weak && k !== 'Speed' ? '#B91C1C' : INK }}>{v}</span>
                </div>
              ))}
            </div>
          )}
          {sum?.weak && (
            <div role="alert" style={{ marginTop: 8, fontSize: 12, color: '#B91C1C', fontWeight: 500 }}>
              Motor may be too weak for this load{sum.stalled ? ' — it will stall' : ' — it will move slowly'}.
            </div>
          )}
        </>
      )}

      {/* Footer */}
      <div style={{ borderTop: `1px solid ${LINE}`, marginTop: 10, paddingTop: 10 }} className="grid grid-cols-2" >
        <button type="button" onClick={close} className="rounded-xl"
          style={{ height: 38, marginRight: 5, background: '#fff', border: `1px solid ${LINE}`, fontSize: 14, fontWeight: 600, color: '#374151' }}>Cancel</button>
        <button type="button" onClick={apply} className="rounded-xl"
          style={{ height: 38, marginLeft: 5, background: ORANGE, color: '#fff', fontSize: 14, fontWeight: 700, border: 'none', opacity: dirty ? 1 : 0.9 }}>Apply</button>
      </div>
    </div>
  )
}

export default memo(ComponentPopup)
