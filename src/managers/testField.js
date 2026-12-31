// The test field under the scene: which one is picked, its mat and walls, and what
// the sensors find on it. It is scenery, not a part: it can't be selected or saved
// into a project, and the choice is remembered on this computer.
import * as THREE from 'three'
import { create } from 'zustand'
import { sceneManager } from './SceneManager.js'
import { objectManager } from './ObjectManager.js'
import { recordSnapshot } from './history/editorDispatch.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { createFieldGroup } from '../utils/fieldMesh.js'
import { baseFront } from '../utils/mountPoints.js'
import { FIELDS, INKS, MAT_TOP, BLACK_BELOW, SENSE_MAX_HEIGHT, inkAt, colorSeen, ldrSeen } from '../utils/fields.js'

const KEY = 'constructa.testField'
const saved = () => { try { const k = localStorage.getItem(KEY); return FIELDS[k] ? k : null } catch { return null } }

export const useFieldStore = create(() => ({ kind: saved() }))

let group = null

/** Put the picked field's mat and walls into the 3D view (or take them away). */
export function showField() {
  const scene = sceneManager.scene
  if (!scene) return false
  const kind = useFieldStore.getState().kind
  if (group?.parent === scene && group.userData.kind === kind) { sceneManager.setFieldActive(!!kind); return true }
  if (group) {
    group.parent?.remove(group)
    group.traverse((n) => { n.geometry?.dispose?.(); n.material?.map?.dispose?.(); n.material?.dispose?.() })
    group = null
  }
  if (kind) {
    group = createFieldGroup({ fieldKind: kind })
    group.userData.kind = kind
    group.userData.isArena = true
    scene.add(group)
  }
  sceneManager.setFieldActive(!!kind)   // a field is its own floor: hide the grid under it
  sceneManager.requestRender?.(400)
  return true
}

export function pickField(kind) {
  useFieldStore.setState({ kind: FIELDS[kind] ? kind : null })
  try { kind ? localStorage.setItem(KEY, kind) : localStorage.removeItem(KEY) } catch { /* private mode */ }
  showField()
  if (group) sceneManager.fitAll([group])   // step back so the whole field is in view
}

/** Wall meshes of the field: sensors see them and the robot stops on them. */
export const fieldWalls = () => group?.userData.fieldWalls ?? []

/** World boxes of the walls, as { id, center, half } for the physics engines. */
export function fieldWallBoxes() {
  return fieldWalls().map((m, i) => {
    m.updateMatrixWorld(true)
    const b = new THREE.Box3().setFromObject(m)
    return { id: 'obs_field_' + i, center: b.getCenter(new THREE.Vector3()), half: b.getSize(new THREE.Vector3()).multiplyScalar(0.5) }
  })
}

/** What's printed under a part: { ink, reflectance, height } or null off the mat. */
function floorUnder(partId) {
  const field = FIELDS[useFieldStore.getState().kind]
  const m = objectManager.getMesh(partId)
  if (!field || !m) return null
  m.updateMatrixWorld(true)
  const p = m.getWorldPosition(new THREE.Vector3())
  const ink = inkAt(field, p.x, p.z)
  return ink == null ? null : { ink, reflectance: INKS[ink].r, height: p.y - MAT_TOP }
}

/** An IR sensor looking down at the mat is a line sensor: 1 over black, 0 over white. */
export function irLineReading(partId) {
  const m = objectManager.getMesh(partId)
  if (!m) return null
  const floor = floorUnder(partId)
  if (!floor) return null
  const face = new THREE.Vector3(0, 0, 1).applyQuaternion(m.getWorldQuaternion(new THREE.Quaternion()))
  if (face.y > -0.7) return null
  return floor.height > SENSE_MAX_HEIGHT || floor.reflectance < BLACK_BELOW ? 1 : 0
}

/** Light and colour sensors over the mat read what is printed under them. */
export function senseFloorSensors() {
  if (!useFieldStore.getState().kind) return
  const st = useElectronicsStore.getState()
  if (!st.autoSense || !(st.simulation?.running || useUiStore.getState().simActive)) return
  for (const o of useSceneStore.getState().objects) {
    if (o.type !== 'ldr_sensor' && o.type !== 'color_sensor') continue
    const floor = floorUnder(o.id)
    if (!floor) continue
    if (o.type === 'ldr_sensor') {
      const v = ldrSeen(floor)
      if (st.sensorValues[o.id] !== v) st.setSensorValue(o.id, v)
    } else {
      const key = `${o.id}:rgb`, c = colorSeen(floor), old = st.sensorValues[key]
      if (!old || old.r !== c.r || old.g !== c.g || old.b !== c.b) st.setSensorValue(key, c)
    }
  }
}

const MOTOR_TYPES = new Set(['motor', 'motor_bo', 'motor_dc', 'motor_enc'])
const EYE_TYPES = new Set(['ir_sensor', 'ultrasonic'])

/**
 * Which way the robot faces, on the floor: across its two wheel motors, toward
 * the side its sensors (IR / ultrasonic) are on. Null when that can't be told.
 */
function robotForward(robot) {
  const front = baseFront(robot, (id) => objectManager.getMesh(id))   // a base says which way it faces
  if (front) return new THREE.Vector3(front.x, 0, front.z)
  const at = (o) => { const m = objectManager.getMesh(o.id); if (!m) return null; m.updateMatrixWorld(true); return m.getWorldPosition(new THREE.Vector3()) }
  const motors = robot.filter((o) => MOTOR_TYPES.has(o.type)).map(at).filter(Boolean)
  const eyes = robot.filter((o) => EYE_TYPES.has(o.type)).map(at).filter(Boolean)
  if (motors.length < 2 || !eyes.length) return null
  let a = motors[0], b = motors[1], best = -1     // the two motors furthest apart = the axle
  for (const p of motors) for (const q of motors) { const d = p.distanceToSquared(q); if (d > best) { best = d; a = p; b = q } }
  const axle = new THREE.Vector3(b.x - a.x, 0, b.z - a.z)
  if (axle.lengthSq() < 1e-6) return null
  const f = new THREE.Vector3(-axle.z, 0, axle.x).normalize()
  const mid = a.clone().add(b).multiplyScalar(0.5)
  const eye = eyes.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / eyes.length)
  if (f.dot(eye.sub(mid)) < 0) f.negate()
  return f
}

/** The way a line track runs at its START mark (along the drawn line). */
function trackDirection(field) {
  const line = field.paints?.find((p) => p.kind === 'line')
  if (!line) return null
  let best = null, bestD = Infinity
  for (let i = 0; i + 1 < line.pts.length; i++) {
    const [x0, z0] = line.pts[i], [x1, z1] = line.pts[i + 1]
    const mx = (x0 + x1) / 2 - field.start.x, mz = (z0 + z1) / 2 - field.start.z
    const d = mx * mx + mz * mz
    if (d < bestD && (x1 - x0 || z1 - z0)) { bestD = d; best = new THREE.Vector3(x1 - x0, 0, z1 - z0).normalize() }
  }
  return best
}

/** Put the robot on the field's START mark; on a line track, also turn it to run along the line. */
export function robotToStart() {
  const field = FIELDS[useFieldStore.getState().kind]
  const st = useSceneStore.getState()
  const attached = useElectronicsStore.getState().attachments
  const robot = st.objects.filter((o) => !o.loose && !st.standaloneIds.includes(o.id))
  if (!field || !robot.length) return false
  const box = new THREE.Box3()
  for (const o of robot) { const m = objectManager.getMesh(o.id); if (m) { m.updateMatrixWorld(true); box.expandByObject(m) } }
  if (box.isEmpty()) return false
  const c = box.getCenter(new THREE.Vector3())
  // Turn about the vertical through the robot's middle (attached parts ride along).
  const fwd = robotForward(robot), dir = trackDirection(field)
  const yaw = fwd && dir ? Math.atan2(fwd.z, fwd.x) - Math.atan2(dir.z, dir.x) : 0
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  const e = new THREE.Euler(), p = new THREE.Vector3()
  for (const o of robot) {
    if (attached[o.id]) continue   // rides its motor / servo
    p.set(o.position.x - c.x, o.position.y, o.position.z - c.z).applyQuaternion(q)
    const patch = { position: { x: field.start.x + p.x, y: o.position.y, z: field.start.z + p.z } }
    if (Math.abs(yaw) > 1e-4) {
      e.setFromQuaternion(q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z))))
      patch.rotation = { x: e.x, y: e.y, z: e.z }
    }
    st.updateObject(o.id, patch)
  }
  recordSnapshot('Robot to start')
  useFieldStore.setState({ startedAt: Date.now() })
  return true
}
