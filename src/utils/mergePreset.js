// ─────────────────────────────────────────────────────────────────────────────
// Non-destructive preset merge — add a weapon to the robot you already have.
//
// WHY THIS EXISTS
// The library's existing `openPreset` dispatches `constructa:load-project`,
// which REPLACES the whole project: your robot, your wiring, your code, your
// project id. That is right for "open a starter project" and catastrophic for
// "add a hammer to my robot". This is the other operation.
//
// WHAT IT GUARANTEES
//   · the current project id and name survive
//   · every existing object, bond, attachment, joint and wire survives
//   · every imported entity gets a FRESH id, and every reference to it is
//     remapped — bonds, motor attachments, joints, group members, wire ends
//   · the imported weapon's own internal hierarchy survives
//   · YOUR CODE survives: the preset's program is NOT imported (see below)
//   · the preset's world settings, camera and project metadata are ignored
//   · one undo takes the whole thing back
//   · any failure rolls back completely — no half-merged weapon
//
// WHY THE PROGRAM IS NOT MERGED
// A powered preset carries its own sketch, written for its own pin numbers. The
// handoff's hammer drives D9; your robot may already use D9 for something else.
// Silently replacing your sketch would destroy work, and silently concatenating
// two sketches produces a program that does not compile (two `setup()`s). So the
// code is left alone and the caller is told what the weapon expected, as a
// guided step. Overwriting a child's program to save a dialog is not a trade
// worth making.
// ─────────────────────────────────────────────────────────────────────────────

import * as THREE from 'three'
import { v4 as uuidv4 } from 'uuid'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useJointStore } from '../stores/jointStore.js'
import { captureCanonical, restoreCanonical, recordSnapshot } from '../managers/history/editorDispatch.js'
import { assemblyMembers } from './robotAssembly.js'
import { contactWeapon, partRole } from '../combat/contactWeapons.js'
import { WEAPON_IMPORT_SCALE } from '../combat/weaponCatalogue.js'

/** Components a powered preset brings that a robot probably already has. */
const CONTROLLER_TYPES = /^(arduino|subo|esp32)$/

/**
 * @param data   a parsed Constructa project JSON (the preset)
 * @param opts.targetRootId  the robot to attach to; null = drop it in free
 * @param opts.dropAt        {x,z} — a free (unmounted) weapon is centred there (drag-and-drop)
 * @param opts.label         name prefix for the imported parts
 * @param opts.skipControllers  leave out boards the target already has
 * @returns { ok, ids, rootId, warnings, pins } or { ok: false, reason }
 */
export function mergePresetParts(data, opts = {}) {
  const { targetRootId = null, label = null, skipControllers = true } = opts

  const src = Array.isArray(data?.objects) ? data.objects.filter(o => o && o.id && o.position) : []
  if (!src.length) return { ok: false, reason: 'That weapon file has no parts in it.' }

  const warnings = []
  const scene = useSceneStore.getState()
  const existing = scene.objects
  const existingTypes = new Set(existing.map(o => o.type))

  // ── Decide what to bring ────────────────────────────────────────────────
  // A powered preset is a little robot: chassis plate, board, servo, weapon
  // head. Importing a second Arduino into a robot that has one is not a
  // merge, it is a mess — so by default the board is left behind and the
  // caller is told which pins the preset's own program used.
  let parts = src
  const droppedControllers = []
  if (skipControllers) {
    parts = src.filter((o) => {
      if (CONTROLLER_TYPES.test(o.type || '') && existingTypes.has(o.type)) {
        droppedControllers.push(o)
        return false
      }
      return true
    })
    if (droppedControllers.length) {
      warnings.push(`Your robot already has a ${droppedControllers.map(o => o.type).join(', ')}, so the weapon's spare one was left out.`)
    }
  }
  if (!parts.length) return { ok: false, reason: 'There was nothing left to add once duplicate boards were removed.' }

  // ── Fresh ids, and a map so every reference can follow ──────────────────
  const idMap = new Map(src.map(o => [o.id, uuidv4()]))
  const kept = new Set(parts.map(o => o.id))
  const newId = (old) => (kept.has(old) ? idMap.get(old) : null)

  // ── Where to put it ─────────────────────────────────────────────────────
  // Beside the target robot rather than inside it: a weapon that spawns
  // overlapping its chassis cannot have a face picked for Surface attach,
  // which is how it actually gets mounted.
  const place = placementFor(targetRootId, parts, existing)

  // ── Size normalisation (once, here) ─────────────────────────────────────
  // The supplied weapons were authored as standalone subjects: a bar spinner
  // is 16 su, against an 18 su robot. The factor shrinks the assembly about
  // its own centroid, so every part AND every gap between parts comes down
  // together and the weapon keeps its proportions exactly.
  //
  // It happens at insert and nowhere else. Save, load, duplicate and reopen
  // must never re-apply it, or a weapon shrinks a little every session.
  const s = Number.isFinite(opts.scale) ? opts.scale : WEAPON_IMPORT_SCALE
  const pivot = centroid(parts)
  // Dropped on the 3D view: centre the weapon on the drop point (height keeps its resting value).
  if (opts.dropAt && !(opts.mountFrame && targetRootId)) { place.dx = opts.dropAt.x - pivot.x; place.dz = opts.dropAt.z - pivot.z }

  const copies = parts.map((o) => {
    const c = JSON.parse(JSON.stringify(o))
    c.id = idMap.get(o.id)
    // Scale about the assembly pivot: new = pivot + s × (old − pivot).
    const sx = pivot.x + (o.position.x - pivot.x) * s
    const sy = pivot.y + (o.position.y - pivot.y) * s
    const sz = pivot.z + (o.position.z - pivot.z) * s
    c.position = { x: sx + place.dx, y: sy + place.dy, z: sz + place.dz }
    if (s !== 1) {
      const sc = o.scale || { x: 1, y: 1, z: 1 }
      c.scale = { x: sc.x * s, y: sc.y * s, z: sc.z * s }
      // Rotation is untouched: scaling must not re-orient anything.
    }
    if (label) c.name = `${label} · ${o.name || o.type}`
    // A rotor rider must follow its motor's new id, or it re-seats onto
    // whatever object used to own that id — the stale-attachment bug the
    // handoff README warns about.
    if (c.attach?.motorId) {
      const m = newId(c.attach.motorId)
      if (m) c.attach = { ...c.attach, motorId: m }
      else delete c.attach
    }
    if (Array.isArray(c.groupMembers)) {
      c.groupMembers = c.groupMembers.map(newId).filter(Boolean)
    }
    // Imported parts are ordinary scene objects, not transient arena props.
    delete c.transient
    return c
  })

  const ids = copies.map(c => c.id)

  // Bonds INSIDE the weapon, remapped. A bond touching a part we did not
  // import is dropped rather than left dangling.
  const bonds = []
  for (const b of Object.values(data?.rigid?.bonds || {})) {
    const p = newId(b.parentId), ch = newId(b.childId)
    if (!p || !ch) continue
    bonds.push({ ...b, id: uuidv4(), parentId: p, childId: ch })
  }
  const droppedBonds = Object.keys(data?.rigid?.bonds || {}).length - bonds.length
  if (droppedBonds > 0 && skipControllers) {
    warnings.push(`${droppedBonds} connection${droppedBonds > 1 ? 's' : ''} to the removed board w${droppedBonds > 1 ? 'ere' : 'as'} skipped.`)
  }

  // ── Make the weapon ONE assembly ────────────────────────────────────────
  // All twelve static weapon presets ship with ZERO bonds: their 3–5 parts
  // are completely loose objects. The editor builds assemblies by union-find
  // over bonds and attachments, so a bondless weapon is not one object — it
  // is four, which is exactly why clicking it selected a single plate and
  // scaling it resized that plate alone.
  //
  // Bonding every part to the largest one makes the weapon a real assembly,
  // so selection, move, rotate, duplicate, delete and battle grouping all
  // work through the systems that already exist. Nothing new is invented.
  const bonded = new Set(bonds.flatMap(b => [b.parentId, b.childId]))
  const weapon = contactWeapon(opts.weaponId)
  if (weapon) for (const c of copies) if (c.type === 'csg') c.weaponPart = partRole(c)
  // The hub is what the weapon is bolted on by, so it must be a piece that does
  // NOT move: choosing by size alone picked a hammer's head.
  let hub = copies.find(c => weapon?.fixed.includes(c.weaponPart))?.id || biggest(copies)
  // A powered rig already hangs off its own plate: bolt that on instead.
  for (let i = 0; i < 20; i++) { const b = bonds.find(x => x.childId === hub); if (!b) break; hub = b.parentId }
  // Bolt it straight onto the robot, facing the way the robot faces.
  const mounted = !!(opts.mountFrame && targetRootId && weapon)
  if (mounted) mountCopies(copies, opts.mountFrame, weapon, opts.place)
  // Riders hang from a motor or servo already; a bond as well would fight it.
  const riders = new Set(Object.keys(data?.electronics?.attachments || {}).map(newId).filter(Boolean))
  const byNewId = new Map(copies.map(c => [c.id, c]))
  let autoBonds = 0
  for (const c of copies) {
    if (c.id === hub || bonded.has(c.id) || riders.has(c.id)) continue
    const rel = relativeMatrixBetween(byNewId.get(hub), c)
    if (!rel) continue
    bonds.push({ id: uuidv4(), parentId: hub, childId: c.id, relativeMatrix: rel,
                 contactLocalNormal: null, contactLocalCenter: null })
    autoBonds++
  }

  // A preset's own bonds may form an island (the powered rigs bond everything to
  // their base plate). Tie any island to the hub so it is still one weapon.
  {
    const up = new Map(copies.map(c => [c.id, c.id]))
    const find = (x) => { while (up.get(x) !== x) x = up.get(x); return x }
    const join = (a, b) => { if (up.has(a) && up.has(b)) up.set(find(a), find(b)) }
    for (const b of bonds) join(b.parentId, b.childId)
    for (const [c, m] of Object.entries(data?.electronics?.attachments || {})) join(newId(c), newId(m))
    for (const c of copies) {
      if (riders.has(c.id) || find(c.id) === find(hub)) continue
      const rel = relativeMatrixBetween(byNewId.get(hub), c)
      if (!rel) continue
      bonds.push({ id: uuidv4(), parentId: hub, childId: c.id, relativeMatrix: rel, contactLocalNormal: null, contactLocalCenter: null })
      join(hub, c.id); autoBonds++
    }
  }
  if (mounted) {
    const rel = relativeMatrixBetween(existing.find(o => o.id === targetRootId), byNewId.get(hub))
    if (rel) bonds.push({ id: uuidv4(), parentId: targetRootId, childId: hub, relativeMatrix: rel, contactLocalNormal: null, contactLocalCenter: null, attach: 'surface' })
  }

  // Tag the hub BEFORE the parts are written, so the tag rides the same
  // snapshot and one undo takes it back with everything else.
  //
  // `assemblyScale: 1` records that this weapon is at its normalised size.
  // It is what makes "100%" mean "as imported" rather than "as authored", and
  // what stops the import factor ever being applied a second time on load.
  const hubCopy = byNewId.get(hub)
  if (hubCopy) {
    hubCopy.assemblyScale = s / WEAPON_IMPORT_SCALE
    if (opts.weaponId) hubCopy.weaponId = opts.weaponId
  }
  // EXPLICIT OWNERSHIP. Every part records the weapon it belongs to, so
  // "which parts are this weapon?" never has to be inferred from the bond
  // graph — which would answer "the chassis too" the moment the weapon is
  // bolted on, and would then let a resize scale the robot or a delete
  // remove it. See utils/weaponAssembly.js.
  for (const c of copies) if (c.id !== hub) c.weaponAssembly = hub

  // Motor attachments inside the weapon.
  const attachments = {}
  for (const [child, motor] of Object.entries(data?.electronics?.attachments || {})) {
    const c = newId(child), m = newId(motor)
    if (c && m) attachments[c] = m
  }

  // Mechanical joints inside the weapon. jointStore records are
  // { id, parentId, childId, type, … } — see stores/jointStore.js.
  const joints = {}
  for (const j of Object.values(data?.joints?.joints || {})) {
    const p = newId(j.parentId), c = newId(j.childId)
    if (!p || !c) continue
    const id = uuidv4()
    joints[id] = { ...j, id, parentId: p, childId: c }
  }

  // Which pins the preset's own program drove, so the caller can tell the
  // player what to wire instead of silently importing a sketch.
  const pins = pinsUsedBy(data)

  return { ok: true, copies, bonds, attachments, joints, warnings, pins, hub, scale: s, autoBonds, mounted }
}

/** Build the weapon and add it to the project, as one undoable step. */
export function mergePresetIntoScene(data, opts = {}) {
  const made = mergePresetParts(data, opts)
  if (!made.ok) return made
  const { copies, bonds, attachments, joints, warnings, pins, hub, autoBonds, mounted } = made
  const { label = null } = opts
  const ids = copies.map(c => c.id), s = made.scale

  // ── Apply atomically ────────────────────────────────────────────────────
  // The stores are mutated directly and the before→after transition is then
  // recorded as ONE snapshot command. `transaction()` alone would not do:
  // it opens and commits a history transaction, but a direct store write
  // inside it enqueues no command, so the transaction commits empty and
  // Ctrl+Z does nothing. `recordSnapshot` is the sanctioned bridge for
  // "already mutated, record it" — the same path every other library insert
  // uses.
  //
  // The explicit `before` capture is the rollback: if any store write throws
  // half way through, the scene is put back exactly as it was rather than
  // left with a weapon whose bonds never landed.
  const before = captureCanonical()
  try {
    const st = useSceneStore.getState()
    st.setObjects([...st.objects, ...copies])

    if (bonds.length) {
      const r = useRigidStore.getState()
      r.setBonds({ ...r.bonds, ...Object.fromEntries(bonds.map(b => [b.id, b])) })
    }
    if (Object.keys(attachments).length) {
      const e = useElectronicsStore.getState()
      e.setAttachments({ ...e.attachments, ...attachments })
    }
    if (Object.keys(joints).length) {
      const j = useJointStore.getState()
      j.setJoints({ ...j.joints, ...joints })
    }
    // NOTE: electronics.code / blocksJson / connections are deliberately NOT
    // merged. See the header.
    recordSnapshot(label ? `Add ${label}` : 'Add weapon')
  } catch (e) {
    restoreCanonical(before)
    return { ok: false, reason: `Could not add the weapon: ${e?.message || e}` }
  }

  // The weapon's own root (the biggest imported part) — what to select so the
  // player can immediately position it.
  const rootId = hub
  // `rootId` is the hub every other part was bonded to, so it IS the
  // assembly root the editor will resolve a click to.
  return { ok: true, ids, rootId, warnings, pins, parts: copies.length, scale: s, bonds: bonds.length, autoBonds, mounted }
}

/**
 * Stand the weapon on the robot: front-mounted weapons sit low against its nose,
 * swinging ones on its back. Weapon front (−X) becomes the robot's front (+Z).
 */
function mountCopies(copies, frame, weapon, place = null) {
  const w = new THREE.Box3(), baseBox = new THREE.Box3(), v = new THREE.Vector3()
  const sourceEuler = new THREE.Euler(), sourceQ = new THREE.Quaternion(), s = new THREE.Vector3()
  const transform = new THREE.Matrix4()
  const fixed = new Set(weapon.fixed || [])
  for (const c of copies) {
    const a = c.geometryJSON?.data?.attributes?.position?.array
    sourceEuler.set(c.rotation?.x || 0, c.rotation?.y || 0, c.rotation?.z || 0)
    sourceQ.setFromEuler(sourceEuler)
    s.set(c.scale?.x ?? 1, c.scale?.y ?? 1, c.scale?.z ?? 1)
    transform.compose(v.set(c.position.x, c.position.y, c.position.z), sourceQ, s)
    const target = fixed.has(c.weaponPart) ? baseBox : null
    const bounds = new THREE.Box3()
    if (a) {
      for (let i = 0; i < a.length; i += 3) bounds.expandByPoint(v.set(a[i], a[i + 1], a[i + 2]).applyMatrix4(transform))
    } else if (c.type === 'box') {
      for (let x of [-1, 1]) for (let y of [-1, 1]) for (let z of [-1, 1]) {
        bounds.expandByPoint(v.set(x, y, z).applyMatrix4(transform))
      }
    } else bounds.expandByPoint(v.set(c.position.x, c.position.y, c.position.z))
    w.union(bounds)
    if (target) target.union(bounds)
  }
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
  const b = frame.box, mid = b.getCenter(new THREE.Vector3()), depth = b.max.z - b.min.z
  const rig = copies.some(c => c.type !== 'csg')          // a powered rig stands on its own plate
  const front = weapon.mount === 'front' && !rig
  // Author x maps to −z: the weapon's rear (max x) is its minimum z.
  const from = new THREE.Vector3(front ? w.max.x : (w.min.x + w.max.x) / 2, w.min.y, (w.min.z + w.max.z) / 2)
  if (!front && !rig && !baseBox.isEmpty()) {
    const baseCenter = baseBox.getCenter(new THREE.Vector3())
    from.set(baseCenter.x, baseBox.min.y, baseCenter.z)
  }
  const to = front
    ? new THREE.Vector3(mid.x, b.min.y + 0.12, b.max.z + 0.02)
    : new THREE.Vector3(mid.x, frame.mountY ?? b.max.y + 0.01, mid.z + (rig ? 0 : depth * 0.12))
  // A robot carrying several weapons says where each goes (in the robot's own
  // frame): `at` front | deck | rear, then an offset, facing `yaw` round from it.
  if (place) {
    if (place.at === 'front') to.set(mid.x, b.min.y + 0.12, b.max.z + 0.02)
    if (place.at === 'rear') to.set(mid.x, b.min.y + 0.12, b.min.z - 0.02)
    if (place.at === 'deck') to.set(mid.x, frame.mountY ?? b.max.y + 0.01, mid.z)
    if (place.at !== 'deck') from.set(w.max.x, w.min.y, (w.min.z + w.max.z) / 2)
    to.x += place.x || 0; to.y += place.y || 0; to.z += place.z || 0
    turn.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), place.yaw ?? (place.at === 'rear' ? Math.PI : 0)))
  }
  const mountQ = frame.q.clone().multiply(turn), pq = new THREE.Quaternion(), e = new THREE.Euler()
  for (const c of copies) {
    v.set(c.position.x, c.position.y, c.position.z).sub(from).applyQuaternion(turn).add(to).applyQuaternion(frame.q)
    c.position = { x: v.x, y: v.y, z: v.z }
    pq.setFromEuler(e.set(c.rotation?.x || 0, c.rotation?.y || 0, c.rotation?.z || 0)).premultiply(mountQ)
    e.setFromQuaternion(pq)
    c.rotation = { x: e.x, y: e.y, z: e.z }
  }
}

/** Offset that drops the import clear of the target robot. */
function placementFor(targetRootId, parts, existing) {
  // Centre the import on its own parts first, so the offset is about the
  // weapon's middle rather than wherever its author left the origin.
  let cx = 0, cy = 0, cz = 0
  for (const o of parts) { cx += o.position.x; cy += o.position.y; cz += o.position.z }
  cx /= parts.length; cy /= parts.length; cz /= parts.length

  if (!targetRootId) return { dx: -cx, dy: -cy + 1, dz: -cz }

  const byId = new Map(existing.map(o => [o.id, o]))
  const members = assemblyMembers(targetRootId).map(id => byId.get(id)).filter(Boolean)
  if (!members.length) return { dx: -cx, dy: -cy + 1, dz: -cz }

  // Park it just beyond the robot's right-hand side, on the workplane.
  let maxX = -Infinity, tz = 0, ty = 0
  for (const o of members) {
    maxX = Math.max(maxX, o.position.x + Math.abs(o.scale?.x ?? 1))
    tz += o.position.z; ty = Math.max(ty, o.position.y)
  }
  tz /= members.length
  return { dx: maxX + 2.5 - cx, dy: Math.max(0.5, ty) - cy, dz: tz - cz }
}

/** Mean position of a set of parts — the pivot normalisation scales about. */
function centroid(parts) {
  let x = 0, y = 0, z = 0
  for (const o of parts) { x += o.position.x; y += o.position.y; z += o.position.z }
  const n = Math.max(1, parts.length)
  return { x: x / n, y: y / n, z: z / n }
}

/**
 * parentWorld⁻¹ × childWorld, from the stored transforms.
 *
 * Computed from the objects rather than from live meshes because at merge
 * time the meshes do not exist yet — the parts have only just been added to
 * the store. The editor's bond propagation reads exactly this matrix.
 */
export function relativeMatrixBetween(parent, child) {
  if (!parent || !child) return null
  const m = (o) => new THREE.Matrix4().compose(
    new THREE.Vector3(o.position.x, o.position.y, o.position.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(
      o.rotation?.x || 0, o.rotation?.y || 0, o.rotation?.z || 0)),
    new THREE.Vector3(o.scale?.x ?? 1, o.scale?.y ?? 1, o.scale?.z ?? 1),
  )
  return m(parent).invert().multiply(m(child)).toArray()
}

/** The largest imported part, by bounding volume — the weapon's body. */
function biggest(copies) {
  let best = copies[0]?.id || null, vol = -1
  for (const c of copies) {
    const v = Math.abs((c.scale?.x ?? 1) * (c.scale?.y ?? 1) * (c.scale?.z ?? 1))
    if (v > vol) { vol = v; best = c.id }
  }
  return best
}

/**
 * Pins the preset's sketch wrote to, read from its code rather than guessed.
 * Used to tell the player what to wire, never to rewrite their program.
 */
export function pinsUsedBy(data) {
  const code = String(data?.electronics?.code || '')
  if (!code) return []
  const pins = new Set()
  for (const m of code.matchAll(/\b(?:pinMode|digitalWrite|analogWrite)\s*\(\s*(\d+)/g)) pins.add(+m[1])
  for (const m of code.matchAll(/\.attach\s*\(\s*(\d+)/g)) pins.add(+m[1])
  return [...pins].sort((a, b) => a - b)
}
