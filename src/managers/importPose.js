// Where a newly imported model goes: wholly above the workplane (imports are
// centred on their own origin, so a fixed height left the lower half buried).
import * as THREE from 'three'
import { otherBoxes, surfaceUnder } from './attach.js'

/** Local bounding box of a loaded model (a Group) or a single BufferGeometry. */
export function modelBox(model) {
  if (model.isBufferGeometry) { model.computeBoundingBox(); return model.boundingBox.clone() }
  model.updateMatrixWorld(true)
  return new THREE.Box3().setFromObject(model)
}

/**
 * Position for `model`. With `point` ({x, z}, where it was dropped) it goes
 * there, resting on whatever is under it. Without one it takes the first clear
 * space on the grid, starting at the middle.
 */
export function importPose(model, point = null) {
  const box = modelBox(model)
  const others = otherBoxes(new Set())
  if (point) {
    const at = box.clone().translate(new THREE.Vector3(point.x, 0, point.z))
    return { x: point.x, y: surfaceUnder(at, others).top - box.min.y, z: point.z }
  }
  let x = 0
  for (let i = 0; i <= others.length; i++) {
    const hit = others.find(({ box: b }) => x + box.min.x < b.max.x && x + box.max.x > b.min.x && box.min.z < b.max.z && box.max.z > b.min.z)
    if (!hit) break
    x = hit.box.max.x - box.min.x + 0.5
  }
  return { x, y: -box.min.y, z: 0 }
}
