import * as THREE from 'three'
import { objectManager } from '../managers/ObjectManager.js'
import { assemblyMembers } from './robotAssembly.js'
import { expandByRobust } from './robustBounds.js'
import { robotHeading } from '../combat/robotFront.js'

/**
 * The robot a weapon is about to be bolted to: which way it faces, and its box
 * in that frame. null when nothing is on screen to measure.
 */
export function mountFrameFor(rootId) {
  const root = objectManager.getMesh(rootId)
  if (!root) return null
  const q = robotHeading(rootId)?.q?.clone() ?? new THREE.Quaternion()
  const toFrame = new THREE.Matrix4().makeRotationFromQuaternion(q.clone().invert())
  const box = new THREE.Box3()
  for (const id of assemblyMembers(rootId)) {
    const m = objectManager.getMesh(id)
    if (!m) continue
    m.updateWorldMatrix(true, false)
    expandByRobust(box, m, toFrame)
  }
  return box.isEmpty() ? null : { q, box }
}
