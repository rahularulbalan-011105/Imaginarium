// Attaching parts — the easy way to build a robot:
//   • a part you move or place RESTS on whatever is under it (Tinkercad style),
//   • nothing attaches by itself: Stick together / Mount / Unstick act on the
//     selection.
// Optional drop-to-attach (Settings → "Stick parts when dropped", off by default):
//   • when you let go a part STICKS to the part it touches (a rigid bond, the same
//     one the Surface tool makes), and unsticks if you pulled it away,
//   • a wheel dropped near a free motor shaft SNAPS onto the shaft
//     (same attach as Design → Edit → Attach to Motor, axle lined up first).
// Hold Alt/Option while dropping to skip resting and sticking.
// Uses only existing primitives: rigidStore bonds, objectManager.attachMeshToRotor,
// electronicsStore.attachToMotor — so drive/physics/save/undo work unchanged.
import { saveShaftPose } from './shaftAdjust.js'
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
const SHAFT_MOTORS = new Set(['motor', 'motor_bo', 'motor_dc', 'motor_enc', 'servo_cr', 'stepper'])
const AXLE = { wheel: 'x', cylinder: 'y' }   // the part's own axle in its local frame
const REACH = { wheel: 3.0, cylinder: 1.4 }  // how close (scene units) to the shaft tip counts

/** `onto` = a motor id: put the part on THAT motor's shaft wherever it is (Mount). */
function tryShaft(o, onto = null) {
  const axle = AXLE[o.type]
  if (!axle) return null
  const mesh = objectManager.getMesh(o.id)
  if (!mesh) return null
  const taken = new Set(Object.values(useElectronicsStore.getState().attachments))
  const center = visibleBox([o.id]).getCenter(new THREE.Vector3())
  let best = null
  for (const m of useSceneStore.getState().objects) {
    if (!SHAFT_MOTORS.has(m.type) || taken.has(m.id) || (onto && m.id !== onto)) continue
    const mm = objectManager.getMesh(m.id), rotor = mm?.userData.rotorGroup
    if (!rotor) continue
    mm.updateMatrixWorld(true)
    const axis = new THREE.Vector3(); axis[mm.userData.rotorAxis ?? 'y'] = 1
    // The rotor is a pivot at the shaft's base; the shaft itself is part of the
    // motor body. Its end = the farthest point of the motor along the shaft.
    const origin = rotor.getWorldPosition(new THREE.Vector3())
    const rq = new THREE.Quaternion(); rotor.getWorldQuaternion(rq)
    const dir = axis.clone().applyQuaternion(rq).normalize()
    const mb = visibleBox([m.id]); if (mb.isEmpty()) continue
    let reach = 0
    for (const x of [mb.min.x, mb.max.x]) for (const y of [mb.min.y, mb.max.y]) for (const z of [mb.min.z, mb.max.z]) {
      reach = Math.max(reach, _v.set(x, y, z).sub(origin).dot(dir))
    }
    const tip = origin.clone().addScaledVector(dir, reach)
    const d = tip.distanceTo(center)
    if ((onto || d <= REACH[o.type]) && (!best || d < best.d)) best = { id: m.id, d, mm, rotor, axis, reach }
  }
  if (!best) return null

  // Line the part's axle up with the shaft (smallest turn), then attach at the tip.
  const rq = new THREE.Quaternion(); best.rotor.getWorldQuaternion(rq)
  const shaftDir = best.axis.clone().applyQuaternion(rq).normalize()
  const a = new THREE.Vector3(); a[axle] = 1
  const axleDir = a.applyQuaternion(mesh.quaternion).normalize()
  const target = axleDir.dot(shaftDir) >= 0 ? shaftDir : shaftDir.clone().negate()
  mesh.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(axleDir, target))
  mesh.updateMatrixWorld(true)

  // A part on a shaft spins with it — it can't also be welded somewhere else.
  const rig = useRigidStore.getState()
  for (const b of rig.getBonds()) if (b.childId === o.id) rig.removeBond(b.id)
  // Sit the part on the outer end of the shaft (rotor-local units along the axis).
  const ws = new THREE.Vector3(); best.rotor.getWorldScale(ws)
  const snapAt = Math.max(0, best.reach - 0.35) / (ws[best.mm.userData.rotorAxis ?? 'y'] || 1)
  if (!objectManager.attachMeshToRotor(o.id, best.id, snapAt, 'center')) return null
  useElectronicsStore.getState().attachToMotor(o.id, best.id)
  saveShaftPose(o.id)   // stored on the part, so undo and later adjustments restore it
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
  // A wheel snaps onto a nearby shaft even when sticking is switched off.
  const isWheel = useSceneStore.getState().objects.find((x) => x.id === id)?.type === 'wheel'
  if (!attachEnabled() && !(isWheel && !altHeld)) return null
  const s = useSceneStore.getState()
  let o = s.objects.find((x) => x.id === id)
  if (!o || o.locked || o.isHole || useElectronicsStore.getState().attachments[id]) return null
  // Electronics never sit INSIDE a shape: push the part out to the nearest face first.
  if (!altHeld && isElectronicPart(o) && separateFromShapes(id)) {
    o = useSceneStore.getState().objects.find((x) => x.id === id)
  }
  if (!attachEnabled() && !isWheel) { keepBond(o); return null }

  const motor = tryShaft(o)
  if (motor) {
    if (!quiet) showAttachToast(`${o.name} is on ${nameOf(motor)}’s shaft.`, [{ label: 'Take off', onClick: () => unstick([id]) }])
    return 'shaft'
  }
  if (!attachEnabled()) { keepBond(o); return null }

  const rig = useRigidStore.getState()
  const parentBond = rig.getBonds().find((b) => b.childId === id)
  const carried = carriedBy(id)
  const self = visibleBox([...carried])
  if (self.isEmpty()) return null
  const touch = self.clone().expandByScalar(0.06)
  const others = otherBoxes(carried)
  // A shape pushed INTO another is being lined up to cut or merge: don't weld it.
  if (!isElectronicPart(o) && penetrates(self, others)) { keepBond(o); return null }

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
    if (parentBond && !quiet) showAttachToast(`${o.name} is no longer stuck to ${nameOf(parentBond.parentId)}.`)
    return parentBond ? 'unstuck' : null
  }
  const rel = objectManager.computeChildRelativeMatrix(parent, o.position, o.rotation)
  if (!rel) return null
  rig.addBond(parent, id, rel)
  if (!quiet) showAttachToast(`${o.name} is stuck to ${nameOf(parent)}.`, [{ label: 'Unstick', onClick: () => unstick([id]) }])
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
/** Take parts off a shaft and/or break their bond to what they're stuck to. */
export function unstick(ids = selectedIdsOf(useSceneStore.getState())) {
  const rig = useRigidStore.getState(), el = useElectronicsStore.getState(), s = useSceneStore.getState()
  let n = 0
  for (const id of ids) {
    if (el.attachments[id]) {
      const wp = objectManager.detachMeshFromRotor(id)
      el.detachFromMotor(id)
      s.markStandalone?.(id)
      if (wp) s.updateObject(id, { position: { x: wp.x, y: wp.y, z: wp.z }, rotation: { x: 0, y: 0, z: 0 }, attach: undefined })
      n++
      continue
    }
    const own = rig.getBonds().filter((b) => b.childId === id)
    // A part that isn't stuck to anything lets go of what's stuck to IT.
    const list = own.length ? own : rig.getBonds().filter((b) => b.parentId === id)
    for (const b of list) { rig.removeBond(b.id); n++ }
  }
  if (n) { sceneManager.requestRender?.(400); recordSnapshot('Unstick'); showAttachToast(ids.length === 1 ? `${nameOf(ids[0])} is free.` : 'Parts are free.') }
  return n
}

/** Stick the selected parts together where they are (to the biggest one). */
export function stickSelection() {
  const s = useSceneStore.getState()
  const ids = selectedIdsOf(s).filter((id) => !useElectronicsStore.getState().attachments[id])
  if (ids.length < 2) return 0
  const base = ids.reduce((a, b) => (volume(visibleBox([b])) > volume(visibleBox([a])) ? b : a))
  const rig = useRigidStore.getState()
  // Never weld a part to something it carries (that would be a loop).
  const baseCarriers = new Set(); let cur = base
  for (let i = 0; i < 32; i++) { const b = rig.getBonds().find((x) => x.childId === cur); if (!b) break; baseCarriers.add(b.parentId); cur = b.parentId }
  let n = 0
  for (const id of ids) {
    if (id === base || baseCarriers.has(id)) continue
    const o = s.objects.find((x) => x.id === id); if (!o) continue
    for (const b of rig.getBonds()) if (b.childId === id) rig.removeBond(b.id)
    const rel = objectManager.computeChildRelativeMatrix(base, o.position, o.rotation)
    if (rel) { rig.addBond(base, id, rel); n++ }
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
  if (el.attachments[mover.id]) { showAttachToast(`${mover.name} is on a shaft. Take it off first.`); return false }
  if (carriedBy(mover.id).has(base.id)) { showAttachToast(`${base.name} is stuck to ${mover.name}. Unstick it first.`); return false }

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
  if (relM) rig.addBond(base.id, mover.id, relM)
  sceneManager.requestRender?.(400)
  recordSnapshot('Mount')
  const where = axis === 'y' ? 'on top of' : 'on the side of'
  showAttachToast(`${mover.name} is mounted ${where} ${base.name}.`, [{ label: 'Unmount', onClick: () => unstick([mover.id]) }])
  return true
}

/** Mount a wheel on a motor's shaft: lined up with the axle, at the shaft tip. */
function mountOnShaft(wheel, motor) {
  const el = useElectronicsStore.getState()
  if (el.attachments[wheel.id] === motor.id) { showAttachToast(`${wheel.name} is already on ${motor.name}’s shaft.`); return false }
  const holder = Object.keys(el.attachments).find((k) => el.attachments[k] === motor.id)
  if (holder) { showAttachToast(`${motor.name}’s shaft already has ${nameOf(holder)} on it. Take that off first.`); return false }
  if (el.attachments[wheel.id]) unstick([wheel.id])      // move it from another motor
  if (!tryShaft(wheel, motor.id)) { showAttachToast(`Couldn’t put ${wheel.name} on ${motor.name}.`); return false }
  // Keep the stored position where the wheel now is (on the shaft), not where it was.
  const wm = objectManager.getMesh(wheel.id)
  if (wm) {
    const p = wm.getWorldPosition(new THREE.Vector3())
    useSceneStore.getState().updateObject(wheel.id, { position: { x: p.x, y: p.y, z: p.z } })
  }
  recordSnapshot('Mount')
  showAttachToast(`${wheel.name} is on ${motor.name}’s shaft.`, [{ label: 'Take off', onClick: () => unstick([wheel.id]) }])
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
  if (moved) sceneManager.requestRender?.(400)
  return moved
}
