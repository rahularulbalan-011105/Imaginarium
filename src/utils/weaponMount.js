import * as THREE from 'three'
import { objectManager } from '../managers/ObjectManager.js'
import { assemblyMembers } from './robotAssembly.js'
import { expandByRobust } from './robustBounds.js'
import { robotHeading } from '../combat/robotFront.js'
import { useSceneStore } from '../stores/sceneStore.js'

/**
 * The robot a weapon is about to be bolted to: which way it faces, and its box
 * in that frame. null when nothing is on screen to measure.
 */
export function mountFrameFor(rootId) {
  const root = objectManager.getMesh(rootId)
  if (!root) return null
  const q = robotHeading(rootId)?.q?.clone() ?? new THREE.Quaternion()
  const toFrame = new THREE.Matrix4().makeRotationFromQuaternion(q.clone().invert())
  // The BODY only: a weapon already on the robot is not where the next one
  // bolts on. Measuring it too put a second front weapon past the first one's
  // tip, out on the floor and clear of the chassis.
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const isWeapon = (o) => !!(o && (o.weaponAssembly || o.weaponId || String(o.type || '').startsWith('weapon_')))
  const measure = (skipWeapons) => {
    const box = new THREE.Box3()
    for (const id of assemblyMembers(rootId)) {
      if (skipWeapons && isWeapon(byId.get(id))) continue
      const m = objectManager.getMesh(id)
      if (!m) continue
      m.updateWorldMatrix(true, false)
      expandByRobust(box, m, toFrame)
    }
    return box
  }
  let box = measure(true)
  if (box.isEmpty()) box = measure(false)      // nothing but weapons: use what there is
  return box.isEmpty() ? null : { q, box }
}
