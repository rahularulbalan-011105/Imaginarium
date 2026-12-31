// Carry everything stuck to a part along with it: its bond children, THEIR
// children, and so on down the chain. Both the meshes and the scene store are
// updated, so they always agree.
//
// The per-frame bond pass in App (objectManager.propagateAllBonds) moves only
// the meshes. Every edit that moves a part must call this as well, or a part
// two or more links down keeps its old position in the store and jumps back
// there on the next undo / save / reload (it seemed to "vanish" from the stack).
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { objectManager } from './ObjectManager.js'
import { bondGroup } from './floor.js'
import { isNonPhysical } from './physics/robotics/sceneGraph.js'

/** The bottom of `id`'s bond chain: moving that one moves the whole welded assembly. */
export function bondRoot(id) {
  const bonds = useRigidStore.getState().getBonds()
  let cur = id
  for (let i = 0; i < 32; i++) {
    const b = bonds.find((x) => x.childId === cur)
    if (!b) break
    cur = b.parentId
  }
  return cur
}

/**
 * Move every part bonded below `rootId` to follow it. `seen` = parts that must
 * not be moved (they are placed already); `rootId` is added to it.
 */
export function carryBonded(rootId, seen = new Set()) {
  const bonds = useRigidStore.getState().getBonds()
  const update = useSceneStore.getState().updateObject
  seen.add(rootId)
  const queue = [rootId]
  while (queue.length) {
    const id = queue.shift()
    for (const b of bonds) {
      if (b.parentId !== id || seen.has(b.childId)) continue
      const r = objectManager.propagateBond(id, b.relativeMatrix, true, b.childId)
      if (r) update(b.childId, r)
      seen.add(b.childId)
      queue.push(b.childId)
    }
  }
  return seen
}

// ── Resizing a part that has others stuck to it ─────────────────────────────
// A bond stores the child in the parent's SCALED frame, so stretching the
// parent used to stretch the child's offset too: a cube on top of a cube that
// was made taller floated above it (a gap), one made shorter sank into it.
// Instead, while a part is resized, each part stuck to it stays against the
// face it sits on (and moves with that face), and the bonds are re-recorded
// for the new size. Works for any resize — handles, gizmo, typed sizes — as it
// measures the part's box before and after.

/** The part's box in the frame (P, q) — no scale — from its own meshes only. */
function boxIn(mesh, id, P, q) {
  mesh.updateMatrixWorld(true)
  const inv = new THREE.Matrix4().compose(P, q, new THREE.Vector3(1, 1, 1)).invert()
  const box = new THREE.Box3(), m = new THREE.Matrix4(), v = new THREE.Vector3()
  mesh.traverse((n) => {
    if (!n.isMesh || !n.geometry || isNonPhysical(n)) return
    if (n !== mesh && n.userData?.id && n.userData.id !== id) return   // another part riding on this one
    if (!n.geometry.boundingBox) n.geometry.computeBoundingBox()
    const bb = n.geometry.boundingBox
    m.multiplyMatrices(inv, n.matrixWorld)
    for (let i = 0; i < 8; i++) box.expandByPoint(v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(m))
  })
  return box.isEmpty() ? null : box
}

/** Call once, before the resize changes anything: where everything bonded to `id` sits now. */
export function beginBondResize(id) {
  const mesh = objectManager.getMesh(id)
  if (!mesh) return null
  mesh.updateMatrixWorld(true)
  const P0 = mesh.position.clone(), q0 = mesh.quaternion.clone(), qi = q0.clone().invert()
  const box0 = boxIn(mesh, id, P0, q0)
  if (!box0) return null
  const items = []
  for (const b of useRigidStore.getState().getBonds()) {
    if (b.parentId === id) {
      const m = objectManager.getMesh(b.childId)
      if (!m) continue
      m.updateMatrixWorld(true)
      const w = m.getWorldPosition(new THREE.Vector3())
      items.push({ bond: b, kid: true, local: w.sub(P0).applyQuaternion(qi), quat: m.getWorldQuaternion(new THREE.Quaternion()) })
    } else if (b.childId === id) {
      // This part hangs on another: remember which face of that part it sits
      // on, so the side touching it stays put however the resize anchors.
      const pm = objectManager.getMesh(b.parentId)
      if (!pm) { items.push({ bond: b, kid: false }); continue }
      pm.updateMatrixWorld(true)
      const Pp = pm.getWorldPosition(new THREE.Vector3()), qp = pm.getWorldQuaternion(new THREE.Quaternion())
      const host = boxIn(pm, b.parentId, Pp, qp), self = boxIn(mesh, id, Pp, qp)
      let face = null
      if (host && self) {
        for (const ax of ['x', 'y', 'z']) {
          const tol = 0.02 * Math.max(1, host.max[ax] - host.min[ax])
          const up = self.min[ax] - host.max[ax], down = host.min[ax] - self.max[ax]
          if (up >= -tol && (!face || Math.abs(up) < face.gap)) face = { ax, sign: 1, gap: Math.abs(up), at: self.min[ax] }
          if (down >= -tol && (!face || Math.abs(down) < face.gap)) face = { ax, sign: -1, gap: Math.abs(down), at: self.max[ax] }
        }
      }
      items.push({ bond: b, kid: false, Pp, qp, face })
    }
  }
  if (!items.length) return null
  // What this part hangs on (and its siblings) doesn't move in a resize, except
  // when the floor lifts the assembly: each step starts again from here, or the
  // lifts would pile up and send those parts climbing.
  const kids = new Set([id])
  for (const k of kids) for (const b of useRigidStore.getState().getBonds()) if (b.parentId === k) kids.add(b.childId)
  const objects = useSceneStore.getState().objects
  const onShaft = useElectronicsStore.getState().attachments
  const base = bondGroup(id).filter((m) => !kids.has(m) && !onShaft[m])
    .map((m) => ({ id: m, position: objects.find((o) => o.id === m)?.position })).filter((m) => m.position)
  return { id, P0, q0, box0, items, base }
}

/**
 * After each resize step (the part's mesh already updated, same rotation):
 * re-record every bond of the part, then move what is stuck to it (store too).
 */
export function refitBondResize(snap) {
  if (!snap) return
  const mesh = objectManager.getMesh(snap.id)
  if (!mesh) return
  const { updateBond } = useRigidStore.getState()
  for (const { id, position: p } of snap.base) {
    const m = objectManager.getMesh(id)
    const now = useSceneStore.getState().objects.find((o) => o.id === id)?.position
    if (!m || !now || (now.x === p.x && now.y === p.y && now.z === p.z)) continue
    useSceneStore.getState().updateObject(id, { position: { ...p } })
    m.position.set(p.x, p.y, p.z)
    m.updateMatrixWorld(true)
  }
  // Its own parent first: that may shift it, and the parts on it follow the shift.
  const order = [...snap.items.filter((it) => !it.kid), ...snap.items.filter((it) => it.kid)]
  let lo, hi, nLo, nHi
  const map = (v) => {
    for (const ax of ['x', 'y', 'z']) {
      const eps = 1e-4 * Math.max(1, hi[ax] - lo[ax])
      if (v[ax] >= hi[ax] - eps) v[ax] += nHi[ax] - hi[ax]          // on/over the far face: moves with it
      else if (v[ax] <= lo[ax] + eps) v[ax] += nLo[ax] - lo[ax]      // on/over the near face
      else v[ax] = nLo[ax] + (v[ax] - lo[ax]) * ((nHi[ax] - nLo[ax]) / (hi[ax] - lo[ax]))   // inside: stretches
    }
    return v
  }
  for (const it of order) {
    let rel
    if (it.kid) {
      if (!nLo) {
        const box1 = boxIn(mesh, snap.id, snap.P0, snap.q0)
        if (!box1) break
        ;({ min: lo, max: hi } = snap.box0); ({ min: nLo, max: nHi } = box1)
      }
      const W = map(it.local.clone()).applyQuaternion(snap.q0).add(snap.P0)
      rel = objectManager.computeChildRelativeMatrix(snap.id, W, new THREE.Euler().setFromQuaternion(it.quat))
    } else {
      // The resized part is the child: the face touching its parent stays
      // where it was (no gap opening, no sinking in); the free side moves.
      if (it.face) {
        const now = boxIn(mesh, snap.id, it.Pp, it.qp)
        if (now) {
          const d = it.face.at - (it.face.sign > 0 ? now.min[it.face.ax] : now.max[it.face.ax])
          if (Math.abs(d) > 1e-6) {
            const axis = new THREE.Vector3(it.face.ax === 'x' ? 1 : 0, it.face.ax === 'y' ? 1 : 0, it.face.ax === 'z' ? 1 : 0).applyQuaternion(it.qp)
            mesh.position.addScaledVector(axis, d)
            mesh.updateMatrixWorld(true)
            useSceneStore.getState().updateObject(snap.id, { position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z } })
          }
        }
      }
      rel = objectManager.computeChildRelativeMatrix(it.bond.parentId, mesh.position, mesh.rotation)
    }
    if (rel) updateBond(it.bond.id, { relativeMatrix: rel })
  }
  carryBonded(snap.id)
}

// ── Moving one part of a welded assembly ────────────────────────────────────
// Attached parts stay together until they are split: an edit that moves or
// turns ONE of them (a typed position, the lift handle, the turn arrows,
// Align…) moves the whole assembly instead, so the joint never opens up.

/**
 * Put `id` at world pose (pos, quat) by moving the assembly it is welded into.
 * Returns false (nothing done) when the assembly can't move: its base is locked
 * or sits on a motor shaft — the caller then decides what to do.
 */
export function moveAssemblyTo(id, pos, quat) {
  // A part of a weapon bolted onto a robot moves THAT WEAPON on the robot (and
  // re-bolts it there), never the robot: the weapon's hub is the base here.
  const weapon = mountedWeaponOf(id)
  const root = weapon ? weapon.hub : bondRoot(id)
  const s = useSceneStore.getState()
  const rootObj = s.objects.find((o) => o.id === root)
  const mesh = objectManager.getMesh(id), rm = objectManager.getMesh(root)
  if (!mesh || !rm || !rootObj) return false
  if (root !== id && (rootObj.locked || useElectronicsStore.getState().attachments[root])) return false
  mesh.updateMatrixWorld(true)
  const one = new THREE.Vector3(1, 1, 1)
  const cur = new THREE.Matrix4().compose(mesh.getWorldPosition(new THREE.Vector3()), mesh.getWorldQuaternion(new THREE.Quaternion()), one)
  const next = new THREE.Matrix4().compose(new THREE.Vector3(pos.x, pos.y, pos.z), quat, one)
  const delta = next.multiply(cur.invert())
  const rootNow = new THREE.Matrix4().compose(rm.position, rm.quaternion, one)
  const p = new THREE.Vector3(), q = new THREE.Quaternion()
  delta.multiply(rootNow).decompose(p, q, new THREE.Vector3())
  rm.position.copy(p); rm.quaternion.copy(q); rm.updateMatrixWorld(true)
  s.updateObject(root, { position: { x: p.x, y: p.y, z: p.z }, rotation: { x: rm.rotation.x, y: rm.rotation.y, z: rm.rotation.z } })
  if (weapon) { carryBonded(root, new Set([weapon.parentId])); reboltWeapon(weapon) }
  else carryBonded(root)
  return true
}

/**
 * The weapon `id` belongs to, if it is bolted onto something: its hub (the
 * piece the weapon is bolted on by), the bond holding it and what it is bolted
 * to. Ownership is the explicit tag (utils/weaponAssembly.js), never the bond
 * graph — that would include the robot. null for anything else.
 */
export function mountedWeaponOf(id) {
  const o = useSceneStore.getState().objects.find((x) => x.id === id)
  const hub = o?.weaponAssembly || (o?.weaponId ? o.id : null)
  if (!hub) return null
  const bond = useRigidStore.getState().getBonds().find((b) => b.childId === hub)
  return bond ? { hub, bondId: bond.id, parentId: bond.parentId } : null
}

/** Record where a moved weapon now sits on its robot, so it stays there. */
export function reboltWeapon(w) {
  const pm = objectManager.getMesh(w.parentId), hm = objectManager.getMesh(w.hub)
  if (!pm || !hm) return
  pm.updateMatrixWorld(true); hm.updateMatrixWorld(true)
  useRigidStore.getState().updateBond(w.bondId, { relativeMatrix: pm.matrixWorld.clone().invert().multiply(hm.matrixWorld).toArray() })
}

/**
 * The gizmo has just moved or turned `id`'s mesh: bring its whole assembly along.
 * Rigid on purpose (no scale in the maths): some bonds were recorded with the
 * child's scale in them and some without, so going back from child to parent
 * through the bond matrix threw resized parts away from each other.
 */
export function followGizmo(id) {
  const bond = useRigidStore.getState().getBonds().find((b) => b.childId === id)
  const mesh = objectManager.getMesh(id)
  const root = bondRoot(id)
  // Held by a servo horn / motor shaft: the part slides on it (repositioning the
  // next servo on an arm link).
  if (!bond || !mesh || useElectronicsStore.getState().attachments[root]) { carryBonded(id); return }
  const pos = mesh.position.clone(), quat = mesh.quaternion.clone()
  // Back to where the bond holds it, then move everything from there.
  const held = objectManager.propagateBond(bond.parentId, bond.relativeMatrix, true, id)
  if (held && !moveAssemblyTo(id, pos, quat)) {   // a locked base: nothing moves
    useSceneStore.getState().updateObject(id, held)
    carryBonded(id)
  }
}

/** Can't be moved to meet another part: its assembly rests on a shaft or a locked base. */
export function isPinned(id) {
  const root = bondRoot(id)
  if (useElectronicsStore.getState().attachments[root]) return true
  return root !== id && !!useSceneStore.getState().objects.find((o) => o.id === root)?.locked
}

/**
 * Make `id` the base of its assembly by turning round the bonds between it and
 * the current base. Nothing moves and nothing comes apart, and `id` can then be
 * attached to something else without letting go of what it already holds.
 */
export function rerootAssembly(id) {
  const rig = useRigidStore.getState()
  const path = []
  for (let cur = id, i = 0; i < 32; i++) {
    const b = rig.getBonds().find((x) => x.childId === cur)
    if (!b) break
    path.push(b)
    cur = b.parentId
  }
  for (const b of path) {
    const oldParent = objectManager.getMesh(b.parentId), oldChild = objectManager.getMesh(b.childId)
    if (!oldParent || !oldChild) continue
    oldParent.updateMatrixWorld(true); oldChild.updateMatrixWorld(true)
    const next = { parentId: b.childId, childId: b.parentId, relativeMatrix: objectManager.computeChildRelativeMatrix(b.childId, oldParent.position, oldParent.rotation) }
    if (b.contactLocalCenter && b.contactLocalNormal) {
      const c = oldChild.worldToLocal(new THREE.Vector3().copy(b.contactLocalCenter).applyMatrix4(oldParent.matrixWorld))
      const n = new THREE.Vector3().copy(b.contactLocalNormal).applyQuaternion(oldParent.quaternion).negate()
        .applyQuaternion(oldChild.quaternion.clone().invert())
      next.contactLocalCenter = { x: c.x, y: c.y, z: c.z }
      next.contactLocalNormal = { x: n.x, y: n.y, z: n.z }
    }
    rig.updateBond(b.id, next)
  }
}

/** Does `id` hang on another part (is it a bond child)? */
export const isBondChild = (id) => useRigidStore.getState().getBonds().some((b) => b.childId === id)
