// Fine-tuning right after attaching: slide or turn ONE of the two joined parts,
// then OK. Two kinds of joint:
//   • faces joined (a bond) — the part moves along the touching faces and the bond
//     is rewritten to match;
//   • a part on a motor shaft / servo horn — it slides along the shaft and turns
//     about it.
// History is recorded once, on OK.
import * as THREE from 'three'
import { create } from 'zustand'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { recordSnapshot } from './history/editorDispatch.js'
import { shaftOf, turnOnShaft, saveShaftPose } from './shaftAdjust.js'

/**
 * While adjusting: { key, first, second, moved } plus, for a bond,
 * { parentId, childId, pivot: Vector3 }, or, on a shaft, { shaft: true, sign }
 * with first = the motor and second = the part on it.
 */
export const useAttachAdjust = create(() => ({ job: null }))

const bondOf = (job) => useRigidStore.getState().getBonds().find((b) => b.parentId === job.parentId && b.childId === job.childId)

let jobKey = 0   // each new job opens the card afresh, even for the same two parts

export function startAttachAdjust(first, second) {
  const bond = useRigidStore.getState().getBonds().find((b) =>
    (b.parentId === first && b.childId === second) || (b.parentId === second && b.childId === first))
  const parent = bond && objectManager.getMesh(bond.parentId)
  if (!parent || !bond.contactLocalCenter || !bond.contactLocalNormal) return
  parent.updateMatrixWorld(true)
  const c = bond.contactLocalCenter
  const pivot = new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(parent.matrixWorld)
  // The part that hangs is the one offered first.
  const { parentId, childId } = bond
  useAttachAdjust.setState({ job: { key: ++jobKey, first: parentId, second: childId, parentId, childId, pivot, moved: false } })
  useSceneStore.getState().selectObject(childId)
}

/** The part now sits on `motorId`'s shaft: offer to slide / turn it there. */
export function startShaftAdjust(motorId, partId) {
  const s = shaftOf(partId)
  if (!s) return
  // `sign` is fixed here, so "out" stays "out" however far the part is slid.
  useAttachAdjust.setState({ job: { key: ++jobKey, first: motorId, second: partId, shaft: true, sign: s.sign, moved: false } })
  useSceneStore.getState().selectObject(partId)
}

function shaftMoved(job) {
  saveShaftPose(job.second)
  useAttachAdjust.setState({ job: { ...job, moved: true } })
}

/** Slide the part along its shaft: +1 = away from the motor, -1 = toward it. */
export function slideOnShaft(direction, step) {
  const { job } = useAttachAdjust.getState()
  const s = job?.shaft && shaftOf(job.second)
  if (!s) return
  const scale = s.rotor.getWorldScale(new THREE.Vector3())[s.axis] || 1
  s.mesh.position[s.axis] += (direction * step / scale) * job.sign
  s.mesh.updateMatrixWorld(true)
  shaftMoved(job)
}

/** Turn the part about the shaft line (so an arm stays on its horn). */
export function turnAboutShaft(degrees) {
  const { job } = useAttachAdjust.getState()
  const s = job?.shaft && shaftOf(job.second)
  if (!s) return
  const q = new THREE.Quaternion().setFromAxisAngle(s.axisLocal, THREE.MathUtils.degToRad(degrees) * job.sign)
  const from = { position: s.mesh.position.clone(), quaternion: s.mesh.quaternion.clone() }
  turnOnShaft(s, q, from, s.rotor.getWorldPosition(new THREE.Vector3()))
  shaftMoved(job)
}

export function finishAttachAdjust() {
  const { job } = useAttachAdjust.getState()
  if (job?.moved) recordSnapshot('Adjust attach')
  useAttachAdjust.setState({ job: null })
}

/** The joint's outward direction in the world. Null once the parts are no longer joined. */
export function jointNormal(job) {
  const bond = bondOf(job), parent = objectManager.getMesh(job.parentId)
  if (!bond || !parent) return null
  const n = bond.contactLocalNormal
  return new THREE.Vector3(n.x, n.y, n.z).applyQuaternion(parent.getWorldQuaternion(new THREE.Quaternion())).normalize()
}

function store(id) {
  const m = objectManager.getMesh(id)
  m.updateMatrixWorld(true)
  useSceneStore.getState().updateObject(id, {
    position: { x: m.position.x, y: m.position.y, z: m.position.z },
    rotation: { x: m.rotation.x, y: m.rotation.y, z: m.rotation.z },
  })
}

// Move one part by a world matrix. What hangs on it comes along; the other half
// of this joint stays.
function move(job, id, delta) {
  const mesh = objectManager.getMesh(id)
  if (!mesh || !bondOf(job)) return
  mesh.updateMatrixWorld(true)
  const world = delta.clone().multiply(mesh.matrixWorld)
  world.decompose(mesh.position, mesh.quaternion, new THREE.Vector3())
  store(id)

  const bonds = useRigidStore.getState().getBonds()
  const joint = bondOf(job)
  const seen = new Set([job.first, job.second]), queue = [id]
  while (queue.length) {
    const cur = queue.shift()
    for (const b of bonds) {
      if (b.parentId !== cur || b.id === joint.id || seen.has(b.childId)) continue
      const r = objectManager.propagateBond(cur, b.relativeMatrix, true, b.childId)
      if (r) useSceneStore.getState().updateObject(b.childId, r)
      seen.add(b.childId); queue.push(b.childId)
    }
  }
  // Rewrite the offsets that changed: this joint, and the one this part hangs from.
  for (const b of bonds) {
    if (b.id !== joint.id && b.childId !== id) continue
    const p = objectManager.getMesh(b.parentId), c = objectManager.getMesh(b.childId)
    if (!p || !c) continue
    p.updateMatrixWorld(true); c.updateMatrixWorld(true)
    useRigidStore.getState().updateBond(b.id, { relativeMatrix: p.matrixWorld.clone().invert().multiply(c.matrixWorld).toArray() })
  }
  useAttachAdjust.setState({ job: { ...job, moved: true } })
  sceneManager.requestRender?.(400)
}

/** Slide `id` across the face. dx / dy are -1, 0 or 1 as seen on screen. */
export function slideAttached(id, dx, dy, step) {
  const { job } = useAttachAdjust.getState()
  const n = job && jointNormal(job)
  if (!n) return
  const cam = sceneManager.camera
  const flat = (v) => v.addScaledVector(n, -v.dot(n))
  // "Right" and "up" on screen, laid onto the face.
  let right = flat(new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0))
  if (right.lengthSq() < 0.05) right = flat(new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 2))
  right.normalize()
  const up = new THREE.Vector3().crossVectors(n, right).normalize()
  if (up.dot(new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1)) < 0) up.negate()
  const by = right.multiplyScalar(dx * step).addScaledVector(up, dy * step)
  // The pivot rides on the second part of the joint (the one that hangs).
  if (id === job.childId) job.pivot.add(by)
  move(job, id, new THREE.Matrix4().makeTranslation(by.x, by.y, by.z))
}

/** Turn `id` on the face, about the joint. */
export function turnAttached(id, degrees) {
  const { job } = useAttachAdjust.getState()
  const n = job && jointNormal(job)
  if (!n) return
  const p = job.pivot
  const delta = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(n, THREE.MathUtils.degToRad(degrees)))
    .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z))
  move(job, id, delta)
}
