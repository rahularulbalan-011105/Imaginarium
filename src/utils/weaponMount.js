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
    const meshes = []
    for (const id of assemblyMembers(rootId)) {
      if (skipWeapons && isWeapon(byId.get(id))) continue
      const m = objectManager.getMesh(id)
      if (!m) continue
      m.updateWorldMatrix(true, false)
      expandByRobust(box, m, toFrame)
      meshes.push(m)
    }
    return { box, meshes }
  }
  let measured = measure(true)
  if (measured.box.isEmpty()) measured = measure(false) // nothing but weapons: use what there is
  const { box, meshes } = measured
  if (box.isEmpty()) return null

  // Use the actual roof under the weapon's intended deck position. The robot's
  // highest point may be a raised rear panel or a wheel guard; using that global
  // maximum makes a weapon float when it is placed over the lower central deck.
  const mid = box.getCenter(new THREE.Vector3())
  const depth = box.max.z - box.min.z
  const localOrigin = new THREE.Vector3(mid.x, box.max.y + Math.max(10, depth), mid.z + depth * 0.12)
  const origin = localOrigin.clone().applyQuaternion(q)
  const down = new THREE.Vector3(0, -1, 0).applyQuaternion(q).normalize()
  const ray = new THREE.Raycaster(origin, down, 0, Math.max(20, depth * 4))
  ray.camera = new THREE.PerspectiveCamera() // pin labels are sprites: without one the ray throws
  const hit = ray.intersectObjects(meshes, true).find(h => h.object.isMesh && !isWeapon(byId.get(objectManager.resolveId(h.object))))
  const mountY = hit ? hit.point.clone().applyQuaternion(q.clone().invert()).y + 0.01 : box.max.y + 0.01
  return { q, box, mountY }
}
