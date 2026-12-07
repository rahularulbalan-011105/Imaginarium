// Fine-tuning right after "Connect Surfaces": slide or turn ONE of the two joined
// parts along the touching faces, then OK. The other part stays where it is and
// the bond is rewritten to match. History is recorded once, on OK.
import * as THREE from 'three'
import { create } from 'zustand'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { recordSnapshot } from './history/editorDispatch.js'

/** { first, second, parentId, childId, pivot: Vector3, moved } while adjusting. */
export const useAttachAdjust = create(() => ({ job: null }))

const bondOf = (job) => useRigidStore.getState().getBonds().find((b) => b.parentId === job.parentId && b.childId === job.childId)

export function startAttachAdjust(first, second) {
  const bond = useRigidStore.getState().getBonds().find((b) =>
    (b.parentId === first && b.childId === second) || (b.parentId === second && b.childId === first))
  const parent = bond && objectManager.getMesh(bond.parentId)
  if (!parent) return
  parent.updateMatrixWorld(true)
  const c = bond.contactLocalCenter
  const pivot = new THREE.Vector3(c.x, c.y, c.z).applyMatrix4(parent.matrixWorld)
  useAttachAdjust.setState({ job: { first, second, parentId: bond.parentId, childId: bond.childId, pivot, moved: false } })
  useSceneStore.getState().selectObject(second)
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
