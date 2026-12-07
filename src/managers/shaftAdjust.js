// Adjusting a part that sits on a motor shaft: slide it along the shaft, spin it,
// flip it. The part is a child of the motor's rotor, so everything here is in the
// rotor's local frame. The result is stored on the object (`attach`), which is
// what undo / redo and saving restore from.
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { recordSnapshot } from './history/editorDispatch.js'

/** The shaft a part sits on, or null: { mesh, rotor, axis, axisLocal, outward, center }. */
export function shaftOf(id) {
  const motorId = useElectronicsStore.getState().attachments[id]
  const mesh = objectManager.getMesh(id)
  const motor = motorId && objectManager.getMesh(motorId)
  const rotor = motor?.userData.rotorGroup
  if (!mesh || !rotor || mesh.parent !== rotor) return null
  motor.updateMatrixWorld(true)
  const axis = motor.userData.rotorAxis ?? 'y'
  const axisLocal = new THREE.Vector3(); axisLocal[axis] = 1
  const dir = axisLocal.clone().applyQuaternion(rotor.getWorldQuaternion(new THREE.Quaternion())).normalize()
  const center = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3())
  // +1 when the part is on the positive side of the shaft: "outward" points away from the motor.
  const sign = center.clone().sub(rotor.getWorldPosition(new THREE.Vector3())).dot(dir) < 0 ? -1 : 1
  return { mesh, rotor, axis, axisLocal, sign, outward: dir.multiplyScalar(sign), center }
}

/** Turn the part by `q` (rotor-local) about the world point `center`, from a starting pose. */
export function turnOnShaft(s, q, from, center) {
  const pivot = s.rotor.worldToLocal(center.clone())
  s.mesh.position.copy(from.position).sub(pivot).applyQuaternion(q).add(pivot)
  s.mesh.quaternion.copy(q).multiply(from.quaternion)
  s.mesh.updateMatrixWorld(true)
}

/** Store where the part now sits on its shaft (call after any change; records nothing). */
export function saveShaftPose(id) {
  const motorId = useElectronicsStore.getState().attachments[id]
  const local = objectManager.getAttachedLocalTransform(id)
  if (!motorId || !local) return
  const p = objectManager.getMesh(id).getWorldPosition(new THREE.Vector3())
  useSceneStore.getState().updateObject(id, { attach: { motorId, ...local }, position: { x: p.x, y: p.y, z: p.z } })
  sceneManager.requestRender?.(400)
}

/** Face the part the other way on the same shaft. */
export function flipOnShaft(id) {
  const s = shaftOf(id)
  if (!s) return
  const across = s.axis === 'y' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)
  const q = new THREE.Quaternion().setFromAxisAngle(across, Math.PI)
  turnOnShaft(s, q, { position: s.mesh.position.clone(), quaternion: s.mesh.quaternion.clone() }, s.center)
  saveShaftPose(id)
  recordSnapshot('Flip')
}
