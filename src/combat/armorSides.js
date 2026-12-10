import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { objectManager } from '../managers/ObjectManager.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { combatMass as effectiveMass } from '../managers/physics/MassCalculator.js'
import { isWeaponType } from './weaponRegistry.js'
import { robotFrame, resolveFront } from './robotFront.js'
import { BUILD_MATERIALS, BUILD_MATERIAL_KEYS, buildMaterial } from './buildMaterials.js'

// ─────────────────────────────────────────────────────────────────────────────
// Directional armour — which side of a robot a hit landed on, and how well that
// side is plated.
//
// Armour is NOT a separate abstract loadout: it is the plates you actually
// bolted on. A part's side is derived from where it really sits relative to the
// robot's centre, expressed in the robot's own frame (so it follows the declared
// front — robotFront.js — and the robot's rotation). The author can override it
// per part with `obj.armorSide` when the geometry is ambiguous.
//
// What a plate is made of comes from `obj.physics.material` — the SAME field the
// articulated-physics system already uses — so a steel plate is heavy here and
// heavy there. Mass flows from real volume × that density (MassCalculator), and
// the material's `resist` scales incoming armour damage on the side it covers.
//
// Nothing here mutates anything, and nothing here is per-frame: a profile is
// built once when a match starts.
// ─────────────────────────────────────────────────────────────────────────────

export const SIDES = ['front', 'left', 'right', 'rear', 'top']
export const SIDE_LABEL = { front: 'Front', left: 'Left', right: 'Right', rear: 'Rear', top: 'Top' }
// One-letter badges for the HUD and the builder card. NOT the first letter of
// the label: Right and Rear both start with R, and two pips reading "R" next to
// each other tell a player nothing. Rear is B, for back.
export const SIDE_GLYPH = { front: 'F', left: 'L', right: 'R', rear: 'B', top: 'T' }

// Local-frame outward normal of each side, in the ROBOT frame (local +Z = the
// declared front, +X = its left, +Y = up).
const SIDE_NORMAL = {
  front: new THREE.Vector3(0, 0, 1),
  rear:  new THREE.Vector3(0, 0, -1),
  left:  new THREE.Vector3(1, 0, 0),
  right: new THREE.Vector3(-1, 0, 0),
  top:   new THREE.Vector3(0, 1, 0),
}

// Armour materials are the BUILD materials — there is no separate armour
// material list. This used to restate density here with a comment saying it
// "must match robotics/materials.js", which is the kind of agreement that holds
// right up until someone edits one of them; it is now derived.
//
// `resist` multiplies incoming armour damage on a side this material covers
// (lower = tougher), computed from the material's impact resistance so a
// material cannot be tough in the builder and soft in the ring.
// What any plate is worth purely for being in the way, before its material is
// taken into account. Keeps the softest armour strictly better than bare metal.
const PLATE_BONUS = 0.9

export const ARMOR_MATERIALS = Object.fromEntries(
  BUILD_MATERIAL_KEYS.map((k) => {
    const m = BUILD_MATERIALS[k]
    return [k, {
      key: k,
      label: m.label,
      density: m.density,
      // A plate in the way helps even when it is only plastic, so the curve
      // starts at PLATE_BONUS rather than at 1.0 — at 1.0 a plastic plate
      // would have been worth exactly as much as bare metal, which is what the
      // first version of this got wrong. Floored so nothing is ever immune.
      resist: Math.max(0.25, PLATE_BONUS / Math.max(1, m.impactResist) ** 0.35),
      color: m.swatch,
    }]
  }),
)
export const ARMOR_MATERIAL_KEYS = Object.keys(ARMOR_MATERIALS)

/** Bare metal: no plate on that side at all. Full damage. */
export const BARE_RESIST = 1.0

export function armorMaterialOf(obj) {
  // Resolved through buildMaterial, so a plate saved as `steel` before `iron`
  // existed still counts as armour instead of silently becoming bare metal.
  return buildMaterial(obj?.physics?.material)?.key || null
}

/**
 * Which side of the robot a part sits on, from its real position relative to
 * the assembly centre, in the robot's own frame. An explicit `obj.armorSide`
 * always wins. Returns null when the part is too central to call (it is
 * structure, not a face plate).
 *
 * `top` is only chosen when a part is clearly above AND not strongly to one
 * side — a plate on the shoulder is side armour, not a roof.
 */
export function deriveSide(rootId, partId, ctx = null) {
  const byId = ctx?.byId || new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const obj = byId.get(partId)
  if (SIDES.includes(obj?.armorSide)) return obj.armorSide
  if (partId === rootId) return null                       // the chassis itself is not a face

  const c = ctx?.center || assemblyCenter(rootId)
  const q = ctx?.frame || robotFrame(rootId)
  const mesh = objectManager.getMesh(partId)
  if (!c || !q || !mesh) return null

  mesh.updateWorldMatrix(true, false)
  // Offset from the assembly centre, rotated into the robot's own frame.
  const d = mesh.getWorldPosition(new THREE.Vector3()).sub(c).applyQuaternion(q.clone().invert())
  const ext = ctx?.extent || { x: 1, y: 1, z: 1 }
  // Normalise by the robot's half-extents so a long robot's nose still reads as
  // "front" rather than being swamped by its length.
  const nx = d.x / Math.max(0.2, ext.x)
  const ny = d.y / Math.max(0.2, ext.y)
  const nz = d.z / Math.max(0.2, ext.z)
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz)
  if (Math.max(ax, ay, az) < 0.22) return null             // central: structure, not a face

  if (ay > ax && ay > az && ny > 0) return 'top'
  if (az >= ax) return nz > 0 ? 'front' : 'rear'
  return nx > 0 ? 'left' : 'right'
}

/** Mass-weighted centre of an assembly, in world space. */
export function assemblyCenter(rootId, ctx = null) {
  const byId = ctx?.byId || new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const out = new THREE.Vector3()
  let total = 0
  for (const id of assemblyMembers(rootId)) {
    const o = byId.get(id)
    const mesh = objectManager.getMesh(id)
    if (!o || !mesh) continue
    const m = Math.max(1e-4, effectiveMass(o))
    mesh.updateWorldMatrix(true, false)
    out.addScaledVector(mesh.getWorldPosition(new THREE.Vector3()), m)
    total += m
  }
  return total > 0 ? out.multiplyScalar(1 / total) : null
}

/** Half-extents of the assembly in the robot's own frame. */
export function assemblyExtent(rootId, frame = null) {
  const q = (frame || robotFrame(rootId))?.clone().invert()
  const c = assemblyCenter(rootId)
  if (!q || !c) return { x: 1, y: 1, z: 1 }
  const v = new THREE.Vector3()
  let x = 0.2, y = 0.2, z = 0.2
  for (const id of assemblyMembers(rootId)) {
    const mesh = objectManager.getMesh(id)
    if (!mesh) continue
    mesh.updateWorldMatrix(true, true)
    const box = new THREE.Box3().setFromObject(mesh, true)
    if (box.isEmpty()) continue
    for (const corner of boxCorners(box, v)) {
      const d = corner.clone().sub(c).applyQuaternion(q)
      x = Math.max(x, Math.abs(d.x)); y = Math.max(y, Math.abs(d.y)); z = Math.max(z, Math.abs(d.z))
    }
  }
  return { x, y, z }
}

function* boxCorners(box, v) {
  for (const sx of [box.min.x, box.max.x]) for (const sy of [box.min.y, box.max.y]) for (const sz of [box.min.z, box.max.z]) yield v.set(sx, sy, sz)
}

/**
 * The robot's armour by side: what is plated, with what, how heavy it is, and
 * the damage multiplier a hit on that side meets.
 *
 * A side with several plates takes the toughest material's resistance, softened
 * toward bare metal when the coverage is thin (one small plate on a big flank
 * should not make it immune). Coverage is plate mass relative to a reference
 * fraction of the robot's own mass — crude, but it scales with the build.
 */
export function armorProfile(rootId) {
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const frame = robotFrame(rootId)
  const center = assemblyCenter(rootId, { byId })
  const extent = assemblyExtent(rootId, frame)
  const ctx = { byId, frame, center, extent }

  const sides = {}
  for (const s of SIDES) sides[s] = { side: s, material: null, mass: 0, plates: 0, resist: BARE_RESIST, coverage: 0 }

  let robotMass = 0
  for (const id of assemblyMembers(rootId)) {
    const o = byId.get(id)
    if (!o) continue
    robotMass += effectiveMass(o)
    if (id === rootId || isWeaponType(o.type) || o.weaponAssembly || o.weaponId) continue    // chassis + guns are not plating
    const mat = armorMaterialOf(o)
    if (!mat) continue
    const side = deriveSide(rootId, id, ctx)
    if (!side) continue
    const rec = sides[side]
    rec.plates++
    rec.mass += effectiveMass(o)
    // Toughest material on the side wins.
    if (!rec.material || ARMOR_MATERIALS[mat].resist < ARMOR_MATERIALS[rec.material].resist) rec.material = mat
  }

  // Coverage → how much of that material's protection the side actually gets.
  const ref = Math.max(0.05, robotMass * 0.08)             // a "full" plate ≈ 8% of the robot
  for (const s of SIDES) {
    const rec = sides[s]
    if (!rec.material) continue
    rec.coverage = Math.min(1, rec.mass / ref)
    const full = ARMOR_MATERIALS[rec.material].resist
    rec.resist = BARE_RESIST + (full - BARE_RESIST) * rec.coverage
  }

  return { rootId, sides, robotMass, front: resolveFront(rootId).front, armorMass: SIDES.reduce((n, s) => n + sides[s].mass, 0) }
}

/**
 * Which side a hit travelling along `dir` (world, the direction of travel) landed
 * on, given the robot's live frame quaternion. Falls back to the hit POINT
 * relative to the robot centre when no direction is available.
 */
export function sideOfHit(frameQuat, dir, hitPoint = null, center = null) {
  if (!frameQuat) return null
  const inv = frameQuat.clone().invert()
  let v = null
  if (dir && Number.isFinite(dir.x)) {
    // A shot travelling +Z hits the REAR of a robot facing +Z, so negate: the
    // surface normal it struck points back along the incoming path.
    v = new THREE.Vector3(-dir.x, -dir.y, -dir.z)
  } else if (hitPoint && center) {
    v = new THREE.Vector3(hitPoint.x - center.x, hitPoint.y - center.y, hitPoint.z - center.z)
  }
  if (!v || v.lengthSq() < 1e-8) return null
  v.normalize().applyQuaternion(inv)

  let best = null, bd = -Infinity
  for (const s of SIDES) {
    const d = v.dot(SIDE_NORMAL[s])
    if (d > bd) { bd = d; best = s }
  }
  // A glancing hit from above only counts as `top` when it is genuinely steep.
  if (best === 'top' && bd < 0.5) {
    best = null; bd = -Infinity
    for (const s of SIDES) {
      if (s === 'top') continue
      const d = v.dot(SIDE_NORMAL[s])
      if (d > bd) { bd = d; best = s }
    }
  }
  return best
}
