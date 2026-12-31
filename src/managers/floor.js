// The workplane grid is the floor: no part may be moved, turned or resized so
// that any of it ends up below it (y = 0).
//
// Every edit path (move gizmo, slide on the grid, resize handles, arrow keys,
// typed position / turn / size, ruler, text size) calls keepAboveFloor() after
// it has placed the part. When the part dips below the grid, the part and
// everything welded to it (rigid bonds, either way) are raised by the same
// amount, so the bonds stay valid. Parts carried on a motor shaft ride with
// their motor and are measured with it, never moved on their own.
//
// Exceptions, on purpose:
//   • holes: a hole is empty space and is meant to sink into solids;
//   • the running simulation: physics owns every pose then.
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { objectManager } from './ObjectManager.js'
import { isNonPhysical } from './physics/robotics/sceneGraph.js'

export const FLOOR_Y = 0
const EPS = 1e-4
// Meshes up to this many vertices are measured exactly (a turned sphere's
// bounding box reaches lower than the sphere); bigger ones use their box.
const EXACT_LIMIT = 30000

const byId = (id) => useSceneStore.getState().objects.find((o) => o.id === id)
const onShaft = (id) => !!useElectronicsStore.getState().attachments[id]

/** `id` and every part welded to it through rigid bonds (either direction). */
export function bondGroup(id) {
  const bonds = useRigidStore.getState().getBonds()
  const out = new Set([id]), queue = [id]
  while (queue.length) {
    const cur = queue.shift()
    for (const b of bonds) {
      const next = b.parentId === cur ? b.childId : b.childId === cur ? b.parentId : null
      if (next && !out.has(next)) { out.add(next); queue.push(next) }
    }
  }
  return [...out]
}

function lowestOfMesh(n) {
  const g = n.geometry
  const pos = g.attributes?.position
  const e = n.matrixWorld.elements
  if (pos && pos.count <= EXACT_LIMIT && !n.isInstancedMesh) {
    let low = Infinity
    for (let i = 0; i < pos.count; i++) {
      const y = e[1] * pos.getX(i) + e[5] * pos.getY(i) + e[9] * pos.getZ(i) + e[13]
      if (y < low) low = y
    }
    return low
  }
  if (!g.boundingBox) g.computeBoundingBox()
  const bb = g.boundingBox
  if (!bb || bb.isEmpty()) return Infinity
  let low = Infinity
  for (let i = 0; i < 8; i++) {
    const x = i & 1 ? bb.max.x : bb.min.x, y = i & 2 ? bb.max.y : bb.min.y, z = i & 4 ? bb.max.z : bb.min.z
    low = Math.min(low, e[1] * x + e[5] * y + e[9] * z + e[13])
  }
  return low
}

/** Lowest world y of what you can see of these parts (overlays, pins and holes skipped). */
export function lowestPoint(ids) {
  let low = Infinity
  for (const id of ids) {
    const root = objectManager.getMesh(id)
    if (!root || root.visible === false) continue
    root.updateMatrixWorld(true)
    const visit = (n) => {
      if (n.visible === false || isNonPhysical(n)) return
      // A hole riding along (e.g. inside a group) is empty space.
      if (n !== root && n.userData?.id && byId(n.userData.id)?.isHole) return
      if ((n.isMesh || n.isPoints) && n.geometry && !n.isLine) low = Math.min(low, lowestOfMesh(n))
      for (const c of n.children) visit(c)
    }
    visit(root)
  }
  return low
}

/** How far these parts must rise to clear the floor (0 when they already do). */
export function floorLift(ids, floor = FLOOR_Y) {
  const low = lowestPoint(ids)
  return Number.isFinite(low) && low < floor - EPS ? floor - low : 0
}

/**
 * Raise `id` (and its welded assembly) so nothing of it is below the grid.
 * Reads the poses from the store, so call it after the store holds the new
 * pose. Returns the lift applied (0 = it was already clear). `floor`: a lower
 * limit, for parts that were already under the grid before the edit.
 */
export function keepAboveFloor(id, floor = FLOOR_Y) {
  if (!id || useUiStore.getState().simActive) return 0
  const self = byId(id)
  if (!self || self.isHole || onShaft(id)) return 0
  const members = bondGroup(id).map(byId).filter((o) => o && !o.isHole && !onShaft(o.id))
  // Bring the meshes up to the store first: some callers write the store only.
  for (const o of members) {
    const m = objectManager.getMesh(o.id)
    if (!m) continue
    m.position.set(o.position.x, o.position.y, o.position.z)
    m.rotation.set(o.rotation.x, o.rotation.y, o.rotation.z)
    m.scale.set(o.scale.x, o.scale.y, o.scale.z)
    m.updateMatrixWorld(true)
  }
  const dy = floorLift(members.map((o) => o.id), floor)
  if (!dy) return 0
  const s = useSceneStore.getState()
  for (const o of members) {
    const pos = { ...o.position, y: o.position.y + dy }
    s.updateObject(o.id, { position: pos })
    const m = objectManager.getMesh(o.id)
    if (m) { m.position.y = pos.y; m.updateMatrixWorld(true) }
  }
  return dy
}

/**
 * Change a shape's own parameters (text words/size/thickness, polygon sides …)
 * and keep its bottom where it was. Shapes are built centred on their origin,
 * so growing one would otherwise push half the growth under the grid (and a
 * shrink would leave it floating). A part welded to others keeps its origin
 * instead (moving it alone would tear the weld); the floor still applies.
 */
export function reshapeKeepingBase(id, patch) {
  const s = useSceneStore.getState()
  const before = byId(id)
  if (!before) return
  const alone = bondGroup(id).length === 1 && !onShaft(id) && !before.isHole
  const low0 = alone ? lowestPoint([id]) : Infinity
  s.updateObject(id, patch)
  const now = byId(id)
  // Rebuild the mesh now (the Viewport would only do it on its next render) so it can be measured.
  objectManager.updateMesh(id, now)
  if (Number.isFinite(low0)) {
    const low1 = lowestPoint([id])
    const dy = low0 - low1
    if (Number.isFinite(low1) && Math.abs(dy) > EPS) {
      const pos = { ...now.position, y: now.position.y + dy }
      s.updateObject(id, { position: pos })
      const m = objectManager.getMesh(id)
      if (m) { m.position.y = pos.y; m.updateMatrixWorld(true) }
    }
  }
  keepAboveFloor(id)
}
