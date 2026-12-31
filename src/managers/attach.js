// Attaching parts — the easy way to build a robot:
//   • a part you move or place RESTS on whatever is under it (Tinkercad style),
//   • nothing attaches by itself: Stick together / Mount / Unstick act on the
//     selection.
// Optional drop-to-attach (uiStore.autoStick, off by default):
//   • when you let go a part STICKS to the part it touches (a rigid bond, the same
//     one the Surface tool makes), and unsticks if you pulled it away,
//   • a wheel dropped near a free motor shaft SNAPS onto the shaft
//     (same attach as Design → Edit → Attach to Motor, axle lined up first).
// Hold Alt/Option while dropping to skip resting and sticking.
// Uses only existing primitives: rigidStore bonds, objectManager.attachMeshToRotor,
// electronicsStore.attachToMotor — so drive/physics/save/undo work unchanged.
import * as THREE from 'three'
import { create } from 'zustand'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { recordSnapshot } from './history/editorDispatch.js'
import { PIN_DEFS } from '../utils/electronicsFactory.js'
import { saveShaftPose } from './shaftAdjust.js'
import { startAttachAdjust } from './attachAdjust.js'
import { bondGroup } from './floor.js'
import { carryBonded, isPinned, rerootAssembly, moveAssemblyTo } from './bondCarry.js'
import { isShapeType } from '../components/selectionKinds.js'

// ── feedback toast (rendered by Viewport in its bottom hint slot) ────────────
export const useAttachToast = create(() => ({ toast: null }))
let toastTimer = null
export function showAttachToast(text, actions = []) {
  clearTimeout(toastTimer)
  useAttachToast.setState({ toast: { text, actions, at: Date.now() } })
  toastTimer = setTimeout(() => useAttachToast.setState({ toast: null }), 5000)
}
export const hideAttachToast = () => { clearTimeout(toastTimer); useAttachToast.setState({ toast: null }) }

// ── Alt / Option held = place without sticking ───────────────────────────────
let altHeld = false
if (typeof window !== 'undefined') {
  const set = (e) => { altHeld = !!e.altKey }
  window.addEventListener('keydown', set, true)
  window.addEventListener('keyup', set, true)
  window.addEventListener('pointermove', set, { capture: true, passive: true })
  window.addEventListener('blur', () => { altHeld = false })
}
export const restEnabled = () => !altHeld
export const attachEnabled = () => useUiStore.getState().autoStick === true && !altHeld

// ── geometry helpers ─────────────────────────────────────────────────────────
const shown = (n) => { for (let p = n; p; p = p.parent) if (p.visible === false) return false; return true }
const _v = new THREE.Vector3()
/** World box of what you can SEE of these objects (skips hidden pins, labels, outlines). */
export function visibleBox(ids) {
  const box = new THREE.Box3()
  for (const id of ids) {
    const root = objectManager.getMesh(id)
    if (!root) continue
    root.updateMatrixWorld(true)
    root.traverse((n) => {
      if (!n.isMesh || !n.geometry || !shown(n) || n.userData?.pinId != null) return
      n.geometry.boundingBox || n.geometry.computeBoundingBox()
      const b = n.geometry.boundingBox.clone().applyMatrix4(n.matrixWorld)
      box.union(b)
    })
  }
  return box
}
const volume = (b) => { const s = b.getSize(_v); return s.x * s.y * s.z }

/** Everything that moves WITH `id`: its bond children (recursively) and parts on its shafts. */
export function carriedBy(id) {
  const bonds = useRigidStore.getState().getBonds()
  const att = useElectronicsStore.getState().attachments
  const out = new Set([id]), queue = [id]
  while (queue.length) {
    const cur = queue.shift()
    for (const b of bonds) if (b.parentId === cur && !out.has(b.childId)) { out.add(b.childId); queue.push(b.childId) }
    for (const [obj, motor] of Object.entries(att)) if (motor === cur && !out.has(obj)) { out.add(obj); queue.push(obj) }
  }
  return out
}
const nameOf = (id) => useSceneStore.getState().objects.find((o) => o.id === id)?.name ?? 'part'

/** Boxes of every other visible part — cached at drag start (they don't move during a slide). */
export function otherBoxes(excludeIds) {
  const out = []
  for (const o of useSceneStore.getState().objects) {
    if (excludeIds.has(o.id) || o.visible === false || o.isHole) continue   // a hole is empty space
    if (useElectronicsStore.getState().attachments[o.id]) continue   // wheels on shafts ride with their motor
    const b = visibleBox([o.id])
    if (!b.isEmpty()) out.push({ id: o.id, box: b })
  }
  return out
}

/**
 * The surface a part lands on: the highest part under its CENTRE (like
 * Tinkercad, which drops a part where you point). If nothing is under the
 * centre, a part overlapping at least a third of the smaller of the two
 * footprints; else the ground.
 */
export function surfaceUnder(box, others) {
  const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2
  const area = Math.max(1e-6, (box.max.x - box.min.x) * (box.max.z - box.min.z))
  let center = null, cover = null
  for (const { id, box: b } of others) {
    if (cx > b.min.x && cx < b.max.x && cz > b.min.z && cz < b.max.z) {
      if (!center || b.max.y > center.top) center = { id, top: b.max.y }
      continue
    }
    const ox = Math.min(box.max.x, b.max.x) - Math.max(box.min.x, b.min.x)
    const oz = Math.min(box.max.z, b.max.z) - Math.max(box.min.z, b.min.z)
    // A third of EITHER footprint: a big part dragged over a small one lands on
    // it instead of sliding through and swallowing it.
    const smaller = Math.max(1e-6, Math.min(area, (b.max.x - b.min.x) * (b.max.z - b.min.z)))
    if (ox > 0 && oz > 0 && (ox * oz) / smaller >= 0.33 && (!cover || b.max.y > cover.top)) cover = { id, top: b.max.y }
  }
  return center ?? cover ?? { id: null, top: 0 }
}

/**
 * Rest the parts `rootIds` (and everything they carry) on the surface below them:
 * shifts them so the bottom of what you can see sits on the highest part under
 * them, or on the ground. Returns the dy applied.
 */
export function restOnSurface(rootIds, others) {
  // A hole is meant to sink INTO solids: it keeps its height while it slides.
  const holes = new Set(useSceneStore.getState().objects.filter((o) => o.isHole).map((o) => o.id))
  rootIds = rootIds.filter((id) => !holes.has(id))
  if (!rootIds.length) return 0
  const carried = new Set(); for (const r of rootIds) for (const id of carriedBy(r)) carried.add(id)
  const self = visibleBox([...carried])
  if (self.isEmpty()) return 0
  const { top } = surfaceUnder(self, others)
  const dy = top - self.min.y
  if (Math.abs(dy) < 1e-4) return 0
  const s = useSceneStore.getState()
  for (const id of rootIds) {
    const o = s.objects.find((x) => x.id === id); if (!o) continue
    const pos = { ...o.position, y: o.position.y + dy }
    s.updateObject(id, { position: pos })
    const m = objectManager.getMesh(id)
    if (m) { m.position.set(pos.x, pos.y, pos.z); m.updateMatrixWorld(true) }
  }
  return dy
}

// ── wheel → motor shaft ──────────────────────────────────────────────────────
const SHAFT_MOTORS = new Set(['motor', 'motor_bo', 'motor_dc', 'motor_enc', 'servo', 'servo_cr', 'stepper'])
// Two kinds of shaft: a drive motor's takes a WHEEL; a servo horn or stepper
// shaft takes a CAD part (an arm, a bracket, a gear), a gripper or a wheel.
const HORNS = new Set(['servo', 'stepper'])
export const isHorn = (m) => HORNS.has(m?.type)
const hornPart = (o) => o.type === 'gripper' || isShapeType(o.type)
const fits = (part, motor) => SHAFT_MOTORS.has(motor.type) && (part.type === 'wheel' || (HORNS.has(motor.type) && hornPart(part)))
const AXLE = { wheel: 'x' }   // the part's own axle in its local frame
const REACH = { wheel: 3.0 }  // how close (scene units) to the shaft tip counts

// How many things one motor can carry. A servo horn / stepper shaft takes as
// many parts as you like; a BO motor has two shaft ends (one wheel on each);
// every other motor has one shaft.
const SLOTS = { servo: Infinity, stepper: Infinity, motor_bo: 2 }
const ONE_SHAFT = new Set(['bo_single', 'n20', 'metal_gear'])   // BO variants with a shaft on one side only
export const slotsOn = (motor) => (!SHAFT_MOTORS.has(motor?.type) ? 0 : ONE_SHAFT.has(motor.variant) ? 1 : SLOTS[motor.type] ?? 1)
/** Ids of everything on this motor's shaft(s). */
export const idsOn = (motorId) => {
  const att = useElectronicsStore.getState().attachments
  return Object.keys(att).filter((k) => att[k] === motorId)
}
export const hasRoom = (motor) => idsOn(motor.id).length < slotsOn(motor)

// Where the motor's own body starts and ends along its shaft, measured from the
// rotor pivot. Parts already on the shaft are left out, or each new one would
// land further and further away.
function shaftEnds(motorId) {
  const mm = objectManager.getMesh(motorId), rotor = mm?.userData.rotorGroup
  if (!rotor) return null
  mm.updateMatrixWorld(true)
  const origin = rotor.getWorldPosition(new THREE.Vector3())
  const dir = new THREE.Vector3(); dir[mm.userData.rotorAxis ?? 'y'] = 1
  dir.applyQuaternion(rotor.getWorldQuaternion(new THREE.Quaternion())).normalize()
  const guests = new Set(idsOn(motorId).map((id) => objectManager.getMesh(id)))
  const box = new THREE.Box3()
  const walk = (n) => {
    if (guests.has(n) || n.visible === false) return
    if (n.isMesh && n.geometry && n.userData?.pinId == null) {
      n.geometry.boundingBox || n.geometry.computeBoundingBox()
      box.union(n.geometry.boundingBox.clone().applyMatrix4(n.matrixWorld))
    }
    n.children.forEach(walk)
  }
  walk(mm)
  if (box.isEmpty()) return null
  let lo = Infinity, hi = -Infinity
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const d = _v.set(x, y, z).sub(origin).dot(dir)
    lo = Math.min(lo, d); hi = Math.max(hi, d)
  }
  return { mm, rotor, origin, dir, lo, hi }
}

/** `onto` = a motor id: put the part on THAT motor's shaft wherever it is (Mount). */
function tryShaft(o, onto = null) {
  const axle = AXLE[o.type]
  if (!axle && !onto) return null
  const mesh = objectManager.getMesh(o.id)
  if (!mesh) return null
  const center = visibleBox([o.id]).getCenter(new THREE.Vector3())
  let best = null
  for (const m of useSceneStore.getState().objects) {
    if (!SHAFT_MOTORS.has(m.type) || !hasRoom(m) || (onto && m.id !== onto) || !fits(o, m)) continue
    if (!onto && HORNS.has(m.type)) continue   // a drop never snaps by itself onto a servo / stepper
    const e = shaftEnds(m.id)
    if (!e) continue
    // Which end(s) can still take it: the second end only exists on a two-shaft motor.
    let sides = [1]
    if (slotsOn(m) === 2) {
      const middle = (e.lo + e.hi) / 2
      const used = new Set(idsOn(m.id).map((id) => (visibleBox([id]).getCenter(new THREE.Vector3()).sub(e.origin).dot(e.dir) < middle ? -1 : 1)))
      sides = [1, -1].filter((side) => !used.has(side))
    }
    for (const side of sides) {
      const reach = side > 0 ? e.hi : e.lo
      const d = e.origin.clone().addScaledVector(e.dir, reach).distanceTo(center)
      if ((onto || d <= REACH[o.type]) && (!best || d < best.d)) {
        best = { id: m.id, d, mm: e.mm, rotor: e.rotor, axis: new THREE.Vector3().setComponent('xyz'.indexOf(e.mm.userData.rotorAxis ?? 'y'), 1), reach, side }
      }
    }
  }
  if (!best) return null

  // Line the part's axle up with the shaft (smallest turn), then attach at the tip.
  const rq = new THREE.Quaternion(); best.rotor.getWorldQuaternion(rq)
  const shaftDir = best.axis.clone().applyQuaternion(rq).normalize()
  // (An arm on a servo horn has no axle: it keeps its orientation.)
  if (axle) {
    const a = new THREE.Vector3(); a[axle] = 1
    const axleDir = a.applyQuaternion(mesh.quaternion).normalize()
    const target = axleDir.dot(shaftDir) >= 0 ? shaftDir : shaftDir.clone().negate()
    mesh.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(axleDir, target))
    mesh.updateMatrixWorld(true)
  }

  // A part on a shaft spins with it — it can't also be welded somewhere else.
  const rig = useRigidStore.getState()
  for (const b of rig.getBonds()) if (b.childId === o.id) rig.removeBond(b.id)
  // Sit the part on the outer end of the shaft (rotor-local units along the axis).
  const ws = new THREE.Vector3(); best.rotor.getWorldScale(ws)
  const size = visibleBox([o.id]).getSize(new THREE.Vector3())
  const half = (Math.abs(shaftDir.x) * size.x + Math.abs(shaftDir.y) * size.y + Math.abs(shaftDir.z) * size.z) / 2
  const along = axle ? best.reach - best.side * 0.35 : best.reach + half - 0.1
  const snapAt = (best.side > 0 ? Math.max(0, along) : along) / (ws[best.mm.userData.rotorAxis ?? 'y'] || 1)
  if (!objectManager.attachMeshToRotor(o.id, best.id, snapAt, 'center')) return null
  useElectronicsStore.getState().attachToMotor(o.id, best.id)
  useSceneStore.getState().unmarkStandalone?.(o.id)   // it may drive again (it was taken off before)
  sceneManager.requestRender?.(400)
  return best.id
}

// ── stick after a drop ───────────────────────────────────────────────────────
/**
 * Call when a part has been dropped (drag end / placed). With drop-to-attach on,
 * snaps wheels onto a free shaft, otherwise bonds the part to what it touches
 * (re-bonds if it moved to a different part, unsticks if it no longer touches its
 * old one). With it off, nothing new is attached; a part you already stuck keeps
 * its bond at the new spot. Returns a short description of what happened, or null.
 * Does NOT record history — callers do.
 */
export function stickAfterDrop(id, { quiet = false } = {}) {
  if (!attachEnabled()) return null
  const s = useSceneStore.getState()
  let o = s.objects.find((x) => x.id === id)
  if (!o || o.locked || o.isHole || useElectronicsStore.getState().attachments[id]) return null
  // Already attached to another part: it stays attached, where it is (it moved
  // with its whole assembly). Only Split / Detach parts it — a drop never
  // re-sticks it elsewhere, unsticks it, pushes it out or puts it on a shaft.
  if (useRigidStore.getState().getBonds().some((b) => b.childId === id)) { keepBond(o); return null }
  // Electronics never sit INSIDE a shape: push the part out to the nearest face first.
  if (!altHeld && isElectronicPart(o) && separateFromShapes(id)) {
    o = useSceneStore.getState().objects.find((x) => x.id === id)
  }
  if (!attachEnabled()) { keepBond(o); return null }

  const motor = tryShaft(o)
  if (motor) {
    return 'shaft'
  }

  const rig = useRigidStore.getState()
  const parentBond = rig.getBonds().find((b) => b.childId === id)
  const carried = carriedBy(id)
  const self = visibleBox([...carried])
  if (self.isEmpty()) return null
  const touch = self.clone().expandByScalar(0.06)
  const others = otherBoxes(carried)

  // What it rests on wins; otherwise the biggest part it touches.
  const under = surfaceUnder(self, others)
  let parent = under.id && Math.abs(under.top - self.min.y) < 0.08 ? under.id : null
  if (!parent) {
    let bestVol = 0
    for (const { id: oid, box } of others) {
      if (!touch.intersectsBox(box)) continue
      const v = volume(box)
      if (v > bestVol) { bestVol = v; parent = oid }
    }
  }

  if (parent && parentBond?.parentId === parent) {
    const rel = objectManager.computeChildRelativeMatrix(parent, o.position, o.rotation)
    if (rel) rig.updateBond(parentBond.id, { relativeMatrix: rel })
    return null                                            // same parent: nothing new to say
  }
  if (parentBond) rig.removeBond(parentBond.id)
  if (!parent) {
    return parentBond ? 'unstuck' : null
  }
  const rel = objectManager.computeChildRelativeMatrix(parent, o.position, o.rotation)
  if (!rel) return null
  rig.addBond(parent, id, rel)
  return 'stuck'
}

/** Does `box` reach into any of the others (not merely touch it)? */
export const penetrates = (box, others) => others.some(({ box: b }) =>
  ['x', 'y', 'z'].every((k) => Math.min(box.max[k], b.max[k]) - Math.max(box.min[k], b.min[k]) > 0.05))

/** A moved part that is already stuck stays stuck, at its new place on the parent. */
function keepBond(o) {
  const rig = useRigidStore.getState()
  const bond = rig.getBonds().find((b) => b.childId === o.id)
  if (!bond) return
  const rel = objectManager.computeChildRelativeMatrix(bond.parentId, o.position, o.rotation)
  if (rel) rig.updateBond(bond.id, { relativeMatrix: rel })
}

// ── explicit actions ─────────────────────────────────────────────────────────
/** Clear space left between two parts that were just detached (scene units, 1 = 1 cm). */
const DETACH_GAP = 0.6

/**
 * After a bond is cut, slide the child (with whatever is stuck to it) away from
 * its old parent along the axis they met on, so they end up a small gap apart.
 * Position only: rotation and size are untouched. Both stay free to move.
 */
function separateAfterDetach(parentId, childId) {
  const cm = objectManager.getMesh(childId)
  if (!cm) return
  const P = visibleBox([parentId]), C = visibleBox([...carriedBy(childId)])
  if (P.isEmpty() || C.isEmpty()) return
  const pc = P.getCenter(new THREE.Vector3()), cc = C.getCenter(new THREE.Vector3())
  const ps = P.getSize(new THREE.Vector3()), cs = C.getSize(new THREE.Vector3())
  // The axis they were joined along = where the centres are furthest apart relative to the sizes.
  let axis = 'y', best = -Infinity
  for (const k of ['x', 'y', 'z']) {
    const r = Math.abs(cc[k] - pc[k]) / ((ps[k] + cs[k]) / 2 || 1)
    if (r > best) { best = r; axis = k }
  }
  const sign = cc[axis] >= pc[axis] ? 1 : -1
  const need = (ps[axis] + cs[axis]) / 2 + DETACH_GAP - sign * (cc[axis] - pc[axis])
  if (need <= 0) return                      // already clear of each other
  cm.updateMatrixWorld(true)
  const pos = cm.getWorldPosition(new THREE.Vector3())
  pos[axis] += sign * need
  moveAssemblyTo(childId, pos, cm.getWorldQuaternion(new THREE.Quaternion()))
}

/** Take parts off a shaft and/or break their bond to what they're stuck to. */
export function unstick(ids = selectedIdsOf(useSceneStore.getState())) {
  const rig = useRigidStore.getState(), el = useElectronicsStore.getState(), s = useSceneStore.getState()
  let n = 0
  const pulled = []
  for (const id of ids) {
    if (el.attachments[id]) {
      const wp = objectManager.detachMeshFromRotor(id)
      el.detachFromMotor(id)
      s.markStandalone?.(id)
      if (wp) s.updateObject(id, { position: { x: wp.x, y: wp.y, z: wp.z }, rotation: { x: 0, y: 0, z: 0 } })
      n++
      continue
    }
    const own = rig.getBonds().filter((b) => b.childId === id)
    // A part that isn't stuck to anything lets go of what's stuck to IT.
    const list = own.length ? own : rig.getBonds().filter((b) => b.parentId === id)
    for (const b of list) { rig.removeBond(b.id); n++; pulled.push([b.parentId, b.childId]) }
  }
  for (const [pid, cid] of pulled) separateAfterDetach(pid, cid)
  if (n) { sceneManager.requestRender?.(400); recordSnapshot('Detach') }
  return n
}

/** Stick the selected parts together where they are (to the biggest one). */
export function stickSelection() {
  const s = useSceneStore.getState()
  const ids = selectedIdsOf(s).filter((id) => !useElectronicsStore.getState().attachments[id])
  if (ids.length < 2) return 0
  const base = ids.reduce((a, b) => (volume(visibleBox([b])) > volume(visibleBox([a])) ? b : a))
  const rig = useRigidStore.getState()
  let n = 0
  for (const id of ids) {
    if (id === base) continue
    const o = s.objects.find((x) => x.id === id); if (!o) continue
    if (bondGroup(base).includes(id)) continue   // already move as one
    // Hang one under the other without letting go of what either already holds.
    const baseObj = s.objects.find((x) => x.id === base)
    const [parent, kid] = !isPinned(id) ? [base, o] : !isPinned(base) ? [id, baseObj] : []
    if (!kid) continue
    rerootAssembly(kid.id)
    const rel = objectManager.computeChildRelativeMatrix(parent, kid.position, kid.rotation)
    if (rel) { rig.addBond(parent, kid.id, rel); n++ }
  }
  if (n) {
    recordSnapshot('Stick together')
    showAttachToast(`${n === 1 ? nameOf(ids.find((i) => i !== base)) + ' is' : n + ' parts are'} stuck to ${nameOf(base)}.`, [{ label: 'Undo', onClick: () => unstick(ids.filter((i) => i !== base)) }])
  }
  return n
}

/** What a part is attached to, for the part card: { kind: 'shaft'|'bond', to, name } or null. */
export function attachmentOf(id) {
  const motor = useElectronicsStore.getState().attachments[id]
  if (motor) return { kind: 'shaft', to: motor, name: nameOf(motor) }
  const b = useRigidStore.getState().getBonds().find((x) => x.childId === id)
  return b ? { kind: 'bond', to: b.parentId, name: nameOf(b.parentId) } : null
}

// ── Mount: put an electronic part on the other selected part's surface ───────
// Boards, sensors and motors (anything with pins, plus SUBO / ESP32).
export const isElectronicPart = (o) => !!o && (!!PIN_DEFS[o.type] || o.type === 'subo' || o.type === 'esp32')

// Flat modules that sit on a chassis like a PCB (components up).
const FLAT_BOARDS = new Set(['arduino', 'subo', 'esp32', 'l298n', 'pca9685', 'uln2003'])

/** Upright pose with the part's current turn; boards turned so their thinnest side is vertical. */
function restingRotation(o, mesh) {
  const yaw = o.rotation?.y ?? 0
  if (!mesh || !FLAT_BOARDS.has(o.type)) return { x: 0, y: yaw, z: 0 }
  mesh.rotation.set(0, 0, 0); mesh.updateMatrixWorld(true)
  const size = visibleBox([o.id]).getSize(new THREE.Vector3())
  const flat = new THREE.Euler(0, 0, 0)
  if (size.z <= size.x && size.z < size.y) flat.x = -Math.PI / 2       // thin along z → +z faces up
  else if (size.x < size.z && size.x < size.y) flat.z = Math.PI / 2    // thin along x → +x faces up
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
    .multiply(new THREE.Quaternion().setFromEuler(flat))
  const e = new THREE.Euler().setFromQuaternion(q)
  return { x: e.x, y: e.y, z: e.z }
}

/** The two-part selection Mount can act on: { mover, base, shaft? } or null.
 *  A wheel (or round part) + a motor → the wheel goes on the motor's shaft. */
export function mountPair(objs) {
  if (objs.length !== 2) return null
  const [a, b] = objs
  const onShaft = (w, m) => useElectronicsStore.getState().attachments[w.id] === m.id
  if (AXLE[a.type] && SHAFT_MOTORS.has(b.type)) return onShaft(a, b) ? null : { mover: a, base: b, shaft: true }
  if (AXLE[b.type] && SHAFT_MOTORS.has(a.type)) return onShaft(b, a) ? null : { mover: b, base: a, shaft: true }
  const ea = isElectronicPart(a), eb = isElectronicPart(b)
  if (!ea && !eb) return null
  if (ea && eb) {   // both electronic (a sensor on a board): the smaller one moves
    return volume(visibleBox([a.id])) <= volume(visibleBox([b.id])) ? { mover: a, base: b } : { mover: b, base: a }
  }
  return ea ? { mover: a, base: b } : { mover: b, base: a }
}

/**
 * Mount the selected electronic part on the other selected part: on its top,
 * or on the side the part is already right next to, lay it flat on top (or keep
 * its turn on a side), press it flush against the face, keep it inside the
 * face's edges, and stick it there so they move together. One undo step.
 */
export function mountSelection() {
  const s = useSceneStore.getState()
  const pair = mountPair(selectedIdsOf(s).map((id) => s.objects.find((o) => o.id === id)).filter(Boolean))
  if (!pair) return false
  const { mover, base } = pair
  const el = useElectronicsStore.getState()
  if (mover.locked) {
    showAttachToast(`${mover.name} is locked, so it can’t be moved onto ${base.name}.`, [{ label: 'Unlock and mount', onClick: () => {
      useSceneStore.getState().updateObject(mover.id, { locked: false })
      mountSelection()
    } }])
    return false
  }
  if (pair.shaft) return mountOnShaft(mover, base)
  if (el.attachments[mover.id]) { showAttachToast(`${mover.name} is on a shaft. Detach it first.`); return false }
  if (carriedBy(mover.id).has(base.id)) { showAttachToast(`${base.name} is stuck to ${mover.name}. Press Split on it first.`); return false }

  const surf = visibleBox([base.id])
  if (surf.isEmpty()) return false
  const sc = surf.getCenter(new THREE.Vector3()), sh = surf.getSize(new THREE.Vector3()).multiplyScalar(0.5)
  const mBox = visibleBox([mover.id])
  const mc = mBox.getCenter(new THREE.Vector3())

  // Which face: on top, unless the part is already right beside one of the
  // base's sides (within ~1 unit) — then that side. Never the underside.
  const rel = { x: (mc.x - sc.x) / Math.max(sh.x, 1e-3), y: (mc.y - sc.y) / Math.max(sh.y, 1e-3), z: (mc.z - sc.z) / Math.max(sh.z, 1e-3) }
  const beside = mBox.intersectsBox(surf.clone().expandByScalar(1))
  let axis = 'y'
  if (beside && Math.max(Math.abs(rel.x), Math.abs(rel.z)) > Math.max(rel.y, 0)) axis = Math.abs(rel.x) >= Math.abs(rel.z) ? 'x' : 'z'
  const sign = axis === 'y' ? 1 : Math.sign(rel[axis]) || 1

  // On top: a circuit board lies flat (its thinnest side up), anything else
  // stands upright; both keep their turn. On a side it keeps its orientation.
  const mesh = objectManager.getMesh(mover.id)
  const rot = axis === 'y' ? restingRotation(mover, mesh) : { ...mover.rotation }
  if (mesh) { mesh.rotation.set(rot.x, rot.y, rot.z); mesh.updateMatrixWorld(true) }
  const box = visibleBox([...carriedBy(mover.id)])
  if (box.isEmpty()) return false

  const d = new THREE.Vector3()
  // Flush against the face.
  d[axis] = sign > 0 ? surf.max[axis] - box.min[axis] : surf.min[axis] - box.max[axis]
  // Inside the face's edges along the other two axes (centred if it is bigger).
  for (const k of ['x', 'y', 'z']) {
    if (k === axis) continue
    const lo = surf.min[k], hi = surf.max[k], bl = box.min[k], bh = box.max[k]
    if (bh - bl >= hi - lo) d[k] = (lo + hi) / 2 - (bl + bh) / 2
    else if (bl < lo) d[k] = lo - bl
    else if (bh > hi) d[k] = hi - bh
  }
  const pos = { x: mover.position.x + d.x, y: mover.position.y + d.y, z: mover.position.z + d.z }
  s.updateObject(mover.id, { position: pos, rotation: rot })
  if (mesh) { mesh.position.set(pos.x, pos.y, pos.z); mesh.updateMatrixWorld(true) }

  const rig = useRigidStore.getState()
  for (const b of rig.getBonds()) if (b.childId === mover.id) rig.removeBond(b.id)
  const relM = objectManager.computeChildRelativeMatrix(base.id, pos, rot)
  if (relM) {
    // Remember the touching face (in the base's frame) for Slide / Rotate.
    const baseMesh = objectManager.getMesh(base.id)
    baseMesh.updateMatrixWorld(true)
    const at = box.getCenter(new THREE.Vector3()).add(d)
    at[axis] = sign > 0 ? surf.max[axis] : surf.min[axis]
    const normal = new THREE.Vector3(); normal[axis] = sign
    normal.applyQuaternion(baseMesh.getWorldQuaternion(new THREE.Quaternion()).invert())
    rig.addBond(base.id, mover.id, relM, { x: normal.x, y: normal.y, z: normal.z }, baseMesh.worldToLocal(at))
  }
  carryBonded(mover.id)   // what is stuck to it comes along (stored too)
  sceneManager.requestRender?.(400)
  recordSnapshot('Mount')
  startAttachAdjust(base.id, mover.id)
  const where = axis === 'y' ? 'on top of' : 'on the side of'
  showAttachToast(`${mover.name} is mounted ${where} ${base.name}.`, [{ label: 'Unmount', onClick: () => unstick([mover.id]) }])
  return true
}

/** Free motors / servos this part could go on, or null if it never goes on a shaft. */
export function shaftTargetsFor(part) {
  const wheel = part?.type === 'wheel'
  if (!part || part.isHole || !(wheel || hornPart(part))) return null
  const objects = useSceneStore.getState().objects
  const targets = objects.filter((m) => m.id !== part.id && fits(part, m) && hasRoom(m))
  // A wheel always offers it (to say what is missing); a shape only when a servo is free.
  return wheel || targets.length ? targets : null
}

// ── from the motor's side ───────────────────────────────────────────────────
export const isShaftMotor = (o) => !!o && SHAFT_MOTORS.has(o.type)
export const partsOn = (motorId) => {
  const att = useElectronicsStore.getState().attachments
  return useSceneStore.getState().objects.filter((o) => att[o.id] === motorId)
}
export const partOn = (motorId) => partsOn(motorId)[0] ?? null
/** Loose parts that could go on this motor / servo. */
export const partsFor = (motor) => useSceneStore.getState().objects.filter((o) =>
  o.id !== motor.id && !o.isHole && !o.locked && !useElectronicsStore.getState().attachments[o.id]
  && fits(o, motor))

/** Make a new wheel (motor) or arm (servo) and put it straight on. */
export function addPartToShaft(motor) {
  const s = useSceneStore.getState()
  const before = new Set(s.objects.map((o) => o.id))
  s.addObject(isHorn(motor) ? 'box' : 'wheel')
  const part = useSceneStore.getState().objects.find((o) => !before.has(o.id))
  if (!part) return
  if (isHorn(motor)) useSceneStore.getState().updateObject(part.id, { name: 'Arm', scale: { x: 1.5, y: 0.2, z: 0.4 } })
  let tries = 0
  const put = () => {   // the new part's mesh appears on a later render
    if (objectManager.getMesh(part.id) && tries > 4) putOnShaft(part.id, motor.id)
    else if (++tries < 120) requestAnimationFrame(put)
  }
  requestAnimationFrame(put)
}

/** Put a part on a motor shaft / servo horn. */
export function putOnShaft(partId, motorId) {
  const objects = useSceneStore.getState().objects
  const part = objects.find((o) => o.id === partId), motor = objects.find((o) => o.id === motorId)
  if (!part || !motor) return false
  if (part.locked) { showAttachToast(`${part.name} is locked. Unlock it first.`); return false }
  if (!mountOnShaft(part, motor)) return false
  saveShaftPose(partId)   // keep the exact pose, so slide / spin can be undone
  useSceneStore.getState().selectObject(partId)
  return true
}

/** Mount a wheel on a motor's shaft: lined up with the axle, at the shaft tip. */
function mountOnShaft(wheel, motor) {
  const el = useElectronicsStore.getState()
  if (el.attachments[wheel.id] === motor.id) { showAttachToast(`${wheel.name} is already on ${motor.name}’s shaft.`); return false }
  if (!hasRoom(motor)) {
    const on = idsOn(motor.id).map(nameOf)
    showAttachToast(on.length > 1 ? `Both of ${motor.name}’s shafts are used (${on.join(', ')}). Detach one first.` : `${motor.name}’s shaft already has ${on[0]} on it. Detach that first.`)
    return false
  }
  if (el.attachments[wheel.id]) unstick([wheel.id])      // move it from another motor
  if (!tryShaft(wheel, motor.id)) { showAttachToast(`Couldn’t put ${wheel.name} on ${motor.name}.`); return false }
  // Keep the stored position where the wheel now is (on the shaft), not where it was.
  const wm = objectManager.getMesh(wheel.id)
  if (wm) {
    const p = wm.getWorldPosition(new THREE.Vector3())
    useSceneStore.getState().updateObject(wheel.id, { position: { x: p.x, y: p.y, z: p.z } })
  }
  saveShaftPose(wheel.id)   // in this undo step, so undoing a later slide lands here
  recordSnapshot('Mount')
  useSceneStore.getState().selectObject(wheel.id)   // its slide arrow and spin ring show
  return true
}

/**
 * Push an electronic part out of any 3D shape it has sunk into (boards,
 * sensors and motors can't pass through a chassis): along the axis of least
 * overlap, to that shape's nearest face. Box-based, a few passes. Returns the
 * distance moved.
 */
export function separateFromShapes(id) {
  const s = useSceneStore.getState()
  const o = s.objects.find((x) => x.id === id)
  if (!o) return 0
  const carried = carriedBy(id)
  const shapes = otherBoxes(carried).filter(({ id: oid }) => !isElectronicPart(s.objects.find((x) => x.id === oid)))
  const EPS = 0.02
  let moved = 0
  for (let pass = 0; pass < 4; pass++) {
    const self = visibleBox([...carried])
    if (self.isEmpty()) break
    let best = null
    for (const { box: b } of shapes) {
      const ov = ['x', 'y', 'z'].map((k) => Math.min(self.max[k], b.max[k]) - Math.max(self.min[k], b.min[k]))
      if (ov.some((v) => v <= EPS)) continue
      const i = ov.indexOf(Math.min(...ov)), k = 'xyz'[i]
      const dir = (self.min[k] + self.max[k]) / 2 >= (b.min[k] + b.max[k]) / 2 ? 1 : -1
      const d = (ov[i] + 0.001) * dir
      if (!best || Math.abs(d) > Math.abs(best.d)) best = { k, d }
    }
    if (!best) break
    const cur = useSceneStore.getState().objects.find((x) => x.id === id)
    const pos = { ...cur.position, [best.k]: cur.position[best.k] + best.d }
    useSceneStore.getState().updateObject(id, { position: pos })
    const m = objectManager.getMesh(id)
    if (m) { m.position.set(pos.x, pos.y, pos.z); m.updateMatrixWorld(true) }
    moved += Math.abs(best.d)
  }
  if (moved) { carryBonded(id); sceneManager.requestRender?.(400) }
  return moved
}

// ── attach by a picked point (servo horn / stepper shaft) ───────────────────
// 1. startShaftPick  2. click the spot on the part  3. confirmShaftPick: that
// spot lands on the end of the shaft, its face flat against it. No resizing.
let marker = null
function setMarker(point) {
  if (marker) { marker.removeFromParent(); marker.geometry.dispose(); marker.material.dispose(); marker = null }
  if (point) {
    marker = new THREE.Mesh(new THREE.SphereGeometry(0.14, 20, 14), new THREE.MeshBasicMaterial({ color: 0xf97316, depthTest: false }))
    marker.renderOrder = 1001
    marker.position.copy(point)
    sceneManager.scene.add(marker)
  }
  sceneManager.requestRender?.(300)
}

// While picking, make it obvious: every part that can go on glows, the mouse
// becomes a crosshair and a dot follows it over those parts.
let guide = null
function showGuide(ids) {
  hideGuide()
  const boxes = ids.map((id) => {
    const helper = new THREE.Box3Helper(visibleBox([id]).expandByScalar(0.08), 0xf97316)
    helper.material.transparent = true
    helper.material.depthTest = false
    sceneManager.scene.add(helper)
    return helper
  })
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.55, depthTest: false }))
  dot.renderOrder = 1000
  dot.visible = false
  sceneManager.scene.add(dot)
  const canvas = sceneManager.renderer.domElement
  const move = (e) => {
    if (e.target !== canvas) { dot.visible = false; return }
    const hit = sceneManager.pickSurface(e, canvas.getBoundingClientRect())
    const on = !!hit?.objectId && ids.includes(hit.objectId)
    dot.visible = on
    if (on) dot.position.copy(hit.point)
    canvas.style.cursor = on ? 'pointer' : 'crosshair'
  }
  window.addEventListener('pointermove', move, true)
  canvas.style.cursor = 'crosshair'
  let raf = 0
  const pulse = (t) => {
    for (const b of boxes) b.material.opacity = 0.35 + 0.65 * Math.abs(Math.sin(t / 350))
    sceneManager.requestRender?.(100, true)
    raf = requestAnimationFrame(pulse)
  }
  raf = requestAnimationFrame(pulse)
  guide = () => {
    cancelAnimationFrame(raf)
    window.removeEventListener('pointermove', move, true)
    canvas.style.cursor = ''
    for (const o of [...boxes, dot]) { o.removeFromParent(); o.geometry.dispose(); o.material.dispose() }
    sceneManager.requestRender?.(300)
  }
}
function hideGuide() { guide?.(); guide = null }

/** `partId` set = only that part can be picked. */
export function startShaftPick(motorId, partId = null) {
  const motor = useSceneStore.getState().objects.find((o) => o.id === motorId)
  if (!motor) return
  if (!partId && !partsFor(motor).length) { showAttachToast('Add a shape or a wheel first (Design), then attach it.'); return }
  setMarker(null)
  hideAttachToast()
  const ui = useUiStore.getState()
  ui.setSurfaceTool(false); ui.setSliceTool(false); ui.setInspectorMore(false); ui.setCardOpen(false)
  ui.setShaftPick({ motorId, partId, hit: null })
  showGuide(partId ? [partId] : partsFor(motor).map((p) => p.id))
}

export function cancelShaftPick() {
  hideGuide()
  setMarker(null)
  useUiStore.getState().setShaftPick(null)
}

/** A click in the 3D view while picking; `hit` = sceneManager.pickSurface(). */
export function pickShaftPoint(hit) {
  const pick = useUiStore.getState().shaftPick
  if (!pick || !hit?.objectId) return
  const objects = useSceneStore.getState().objects
  const part = objects.find((o) => o.id === hit.objectId), motor = objects.find((o) => o.id === pick.motorId)
  if (!part || !motor || part.id === motor.id) return
  if (pick.partId && part.id !== pick.partId) return
  if (!partsFor(motor).some((p) => p.id === part.id)) { showAttachToast(`${part.name} can’t go on ${motor.name}.`); return }
  setMarker(hit.point)
  useUiStore.getState().setShaftPick({ ...pick, hit: { partId: part.id, point: hit.point.toArray(), normal: hit.normal.toArray() } })
}

export function confirmShaftPick() {
  const pick = useUiStore.getState().shaftPick
  if (!pick?.hit) return false
  const { motorId, hit } = pick
  cancelShaftPick()
  const objects = useSceneStore.getState().objects
  const part = objects.find((o) => o.id === hit.partId), motor = objects.find((o) => o.id === motorId)
  const mesh = objectManager.getMesh(hit.partId), mm = objectManager.getMesh(motorId), rotor = mm?.userData.rotorGroup
  if (!part || !motor || !mesh || !rotor) return false

  const ends = shaftEnds(motorId)
  if (!ends) return false
  const { dir } = ends
  const tip = ends.origin.clone().addScaledVector(dir, Math.max(0, ends.hi))

  // Turn the part so the picked face meets the shaft, with the picked spot on its end.
  const point = new THREE.Vector3().fromArray(hit.point)
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3().fromArray(hit.normal).normalize(), dir.clone().negate())
  mesh.position.sub(point).applyQuaternion(q).add(tip)
  mesh.quaternion.premultiply(q)
  mesh.updateMatrixWorld(true)

  const rig = useRigidStore.getState()
  for (const b of rig.getBonds()) if (b.childId === part.id) rig.removeBond(b.id)
  if (!objectManager.reattachAtWorld(part.id, motorId)) return false
  useElectronicsStore.getState().attachToMotor(part.id, motorId)
  useSceneStore.getState().unmarkStandalone?.(part.id)
  saveShaftPose(part.id)
  useSceneStore.getState().selectObject(part.id)
  sceneManager.requestRender?.(400)
  recordSnapshot('Attach to shaft')
  return true
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && useUiStore.getState().shaftPick) cancelShaftPick() })
}
