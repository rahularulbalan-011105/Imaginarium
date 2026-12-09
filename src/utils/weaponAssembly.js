// ─────────────────────────────────────────────────────────────────────────────
// Weapon ownership — which parts belong to which weapon, explicitly.
//
// WHY NOT `assemblyMembers`
// The editor's assembly system is union-find over bonds and attachments. That
// is exactly right for "what moves together as one robot" and exactly wrong
// for "what belongs to this weapon": the moment a weapon is bolted on, the
// chassis joins its assembly. Measured on a two-part weapon mounted to a box:
//
//     assemblyMembers('weapon-head')  →  ['chassis', 'weapon-head', 'weapon-arm']
//
// Resizing through that set scales the robot. Deleting through it deletes the
// robot. Both are catastrophic and neither is obvious from the call site.
//
// So ownership is a TAG written once at import — `weaponAssembly: <rootId>` on
// every part the weapon brought with it. It survives mounting, duplication and
// save/load, cannot absorb anything the player built, and answers "is this a
// weapon part?" without walking a graph.
//
// Shared electronics are deliberately NOT owned: an Arduino the weapon merely
// drives belongs to the robot, and deleting the weapon must not take it.
// ─────────────────────────────────────────────────────────────────────────────

import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useJointStore } from '../stores/jointStore.js'
import { captureCanonical, restoreCanonical, recordSnapshot } from '../managers/history/editorDispatch.js'

/** The weapon root a part belongs to, or null. One property read, no graph walk. */
export function weaponRootFor(objectId) {
  if (!objectId) return null
  const o = useSceneStore.getState().objects.find(x => x.id === objectId)
  return o?.weaponAssembly || (o?.weaponId ? o.id : null) || null
}

/** Every part owned by a weapon, root included. */
export function weaponMembers(rootId) {
  if (!rootId) return []
  return useSceneStore.getState().objects
    .filter(o => o.id === rootId || o.weaponAssembly === rootId)
    .map(o => o.id)
}

/** Is this object part of an imported weapon? */
export const isWeaponPart = (objectId) => !!weaponRootFor(objectId)

/** Every distinct weapon currently in the scene. */
export function weaponsInScene() {
  const objects = useSceneStore.getState().objects
  const roots = new Set()
  for (const o of objects) if (o.weaponAssembly) roots.add(o.weaponAssembly)
  for (const o of objects) if (o.weaponId) roots.add(o.id)
  return [...roots].filter(id => objects.some(o => o.id === id))
}

/**
 * Delete a whole weapon: its parts, the bonds and joints between them, the
 * bond that mounts it to the robot, and its motor attachments.
 *
 * What it must NOT take: the chassis, the board, the battery, or any other
 * weapon. Ownership is the tag, so none of those can be reached from here —
 * which is the point of the tag.
 *
 * One history entry, and a full rollback if anything throws part way.
 */
export function deleteWeaponAssembly(rootId, opts = {}) {
  const ids = weaponMembers(rootId)
  if (!ids.length) return { ok: false, reason: 'That weapon is no longer in the scene.' }
  const owned = new Set(ids)

  const scene = useSceneStore.getState()
  const root = scene.objects.find(o => o.id === rootId)
  const label = opts.label || root?.name || 'weapon'

  const before = captureCanonical()
  try {
    // 1. The parts themselves.
    useSceneStore.getState().setObjects(scene.objects.filter(o => !owned.has(o.id)))

    // 2. Bonds. A bond with EITHER end owned goes — that covers the bonds
    //    inside the weapon and the one holding it to the robot. A bond
    //    between two robot parts is untouched.
    const rigid = useRigidStore.getState()
    const bonds = {}
    let droppedBonds = 0
    for (const [id, b] of Object.entries(rigid.bonds || {})) {
      if (owned.has(b.parentId) || owned.has(b.childId)) { droppedBonds++; continue }
      bonds[id] = b
    }
    if (droppedBonds) rigid.setBonds(bonds)

    // 3. Motor attachments where either side is owned.
    const elec = useElectronicsStore.getState()
    const attachments = {}
    let droppedAttach = 0
    for (const [child, motor] of Object.entries(elec.attachments || {})) {
      if (owned.has(child) || owned.has(motor)) { droppedAttach++; continue }
      attachments[child] = motor
    }
    if (droppedAttach) elec.setAttachments(attachments)

    // 4. Mechanical joints touching the weapon.
    const jointStore = useJointStore.getState()
    const joints = {}
    let droppedJoints = 0
    for (const [id, j] of Object.entries(jointStore.joints || {})) {
      if (owned.has(j.parentId) || owned.has(j.childId)) { droppedJoints++; continue }
      joints[id] = j
    }
    if (droppedJoints) jointStore.setJoints(joints)

    // 5. A gizmo pointed at a deleted object is a crash waiting to happen.
    const sel = useSceneStore.getState()
    if (owned.has(sel.selectedId)) sel.selectObject?.(null)
    if (owned.has(sel.secondaryId)) useSceneStore.setState({ secondaryId: null })

    recordSnapshot(`Delete ${label}`)
    return { ok: true, removed: ids.length, bonds: droppedBonds, attachments: droppedAttach, joints: droppedJoints }
  } catch (e) {
    restoreCanonical(before)
    return { ok: false, reason: `Could not delete: ${e?.message || e}` }
  }
}

/**
 * Delete whatever the selection means: a whole weapon if the selection is part
 * of one, otherwise null so the caller falls back to ordinary CAD deletion.
 */
export function deleteSelectionAsWeapon(selectedId) {
  const root = weaponRootFor(selectedId)
  if (!root) return null
  return deleteWeaponAssembly(root)
}
