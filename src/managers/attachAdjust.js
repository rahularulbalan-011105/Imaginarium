// Adjusting parts after they are attached, with arrows on the parts themselves.
//
//   arrows + ring — the selected part slides and turns on the face it is attached
//                   to; the other side of that joint stays where it is.
//   black dot     — everything attached together moves as one.
//
// Either way the parts stay attached. HandlesManager draws the handles.
import * as THREE from 'three'
import { create } from 'zustand'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { bondGroup, keepAboveFloor, lowestPoint } from './floor.js'
import { closestEuler } from './rotateRing.js'

/** `joint` = the bond made last: the one adjusted when a part has several. */
export const useAttachAdjust = create(() => ({ joint: null }))

const allBonds = () => useRigidStore.getState().getBonds()
const onShaft = (id) => !!useElectronicsStore.getState().attachments[id]
const objOf = (id) => useSceneStore.getState().objects.find((o) => o.id === id)

/** Two parts were just attached: show the arrows on the one that was brought over. */
export function startAttachAdjust(first, second) {
  const bond = allBonds().find((b) =>
    (b.parentId === first && b.childId === second) || (b.parentId === second && b.childId === first))
  if (!bond) return
  useUiStore.getState().resetTransformMode()
  useAttachAdjust.setState({ joint: bond.id })
  useSceneStore.getState().selectObject(bond.childId)
}

/** The parts on `id`'s side of a joint: they move with it. */
export function sideOf(id, bond, bonds = allBonds()) {
  const out = new Set([id]), queue = [id]
  while (queue.length) {
    const cur = queue.shift()
    for (const b of bonds) {
      if (b.id === bond.id) continue
      const next = b.parentId === cur ? b.childId : b.childId === cur ? b.parentId : null
      if (next && !out.has(next)) { out.add(next); queue.push(next) }
    }
  }
  return [...out]
}

const canMove = (ids) => ids.every((id) => objOf(id) && !objOf(id).locked && !onShaft(id))

/** The joint `id` can slide / turn on: { bond, side }, or null. */
export function jointOf(id) {
  if (!id || onShaft(id)) return null
  const bonds = allBonds()
  const mine = bonds.filter((b) => (b.childId === id || b.parentId === id) && b.contactLocalNormal && b.contactLocalCenter)
  const last = useAttachAdjust.getState().joint
  const bond = mine.find((b) => b.id === last) ?? mine.find((b) => b.childId === id) ?? mine[mine.length - 1]
  if (!bond) return null
  const side = sideOf(id, bond, bonds)
  if (side.includes(bond.parentId) && side.includes(bond.childId)) return null   // joined in a loop: can't part move
  return canMove(side) ? { bond, side } : null
}

/** Everything attached to `id`, when it can move as one: an array of ids, or null. */
export function wholeOf(id) {
  const ids = id ? bondGroup(id) : []
  return ids.length > 1 && canMove(ids) ? ids : null
}

/** World frame of the joint: n = out of the face, u / v = along it. */
export function jointFrame({ bond }) {
  const parent = objectManager.getMesh(bond.parentId)
  if (!parent) return null
  const q = parent.getWorldQuaternion(new THREE.Quaternion())
  const n = new THREE.Vector3().copy(bond.contactLocalNormal).applyQuaternion(q).normalize()
  // Along the sides of the part it sits on, laid onto the face.
  let u = null
  for (const axis of [[1, 0, 0], [0, 0, 1], [0, 1, 0]]) {
    const a = new THREE.Vector3(...axis).applyQuaternion(q)
    a.addScaledVector(n, -a.dot(n))
    if (!u || a.lengthSq() > u.lengthSq() + 1e-3) u = a
  }
  u.normalize()
  return { n, u, v: new THREE.Vector3().crossVectors(n, u).normalize() }
}

// ── Moving: always from the poses at the start of the drag, so nothing drifts ──
const ONE = new THREE.Vector3(1, 1, 1)

function posesOf(ids) {
  const out = new Map()
  for (const id of ids) {
    const m = objectManager.getMesh(id)
    if (m && !onShaft(id)) out.set(id, { p: m.position.clone(), q: m.quaternion.clone(), s: m.scale.clone() })
  }
  return out
}

function place(id, p, q, s) {
  const m = objectManager.getMesh(id)
  if (!m) return
  m.position.copy(p); m.quaternion.copy(q); m.scale.copy(s)
  const r = closestEuler(objOf(id)?.rotation, m.rotation)
  m.rotation.set(r.x, r.y, r.z)
  m.updateMatrixWorld(true)
  useSceneStore.getState().updateObject(id, {
    position: { x: p.x, y: p.y, z: p.z }, rotation: r, scale: { x: s.x, y: s.y, z: s.z },
  })
}

function movePoses(poses, moving, matrix) {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(), w = new THREE.Matrix4()
  for (const [id, at] of poses) {
    if (!moving.has(id)) { place(id, at.p, at.q, at.s); continue }
    w.compose(at.p, at.q, ONE).premultiply(matrix).decompose(p, q, s)
    place(id, p, q, at.s)
  }
}

// Parts that already sat a little under the grid (some presets' wheels) are not
// lifted by a sideways drag, only when the drag pushes them lower.
const floorOf = (ids) => Math.min(0, lowestPoint(ids.filter((id) => !onShaft(id) && !objOf(id)?.isHole)))

export function beginJointDrag(id) {
  const joint = jointOf(id)
  return joint && { id, joint, floor: floorOf(bondGroup(id)), poses: posesOf(bondGroup(id)), moving: new Set(joint.side) }
}

/** Move the part (and what hangs on it) by a world matrix; the joint is re-recorded. */
export function applyJointDrag(d, matrix) {
  movePoses(d.poses, d.moving, matrix)
  const { parentId, childId, id } = d.joint.bond
  const c = objectManager.getMesh(childId)
  const rel = c && objectManager.computeChildRelativeMatrix(parentId, c.position, c.rotation)
  if (rel) useRigidStore.getState().updateBond(id, { relativeMatrix: rel })
  keepAboveFloor(d.id, d.floor)
  sceneManager.requestRender?.(400)
}

export function beginWholeDrag(id) {
  const ids = wholeOf(id)
  return ids && { id, floor: floorOf(ids), poses: posesOf(ids), moving: new Set(ids) }
}

/** Move everything attached together. Returns the lift off the floor. */
export function applyWholeDrag(d, matrix) {
  movePoses(d.poses, d.moving, matrix)
  sceneManager.requestRender?.(400)
  return keepAboveFloor(d.id, d.floor)
}

/** `matrix` done about the point `c` instead of the origin. */
export const about = (c, matrix) => new THREE.Matrix4().makeTranslation(c.x, c.y, c.z)
  .multiply(matrix).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z))
