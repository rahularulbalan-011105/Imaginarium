import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { objectManager } from '../managers/ObjectManager.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { weaponForType } from './weaponRegistry.js'
import { MOTOR_TYPES } from '../utils/motors.js'
import { inferForward } from '../managers/physics/robotics/forwardAxis.js'

// ─────────────────────────────────────────────────────────────────────────────
// Robot front — which side of a robot is its nose.
//
// Stored on the robot's ROOT scene object as `front` ('+z' | '+x' | '-z' | '-x'),
// an axis in the root part's OWN local frame, so turning the robot in the
// editor carries the front with it. Saved / exported / duplicated like any
// object field.
//
// When it isn't set, the front is INFERRED: first from the mounted weapons —
// their barrels (mount.forward through each weapon's pose), expressed in the
// root's frame, summed and snapped to the nearest of the four axes, as a combat
// robot's guns point out of its nose; else from the wheels — a wheel rolls at
// right angles to its motor shaft, so the shafts give the axis and a distance
// sensor (ultrasonic / IR, the robot's "eyes") picks the end, the same rule the
// simulator drives by (forwardAxis.js). No clue at all → '+z',
// the convention the arena, the Robo-Sumo `front` control and every built-in
// model use (local +Z forward, yaw = atan2(fwd.x, fwd.z)). An explicit setting
// always wins.
//
// The arena puts the body's drive axis (+Z) on this direction, so "forward" for
// WASD, the chase camera and the AI is the declared front. Weapons are NOT
// derived from it — each fires along its own mounted axis (WeaponManager).
// ─────────────────────────────────────────────────────────────────────────────

export const FRONTS = ['+z', '+x', '-z', '-x']
export const FRONT_LABEL = { '+z': '+Z', '+x': '+X', '-z': '−Z', '-x': '−X' }
export const DEFAULT_FRONT = '+z'

const AXIS = {
  '+z': new THREE.Vector3(0, 0, 1), '+x': new THREE.Vector3(1, 0, 0),
  '-z': new THREE.Vector3(0, 0, -1), '-x': new THREE.Vector3(-1, 0, 0),
}
const UP = new THREE.Vector3(0, 1, 0)

export function normalizeFront(v) { return FRONTS.includes(v) ? v : DEFAULT_FRONT }

/** Front implied by the robot's mounted weapons, or null (none / no clear direction). */
export function inferFrontFromWeapons(rootId) {
  const root = objectManager.getMesh(rootId)
  if (!root) return null
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  root.updateWorldMatrix(true, false)
  const inv = root.getWorldQuaternion(new THREE.Quaternion()).invert()
  const sum = new THREE.Vector3()
  let n = 0
  for (const id of assemblyMembers(rootId)) {
    const f = weaponForType(byId.get(id)?.type)?.mount?.forward
    const m = f ? objectManager.getMesh(id) : null
    if (!m) continue
    const v = new THREE.Vector3(...({ '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] })[f] || [0, 0, 1])
    m.updateWorldMatrix(true, false)
    v.applyQuaternion(m.getWorldQuaternion(new THREE.Quaternion())).applyQuaternion(inv)   // barrel in the root frame
    v.y = 0
    if (v.lengthSq() < 1e-4) continue
    sum.add(v.normalize()); n++
  }
  if (!n || sum.length() < 0.5 * n) return null              // barrels disagree → no clear nose
  return Math.abs(sum.x) > Math.abs(sum.z) ? (sum.x > 0 ? '+x' : '-x') : (sum.z > 0 ? '+z' : '-z')
}

/**
 * Pure: the front (in the root part's frame) from the wheels. `axles` = world
 * shaft directions of the drive motors, `motors`/`eyes` = their world XZ
 * positions and the distance sensors', `q` = the root's world rotation.
 * Without an eye the axis is still right; the end nearer the default is kept.
 */
export function frontFromWheels(axles, motors, eyes, q) {
  if (!axles.length) return null
  const center = { x: motors.reduce((s, m) => s + m.x, 0) / motors.length, z: motors.reduce((s, m) => s + m.z, 0) / motors.length }
  const f = inferForward(axles.map(a => ({ type: 'revolute', axis: a })), center, eyes, null)
  if (!f) return null
  const seen = eyes.some(e => Math.abs((e.x - center.x) * f.x + (e.z - center.z) * f.z) > 0.2)
  const way = (k) => levelAxis(k, q).applyQuaternion(q)
  let best = null, score = -2
  for (const k of FRONTS) {
    const w = way(k), d = (w.x * f.x + w.z * f.z) / (Math.hypot(w.x, w.z) || 1)
    const v = seen ? d : Math.abs(d)          // no eye: either end of the axis will do
    if (v > score + 1e-6) { score = v; best = k }
  }
  return score > 0.7 ? best : null
}

/** Front implied by the robot's drive wheels (and distance sensors), or null. */
export function inferFrontFromWheels(rootId) {
  const root = objectManager.getMesh(rootId)
  if (!root) return null
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const axles = [], motors = [], eyes = []
  const q = new THREE.Quaternion(), p = new THREE.Vector3()
  for (const id of assemblyMembers(rootId)) {
    const t = byId.get(id)?.type
    const m = objectManager.getMesh(id)
    if (!m) continue
    m.updateWorldMatrix(true, false)
    if (t === 'ultrasonic' || t === 'ir_sensor') { m.getWorldPosition(p); eyes.push({ x: p.x, z: p.z }); continue }
    if (!MOTOR_TYPES.has(t) || t === 'servo') continue   // a positional servo turns an arm, not a wheel
    const n = m.userData?.rotorAxis ?? 'y'
    const a = new THREE.Vector3(n === 'x' ? 1 : 0, n === 'y' ? 1 : 0, n === 'z' ? 1 : 0).applyQuaternion(m.getWorldQuaternion(q))
    if (Math.hypot(a.x, a.z) < 0.7) continue          // a vertical shaft can't drive a wheel along the ground
    axles.push({ x: a.x, y: a.y, z: a.z })
    m.getWorldPosition(p); motors.push({ x: p.x, z: p.z })
  }
  root.updateWorldMatrix(true, false)
  return frontFromWheels(axles, motors, eyes, root.getWorldQuaternion(new THREE.Quaternion()))
}

/** The robot's front: explicit `front` on the root, else inferred from its weapons, then its wheels, else +Z. */
export function resolveFront(rootId) {
  const obj = useSceneStore.getState().objects.find(o => o.id === rootId)
  if (FRONTS.includes(obj?.front)) return { front: obj.front, auto: false }
  const inferred = inferFrontFromWeapons(rootId) ?? inferFrontFromWheels(rootId)
  return { front: inferred ?? DEFAULT_FRONT, auto: true }
}
export function frontOf(rootObj) { return normalizeFront(rootObj?.front) }
/**
 * The same, for a root part that may be lying on its side: an axis that now
 * points at the sky cannot be the nose, so the part's own Y stands in for it and
 * all four choices stay different. `q` is the part's world rotation.
 */
export function levelAxis(front, q) {
  const f = normalizeFront(front), a = frontAxisLocal(f)
  if (Math.abs(a.clone().applyQuaternion(q).y) < 0.8) return a
  return new THREE.Vector3(0, f[0] === '-' ? -1 : 1, 0)
}
/** Turn the robot's front a quarter turn. */
export function turnFront(rootId) {
  const i = FRONTS.indexOf(resolveFront(rootId).front)
  useSceneStore.getState().updateObject(rootId, { front: FRONTS[(i + 1) % 4] })
}
export function frontAxisLocal(front) { return AXIS[normalizeFront(front)].clone() }

/**
 * The robot's full frame: its root part's live world orientation re-based so
 * that local +Z is the declared front (roll / pitch kept). This is the frame a
 * weapon is aligned to when it's mounted — "forward" on a tipped robot follows
 * the robot, not the ground.
 */
export function robotFrame(rootId) {
  const mesh = objectManager.getMesh(rootId)
  if (!mesh) return null
  const a = frontAxisLocal(resolveFront(rootId).front)
  mesh.updateWorldMatrix(true, false)
  const rebase = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(a.x, a.z))   // local +Z → local front
  return mesh.getWorldQuaternion(new THREE.Quaternion()).multiply(rebase)
}

/**
 * The robot's heading in the world, from its root part's live pose:
 *   axis — unit world vector of the declared front, flattened to the ground
 *   yaw  — atan2(axis.x, axis.z)
 *   q    — the yaw-only rotation that takes local +Z onto `axis`
 * Returns null when the root has no mesh.
 */
export function robotHeading(rootId) {
  const mesh = objectManager.getMesh(rootId)
  if (!mesh) return null
  const front = resolveFront(rootId).front
  mesh.updateWorldMatrix(true, false)
  const wq = mesh.getWorldQuaternion(new THREE.Quaternion())
  const axis = levelAxis(front, wq).applyQuaternion(wq)
  axis.y = 0
  if (axis.lengthSq() < 1e-6) {
    // Root tipped so its front points straight up/down: fall back to its local
    // "up" projected, else world +Z — never a NaN heading.
    axis.copy(UP).applyQuaternion(mesh.getWorldQuaternion(new THREE.Quaternion())); axis.y = 0
    if (axis.lengthSq() < 1e-6) axis.set(0, 0, 1)
  }
  axis.normalize()
  const yaw = Math.atan2(axis.x, axis.z)
  return { front, axis, yaw, q: new THREE.Quaternion().setFromAxisAngle(UP, yaw) }
}

/**
 * The same heading for a robot that exists only as a sent payload (a friend's
 * robot in the room): its parts' poses are world poses on the sender's screen,
 * and the root carries the front the sender uses. A robot sent by an older tab
 * may have no `front`; then it is worked out the way resolveFront does — from
 * the weapons' barrels in the root's frame, else +Z.
 */
export function headingOfParts(robot) {
  const parts = robot?.parts || []
  const root = parts.find(p => p.id === robot.rootId) || parts[0]
  if (!root) return null
  const qOf = (p) => new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rotation?.x || 0, p.rotation?.y || 0, p.rotation?.z || 0))
  const wq = qOf(root)
  let front = FRONTS.includes(root.front) ? root.front : null
  if (!front) {
    const inv = wq.clone().invert(), sum = new THREE.Vector3()
    let n = 0
    for (const p of parts) {
      const f = weaponForType(p.type)?.mount?.forward
      if (!f) continue
      const v = new THREE.Vector3(...({ '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] })[f] || [0, 0, 1])
      v.applyQuaternion(qOf(p)).applyQuaternion(inv); v.y = 0
      if (v.lengthSq() < 1e-4) continue
      sum.add(v.normalize()); n++
    }
    front = n && sum.length() >= 0.5 * n ? (Math.abs(sum.x) > Math.abs(sum.z) ? (sum.x > 0 ? '+x' : '-x') : (sum.z > 0 ? '+z' : '-z')) : DEFAULT_FRONT
  }
  const axis = levelAxis(front, wq).applyQuaternion(wq)
  axis.y = 0
  if (axis.lengthSq() < 1e-6) axis.set(0, 0, 1)
  axis.normalize()
  const yaw = Math.atan2(axis.x, axis.z)
  return { front, axis, yaw, q: new THREE.Quaternion().setFromAxisAngle(UP, yaw) }
}
