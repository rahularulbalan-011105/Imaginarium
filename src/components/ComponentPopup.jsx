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
import { effectiveMass, combatMass, combatTotalMass, isCatalogueWeight } from '../managers/physics/MassCalculator.js'
import { getComponentDef } from '../robot/componentRegistry.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { wheelWorldRadius } from '../utils/wheels.js'
import { jointSummary } from '../utils/jointLoad.js'
import { comIndicator } from '../managers/ComIndicator.js'
import { MOTORS, MOTOR_IDS, motorHostOf, motorOf } from '../utils/motors.js'
import { WEIGHT_OPTIONS, weightOptionOf, physicsPatch } from '../utils/componentSpec.js'
import { BUILD_MATERIALS, BUILD_MATERIAL_KEYS, DEFAULT_BUILD_MATERIAL, buildMaterialOf, materialSelectable } from '../combat/buildMaterials.js'
import { WEIGHT_LIMIT_KG, fmtWeight } from '../combat/battleSpec.js'
import { WeightBar } from './WeightMeter.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// ComponentPopup — the floating properties card that opens next to the selected
// part: name and type · Material · Part weight · Motor (moving parts only, with
// live speed / torque summary) · robot weight bar · Cancel / Apply. Compact on
// purpose: it must fit the 3D view without scrolling.
// There is no speed dial: speed and torque come from the chosen motor
// (utils/motors.js) and the load it has to move (utils/jointLoad.js).
//
// Choices are PENDING until Apply. Apply writes obj.physics.mass (kg), the
// material (every piece of a weapon together) and the motor's
// obj.physics.motor through the normal store action + undo snapshot, so the
// drive / articulated physics pick them up the next time Simulate builds (the
// popup is hidden while simulating, like the other inspector). Cancel / ×
// throw the pending choices away. Apply also closes the card; clicking the same
// part again reopens it. A wheel edits the motor it sits on.
// Weights are shown as the battle counts them (combatMass), so the part weight,
// the motor weights and the bar agree; a change that would take the robot past
// the weight limit cannot be applied.
//
// It is white in both themes (fixed colours, like text on the 3D canvas).
// ─────────────────────────────────────────────────────────────────────────────

const ORANGE = '#F97316', ORANGE_BG = '#FFF3E8'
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

/** One compact choice button (material / weight / motor). */
function Chip({ on, onClick, title, children, style, ...rest }) {
  return (
    <button type="button" role="radio" aria-checked={on} title={title} onClick={onClick} {...rest}
      className="flex items-center justify-center rounded-lg transition-colors"
      style={{ minWidth: 0, minHeight: 34, padding: '3px 4px', gap: 6, background: on ? ORANGE_BG : CARD_BG, border: `1.5px solid ${on ? ORANGE : 'transparent'}`, color: on ? ORANGE : '#374151', cursor: 'pointer', ...style }}>
      {children}
    </button>
  )
}

const fmtNum = (v) => (v >= 100 ? String(Math.round(v)) : v >= 10 ? v.toFixed(1) : v.toFixed(2))

/** A weapon is one part to the player: its pieces change material together. */
const piecesOf = (obj, objects) => {
  const root = obj.weaponAssembly || (obj.weaponId ? obj.id : null)
  return root ? objects.filter((o) => o.id === root || o.weaponAssembly === root) : [obj]
}

/** Make a part out of `key`. Shapes and motor housings re-weigh; catalogue parts (boards, weapons) scale. */
function withMaterial(o, key) {
  if (!key) return o
  const physics = { ...(o.physics ?? {}), material: key }
  if (isCatalogueWeight(o)) { if (key === 'plastic') delete physics.casing; else physics.casing = key }
  else delete physics.mass
  return { ...o, physics }
}

/**
 * `o` as it WOULD be after Apply: the pending material on every piece of the
 * selected part, then the pending weight on the part itself (a weight chosen
 * with a material wins), and the pending motor on the host.
 */
function withPending(o, { obj, host, pieceIds, kg, motor, material }) {
  let p = o
  if (material != null && pieceIds.has(o.id)) p = withMaterial(p, material)
  if (kg != null && o.id === obj.id) p = { ...p, ...physicsPatch(p, { weightKg: kg }) }
  if (motor != null && host && o.id === host.id) p = { ...p, ...physicsPatch(p, { motor }) }
  return p
}

/** Real-data context for the motor summary, with the pending weight / material / motor applied. */
function summaryContext(host, pend) {
  const { objects } = useSceneStore.getState()
  const attachments = useElectronicsStore.getState().attachments ?? {}
  const { gravity, rollingFriction } = usePhysicsStore.getState()
  const patched = objects.map((o) => withPending(o, pend))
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
  return { ctx, host: patched.find((o) => o.id === host.id) ?? host }
}

function MotorIcon({ on, tone }) {
  const c = on ? ORANGE : '#6B7280', body = on ? '#FDBA74' : ['#CBD5E1', '#B6C0CF', '#8E9BB0', '#A3AFC0'][tone]
  const w = [12, 16, 20, 18][tone]                      // drawn size follows the motor's weight
  return (
    <svg width="26" height="18" viewBox="0 0 34 24" aria-hidden style={{ flexShrink: 0 }}>
      <rect x="4" y={12 - w / 2} width="18" height={w} rx="3" fill={body} stroke={c} strokeWidth="1.2" />
      <rect x="22" y="10" width="9" height="4" rx="1.5" fill={c} />
      <rect x="7" y={12 - w / 2 + 3} width="3" height={w - 6} rx="1" fill="#fff" opacity=".45" />
    </svg>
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
  const [pendMaterial, setPendMaterial] = useState(null)
  const [dismissedId, setDismissedId] = useState(null)
  const ref = useRef(null)
  const id = obj?.id

  // A new selection starts clean: pending choices belong to ONE part.
  useEffect(() => { setPendKg(null); setPendMotor(null); setPendMaterial(null); setDismissedId(null) }, [id])

  const visible = !!obj && !multi && !simActive && !inspectorOpen && dismissedId !== id && obj.visible !== false
  const attachments = useElectronicsStore((s) => s.attachments)
  const objectsAll = useSceneStore((s) => s.objects)
  // The part whose motor moves this one (null = it cannot move → no Motor section).
  const host = obj ? motorHostOf(obj, objectsAll, attachments) : null

  // A closed card comes back only when that same part is clicked again (the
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
      const body = el.querySelector('[data-popup-body]')
      const full = h + (body ? body.scrollHeight - body.clientHeight : 0)   // height with nothing scrolled away
      const key = `${pr.width}|${pr.height}|${w}|${h}|${full}|${kb ? Math.round(kb.bottom) : 0}|${m ? `${m.x},${m.y}` : ''}`
      if (key === lastKey) return
      lastKey = key
      let left, top
      if (m) { left = m.x; top = m.y }
      else {
        left = pr.width - w - MARGIN - 4; top = (kb ? kb.bottom - pr.top : 0) + 6
        // Too short under the View Cube: sit at the top, to the left of it, rather than scroll.
        if (kb && full > pr.height - top - MARGIN) { left = kb.left - pr.left - w - 6; top = MARGIN }
      }
      left = Math.max(MARGIN, Math.min(left, pr.width - w - MARGIN))
      if (!m) { el.style.maxHeight = `${Math.max(160, pr.height - top - MARGIN)}px`; top = Math.max(MARGIN, Math.min(top, pr.height - Math.min(h, pr.height - top - MARGIN) - MARGIN)) }
      else { el.style.maxHeight = `${pr.height - MARGIN * 2}px`; top = Math.max(MARGIN, Math.min(top, pr.height - h - MARGIN)) }
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
      el.style.visibility = 'visible'
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [visible, id, pendKg, pendMotor, pendMaterial, !!host])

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

  // Everything a pending choice touches, and the part as the battle weighs it.
  const pieces = obj ? piecesOf(obj, objectsAll) : []
  const pend = { obj, host, pieceIds: new Set(pieces.map((o) => o.id)), kg: pendKg, motor: pendMotor, material: pendMaterial }
  // Part weight = what this part (all pieces of a weapon) adds to the robot.
  const shownKg = obj ? combatTotalMass(pieces.map((o) => withPending(o, pend))) : 0
  const weightSel = pendKg != null ? (WEIGHT_OPTIONS.find((w) => w.kg === pendKg) ?? null) : weightOptionOf(obj)
  const motorSel = host ? (pendMotor ?? motorOf(host).id) : null
  const savedMaterial = buildMaterialOf(obj)?.key ?? DEFAULT_BUILD_MATERIAL
  const materialSel = pendMaterial ?? savedMaterial
  // Shapes pick a material; boards / weapons get a casing (their catalogue weight scales).
  const showMaterial = !!obj && (materialSelectable(obj) || isCatalogueWeight(obj))

  const sum = useMemo(() => {
    if (!obj || !host || !visible) return null
    try { const { ctx, host: h } = summaryContext(host, pend); return jointSummary(h, ctx) } catch { return null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obj, host, visible, pendKg, pendMotor, pendMaterial, objectsAll, attachments])

  // The robot's weight now, and as it would be after Apply.
  const robot = useMemo(() => {
    if (!obj || !visible) return { now: 0, next: 0 }
    const asm = buildAssemblies().find((a) => a.memberIds.includes(obj.id))
    const members = (asm ? asm.memberIds : [obj.id]).map((i) => objectsAll.find((o) => o.id === i)).filter((o) => o && o.type !== 'note')
    return { now: combatTotalMass(members), next: combatTotalMass(members.map((o) => withPending(o, pend))) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [obj, host, visible, pendKg, pendMotor, pendMaterial, objectsAll])

  if (!visible) return null

  const dirty = pendKg != null || pendMotor != null || pendMaterial != null
  // A change that adds weight may not take the robot past the limit. Only the
  // change that would cross the line is refused: a robot already over can still be edited.
  const tooHeavy = dirty && robot.now <= WEIGHT_LIMIT_KG && robot.next > WEIGHT_LIMIT_KG
  const close = () => { setPendKg(null); setPendMotor(null); setPendMaterial(null); setDismissedId(id) }
  const apply = () => {
    if (tooHeavy) return
    if (dirty) {
      // The material belongs to this part (every piece of a weapon); the weight to
      // this part (a weight chosen with a material wins); the motor to the part that
      // holds it (a wheel's host). One undo step.
      const fresh = (oid) => useSceneStore.getState().objects.find((o) => o.id === oid)
      if (pendMaterial != null) for (const p of pieces) updateObject(p.id, { physics: withMaterial(fresh(p.id) ?? p, pendMaterial).physics })
      if (pendKg != null) updateObject(id, physicsPatch(fresh(id) ?? obj, { weightKg: pendKg }))
      if (pendMotor != null && host) updateObject(host.id, physicsPatch(fresh(host.id) ?? host, { motor: pendMotor }))   // after the writes above
      snapshot('Part properties')
      comIndicator.update()
      sceneManager.requestRender()
    }
    close()   // applied: the card is done, select the part again to reopen it
  }

  return (
    <div ref={ref} role="dialog" aria-label={`${obj.name} properties`} data-component-popup
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Escape') close(); e.stopPropagation() }}
      className="absolute left-0 top-0 flex flex-col pointer-events-auto select-none"
      style={{
        width: `min(${W}px, calc(100% - ${MARGIN * 2}px))`, zIndex: 26, visibility: 'hidden', willChange: 'transform',
        background: '#fff', color: INK, borderRadius: 16, padding: '10px 12px',
        boxShadow: '0 12px 36px rgba(15,23,42,.16), 0 2px 8px rgba(15,23,42,.08)', border: `1px solid ${LINE}`,
        fontFamily: 'inherit', maxHeight: `calc(100% - ${MARGIN * 2}px)`,
      }}>
      {/* Header */}
      <div className="flex items-center" style={{ gap: 8, cursor: 'move', flexShrink: 0 }} onPointerDown={startDrag} title="Drag to move">
        <CubeIcon color={obj.color || '#3B82F6'} />
        <div style={{ minWidth: 0 }}>
          <div className="truncate" style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.25 }} title={obj.name}>{obj.name}</div>
          <div className="truncate" style={{ fontSize: 11.5, color: MUTED, lineHeight: 1.2 }}>{partLabel(obj)}</div>
        </div>
        <button type="button" onClick={close} aria-label="Close" title="Close (discards changes)"
          className="ml-auto flex items-center justify-center rounded-md" style={{ width: 26, height: 26, color: '#374151', flexShrink: 0 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M17.500 6.500 6.500 17.500M6.500 6.500l11 11" /></svg>
        </button>
      </div>

      <div data-popup-body style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
        {showMaterial && (
          <>
            <div style={{ fontSize: 12.5, fontWeight: 700, marginTop: 8 }}>Material</div>
            <div role="radiogroup" aria-label="Part material" className="grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 5, marginTop: 4 }}>
              {BUILD_MATERIAL_KEYS.map((k) => {
                const m = BUILD_MATERIALS[k], on = materialSel === k
                return (
                  <Chip key={k} on={on} data-testid={`part-material-${k}`} title={`${m.label}: ${m.blurb}. ${m.hint}`}
                    onClick={() => setPendMaterial(k === savedMaterial ? null : k)}>
                    <span style={{ width: 12, height: 12, flexShrink: 0, borderRadius: 4, background: m.swatch, border: '1px solid rgba(15,23,42,.18)' }} />
                    <span className="truncate" style={{ fontSize: 11.5, fontWeight: 600 }}>{m.label}</span>
                  </Chip>
                )
              })}
            </div>
          </>
        )}

        {/* Weight */}
        <div className="flex items-center justify-between" style={{ marginTop: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 700 }}>Part weight</span>
          <span className="flex items-center" style={{ gap: 5, fontSize: 12, color: '#374151', fontWeight: 600 }}
            title="What this part adds to your robot in a battle">
            <LockIcon />{fmtWeight(shownKg)}
          </span>
        </div>
        <div role="radiogroup" aria-label="Part weight" className="grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 5, marginTop: 4 }}>
          {WEIGHT_OPTIONS.map((w) => (
            <Chip key={w.id} on={weightSel?.id === w.id} title={`Set this part's mass to ${w.kg} kg`} style={{ flexDirection: 'column', gap: 0 }}
              onClick={() => setPendKg(Math.abs(w.kg - (obj.physics?.mass ?? NaN)) < 1e-9 ? null : w.kg)}>
              <span style={{ fontSize: 11.5, fontWeight: 600, lineHeight: 1.2 }}>{w.label}</span>
              <span style={{ fontSize: 10.5, color: weightSel?.id === w.id ? ORANGE : MUTED, lineHeight: 1.2 }}>{w.kg.toFixed(1)} kg</span>
            </Chip>
          ))}
        </div>

        {/* Motor — only parts that move */}
        {host && (
          <>
            <div className="flex items-center" style={{ marginTop: 8, gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 700 }}>Motor</span>
              {host.id !== obj.id && <span className="truncate" style={{ fontSize: 11.5, color: MUTED }}>runs from {host.name}</span>}
            </div>
            <div role="radiogroup" aria-label="Motor" className="grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 5, marginTop: 4 }}>
              {MOTOR_IDS.map((k, i) => {
                const m = MOTORS[k], on = motorSel === k
                const kg = fmtWeight(combatMass({ ...host, physics: { ...host.physics, motor: k } }))
                return (
                  <Chip key={k} on={on} style={{ justifyContent: 'flex-start' }} title={`${m.label}: speed ${m.speedText}, torque ${m.torqueText}, ${host.name} weighs ${kg}`}
                    onClick={() => setPendMotor(k === motorOf(host).id ? null : k)}>
                    <MotorIcon on={on} tone={i} />
                    <span className="truncate" style={{ fontSize: 11.5, fontWeight: 600 }}>{m.label}</span>
                    <span style={{ marginLeft: 'auto', paddingRight: 2, fontSize: 10.5, color: on ? ORANGE : MUTED, flexShrink: 0 }}>{kg}</span>
                  </Chip>
                )
              })}
            </div>
            {/* What the chosen motor means, then the real numbers for this robot */}
            <div style={{ marginTop: 6, background: CARD_BG, borderRadius: 10, padding: '5px 9px', fontSize: 11.5 }} aria-live="polite">
              {MOTORS[motorSel] && (
                <div className="flex justify-between" style={{ lineHeight: 1.5 }}>
                  {[['Speed', MOTORS[motorSel].speedText], ['Torque', MOTORS[motorSel].torqueText], ['Weight', MOTORS[motorSel].weightText]].map(([k, v]) => (
                    <span key={k} style={{ color: MUTED }}>{k} <b style={{ color: ORANGE, fontWeight: 600 }}>{v}</b></span>
                  ))}
                </div>
              )}
              {sum && (
                <div className="grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', borderTop: `1px solid ${LINE}`, marginTop: 4, paddingTop: 4, textAlign: 'center' }}
                  title={sum.rated?.ratio ? `Gearbox 1:${sum.rated.ratio}${sum.rated.efficiency ? ` · efficiency ${Math.round(sum.rated.efficiency * 100)} %` : ''}` : undefined}>
                  {/* Robot weight is the bar below: one number, on the battle's scale. */}
                  {[
                    ['Speed', `${fmtNum(sum.speed)} ${sum.unit}`],
                    ['Torque', `${fmtNum(sum.torqueNm)} N·m`],
                  ].map(([k, v]) => (
                    <span key={k} className="flex flex-col" style={{ lineHeight: 1.3 }}>
                      <span style={{ color: MUTED, fontSize: 10.5 }}>{k}</span>
                      <span style={{ fontWeight: 600, color: sum.weak && k === 'Torque' ? '#B91C1C' : INK }}>{v}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
            {sum?.weak && (
              <div role="alert" style={{ marginTop: 6, fontSize: 11.5, color: '#B91C1C', fontWeight: 500 }}>
                Motor may be too weak for this load{sum.stalled ? ' — it will stall' : ' — it will move slowly'}.
              </div>
            )}
          </>
        )}

        <div style={{ marginTop: 8 }}><WeightBar kg={dirty ? robot.next : robot.now} /></div>
        {tooHeavy && <div role="alert" style={{ marginTop: 4, fontSize: 11.5, color: '#B91C1C', fontWeight: 600 }}>Pick something lighter to apply this change.</div>}
      </div>

      {/* Footer — always on screen */}
      <div style={{ borderTop: `1px solid ${LINE}`, marginTop: 8, paddingTop: 8, gap: 8, flexShrink: 0 }} className="grid grid-cols-2">
        <button type="button" onClick={close} className="rounded-lg"
          style={{ height: 34, background: '#fff', border: `1px solid ${LINE}`, fontSize: 13, fontWeight: 600, color: '#374151' }}>Cancel</button>
        <button type="button" onClick={apply} disabled={!dirty || tooHeavy} className="rounded-lg"
          style={{ height: 34, background: ORANGE, color: '#fff', fontSize: 13, fontWeight: 700, border: 'none', opacity: dirty && !tooHeavy ? 1 : 0.5, cursor: dirty && !tooHeavy ? 'pointer' : 'default' }}>{tooHeavy ? 'Too heavy' : 'Apply'}</button>
      </div>
    </div>
  )
}

export default memo(ComponentPopup)
