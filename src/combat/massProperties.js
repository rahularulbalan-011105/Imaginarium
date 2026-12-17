import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { objectManager } from '../managers/ObjectManager.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { combatMass as effectiveMass } from '../managers/physics/MassCalculator.js'
import { expandByRobust } from '../utils/robustBounds.js'

// ─────────────────────────────────────────────────────────────────────────────
// Composite mass properties — where a robot's weight really sits, and how hard
// it is to turn about each of its own axes.
//
// Until now the combat body was a uniform box: total mass smeared evenly over
// the bounding box, centre of mass pinned to the geometric centre. That makes
// every build handle the same way at a given weight, and makes tipping
// impossible to model honestly — a robot with a steel plate on its roof
// balanced exactly like one with the same plate on the floor.
//
// This walks the real parts and returns, in the ROBOT FRAME (local +Z = the
// declared front, origin = the bounding-box centre, i.e. the frame
// CombatManager already builds its movers in):
//
//   mass     total kg
//   com      offset of the centre of mass from the box centre (su)
//   inertia  principal moments about the CoM (kg·su²), via parallel axis
//   comFrac  com.y as a fraction of the half-height — 0 = on the floor,
//            1 = at the roof. This is what decides how willingly it tips.
//
// Units are scene units throughout, matching the arena (1 su = 5 cm, gravity
// ~196 su/s²) and the existing inertiaY the steering already uses.
// ─────────────────────────────────────────────────────────────────────────────

const _box = new THREE.Box3()
const _size = new THREE.Vector3()
const _c = new THREE.Vector3()

/**
 * @param rootId   assembly root
 * @param invQ     world → robot-frame rotation (CombatManager's invQ)
 * @param centerW  world position of the bounding-box centre
 * @param scale    uniform AI size normalisation (same factor the movers use)
 */
export function computeMassProperties(rootId, invQ, centerW, scale = 1) {
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const toFrame = new THREE.Matrix4().makeRotationFromQuaternion(invQ)
  const s = scale > 0 ? scale : 1

  const parts = []
  let mass = 0
  const com = new THREE.Vector3()

  for (const id of assemblyMembers(rootId)) {
    const o = byId.get(id)
    const mesh = objectManager.getMesh(id)
    if (!o || !mesh) continue
    const m = Math.max(1e-4, effectiveMass(o))

    mesh.updateWorldMatrix(true, false)
    // Offset in the robot frame, relative to the box centre — the same
    // construction CombatManager uses for its movers, so parts, collider and
    // mass all agree.
    const off = mesh.getWorldPosition(new THREE.Vector3()).sub(centerW).applyQuaternion(invQ).multiplyScalar(s)

    // The part's own extent, for its self-inertia. A point mass would make a
    // long chassis far too easy to spin.
    _box.makeEmpty()
    expandByRobust(_box, mesh, toFrame)
    const half = _box.isEmpty()
      ? { x: 0.3, y: 0.3, z: 0.3 }
      : (_box.getSize(_size), { x: Math.max(0.05, _size.x * s / 2), y: Math.max(0.05, _size.y * s / 2), z: Math.max(0.05, _size.z * s / 2) })

    parts.push({ m, off, half })
    mass += m
    com.addScaledVector(off, m)
  }

  if (!parts.length || mass <= 0) return null
  com.multiplyScalar(1 / mass)

  // Principal moments about the CoM: each part's own box inertia, carried to
  // the robot's axis by the parallel-axis theorem (I = I_self + m·d²).
  let Ix = 0, Iy = 0, Iz = 0
  for (const p of parts) {
    const w = 2 * p.half.x, h = 2 * p.half.y, d = 2 * p.half.z
    const sx = p.m * (h * h + d * d) / 12
    const sy = p.m * (w * w + d * d) / 12
    const sz = p.m * (w * w + h * h) / 12
    const rx = p.off.x - com.x, ry = p.off.y - com.y, rz = p.off.z - com.z
    Ix += sx + p.m * (ry * ry + rz * rz)
    Iy += sy + p.m * (rx * rx + rz * rz)
    Iz += sz + p.m * (rx * rx + ry * ry)
  }

  return {
    mass,
    com: { x: com.x, y: com.y, z: com.z },
    inertia: { x: Math.max(1e-3, Ix), y: Math.max(1e-3, Iy), z: Math.max(1e-3, Iz) },
    parts: parts.length,
  }
}

/**
 * How top-heavy this robot is: the centre of mass as a fraction of the
 * half-height, clamped to 0..1. 0 = mass on the floor (very hard to tip),
 * 1 = mass at roof height (tips readily).
 *
 * Measured from the BOTTOM of the box, not its centre, because that is what
 * decides whether gravity rights the robot or rolls it over.
 */
export function comHeightFraction(com, halfY) {
  if (!(halfY > 0)) return 0.5
  const fromFloor = (com?.y ?? 0) + halfY          // 0 at the floor, 2·halfY at the roof
  return Math.max(0, Math.min(1, fromFloor / (2 * halfY)))
}

/**
 * How wide the robot's footprint is relative to its height — the other half of
 * tipping. A low, wide robot has a long lever arm resisting a roll; a tall,
 * narrow one has almost none. 1 = as wide as it is tall, >1 = squat.
 */
export function stanceRatio(half) {
  const w = Math.min(half?.x ?? 1, half?.z ?? 1)
  const h = Math.max(0.05, half?.y ?? 1)
  return Math.max(0.1, Math.min(4, w / h))
}
