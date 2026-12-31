// ─────────────────────────────────────────────────────────────────────────────
// Robot configuration transfer (spec §4).
//
// A player's robot crosses the network as a DESCRIPTION, never as physics. The
// client says "a 2×0.6×3 iron box here, an aluminium plate there, an autocannon
// bolted to the nose"; the SERVER works out what that weighs, how much
// punishment it takes and what its weapon does, using the same registries the
// editor uses.
//
// WHAT IS STRIPPED, AND WHY
// Anything a client could lie about to win is removed before the server looks
// at it — mass overrides, durability, weapon damage, motor power. A robot that
// claimed `physics.mass = 0.01` would be unpushable; one that claimed a
// 10,000-damage autocannon would one-shot anything. So the payload carries only
// SHAPE, PLACEMENT, MATERIAL and ASSET IDENTITY, and every physical quantity is
// recomputed server-side. This is not belt-and-braces: it is the only thing
// standing between a public match and a trivial cheat.
//
// Geometry is sent only for shapes the other side cannot look up (something the
// player cut, joined or imported), as a bounded list of quantised points. The
// server never builds it: collisions use the measured boxes.
// ─────────────────────────────────────────────────────────────────────────────

import { isProfileId } from '../combat/battleProfiles.js'
import { MOTORS } from '../utils/motors.js'
import { ROBOT_SCHEMA_VERSION, LIMITS } from './protocol.js'
import { buildMaterial } from '../combat/buildMaterials.js'
import { isWeaponType } from '../combat/weaponRegistry.js'
import { contactWeapon, partRole } from '../combat/contactWeapons.js'
import MASS from '../combat/weaponMass.json'

// Scene-object fields that may cross the wire. An allowlist, not a blocklist:
// a field added to the editor later cannot leak into the protocol by accident.
const PART_FIELDS = ['id', 'name', 'type', 'position', 'rotation', 'scale', 'color', 'material',
                     'visible', 'modelKey', 'armorSide', 'critical', 'breakable', 'wheel', 'front',
                     'weaponId', 'weaponAssembly', 'weaponPart', 'geo', 'attach', 'battleProfile',
                     'deform', 'fillet', 'filletSegments', 'filletMode', 'filletAxis', 'filletCorners',
                     'textContent', 'textSize', 'textHeight', 'teeth', 'module', 'faceWidth', 'bore', 'variant']
// Plain shape settings: numbers, short words, small lists. Nothing executable.
const SHAPE_FIELDS = PART_FIELDS.slice(PART_FIELDS.indexOf('attach'))

// The ONLY physics sub-fields that survive. `material` is a choice the player
// made; `collider` is a shape hint. Everything else — mass, servo tuning,
// joint limits, durability — is recomputed or ignored.
const PHYSICS_FIELDS = ['material', 'collider', 'motor', 'casing']   // motor + casing set battle speed and weight; the server checks both

const num = (v) => (Number.isFinite(+v) ? +v : 0)
const vec = (v, d = 0) => ({ x: num(v?.x ?? d), y: num(v?.y ?? d), z: num(v?.z ?? d) })
const finiteVec = (v) => v && [v.x, v.y, v.z].every(n => Number.isFinite(n) && Math.abs(n) < 1e6)

// Field allowlists are exported so the client serializer (serializeRobot.js)
// builds exactly what this validator accepts. Keeping them here means the
// server owns the contract; the client cannot widen it.
export { PART_FIELDS, PHYSICS_FIELDS }

/**
 * Validate and clean an untrusted payload.
 * Returns { ok: true, robot } or { ok: false, reason } with a message simple
 * enough to show a child (spec §4: "simple actionable messages").
 */
export function sanitizeRobotPayload(payload) {
  if (!payload || typeof payload !== 'object') return bad('That robot could not be read.')
  if (payload.schema !== ROBOT_SCHEMA_VERSION) {
    return bad('That robot was made with a different version of Constructa. Update and try again.')
  }
  const parts = Array.isArray(payload.parts) ? payload.parts : null
  if (!parts || !parts.length) return bad('That robot has no parts.')
  if (parts.length > LIMITS.maxPartsPerRobot) {
    return bad(`That robot has too many parts (${parts.length}). The limit is ${LIMITS.maxPartsPerRobot}.`)
  }

  const seen = new Set()
  const clean = []
  for (const raw of parts) {
    if (!raw || typeof raw !== 'object') return bad('One of the parts could not be read.')
    const id = typeof raw.id === 'string' && raw.id.length && raw.id.length < 80 ? raw.id : null
    if (!id) return bad('One of the parts has no name.')
    if (seen.has(id)) return bad('That robot has two parts with the same id — re-save it and try again.')
    seen.add(id)
    if (typeof raw.type !== 'string' || !raw.type.length || raw.type.length > 60) {
      return bad('One of the parts is of an unknown kind.')
    }

    const p = {
      id,
      name: typeof raw.name === 'string' ? raw.name.slice(0, 60) : id,
      type: raw.type,
      position: vec(raw.position),
      rotation: vec(raw.rotation),
      // A zero or negative scale makes a degenerate collider; a vast one is an
      // arena-blocking wall. Both are clamped rather than rejected, so a mildly
      // odd robot still plays.
      scale: {
        x: clampScale(raw.scale?.x), y: clampScale(raw.scale?.y), z: clampScale(raw.scale?.z),
      },
      color: typeof raw.color === 'string' ? raw.color.slice(0, 32) : '#9ca3af',
      visible: raw.visible !== false,
    }
    if (!finiteVec(p.position) || !finiteVec(p.rotation)) return bad('One of the parts is in an impossible place.')

    if (typeof raw.modelKey === 'string') p.modelKey = raw.modelKey.slice(0, 60)
    if (typeof raw.armorSide === 'string') p.armorSide = raw.armorSide.slice(0, 10)
    if (typeof raw.critical === 'string') p.critical = raw.critical.slice(0, 20)
    if (raw.breakable === false) p.breakable = false
    if (typeof raw.front === 'string') p.front = raw.front.slice(0, 10)
    for (const f of SHAPE_FIELDS) { const v = plain(raw[f]); if (v !== undefined) p[f] = v }
    if (raw.geo) {
      const g = cleanGeo(raw.geo)
      if (!g) return bad(`“${p.name}” could not be sent. Try a simpler shape.`)
      p.geo = g
    }
    if (contactWeapon(raw.weaponId)) p.weaponId = raw.weaponId
    if (isProfileId(raw.battleProfile)) p.battleProfile = raw.battleProfile
    if (typeof raw.weaponAssembly === 'string') p.weaponAssembly = raw.weaponAssembly.slice(0, 80)
    if (typeof raw.weaponPart === 'string') p.weaponPart = raw.weaponPart.slice(0, 20)
    if (raw.wheel && typeof raw.wheel === 'object') {
      p.wheel = {
        size: str(raw.wheel.size), tread: str(raw.wheel.tread), gear: str(raw.wheel.gear),
      }
    }

    // Material must be one WE know. An unknown key silently becomes the
    // default rather than being rejected: a newer client offering a material
    // this server has not got should still be able to play.
    const mat = raw.physics?.material
    if (typeof mat === 'string' && mat.length < 24 && buildMaterial(mat)) p.physics = { material: mat }
    // The chosen motor, only if it is one of ours: it sets the battle speed.
    const motor = raw.physics?.motor
    if (typeof motor === 'string' && Object.hasOwn(MOTORS, motor)) p.physics = { ...p.physics, motor }

    const casing = raw.physics?.casing
    if (casing === 'aluminium' || casing === 'iron') p.physics = { ...p.physics, casing }

    clean.push(p)
  }

  // A weapon's pieces weigh what that weapon weighs, whoever sends it.
  const weaponOf = new Map(clean.filter(p => p.weaponId).map(p => [p.id, p.weaponId]))
  for (const p of clean) {
    const m = p.type === 'csg' && MASS[p.weaponId || weaponOf.get(p.weaponAssembly)]?.[partRole(p)]
    if (m) p.physics = { ...p.physics, mass: m }
  }

  const ids = new Set(clean.map(p => p.id))
  const rootId = typeof payload.rootId === 'string' && ids.has(payload.rootId) ? payload.rootId : clean[0].id

  // The bond matrix is carried through so the OTHER player's client can rebuild
  // this robot as one assembly. It is validated as 16 finite numbers rather
  // than trusted: a malformed matrix would be applied to a mesh transform.
  const bonds = (Array.isArray(payload.bonds) ? payload.bonds : [])
    .filter(b => b && ids.has(b.parentId) && ids.has(b.childId) && b.parentId !== b.childId)
    .slice(0, LIMITS.maxPartsPerRobot * 2)
    .map(b => ({
      parentId: b.parentId,
      childId: b.childId,
      relativeMatrix: mat16(b.relativeMatrix),
      contactLocalNormal: finiteVec(b.contactLocalNormal) ? vec(b.contactLocalNormal) : null,
      contactLocalCenter: finiteVec(b.contactLocalCenter) ? vec(b.contactLocalCenter) : null,
      ...(b.attach ? { attach: true } : {}),
    }))

  const attachments = {}
  const rawAttach = payload.attachments && typeof payload.attachments === 'object' ? payload.attachments : {}
  for (const [childId, motorId] of Object.entries(rawAttach)) {
    if (ids.has(childId) && ids.has(motorId) && childId !== motorId) attachments[childId] = motorId
  }

  const weapons = clean.filter(p => isWeaponType(p.type)).map(p => p.type)

  return {
    ok: true,
    robot: {
      schema: ROBOT_SCHEMA_VERSION,
      rootId,
      name: typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim().slice(0, 40)
        : 'Robot',
      parts: clean, bonds, attachments, weapons,
      body: cleanBody(payload.body, clean),
    },
  }
}

/**
 * The robot's solid shape as its owner's screen measured it: the chassis box, and
 * where each contact weapon's parts sit inside it. Only placement is taken;
 * what a weapon is, weighs and does comes from the server's own tables. Bounded,
 * so a doctored payload cannot make a pinprick target or an arena-wide hammer.
 */
function cleanBody(raw, parts) {
  if (!raw || typeof raw !== 'object') return null
  const root = parts.reduce((b, p) => (p.type === 'box' && p.scale.x * p.scale.y * p.scale.z > b.scale.x * b.scale.y * b.scale.z ? p : b), parts[0])
  const side = (v, min) => Math.max(0.3, Math.min(23, Math.max(num(v), min)))
  const floor = Math.min(root.scale.x, root.scale.z) * 0.7
  const half = { x: side(raw.half?.x, floor), y: side(raw.half?.y, root.scale.y * 0.5), z: side(raw.half?.z, floor) }
  const ids = parts.map(p => p.weaponId).filter(Boolean)
  const weapons = []
  for (const w of (Array.isArray(raw.weapons) ? raw.weapons : []).slice(0, 4)) {
    const at = ids.indexOf(w?.weaponId)
    if (at < 0) continue
    ids.splice(at, 1)                               // it must really be on the robot
    const frames = {}
    for (const [role, m] of Object.entries(w.frames || {}).slice(0, 8)) {
      const t = mat16(m)
      if (!t || role.length > 20) continue
      const size = Math.hypot(t[0], t[1], t[2])
      if (size < 0.05 || size > 1.6 || Math.hypot(t[12], t[13], t[14]) > 40) continue
      frames[role] = t
    }
    const known = new Set(parts.map(p => p.id)), wIds = {}
    for (const [role, id] of Object.entries(w.ids || {}).slice(0, 8)) if (role.length <= 20 && known.has(id)) wIds[role] = id
    weapons.push({ weaponId: w.weaponId, frames, ids: wIds })
  }
  // Where each part sits, for deciding which one a hit lands on.
  const all = new Set(parts.map(p => p.id)), boxes = []
  for (const b of (Array.isArray(raw.parts) ? raw.parts : []).slice(0, parts.length)) {
    if (!all.has(b?.id) || !finiteVec(b.c) || !finiteVec(b.h)) continue
    const c = vec(b.c), h = vec(b.h)
    if (Math.hypot(c.x, c.y, c.z) > 40) continue
    for (const k of ['x', 'y', 'z']) h[k] = Math.max(0.02, Math.min(23, Math.abs(h[k])))
    all.delete(b.id)
    boxes.push({ id: b.id, c, h, parent: typeof b.parent === 'string' ? b.parent : null, wheel: !!b.wheel })
  }
  return { half, comY: Math.max(-0.6, Math.min(0.6, num(raw.comY))), weapons, parts: boxes }
}

/** Quantised triangles: base64 of 16-bit points, plus the scale and offset that undo it. */
function cleanGeo(g) {
  if (typeof g.v !== 'string' || g.v.length > 400_000 || !/^[A-Za-z0-9+/]+=*$/.test(g.v)) return null
  if (!finiteVec(g.s) || !finiteVec(g.o)) return null
  return { v: g.v, s: vec(g.s), o: vec(g.o) }
}

function plain(v, depth = 0) {
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) < 1e5 ? v : undefined
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') return v.length <= 80 ? v : undefined
  if (!v || typeof v !== 'object' || depth > 2) return undefined
  if (Array.isArray(v)) return v.slice(0, 16).map(x => plain(x, depth + 1)).filter(x => x !== undefined)
  const out = {}
  for (const [k, x] of Object.entries(v).slice(0, 8)) { const y = plain(x, depth + 1); if (y !== undefined && k.length < 24 && k !== '__proto__') out[k] = y }
  return out
}

/** A 4×4 transform, or null. Applied to a mesh, so it is checked, not trusted. */
const mat16 = (m) =>
  (Array.isArray(m) && m.length === 16 && m.every(n => Number.isFinite(+n) && Math.abs(+n) < 1e6))
    ? m.map(Number)
    : null

/**
 * The payload as the arena's own opponent loader wants it. That loader already
 * materialises a robot from a project file for "fight an imported opponent", so
 * an online opponent reuses it instead of a second spawn path.
 */
export function payloadToProject(robot) {
  return {
    name: robot.name,
    objects: robot.parts.map(unpack),
    rigid: {
      bonds: Object.fromEntries(
        robot.bonds
          .filter(b => b.relativeMatrix)          // a bond with no matrix cannot be rebuilt
          .map((b, i) => [`nb${i}`, { id: `nb${i}`, ...b }]),
      ),
    },
    electronics: { attachments: { ...robot.attachments } },
  }
}

/** A sent shape, back as geometry the editor can load. */
export function unpack(p) {
  if (!p.geo) return p
  const raw = atob(p.geo.v), n = raw.length >> 1, pos = new Array(n)
  const s = [p.geo.s.x, p.geo.s.y, p.geo.s.z], o = [p.geo.o.x, p.geo.o.y, p.geo.o.z]
  for (let i = 0; i < n; i++) { const q = raw.charCodeAt(i * 2) | (raw.charCodeAt(i * 2 + 1) << 8); pos[i] = q * s[i % 3] + o[i % 3] }
  const nor = new Array(n).fill(0)
  for (let i = 0; i + 8 < n; i += 9) {
    const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2], bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2]
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z) || 1
    for (let k = 0; k < 9; k += 3) { nor[i + k] = x / l; nor[i + k + 1] = y / l; nor[i + k + 2] = z / l }
  }
  const attr = (array) => ({ itemSize: 3, type: 'Float32Array', array, normalized: false })
  const { geo: _geo, ...rest } = p
  return { ...rest, type: 'csg', geometryJSON: { metadata: { version: 4.6, type: 'BufferGeometry' }, type: 'BufferGeometry', data: { attributes: { position: attr(pos), normal: attr(nor) } } } }
}

const str = (v) => (typeof v === 'string' ? v.slice(0, 20) : undefined)
const clampScale = (v) => {
  const n = num(v)
  if (!(Math.abs(n) > 1e-3)) return 0.05          // degenerate → smallest sane
  return Math.max(0.05, Math.min(60, Math.abs(n)))
}
const bad = (reason) => ({ ok: false, reason })

/** Rough transfer size, for logging and the payload cap. */
export function payloadBytes(payload) {
  try { return JSON.stringify(payload).length } catch { return Infinity }
}
