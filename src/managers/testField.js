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
  if (group?.parent === scene && group.userData.kind === kind) return true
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

/** Slide the robot so it sits on the field's START mark (heading unchanged). */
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
  const dx = field.start.x - c.x, dz = field.start.z - c.z
  for (const o of robot) {
    if (attached[o.id]) continue   // rides its motor / servo
    st.updateObject(o.id, { position: { ...o.position, x: o.position.x + dx, z: o.position.z + dz } })
  }
  recordSnapshot('Robot to start')
  return true
}
