import { balanceRam } from './battleBalance.js'
// ─────────────────────────────────────────────────────────────────────────────
// How a battle robot's body behaves: its solid shape, its drive, how it stays on
// its wheels, and recovery. Pure Rapier (the module is passed in), so the
// browser's arena and the battle server run exactly the same thing.
// ─────────────────────────────────────────────────────────────────────────────

export const GRAVITY = 196.2        // su/s² (1 su = 5 cm)
export const SUBSTEP = 1 / 120      // s. Fine enough that a fast arm cannot skip through.
export const TICK = 1 / 60          // s. One game step = two SUBSTEPs, in the browser and on the server.
export const TIP_ANGLE = 1.05       // rad (~60°): past this it is going over, unaided

// ── Collision groups ((memberships << 16) | filter) ─────────────────────────
// bit 0 chassis · 1 debris · 2 floor · 4 walls · 5 outline · 8–15 weapons of robot 0–7
const CHASSIS = 0x0001, FLOOR = 0x0004, WALL = 0x0010, OUTLINE = 0x0020
const g = (m, f) => ((m << 16) | f) >>> 0
const bit = (i) => 1 << (8 + (i % 8))
export const GROUPS = {
  chassis: g(CHASSIS, 0xFFFF),
  // A robot's overall outline: shots and sight lines meet it, nothing solid does,
  // another robot's outline included (its filter is a bit only a query carries).
  outline: g(OUTLINE, 0x0040),
  floor: g(FLOOR, 0xFFFF),
  wall: g(WALL, 0xFFFF),
  // A weapon touches every chassis and every OTHER robot's weapons. Its own
  // mount is excluded by the joint. Arms ignore the floor, so a hammer swing
  // cannot vault its own robot; the fixed parts do stand on it.
  arm: (i) => g(bit(i), CHASSIS | WALL | (0xFF00 & ~bit(i))),
  mount: (i) => g(bit(i), CHASSIS | WALL | FLOOR | (0xFF00 & ~bit(i))),
  // Shots, sight lines and the camera: not debris, not weapons.
  query: g(0xFFFF, 0x00FD),
}

/**
 * The chassis: its box with the bottom edges cut away. A robot stands on wheels,
 * so its belly clears the floor at the edges; a square-bottomed block would give
 * a flipper or a fork nothing to get under.
 */
export function chassisDesc(R, half) {
  const { x, y, z } = half
  const c = Math.min(0.8, y * 0.7, Math.min(x, z) * 0.3), up = -y + c * 0.75
  const pts = []
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) pts.push(sx * (x - c), -y, sz * (z - c), sx * x, up, sz * z, sx * x, y, sz * z)
  }
  return (R.ColliderDesc.convexHull(new Float32Array(pts)) || R.ColliderDesc.cuboid(x, y, z))
    .setFriction(0.9).setRestitution(0.2)
}

const K3 = ['x', 'y', 'z']
const MAX_PIECES = 10
const union = (a, b) => {
  const c = {}, h = {}
  for (const k of K3) { const lo = Math.min(a.c[k] - a.h[k], b.c[k] - b.h[k]), hi = Math.max(a.c[k] + a.h[k], b.c[k] + b.h[k]); c[k] = (lo + hi) / 2; h[k] = (hi - lo) / 2 }
  return { c, h }
}
const vol = (b) => b.h.x * b.h.y * b.h.z

/** The outline of some boxes seen from above, as a convex ring of [x, z]. */
function footprint(boxes) {
  const P = boxes.flatMap(b => [[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([i, k]) => [b.c.x + i * b.h.x, b.c.z + k * b.h.z])).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const side = (list) => {
    const out = []
    for (const p of list) {
      while (out.length > 1) { const a = out[out.length - 2], b = out[out.length - 1]; if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-6) break; out.pop() }
      out.push(p)
    }
    out.pop()
    return out
  }
  return [...side(P), ...side([...P].reverse())]
}

/**
 * The boxes a robot is solid in, in its body's frame: first its base (its
 * outline seen from above, one wheel-edge high), then one box per part you can see. One box
 * round the whole robot is solid where the robot is empty: robots on their roof,
 * or lying on each other, were held up by its corners, in mid-air.
 * `boxes` = [{ c, h }] of the solid parts · `at` = the centre of their outline.
 * Returns { base: {c,h,points}, parts: [{c,h}] }; no parts = the outline is the shape.
 */
export function chassisPieces(half, boxes, at = { x: 0, y: 0, z: 0 }) {
  const c = Math.min(0.8, half.y * 0.7, Math.min(half.x, half.z) * 0.3), floor = at.y - half.y, up = floor + c * 0.75
  const top = Math.min(at.y + half.y, up + 0.3)
  let list = []
  const seen = []
  for (const b of boxes || []) {
    const q = { c: {}, h: {} }
    let ok = true
    for (const k of K3) {
      // Inside the outline, and never below the cut-away edge the base already has.
      const lo = Math.max(b.c[k] - b.h[k], k === 'y' ? up : at[k] - half[k]), hi = Math.min(b.c[k] + b.h[k], at[k] + half[k])
      if (!(hi - lo > 0.02)) { ok = false; break }
      q.c[k] = (lo + hi) / 2; q.h[k] = Math.max(0.05, (hi - lo) / 2)
    }
    if (ok) seen.push(q)
    if (ok && q.c.y + q.h.y > top) list.push(q)
  }
  list.sort((a, b) => vol(b) - vol(a))
  const inside = (a, b) => K3.every(k => a.c[k] - a.h[k] >= b.c[k] - b.h[k] - 0.1 && a.c[k] + a.h[k] <= b.c[k] + b.h[k] + 0.1)
  list = list.filter((a, i) => !list.some((b, j) => j < i && inside(a, b)))
  // A robot of many small parts: join the pairs that add the least empty space.
  while (list.length > MAX_PIECES) {
    let best = Infinity, bi = 0, bj = 1
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const w = vol(union(list[i], list[j])) - vol(list[i]) - vol(list[j]); if (w < best) { best = w; bi = i; bj = j } }
    const u = union(list[bi], list[bj])
    list = list.filter((b, i) => i !== bi && i !== bj && !inside(b, u)); list.push(u)
  }
  const full = { c: { ...at }, h: { ...half } }
  // One part that fills the outline (a plain box robot), or nothing known: the outline itself.
  if (!list.length || (list.length === 1 && list[0].h.x > half.x * 0.97 && list[0].h.z > half.z * 0.97 && list[0].c.y + list[0].h.y > at.y + half.y * 0.97)) return { base: full, parts: [] }
  const points = [], pull = (v, o) => v - Math.sign(v - o) * Math.min(c, Math.abs(v - o))
  for (const [x, z] of footprint(seen)) points.push([pull(x, at.x), floor, pull(z, at.z)], [x, up, z], [x, top, z])
  return { base: { c: { x: at.x, y: (floor + top) / 2, z: at.z }, h: { x: half.x, y: (top - floor) / 2, z: half.z }, points }, parts: list }
}

/**
 * Give a robot's body its solid shape (and again, smaller, when parts come off).
 * The body's first collider only carries the mass; everything here is massless.
 * Sets r.solid (what can be bumped into) and r.hulls (the same, as boxes).
 */
export function fitChassis(R, world, body, r, half, boxes, at) {
  const { base, parts } = chassisPieces(half, boxes, at)
  const add = (desc, groups, events = true) => {
    desc.setDensity(0).setCollisionGroups(groups)
    if (events) desc.setActiveEvents(R.ActiveEvents.COLLISION_EVENTS)
    return world.createCollider(desc, body)
  }
  const old = r.solid || [], c = at || { x: 0, y: 0, z: 0 }
  body.collider(0).setCollisionGroups(0)
  r.solid = [add(chassisDesc(R, half).setTranslation(c.x, c.y, c.z), parts.length ? GROUPS.outline : GROUPS.chassis, !parts.length)]
  if (parts.length) {
    const b = R.ColliderDesc.convexHull(new Float32Array(base.points.flat())) || chassisDesc(R, base.h).setTranslation(base.c.x, base.c.y, base.c.z)
    r.solid.push(add(b.setFriction(0.9).setRestitution(0.2), GROUPS.chassis))
    for (const p of parts) r.solid.push(add(R.ColliderDesc.cuboid(p.h.x, p.h.y, p.h.z).setTranslation(p.c.x, p.c.y, p.c.z).setFriction(0.9).setRestitution(0.2), GROUPS.chassis))
  }
  for (const o of old) world.removeCollider(o, true)
  r.hulls = [base, ...parts]
}

/**
 * "Two robots have just met", once per meeting however many pieces of them touch:
 * Rapier reports each pair of pieces on its own. meet() → true for the first.
 */
export class Meetings {
  constructor() { this.pairs = new Map() }
  meet(world, a, b, h1, h2, started) {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`, id = h1 < h2 ? `${h1}:${h2}` : `${h2}:${h1}`
    let set = this.pairs.get(key)
    if (!started) { set?.delete(id); return false }
    if (!set) this.pairs.set(key, set = new Map())
    // A piece that was removed while touching never says goodbye.
    for (const [k, [x, y]] of set) if (!world.getCollider(x) || !world.getCollider(y)) set.delete(k)
    set.set(id, [h1, h2])
    return set.size === 1
  }
  clear() { this.pairs.clear() }
}

// ── Orientation ─────────────────────────────────────────────────────────────
/** A local axis in world space. */
export function axisOf(q, x, y, z) {
  const tx = 2 * (q.y * z - q.z * y), ty = 2 * (q.z * x - q.x * z), tz = 2 * (q.x * y - q.y * x)
  return { x: x + q.w * tx + q.y * tz - q.z * ty, y: y + q.w * ty + q.z * tx - q.x * tz, z: z + q.w * tz + q.x * ty - q.y * tx }
}
/** Angle from upright. */
export const tiltOf = (q) => Math.acos(Math.max(-1, Math.min(1, 1 - 2 * (q.x * q.x + q.z * q.z))))

/** Is the lowest corner clear of the floor? */
export const airborne = (body, r) => lowestY(body, r) > 0.4

/** Height of the robot's lowest corner: of its real shape when known (r.hulls), else its outline (r.half). */
export function lowestY(body, r) {
  const q = body.rotation(), p = body.translation()
  const a = 2 * (q.x * q.y + q.w * q.z), b = 1 - 2 * (q.x * q.x + q.z * q.z), c = 2 * (q.y * q.z - q.w * q.x)
  const A = Math.abs(a), B = Math.abs(b), C = Math.abs(c)
  if (!r.hulls) return p.y - (A * r.half.x + B * r.half.y + C * r.half.z)
  let low = Infinity
  for (const { c: o, h, points } of r.hulls) {
    if (points) for (const p of points) low = Math.min(low, a * p[0] + b * p[1] + c * p[2])
    else low = Math.min(low, a * o.x + b * o.y + c * o.z - (A * h.x + B * h.y + C * h.z))
  }
  return p.y + low
}

/**
 * 0..1 of the wheels' grip. Wheels only push while they are on the floor: a
 * robot that is over, in the air, carried, or freshly hit has lost some or all.
 */
export function traction(body, r, now) {
  if (tiltOf(body.rotation()) > TIP_ANGLE || now < (r.slipUntil || 0) || airborne(body, r)) return 0
  if (now < (r.carriedUntil || 0)) return 0.15
  return r.gripped ? 0.35 : 1
}

/**
 * Chassis (0.9) on arena floor (0.8), Rapier's default Average rule. The body
 * slides on its hull, so this friction brakes it every step.
 */
export const DRIVE_MU = 0.85

/**
 * Drive toward the asked-for speed and turn rate. Local +Z is forward.
 *
 * The push also carries the floor friction it must overcome (μ·g·dt per kg,
 * along the commanded direction, scaled by how much grip the robot has). Both
 * the push and friction grow with mass, but the speed-error term shrinks as
 * robots get heavier, so without this every robot above ~17 kg could not start
 * moving at all. With it the robot settles at maxSpeed, so the stat is its real
 * top speed: a heavy robot is slow, never stuck. dt = the time this push covers
 * (one browser frame, one server tick).
 */
export function drive(body, r, input, { maxSpeed, accel, turn, turnGain, pull = 0, dt = 1 / 60, hold = 1 }) {
  const f = axisOf(body.rotation(), 0, 0, 1), v = body.linvel(), m = r.mass || body.mass()
  r.driving = Math.abs(input.fwd || 0) > 0.05 || Math.abs(input.turn || 0) > 0.05   // wheelRoll: only its own drive
  const ff = input.fwd ? Math.sign(input.fwd) * Math.min(1, Math.abs(input.fwd)) * DRIVE_MU * GRAVITY * Math.min(dt, 1 / 20) * m * hold : 0
  body.applyImpulse({ x: (f.x * input.fwd * maxSpeed - v.x) * m * accel + f.x * ff, y: 0, z: (f.z * input.fwd * maxSpeed - v.z) * m * accel + f.z * ff }, true)
  const want = -input.turn * turn + input.fwd * pull
  body.applyTorqueImpulse({ x: 0, y: (want - body.angvel().y) * (r.inertiaY || m) * turnGain, z: 0 }, true)
}

/**
 * Help an ordinary robot stay level while its wheels are down. It is a stand-in
 * for suspension, so it stops the moment the robot is in the air, being lifted,
 * or past the tipping point: nothing ever rights a robot that has gone over.
 * Returns the tilt.
 */
export function upright(body, r, dt, now, { k, c, min }) {
  const q = body.rotation(), tilt = tiltOf(q)
  // How long it has been lying (or standing) on something: see beginRecover.
  r.restFor = Math.abs(body.linvel().y) < REST_SPEED ? (r.restFor || 0) + dt : 0
  if (tilt > TIP_ANGLE || now < (r.carriedUntil || 0) || airborne(body, r)) return tilt
  if (r.driving && !r.near && now >= (r.slipUntil || 0)) wheelRoll(body, r, dt)
  r.driving = false   // drive() sets it again next step
  const assist = Math.max(min, (1 - r.comFrac) * Math.min(1, 0.55 + 0.45 * r.stance))
  const up = axisOf(q, 0, 1, 0), w = body.angvel(), I = (r.tipInertia || r.mass) * assist * dt
  body.applyTorqueImpulse({ x: (-up.z * k - w.x * c) * I, y: 0, z: (up.x * k - w.z * c) * I }, true)
  return tilt
}

/**
 * The roll a robot's WHEELS put on it, in place of the roll its hull makes.
 *
 * The body slides on its hull, so while it turns the floor's full sliding
 * friction (μ·m·g) acts at the floor, under a drive that pushes at the centre:
 * that is a roll torque no wheeled robot has, and it put a cube on its side in
 * half a second of steering. Wheels only take the sideways force the turn
 * actually needs (m·v·ω, toward the centre of the turn), so: cancel the hull's
 * friction torque, add the real cornering torque. A tall, narrow robot taking a
 * fast turn still rolls; a hit, a lift or a fall is untouched (the caller skips
 * this while the robot is knocked loose, carried, in the air, or up against the
 * other robot, where every push, lift and flip keeps the physics it always had).
 * Also the trip on a hard start: the same floor friction under a drive pushing
 * at the centre pitched a tall robot onto its nose.
 */
export function wheelRoll(body, r, dt) {
  const p = body.translation(), v = body.linvel(), w = body.angvel(), m = r.mass || body.mass()
  const com = body.worldCom ? body.worldCom() : p
  const h = Math.max(0, com.y - lowestY(body, r))
  // Wheels on a level floor only: once something is tipping the robot (a
  // flipper, forks, a hit, a kerb) its own physics takes over, untouched.
  const tilt = tiltOf(body.rotation()), level = 1 - Math.min(1, Math.max(0, (tilt - 0.15) / 0.2))
  if (h <= 0 || level <= 0) return
  // Torque of a force F at the floor under the centre, r = (0,-h,0): r×F = (-h·Fz, 0, h·Fx).
  // The hull's slide over the floor (its rocking is the robot tipping, which
  // is left to the physics).
  const sx = v.x, sz = v.z, slip = Math.hypot(sx, sz)
  let tx = 0, tz = 0
  if (slip > 1e-3) {
    // Sliding friction F = -f·ŝ; add the opposite of its torque.
    const f = DRIVE_MU * GRAVITY * m * dt * Math.min(1, slip / 0.5), Fx = -f * sx / slip, Fz = -f * sz / slip
    tx += h * Fz
    tz -= h * Fx
  }
  // The real cornering force at the floor, toward the turn's centre: m·(ω × v).
  const Cx = m * w.y * v.z * dt, Cz = -m * w.y * v.x * dt
  tx += -h * Cz
  tz += h * Cx
  body.applyTorqueImpulse({ x: tx * level, y: 0, z: tz * level }, true)
}

/**
 * Flag robots that are up against another one (r.near), so wheelRoll leaves
 * pushing, lifting and flipping alone. entries = [[r, position], ...].
 */
export function markNear(entries) {
  for (const [r] of entries) r.near = false
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const [a, pa] = entries[i], [b, pb] = entries[j]
    // radius is the chassis only; weapons reach about a chassis further.
    if (Math.hypot(pa.x - pb.x, pa.z - pb.z) < ((a.radius || 3) + (b.radius || 3)) * 2.5) a.near = b.near = true
  }
}

// ── Ramming ─────────────────────────────────────────────────────────────────
/**
 * Damage from two robots colliding: the momentum actually exchanged (reduced
 * mass × closing speed), so it is dominated by the lighter of the two.
 */
export function ramDamage(closing, ma, mb) {
  if (closing < 6) return 0
  const mu = (ma * mb) / Math.max(1e-3, ma + mb)
  return balanceRam(1.1 * (closing - 6) * Math.max(0.35, Math.min(2.5, mu / 4)))
}

// ── Recovery ────────────────────────────────────────────────────────────────
export const RECOVER_COOLDOWN = 5   // s
const RECOVER_TIME = 0.5            // s
// Recovery is only for a robot that has LANDED. Falling passes through 'not
// moving up or down' for about 30 ms at the top; lying down lasts.
const REST_SPEED = 3                // su/s
const REST_TIME = 0.1               // s

/** The nearest clear floor: inside the walls, off the pits, inside nobody. */
export function safeSpot(r, p, others, { half, pitInner = null }) {
  const rad = Math.min(r.radius, half / 2), lim = half - rad - 0.6
  const inPit = (x, z) => pitInner != null && Math.abs(x) > pitInner - rad * 0.8 && Math.abs(z) > pitInner - rad * 0.8
  const clamp = (v) => Math.max(-lim, Math.min(lim, v))
  const step = Math.max(1, rad / 4)                // a big robot needs a wider look
  for (let n = 0; n <= 10; n++) {
    const d = n * step
    for (let i = 0; i < (d ? 12 : 1); i++) {
      const a = (i / 12) * Math.PI * 2, x = clamp(clamp(p.x) + Math.cos(a) * d), z = clamp(clamp(p.z) + Math.sin(a) * d)
      if (!inPit(x, z) && others.every(o => Math.hypot(o.x - x, o.z - z) > (o.radius + rad) * 0.8)) return { x, y: r.half.y + 0.1, z }
    }
  }
  return null
}

/**
 * Begin setting an overturned robot back on its wheels, where it lies. It gives
 * nothing back: damage, lost parts and cooldowns stay. false = not allowed.
 */
export function beginRecover(body, r, now, others, arena) {
  if (r.recover || now < (r.flipReadyAt || 0) || tiltOf(body.rotation()) < 0.8) return false
  if ((r.restFor ?? REST_TIME) < REST_TIME) return false     // still in the air: gravity first
  const p = body.translation()
  // Nothing under it to be set down on: it is over a pit, going down one, or out.
  if (p.y < 0 || Math.abs(p.x) > arena.half || Math.abs(p.z) > arena.half) return false
  if (arena.pitInner != null && Math.abs(p.x) > arena.pitInner && Math.abs(p.z) > arena.pitInner) return false
  const spot = safeSpot(r, p, others, arena)
  if (!spot) return false
  const b = body.rotation(), q0 = { x: b.x, y: b.y, z: b.z, w: b.w }
  let f = axisOf(q0, 0, 0, 1)
  if (Math.hypot(f.x, f.z) < 0.2) f = axisOf(q0, 0, 1, 0)
  const yaw = Math.atan2(f.x, f.z)
  r.recover = { at: now, q0, q1: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, p0: { x: p.x, y: p.y, z: p.z }, p1: spot }
  r.flipReadyAt = now + RECOVER_COOLDOWN * 1000
  return true
}

const XYZW = ['x', 'y', 'z', 'w']
export function stepRecover(body, r, now) {
  const c = r.recover, t = Math.min(1, (now - c.at) / (RECOVER_TIME * 1000)), e = t * t * (3 - 2 * t)
  const lift = Math.sin(Math.PI * e) * Math.max(1, r.half.y * 1.2)
  const s = XYZW.reduce((n, k) => n + c.q0[k] * c.q1[k], 0) < 0 ? -1 : 1
  const q = {}
  for (const k of XYZW) q[k] = c.q0[k] * (1 - e) + c.q1[k] * s * e
  const n = Math.hypot(q.x, q.y, q.z, q.w)
  if (n < 1e-3) Object.assign(q, c.q1); else for (const k of XYZW) q[k] /= n
  body.setTranslation({ x: c.p0.x + (c.p1.x - c.p0.x) * e, y: c.p0.y + (c.p1.y - c.p0.y) * e + lift, z: c.p0.z + (c.p1.z - c.p0.z) * e }, true)
  body.setRotation(q, true)
  body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  if (t >= 1) r.recover = null
}
