// "Connect Surfaces" — the one implementation behind the Attach prompt and the
// side panel: move the second part so its spot meets the first part's spot, keep
// the two from overlapping, and bond them. Does NOT record history — callers do.
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { carriedBy, showAttachToast } from './attach.js'
import { bondGroup } from './floor.js'
import { isPinned, rerootAssembly } from './bondCarry.js'
import { worldTriangles, overlapDepth } from '../utils/attachGeometry.js'

const nameOf = (id) => useSceneStore.getState().objects.find((o) => o.id === id)?.name ?? 'part'

/** Is `id` bonded (directly or further up) under `ancestorId`? */
function hangsUnder(id, ancestorId) {
  const bonds = useRigidStore.getState().getBonds()
  const seen = new Set()
  for (let cur = id; !seen.has(cur);) {
    seen.add(cur)
    const b = bonds.find((x) => x.childId === cur)
    if (!b) return false
    if (b.parentId === ancestorId) return true
    cur = b.parentId
  }
  return false
}

// Everything bonded under the moved part follows it.
function carryChildren(rootId) {
  const bonds = useRigidStore.getState().getBonds()
  const queue = [rootId], seen = new Set(queue)
  while (queue.length) {
    const id = queue.shift()
    for (const b of bonds) {
      if (b.parentId !== id || seen.has(b.childId)) continue
      const r = objectManager.propagateBond(id, b.relativeMatrix, true, b.childId)
      if (r) useSceneStore.getState().updateObject(b.childId, r)
      seen.add(b.childId); queue.push(b.childId)
    }
  }
}

const trianglesOf = (ids) => ids.flatMap((id) => {
  const m = objectManager.getMesh(id)
  return m ? worldTriangles(m) : []
})

/** Connect two surface patches. Returns true when the parts were attached. */
export function connectPatches(first, second) {
  if (!first || !second || first.objectId === second.objectId) return false
  let [pA, pB] = [first, second]
  const bonds = useRigidStore.getState().getBonds()
  const isParent = (id) => bonds.some((b) => b.parentId === id)
  // The part that already hosts others stays put; the new piece moves.
  if (isParent(pB.objectId) && !isParent(pA.objectId)) [pA, pB] = [pB, pA]
  const joined = bondGroup(pA.objectId).includes(pB.objectId)
  if (!joined) {
    // Two separate assemblies: the smaller one comes to the bigger one.
    if (bondGroup(pB.objectId).length > bondGroup(pA.objectId).length) [pA, pB] = [pB, pA]
    if (isPinned(pB.objectId) && !isPinned(pA.objectId)) [pA, pB] = [pB, pA]
  }
  // Never move a part the other one hangs from (it would drag its target along).
  if (hangsUnder(pA.objectId, pB.objectId)) [pA, pB] = [pB, pA]

  if (useElectronicsStore.getState().attachments[pB.objectId]) {
    showAttachToast(`${nameOf(pB.objectId)} is on a shaft. Detach it first.`)
    return false
  }
  if (!joined) {
    if (isPinned(pB.objectId)) {
      showAttachToast(`${nameOf(pB.objectId)} is held in place by another part. Press Split on it first.`)
      return false
    }
    // Everything already attached to the moving part comes along with it.
    rerootAssembly(pB.objectId)
  }
  const result = objectManager.attachBySurface(pA, pB)
  if (!result) return false

  // A part holds on to ONE parent: two bonds would pull it between two places.
  for (const b of useRigidStore.getState().getBonds()) if (b.childId === pB.objectId) useRigidStore.getState().removeBond(b.id)

  const scene = useSceneStore.getState
  scene().updateObject(pB.objectId, { position: result.position, rotation: result.rotation })
  carryChildren(pB.objectId)

  // Back out along the target's face if the parts would run into each other.
  const host = objectManager.getMesh(pA.objectId), mesh = objectManager.getMesh(pB.objectId)
  const normal = new THREE.Vector3(pA.localNormal.x, pA.localNormal.y, pA.localNormal.z)
    .applyQuaternion(host.getWorldQuaternion(new THREE.Quaternion())).normalize()
  const moved = [...carriedBy(pB.objectId)].filter((id) => id !== pA.objectId)
  const depth = overlapDepth(trianglesOf([pA.objectId]), trianglesOf(moved), normal)
  let { position, relativeMatrix } = result
  if (depth > 0) {
    mesh.position.addScaledVector(normal, depth)
    mesh.updateMatrixWorld(true)
    position = { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z }
    scene().updateObject(pB.objectId, { position })
    relativeMatrix = host.matrixWorld.clone().invert().multiply(mesh.matrixWorld).toArray()
    carryChildren(pB.objectId)
  }
  useRigidStore.getState().addBond(pA.objectId, pB.objectId, relativeMatrix, pA.localNormal, pA.localCenter)

  // Remove the patches so their meshes don't block later clicks.
  const surface = useSurfaceStore.getState()
  surface.removePatch(pA.id)
  surface.removePatch(pB.id)
  surface.clearPatchSelection()
  sceneManager.requestRender?.(400)

  return true
}
