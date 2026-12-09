// ─────────────────────────────────────────────────────────────────────────────
// Proportional assembly scaling — resize a whole weapon, not one plate of it.
//
// WHY THIS IS NEEDED ON TOP OF BONDING
// Bonding the weapon's parts makes it one assembly, so a click selects the
// whole thing. It does NOT make it scale as one: `ObjectManager.propagateBond`
// rebuilds a bonded child from `parent.matrixWorld × relativeMatrix` and
// applies only the POSITION and ROTATION it decomposes — the child's own scale
// is never written. So dragging the scale gizmo on the root pushes the other
// parts outward (their offsets ride the parent's scaled matrix) while each
// part stays its original size: the weapon comes apart rather than shrinking.
//
// This resizes every member explicitly, about one stable pivot, and then
// rebuilds the bond matrices so the bond system agrees with the new layout
// instead of snapping parts back on the next frame.
//
//   newPosition = pivot + s × (oldPosition − pivot)
//   newScale    = oldScale × s
//   rotation    = unchanged
//
// Uniform only. A weapon is an articulated thing with joints, colliders and a
// mount; squashing one axis distorts all three, and there is no sane meaning
// for "half as wide" on a spinning disc.
// ─────────────────────────────────────────────────────────────────────────────

import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { captureCanonical, restoreCanonical, recordSnapshot } from '../managers/history/editorDispatch.js'
import { weaponMembers, weaponRootFor } from './weaponAssembly.js'
import { WEAPON_SCALE_RANGE } from '../combat/weaponCatalogue.js'

/** An assembly's current size multiplier, as stored on its root. */
export function assemblyScaleOf(rootId) {
  const o = useSceneStore.getState().objects.find(x => x.id === rootId)
  const v = o?.assemblyScale
  return Number.isFinite(v) && v > 0 ? v : 1
}

const matrixOf = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation?.x || 0, o.rotation?.y || 0, o.rotation?.z || 0)),
  new THREE.Vector3(o.scale?.x ?? 1, o.scale?.y ?? 1, o.scale?.z ?? 1),
)

/**
 * Resize a whole assembly to an ABSOLUTE multiplier of its imported size.
 *
 * Absolute rather than relative on purpose: a UI that applies "×0.9" repeatedly
 * accumulates float drift and can never return to exactly 100%, and undo of a
 * relative step is not the same as undo of a size.
 *
 * @param rootId the assembly root
 * @param target the new size, 1 = as imported
 * @param opts.silent  skip the history entry (for a live gizmo drag)
 */
export function scaleAssembly(rootId, target, opts = {}) {
  const { min, max } = WEAPON_SCALE_RANGE
  const want = Number(target)
  if (!Number.isFinite(want)) return { ok: false, reason: 'That is not a size.' }
  // Clamped rather than refused: a slider that sticks is friendlier than one
  // that errors, and a 0 or negative scale makes a degenerate collider that
  // can crash the physics step.
  const next = Math.max(min, Math.min(max, want))

  const scene = useSceneStore.getState()
  const byId = new Map(scene.objects.map(o => [o.id, o]))
  const root = byId.get(rootId)
  if (!root) return { ok: false, reason: 'That weapon is no longer in the scene.' }

  const current = assemblyScaleOf(rootId)
  const s = next / current
  if (Math.abs(s - 1) < 1e-6) return { ok: true, scale: current, unchanged: true }

  // Owned parts, NOT assembly members: once the weapon is bolted on, the
  // bond graph includes the chassis, and scaling through it would resize the
  // whole robot.
  const members = weaponMembers(rootId)
  if (!members.length) return { ok: false, reason: 'That weapon has no parts.' }

  // The pivot is the ROOT's origin — stable across repeated resizes, and the
  // part the weapon is mounted by. Using the centroid instead would shift the
  // weapon every time it was resized, and using the clicked part's origin
  // would move it somewhere different depending on where you clicked.
  const pivot = { x: root.position.x, y: root.position.y, z: root.position.z }

  const before = captureCanonical()
  try {
    const patched = scene.objects.map((o) => {
      if (!members.includes(o.id)) return o
      const sc = o.scale || { x: 1, y: 1, z: 1 }
      const out = {
        ...o,
        position: {
          x: pivot.x + (o.position.x - pivot.x) * s,
          y: pivot.y + (o.position.y - pivot.y) * s,
          z: pivot.z + (o.position.z - pivot.z) * s,
        },
        scale: { x: sc.x * s, y: sc.y * s, z: sc.z * s },
        // rotation deliberately untouched
      }
      if (o.id === rootId) out.assemblyScale = next
      return out
    })
    useSceneStore.getState().setObjects(patched)

    // Bond matrices encode parent⁻¹ × child INCLUDING scale, so they have to
    // agree with the new layout — otherwise the next propagation frame
    // rebuilds each child from a stale matrix and snaps the parts back.
    //
    // Worth knowing: when the pivot is the ROOT's own origin (the case here),
    // the factor cancels in parent⁻¹ × child and these matrices come out
    // unchanged. The recompute is therefore a no-op today — it is kept
    // because it is what makes the operation correct for any other pivot, and
    // because "it happened to cancel" is not something to rely on silently.
    const byNew = new Map(patched.map(o => [o.id, o]))
    const rigid = useRigidStore.getState()
    const bonds = { ...rigid.bonds }
    let rebuilt = 0
    for (const [id, b] of Object.entries(bonds)) {
      if (!members.includes(b.parentId) || !members.includes(b.childId)) continue
      const p = byNew.get(b.parentId), c = byNew.get(b.childId)
      if (!p || !c) continue
      bonds[id] = { ...b, relativeMatrix: matrixOf(p).invert().multiply(matrixOf(c)).toArray() }
      rebuilt++
    }
    if (rebuilt) rigid.setBonds(bonds)

    // One history entry for the whole resize, not one per part — and, with
    // `silent`, none at all until a gizmo drag is let go.
    if (!opts.silent) recordSnapshot(`Resize ${root.name || 'weapon'}`)
    return { ok: true, scale: next, parts: members.length, bonds: rebuilt }
  } catch (e) {
    restoreCanonical(before)
    return { ok: false, reason: `Could not resize: ${e?.message || e}` }
  }
}

/** Back to the size it was imported at. */
export function resetAssemblyScale(rootId) { return scaleAssembly(rootId, 1) }

// Ownership lives in weaponAssembly.js; re-exported so existing imports work.
export { weaponRootFor }
