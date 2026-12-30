// Client-side: turn a robot in the editor into the wire payload.
//
// Separate from robotPayload.js because that file is bundled into the SERVER,
// which must never pull in the editor's stores. The field allowlists come from
// there, so this can only ever build what the server accepts.

import * as THREE from 'three'
import { objectManager } from '../managers/ObjectManager.js'
import { ROBOT_SCHEMA_VERSION } from './protocol.js'
import { PART_FIELDS, PHYSICS_FIELDS } from './robotPayload.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { resolveFront } from '../combat/robotFront.js'

const MAX_TRIS = 8000, MAX_TOTAL = 20000

/** The triangles of a part the other side has no copy of, in its own space. */
function trianglesOf(o) {
  const a = o.type === 'csg' && o.geometryJSON?.data
  if (a?.attributes?.position) {
    const p = a.attributes.position.array, ix = a.index?.array
    return ix ? Float32Array.from(Array.from(ix).flatMap(i => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]])) : Float32Array.from(p)
  }
  const m = objectManager.getMesh(o.id)
  if (!m) return null
  m.updateWorldMatrix(true, true)
  const inv = m.matrixWorld.clone().invert(), out = [], v = new THREE.Vector3(), t = new THREE.Matrix4()
  m.traverseVisible((c) => {
    if (!c.isMesh || !c.geometry?.attributes?.position || c.userData.isPinSphere || c.userData.isPinLabel) return
    const g = c.geometry, pos = g.attributes.position, n = g.index ? g.index.count : pos.count
    if (n / 3 > MAX_TRIS) { out.length = MAX_TRIS * 9 + 9; return }
    t.multiplyMatrices(inv, c.matrixWorld)
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pos, g.index ? g.index.getX(i) : i).applyMatrix4(t); out.push(v.x, v.y, v.z) }
  })
  return out.length ? Float32Array.from(out) : null
}

/** Points as 16-bit steps between the shape's own corners. */
function pack(a) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < a.length; i++) { const k = i % 3; if (a[i] < lo[k]) lo[k] = a[i]; if (a[i] > hi[k]) hi[k] = a[i] }
  const s = lo.map((l, k) => Math.max(1e-6, hi[k] - l) / 65535)
  let bin = ''
  for (let i = 0; i < a.length; i++) { const q = Math.round((a[i] - lo[i % 3]) / s[i % 3]); bin += String.fromCharCode(q & 255, q >> 8) }
  return { v: btoa(bin), s: { x: s[0], y: s[1], z: s[2] }, o: { x: lo[0], y: lo[1], z: lo[2] } }
}

const r4 = (n) => Math.round(n * 1e4) / 1e4
/** A part's live world pose (+ its rotor mount when it rides one), or {} when not built. */
function livePose(id, motorId) {
  const m = objectManager.getMesh(id)
  if (!m) return {}
  const local = motorId ? objectManager.getAttachedLocalTransform(id) : null
  m.updateWorldMatrix(true, false)
  const pos = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3()
  m.matrixWorld.decompose(pos, q, sc)
  const e = new THREE.Euler().setFromQuaternion(q)
  return {
    position: { x: r4(pos.x), y: r4(pos.y), z: r4(pos.z) },
    rotation: { x: r4(e.x), y: r4(e.y), z: r4(e.z) },
    ...(local ? { attach: { motorId, ...local } } : {}),
  }
}

/**
 * @param rootId the assembly root of the robot to send
 * @returns the payload, or null when there is nothing to send
 */
export function serializeRobot(rootId, { name = null } = {}) {
  if (!rootId) return null
  const objects = useSceneStore.getState().objects
  const byId = new Map(objects.map(o => [o.id, o]))
  if (!byId.has(rootId)) return null

  const members = assemblyMembers(rootId)
  const memberSet = new Set(members)

  const parts = []
  let total = 0
  const riders = useElectronicsStore.getState().attachments || {}
  for (const id of members) {
    const o = byId.get(id)
    if (!o) continue
    const p = {}
    for (const f of PART_FIELDS) if (o[f] !== undefined) p[f] = o[f]
    // Send where every part REALLY is. The stored pose goes stale: a bonded
    // part (a plate, a wheel bolted to the chassis) is moved by the editor's
    // bond pass every frame without its stored pose changing, and a part riding
    // a motor or servo is placed by three.js parenting. A rider also carries its
    // exact mount inside the rotor — what a saved project keeps
    // (helpers.buildProjectSnapshot).
    Object.assign(p, livePose(id, riders[id]))
    // The front this robot really drives with (set by hand, or worked out from
    // its weapons), so the other screen shows it facing the right way.
    if (id === rootId) p.front = resolveFront(rootId).front
    if (o.physics) {
      const ph = {}
      for (const f of PHYSICS_FIELDS) if (o.physics[f] !== undefined) ph[f] = o.physics[f]
      if (o.physics.motor !== undefined) ph.motor = o.physics.motor      // sets the battle speed; the server accepts only a known one
      if (Object.keys(ph).length) p.physics = ph
    }
    // Something cut, joined or imported: send its shape. (Weapon parts are
    // rebuilt from their own file; built-in models are already there.)
    if ((o.type === 'csg' && !o.weaponId && !o.weaponAssembly) || (o.type === 'model' && !o.modelKey)) {
      const t = trianglesOf(o), n = t ? t.length / 9 : 0
      total += n
      if (n > MAX_TRIS || total > MAX_TOTAL) throw new Error(`“${o.name}” is too detailed to send (${Math.round(n / 1000)}k triangles). Use a simpler version of it.`)
      if (t) p.geo = pack(t)
    }
    parts.push(p)
  }
  if (!parts.length) return null

  // Only bonds and attachments INSIDE this robot. A bond to something else in
  // the scene would describe a robot the sender did not mean to send.
  // `relativeMatrix` MUST travel: it is how the opponent's parts are bonded
  // back into one robot when their machine rebuilds it. Without it every part
  // arrives as a separate loose object and their robot visibly falls apart.
  const bonds = Object.values(useRigidStore.getState().bonds || {})
    .filter(b => memberSet.has(b.parentId) && memberSet.has(b.childId))
    .map(b => ({
      parentId: b.parentId,
      childId: b.childId,
      relativeMatrix: Array.isArray(b.relativeMatrix) ? b.relativeMatrix.map(Number) : null,
      contactLocalNormal: b.contactLocalNormal ?? null,
      contactLocalCenter: b.contactLocalCenter ?? null,
      attach: b.attach ?? undefined,
    }))

  const allAttach = useElectronicsStore.getState().attachments || {}
  const attachments = {}
  for (const [childId, motorId] of Object.entries(allAttach)) {
    if (memberSet.has(childId) && memberSet.has(motorId)) attachments[childId] = motorId
  }

  return {
    schema: ROBOT_SCHEMA_VERSION,
    rootId,
    name: name || byId.get(rootId)?.name || 'Robot',
    parts, bonds, attachments,
  }
}
