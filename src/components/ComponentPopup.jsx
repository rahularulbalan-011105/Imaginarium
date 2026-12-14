import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { objectManager } from '../managers/ObjectManager.js'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { sceneManager } from '../managers/SceneManager.js'
import { combatMass, combatTotalMass, isCatalogueWeight } from '../managers/physics/MassCalculator.js'
import { BUILD_MATERIALS, BUILD_MATERIAL_KEYS, buildMaterialOf } from '../combat/buildMaterials.js'
import { WEIGHT_LIMIT_KG, fmtWeight } from '../combat/battleSpec.js'
import { WeightBar } from './WeightMeter.jsx'
import { getComponentDef } from '../robot/componentRegistry.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { comIndicator } from '../managers/ComIndicator.js'
import { MOTORS, MOTOR_IDS, motorHostOf, motorOf } from '../utils/motors.js'
import { physicsPatch } from '../utils/componentSpec.js'

// ─────────────────────────────────────────────────────────────────────────────
// ComponentPopup — the floating properties card that opens next to the selected
// part: name · Part Type · Part weight (3 material cards) · Motor (moving parts only:
// 4 cards: speed and weight) · Cancel / Apply.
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
const LockIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={MUTED} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="5" y="11" width="14" height="9" rx="2" fill={MUTED} stroke="none" /><path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
)

function OptionCard({ on, onClick, icon, label, sub, title }) {
  return (
    <button type="button" role="radio" aria-checked={on} title={title} onClick={onClick}
      className="flex flex-col items-center justify-center rounded-xl transition-colors"
      style={{ height: 68, padding: '4px 2px', gap: 2, minWidth: 0, background: on ? ORANGE_BG : CARD_BG, border: `1.5px solid ${on ? ORANGE : 'transparent'}`, cursor: 'pointer' }}>
      {icon}
      <span style={{ fontSize: 12.5, fontWeight: 600, color: on ? ORANGE : '#374151', lineHeight: 1.2 }}>{label}</span>
      <span style={{ fontSize: 11, color: on ? ORANGE : MUTED, lineHeight: 1.2 }}>{sub}</span>
    </button>
  )
}

/** A weapon is one part to the player: its pieces change together. */
const piecesOf = (obj, objects) => {
  const root = obj.weaponAssembly || (obj.weaponId ? obj.id : null)
  return root ? objects.filter((o) => o.id === root || o.weaponAssembly === root) : [obj]
}

/** Make a part out of `key`. Shapes and motor housings re-weigh; catalogue parts scale. */
function withMaterial(o, key) {
  if (!key) return o
  const physics = { ...(o.physics ?? {}), material: key }
  if (isCatalogueWeight(o)) { if (key === 'plastic') delete physics.casing; else physics.casing = key }
  else delete physics.mass
  return { ...o, physics }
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
function MotorCard({ m, tone, on, onClick, weight }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onClick} title={`${m.label}: speed ×${m.speed}`}
      className="flex flex-col rounded-xl text-left transition-colors"
      style={{ padding: '6px 8px', gap: 1, minWidth: 0, background: on ? ORANGE_BG : CARD_BG, border: `1.5px solid ${on ? ORANGE : 'transparent'}`, cursor: 'pointer' }}>
      <span className="flex items-center" style={{ gap: 6 }}>
        <MotorIcon on={on} tone={tone} />
        <span className="truncate" style={{ fontSize: 12.5, fontWeight: 700, color: on ? ORANGE : INK }}>{m.label}</span>
      </span>
      {[['Speed', m.speedText], ['Weight', weight]].map(([k, v]) => (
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

  const [pendMat, setPendMat] = useState(null)
  const [pendMotor, setPendMotor] = useState(null)
  const [dismissedId, setDismissedId] = useState(null)
  const [applied, setApplied] = useState(false)
  const ref = useRef(null)
  const id = obj?.id
  const before = useRef(null)   // each touched part's physics when the dialog opened, for Undo

  // A new selection starts clean: pending choices belong to ONE part.
  useEffect(() => { setPendMat(null); setPendMotor(null); setDismissedId(null); setApplied(false); before.current = null }, [id])

  const visible = !!obj && !multi && !simActive && !inspectorOpen && dismissedId !== id && obj.visible !== false
  const attachments = useElectronicsStore((s) => s.attachments)
  const objectsAll = useSceneStore((s) => s.objects)
  // The part whose motor moves this one (null = it cannot move → no Motor section).
  const host = obj ? motorHostOf(obj, objectsAll, attachments) : null

  // A closed dialog comes back only when that same part is clicked again (the
  // selection does not change, so nothing else would reopen it).
  useEffect(() => {
    if (!dismissedId) return
    let from = null
    const down = (e) => { from = e.button === 0 && e.target.tagName === 'CANVAS' ? { x: e.clientX, y: e.clientY } : null }
    const up = (e) => {
      const mesh = objectManager.getMesh(dismissedId)
      if (mesh && from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) {
        const r = e.target.getBoundingClientRect(), ray = new THREE.Raycaster()
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), sceneManager.camera)
        if (ray.intersectObject(mesh, true).length) setDismissedId(null)
      }
      from = null
    }
    window.addEventListener('pointerdown', down, true); window.addEventListener('pointerup', up, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('pointerup', up, true) }
  }, [dismissedId])

  // ── placement ─────────────────────────────────────────────────────────────
  // Always on the RIGHT of the 3D view, directly under the View Cube (never over
  // it), whichever part is selected. It can be dragged away; a dragged card
  // stays where it was put until another part is selected.
  const manual = useRef(null)
  useEffect(() => { manual.current = null }, [id])

  useLayoutEffect(() => {
    if (!visible) return
    const el = ref.current
    if (!el) return
    let raf = 0, lastKey = ''
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const parent = el.offsetParent
      if (!parent) return
      const pr = parent.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight
      const kb = parent.querySelector('[data-viewcube]')?.getBoundingClientRect()   // the cube grows when its menu opens
      const m = manual.current
      const key = `${pr.width}|${pr.height}|${w}|${h}|${kb ? Math.round(kb.bottom) : 0}|${m ? `${m.x},${m.y}` : ''}`
      if (key === lastKey) return
      lastKey = key
      let left, top
      if (m) { left = m.x; top = m.y }
      else { left = pr.width - w - MARGIN - 4; top = (kb ? kb.bottom - pr.top : 0) + 6 }
      left = Math.max(MARGIN, Math.min(left, pr.width - w - MARGIN))
      if (!m) { el.style.maxHeight = `${Math.max(160, pr.height - top - MARGIN)}px`; top = Math.max(MARGIN, Math.min(top, pr.height - Math.min(h, pr.height - top - MARGIN) - MARGIN)) }
      else { el.style.maxHeight = `${pr.height - MARGIN * 2}px`; top = Math.max(MARGIN, Math.min(top, pr.height - h - MARGIN)) }
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
      el.style.visibility = 'visible'
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [visible, id, pendMat, pendMotor, !!host])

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

  // Weight of this part as the battle counts it, now and in each material.
  const pieces = obj ? piecesOf(obj, objectsAll) : []
  const weigh = (key) => combatTotalMass(pieces.map((o) => withMaterial(o, key)))
  const savedMat = buildMaterialOf(obj)?.key ?? null   // none chosen yet: no card lit
  const matSel = pendMat ?? savedMat
  const shownKg = obj ? weigh(pendMat) : 0
  const motorSel = host ? (pendMotor ?? motorOf(host).id) : null

  // The robot's weight now, and as it would be after Apply.
  const robot = useMemo(() => {
    if (!obj || !visible) return { now: 0, next: 0 }
    const asm = buildAssemblies().find((a) => a.memberIds.includes(obj.id))
    const members = (asm ? asm.memberIds : [obj.id]).map((i) => objectsAll.find((o) => o.id === i)).filter((o) => o && o.type !== 'note')
    const ids = new Set(piecesOf(obj, objectsAll).map((o) => o.id))
    const patched = members.map((o) => {
      let p = ids.has(o.id) ? withMaterial(o, pendMat) : o
      if (o.id === host?.id && pendMotor != null) p = { ...p, ...physicsPatch(p, { motor: pendMotor }) }
      return p
    })
    return { now: combatTotalMass(members), next: combatTotalMass(patched) }
  }, [obj, host, visible, pendMat, pendMotor, objectsAll])

  if (!visible) return null

  const dirty = pendMat != null || pendMotor != null
  const close = () => { setPendMat(null); setPendMotor(null); setDismissedId(id) }
  // A change that adds weight may not take the robot past the limit.
  // Only the change that would cross the line is refused: a robot already over can still be edited.
  const tooHeavy = dirty && robot.now <= WEIGHT_LIMIT_KG && robot.next > WEIGHT_LIMIT_KG
  const canUndo = !dirty && applied && !!before.current
  // Cancel drops the choice not yet applied; Undo puts back what Apply changed; else Close.
  const back = () => {
    if (dirty) { setPendMat(null); setPendMotor(null); return }
    if (!canUndo) { close(); return }
    for (const [partId, physics] of before.current) updateObject(partId, { physics })
    before.current = null
    setApplied(false)
    snapshot('Part properties')
    comIndicator.update()
    sceneManager.requestRender()
  }
  const apply = () => {
    if (dirty && !tooHeavy) {
      before.current ||= new Map()
      for (const o of [...pieces, host].filter(Boolean)) if (!before.current.has(o.id)) before.current.set(o.id, o.physics ?? {})
      // The material belongs to this part (all pieces of a weapon);
      // the motor belongs to the part that holds it (a wheel's host). One undo step.
      if (pendMat != null) for (const o of pieces) updateObject(o.id, { physics: withMaterial(o, pendMat).physics })
      if (pendMotor != null && host) {
        const fresh = useSceneStore.getState().objects.find((o) => o.id === host.id) ?? host   // after the write above
        updateObject(host.id, physicsPatch(fresh, { motor: pendMotor }))
      }
      snapshot('Part properties')
      comIndicator.update()
      sceneManager.requestRender()
      setApplied(true)
    }
    // Stay open: the new weight, load and performance are shown straight away.
    if (!tooHeavy) { setPendMat(null); setPendMotor(null) }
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
          title="What this part adds to your robot">
          <LockIcon />{fmtWeight(shownKg)}
        </span>
        {pendMat != null && <span style={{ fontSize: 12, color: MUTED }}>instead of {fmtWeight(weigh(null))}</span>}
      </div>
      <div style={{ fontSize: 15, fontWeight: 700, marginTop: 10 }}>Build with</div>
      <div role="radiogroup" aria-label="Build with" className="grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6, marginTop: 7 }}>
        {BUILD_MATERIAL_KEYS.map((k) => {
          const m = BUILD_MATERIALS[k]
          return (
            <OptionCard key={k} on={matSel === k} label={m.label} title={`${m.label}: ${m.blurb}. ${m.hint}`}
              icon={<span style={{ width: 18, height: 18, borderRadius: 4, background: m.swatch, border: '1px solid rgba(0,0,0,.2)' }} />}
              sub={fmtWeight(weigh(k === savedMat ? null : k))}
              onClick={() => setPendMat(k === savedMat ? null : k)} />
          )
        })}
      </div>
      <div style={{ fontSize: 11, color: MUTED, marginTop: 4 }}>Heavier is tougher, but slower.</div>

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
                weight={fmtWeight(combatMass({ ...host, physics: { ...host.physics, motor: k } }))}
                onClick={() => setPendMotor(k === motorOf(host).id ? null : k)} />
            ))}
          </div>
        </>
      )}

      <div style={{ marginTop: 10 }}><WeightBar kg={dirty ? robot.next : robot.now} /></div>
      {tooHeavy && <div style={{ marginTop: 4, fontSize: 12, color: '#B91C1C', fontWeight: 600 }}>Pick something lighter to apply this change.</div>}

      {/* Footer */}
      <div style={{ borderTop: `1px solid ${LINE}`, marginTop: 10, paddingTop: 10 }} className="grid grid-cols-2" >
        <button type="button" onClick={back} className="rounded-xl"
          style={{ height: 38, marginRight: 5, background: '#fff', border: `1px solid ${LINE}`, fontSize: 14, fontWeight: 600, color: '#374151' }}>{dirty ? 'Cancel' : canUndo ? 'Undo' : 'Close'}</button>
        <button type="button" onClick={apply} disabled={!dirty || tooHeavy} className="rounded-xl"
          style={{ height: 38, marginLeft: 5, background: ORANGE, color: '#fff', fontSize: 14, fontWeight: 700, border: 'none', opacity: dirty && !tooHeavy ? 1 : 0.45, cursor: dirty && !tooHeavy ? 'pointer' : 'default' }}>{tooHeavy ? 'Too heavy' : applied && !dirty ? 'Applied ✓' : 'Apply'}</button>
      </div>
    </div>
  )
}

export default memo(ComponentPopup)
