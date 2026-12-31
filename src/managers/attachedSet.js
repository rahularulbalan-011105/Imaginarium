// Copying parts together with everything attached to them: parts stuck to each
// other, wheels on motor shafts, joints, holes waiting to be cut, and the wires
// that run between those parts. A wire to a part outside the set isn't copied.
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useJointStore } from '../stores/jointStore.js'
import { useGearStore } from '../stores/gearStore.js'
import { objectManager } from './ObjectManager.js'
import { guestBlocked } from '../utils/access.js'

const copy = (v) => JSON.parse(JSON.stringify(v))
const now = () => new Date().toISOString()
const compOf = (pinId) => pinId.split(':')[0]

/** `ids` plus everything attached to them, however many steps away. */
export function attachedIds(ids) {
  const objects = useSceneStore.getState().objects
  const next = new Map()
  const link = (a, b) => { if (!next.has(a)) next.set(a, []); next.get(a).push(b) }
  const both = (a, b) => { link(a, b); link(b, a) }
  for (const b of useRigidStore.getState().getBonds()) both(b.parentId, b.childId)
  for (const j of Object.values(useJointStore.getState().joints)) both(j.parentId, j.childId)
  for (const [part, motor] of Object.entries(useElectronicsStore.getState().attachments)) both(part, motor)
  for (const o of objects) if (o.isHole && o.holeFor) link(o.holeFor, o.id)   // a hole alone doesn't bring its shape
  const out = new Set(ids), queue = [...ids]
  while (queue.length) for (const id of next.get(queue.shift()) ?? []) if (!out.has(id)) { out.add(id); queue.push(id) }
  const real = new Set(objects.map((o) => o.id))
  return [...out].filter((id) => real.has(id))
}

/** A self-contained record of the parts and their links (it outlives the originals). */
export function takeSet(ids) {
  const has = new Set(attachedIds(ids))
  const el = useElectronicsStore.getState(), s = useSceneStore.getState()
  const attachments = Object.fromEntries(Object.entries(el.attachments).filter(([a, m]) => has.has(a) && has.has(m)))
  const objects = s.objects.filter((o) => has.has(o.id)).map((o) => {
    const c = copy(o)
    const at = attachments[o.id] && objectManager.getAttachedLocalTransform(o.id)
    if (at) {
      // On a shaft the motor holds the part, so the stored position can be old.
      const p = objectManager.getWorldPos(o.id)
      if (p) c.position = { x: p.x, y: p.y, z: p.z }
      c.attach = copy({ motorId: attachments[o.id], ...at })
    }
    return c
  })
  return {
    objects, attachments, picked: ids.filter((id) => has.has(id)),
    bonds: copy(useRigidStore.getState().getBonds().filter((b) => has.has(b.parentId) && has.has(b.childId))),
    joints: copy(Object.values(useJointStore.getState().joints).filter((j) => has.has(j.parentId) && has.has(j.childId))),
    wires: copy(Object.entries(el.connections).filter(([, c]) => has.has(compOf(c.fromPinId)) && has.has(compOf(c.toPinId)))),
    gears: useGearStore.getState().meshPairs.filter((g) => has.has(g.gearAId) && has.has(g.gearBId)),
    alone: s.standaloneIds.filter((id) => has.has(id)),
  }
}

/** How far to put a copy so it lands beside the original, not inside it. */
export function besideOffset(set) {
  if (set.objects.length < 2) return { x: 2, y: 0, z: 2 }
  const box = new THREE.Box3()
  for (const o of set.objects) {
    const m = objectManager.getMesh(o.id)
    if (m) { m.updateMatrixWorld(true); box.union(objectManager.worldBoxExcludingAttached(m)) }
  }
  const size = box.isEmpty() ? null : box.getSize(new THREE.Vector3())
  return { x: size ? Math.ceil(size.x + 1) : 2, y: 0, z: size ? 0 : 2 }
}

/**
 * Add a copy of the set to the scene, linked together like the original.
 * Returns { ids: Map(old → new), picked: [new ids] }, or null when not allowed.
 */
export function placeSet(set, offset) {
  if (!set.objects.length || guestBlocked('build')) return null
  const ids = new Map(set.objects.map((o) => [o.id, crypto.randomUUID()]))
  const to = (id) => ids.get(id) ?? id
  const pin = (p) => to(compOf(p)) + p.slice(compOf(p).length)
  const objects = set.objects.map((o) => ({
    ...copy(o),
    id: to(o.id),
    name: o.name.replace(/_copy.*$/, '') + '_copy',
    locked: false,
    position: { x: o.position.x + offset.x, y: o.position.y + offset.y, z: o.position.z + offset.z },
    ...(o.holeFor ? { holeFor: to(o.holeFor) } : {}),
    ...(o.attach ? { attach: { ...copy(o.attach), motorId: to(o.attach.motorId) } } : {}),
    metadata: { createdAt: now(), updatedAt: now() },
  }))
  useSceneStore.setState((s) => ({
    objects: [...s.objects, ...objects],
    standaloneIds: [...s.standaloneIds, ...set.alone.map(to)],
  }))
  const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]))
  const joined = (list) => byId(list.map((b) => ({ ...copy(b), id: crypto.randomUUID(), parentId: to(b.parentId), childId: to(b.childId) })))
  if (set.bonds.length) useRigidStore.setState((s) => ({ bonds: { ...s.bonds, ...joined(set.bonds) } }))
  if (set.joints.length) useJointStore.setState((s) => ({ joints: { ...s.joints, ...joined(set.joints) } }))
  if (set.gears.length) useGearStore.setState((s) => ({
    meshPairs: [...s.meshPairs, ...set.gears.map((g) => ({ ...g, id: crypto.randomUUID(), gearAId: to(g.gearAId), gearBId: to(g.gearBId) }))],
  }))
  const wires = Object.fromEntries(set.wires.map(([, { points, ...c }]) => {   // `points`: its drawn route on the wiring page
    const w = { ...c, fromPinId: pin(c.fromPinId), toPinId: pin(c.toPinId) }
    return [`${w.fromPinId}→${w.toPinId}`, w]
  }))
  useElectronicsStore.setState((s) => ({
    attachments: { ...s.attachments, ...Object.fromEntries(Object.entries(set.attachments).map(([a, m]) => [to(a), to(m)])) },
    connections: { ...s.connections, ...wires },
  }))
  return { ids, picked: set.picked.map(to) }
}
