// Moving or turning ONE attached part on the part it is attached to.
//   • faces joined (a bond) — the part moves and the bond is rewritten to match;
//   • a part on a motor shaft / servo horn — it moves on, and turns about, the shaft.
//
// What can be adjusted follows the SELECTION: syncAttachAdjust() works the job out
// from the selected part and the bonds / shaft attachments, so any attached part
// can be adjusted again at any time, not only right after attaching it. A job holds
// ids only; every position is read from the bond or the live mesh when it is needed.
// Each step is its own undo step.
import * as THREE from 'three'
import { create } from 'zustand'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { recordSnapshot } from './history/editorDispatch.js'
import { shaftOf, turnOnShaft, saveShaftPose } from './shaftAdjust.js'
import { boxIn, carryBonded, isPinned } from './bondCarry.js'
import { keepAboveFloor } from './floor.js'

/**
 * { key, first, second, active, open, moved, shaft?, sign? } or null.
 * Bond: first = parent, second = child. Shaft: first = motor, second = the part on it.
 * `active` = the one of the two that moves (always the selected part).
 */
export const useAttachAdjust = create(() => ({ job: null }))

const attachments = () => useElectronicsStore.getState().attachments
const bondOf = (job) => useRigidStore.getState().getBonds().find((b) => b.parentId === job.first && b.childId === job.second)

let jobKey = 0   // each new job opens the card afresh, even for the same two parts
const newJob = (fields) => ({ key: ++jobKey, open: true, moved: false, ...fields })

/** The job for an attached part, or null when it is not attached to anything. */
export function adjustJobFor(id) {
  const obj = useSceneStore.getState().objects.find((o) => o.id === id)
  if (!obj || obj.locked) return null
  const motorId = attachments()[id]
  if (motorId) return newJob({ first: motorId, second: id, active: id, shaft: true })
  const bonds = useRigidStore.getState().getBonds()
  // The part it hangs on; for the base of an assembly, the last part put on it.
  const bond = bonds.find((b) => b.childId === id) ?? bonds.filter((b) => b.parentId === id).pop()
  return bond ? newJob({ first: bond.parentId, second: bond.childId, active: id }) : null
}

/** Are the two parts of this job still attached to each other? */
export const jobHolds = (job) => !!job && (job.shaft ? attachments()[job.second] === job.first : !attachments()[job.active] && !!bondOf(job))

/** Make the job match what is selected. Safe to call at any time. */
export function syncAttachAdjust() {
  const s = useSceneStore.getState()
  const ids = selectedIdsOf(s)
  const id = ids.length === 1 ? ids[0] : null
  const { job } = useAttachAdjust.getState()
  const locked = s.objects.find((o) => o.id === id)?.locked
  if (job && id === job.active && !locked && jobHolds(job)) return
  const next = id ? adjustJobFor(id) : null
  if (job || next) useAttachAdjust.setState({ job: next })
}

/** Two parts were just joined: adjust the one that hangs. */
export function startAttachAdjust(first, second) {
  const bond = useRigidStore.getState().getBonds().find((b) =>
    (b.parentId === first && b.childId === second) || (b.parentId === second && b.childId === first))
  if (!bond) return
  useAttachAdjust.setState({ job: newJob({ first: bond.parentId, second: bond.childId, active: bond.childId }) })
  useSceneStore.getState().selectObject(bond.childId)
}

/** The part now sits on `motorId`'s shaft: offer to move / turn it there. */
export function startShaftAdjust(motorId, partId) {
  if (attachments()[partId] !== motorId) return
  useAttachAdjust.setState({ job: newJob({ first: motorId, second: partId, active: partId, shaft: true }) })
  useSceneStore.getState().selectObject(partId)
}

/** Move the other part of the same joint instead. */
export function chooseAttached(id) {
  const { job } = useAttachAdjust.getState()
  // A part held by a shaft is adjusted on that shaft: selecting it finds that job.
  if (job && !attachments()[id]) useAttachAdjust.setState({ job: { ...job, active: id } })
  useSceneStore.getState().selectObject(id)
}

const patchJob = (patch) => useAttachAdjust.setState((s) => (s.job ? { job: { ...s.job, ...patch } } : s))
export const openAttachAdjust = () => patchJob({ open: true })
/** OK: fold the card away. It stays one click away while the part is selected. */
export const finishAttachAdjust = () => patchJob({ open: false, moved: false })

// ── The joint ────────────────────────────────────────────────────────────────

/**
 * Where the parts touch, in the parent's frame: { center, normal }. Parts joined
 * without picking faces (Stick together, servo mounts) have none stored, so it is
 * taken from the side of the parent the child sits on.
 */
function contactOf(bond) {
  if (bond.contactLocalCenter && bond.contactLocalNormal) {
    return { center: new THREE.Vector3().copy(bond.contactLocalCenter), normal: new THREE.Vector3().copy(bond.contactLocalNormal) }
  }
  const parent = objectManager.getMesh(bond.parentId), child = objectManager.getMesh(bond.childId)
  if (!parent || !child) return null
  parent.updateMatrixWorld(true)
  const P = parent.getWorldPosition(new THREE.Vector3()), q = parent.getWorldQuaternion(new THREE.Quaternion())
  const host = boxIn(parent, bond.parentId, P, q), self = boxIn(child, bond.childId, P, q)
  if (!host || !self) return null
  let best = null
  for (const k of ['x', 'y', 'z']) {
    for (const [sign, gap] of [[1, self.min[k] - host.max[k]], [-1, host.min[k] - self.max[k]]]) {
      if (!best || gap > best.gap) best = { k, sign, gap }
    }
  }
  const center = self.getCenter(new THREE.Vector3()).clamp(host.min, host.max)
  center[best.k] = best.sign > 0 ? host.max[best.k] : host.min[best.k]
  const normal = new THREE.Vector3()
  normal[best.k] = best.sign
  return { center: parent.worldToLocal(center.applyQuaternion(q).add(P)), normal }
}

/** The joint in the world: { bond, contact, pivot, normal }, or null. */
function jointOf(job) {
  const bond = job && !job.shaft && bondOf(job)
  const parent = bond && objectManager.getMesh(bond.parentId)
  const contact = parent && contactOf(bond)
  if (!contact) return null
  parent.updateMatrixWorld(true)
  return {
    bond, contact,
    pivot: contact.center.clone().applyMatrix4(parent.matrixWorld),
    normal: contact.normal.clone().applyQuaternion(parent.getWorldQuaternion(new THREE.Quaternion())).normalize(),
  }
}

/**
 * Left/right, up/down and front/back as the user sees them, laid along the joint:
 * one of the three is the joint's own direction `n`, the others lie on the face, so
 * a part on a tilted face still slides flush along it. `ref` = the host's turn.
 */
export function moveAxes(n, ref, camera) {
  const flat = (v) => v.addScaledVector(n, -v.dot(n))
  const own = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)].map((v) => v.applyQuaternion(ref))
  own.sort((a, b) => Math.abs(a.dot(n)) - Math.abs(b.dot(n)))
  const t = flat(own[0]).normalize()
  const axes = [n.clone(), t, new THREE.Vector3().crossVectors(n, t)]
  const take = (dir) => {
    let i = 0
    axes.forEach((a, j) => { if (Math.abs(a.dot(dir)) > Math.abs(axes[i].dot(dir)) + 1e-6) i = j })
    const [a] = axes.splice(i, 1)
    return a.dot(dir) < 0 ? a.negate() : a
  }
  const col = (i) => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, i)
  const up = take(new THREE.Vector3(0, 1, 0))
  const right = take(col(0))
  // Toward the viewer along the ground; looking straight down, that is down the screen.
  let viewer = col(2).setY(0)
  if (viewer.length() < 0.1) viewer = col(1).negate().setY(0)
  return { up, right, front: take(viewer) }
}

const DIRECTIONS = { left: ['right', -1], right: ['right', 1], up: ['up', 1], down: ['up', -1], front: ['front', 1], back: ['front', -1] }
function stepAlong(direction, step, n, ref) {
  const [axis, sign] = DIRECTIONS[direction]
  return moveAxes(n, ref, sceneManager.camera)[axis].multiplyScalar(sign * step)
}

// Move the active part by a world matrix. What hangs on it comes along; the other
// half of this joint stays where it is.
function moveBonded(job, joint, delta) {
  const id = job.active, mesh = objectManager.getMesh(id)
  if (!mesh) return
  mesh.updateMatrixWorld(true)
  // The joints that change: this one, and the one this part itself hangs from.
  const joints = useRigidStore.getState().getBonds()
    .filter((b) => b.id === joint.bond.id || b.childId === id)
    .map((bond) => {
      const contact = bond.id === joint.bond.id ? joint.contact : contactOf(bond)
      const parent = objectManager.getMesh(bond.parentId)
      if (!parent) return null
      parent.updateMatrixWorld(true)
      const at = contact?.center.clone().applyMatrix4(parent.matrixWorld)
      // The touching spot rides on the part that hangs.
      if (at && bond.childId === id) at.applyMatrix4(delta)
      return { bond, contact, at }
    }).filter(Boolean)

  delta.clone().multiply(mesh.matrixWorld).decompose(mesh.position, mesh.quaternion, new THREE.Vector3())
  mesh.updateMatrixWorld(true)
  useSceneStore.getState().updateObject(id, {
    position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
    rotation: { x: mesh.rotation.x, y: mesh.rotation.y, z: mesh.rotation.z },
  })
  for (const { bond, contact, at } of joints) {
    const p = objectManager.getMesh(bond.parentId), c = objectManager.getMesh(bond.childId)
    if (!c) continue
    c.updateMatrixWorld(true)
    const patch = { relativeMatrix: p.matrixWorld.clone().invert().multiply(c.matrixWorld).toArray() }
    if (contact) {
      const local = p.worldToLocal(at), n = contact.normal
      patch.contactLocalCenter = { x: local.x, y: local.y, z: local.z }
      patch.contactLocalNormal = { x: n.x, y: n.y, z: n.z }
    }
    useRigidStore.getState().updateBond(bond.id, patch)
  }
  carryBonded(id, new Set([job.first, job.second]))
  if (!isPinned(id)) keepAboveFloor(id)   // lifts the whole assembly, joints and all
  adjusted('Move attached part')
}

function shaftMoved(job) {
  saveShaftPose(job.second)
  carryBonded(job.second)   // parts stuck to it (store too)
  adjusted('Move on shaft')
}

function adjusted(label) {
  recordSnapshot(label)
  patchJob({ moved: true })
  sceneManager.requestRender?.(400)
}

// ── What the card's buttons do ───────────────────────────────────────────────

/** Move the active part one step: 'left' | 'right' | 'up' | 'down' | 'front' | 'back'. */
export function moveAttached(direction, step) {
  const { job } = useAttachAdjust.getState()
  if (!jobHolds(job)) return
  if (job.shaft) {
    const s = shaftOf(job.second)
    if (!s) return
    const by = stepAlong(direction, step, s.outward.clone().normalize(), s.rotor.getWorldQuaternion(new THREE.Quaternion()))
    const at = s.mesh.getWorldPosition(new THREE.Vector3()).add(by)
    s.mesh.position.copy(s.rotor.worldToLocal(at))
    s.mesh.updateMatrixWorld(true)
    shaftMoved(job)
    return
  }
  const joint = jointOf(job)
  if (!joint) return
  const ref = objectManager.getMesh(job.first).getWorldQuaternion(new THREE.Quaternion())
  const by = stepAlong(direction, step, joint.normal, ref)
  moveBonded(job, joint, new THREE.Matrix4().makeTranslation(by.x, by.y, by.z))
}

/** Slide the part along its shaft: +1 = away from the motor, -1 = toward it. */
export function slideOnShaft(direction, step) {
  const { job } = useAttachAdjust.getState()
  const s = job?.shaft && shaftOf(job.second)
  if (!s) return
  // The side is kept while adjusting, so "out" stays "out" however far it is slid.
  const sign = job.sign ?? s.sign
  patchJob({ sign })
  const scale = s.rotor.getWorldScale(new THREE.Vector3())[s.axis] || 1
  s.mesh.position[s.axis] += (direction * step / scale) * sign
  s.mesh.updateMatrixWorld(true)
  shaftMoved(job)
}

/** Turn the active part: on the face about the joint, or about its shaft. */
export function turnAttached(degrees) {
  const { job } = useAttachAdjust.getState()
  if (!jobHolds(job)) return
  const angle = THREE.MathUtils.degToRad(degrees)
  if (job.shaft) {
    const s = shaftOf(job.second)
    if (!s) return
    const q = new THREE.Quaternion().setFromAxisAngle(s.axisLocal, angle * (job.sign ?? s.sign))
    const from = { position: s.mesh.position.clone(), quaternion: s.mesh.quaternion.clone() }
    turnOnShaft(s, q, from, s.rotor.getWorldPosition(new THREE.Vector3()))
    shaftMoved(job)
    return
  }
  const joint = jointOf(job)
  if (!joint) return
  const p = joint.pivot
  moveBonded(job, joint, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(joint.normal, angle))
    .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)))
}
