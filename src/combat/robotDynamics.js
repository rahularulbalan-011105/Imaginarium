import { balanceRam } from './battleBalance.js'
// ─────────────────────────────────────────────────────────────────────────────
// How a battle robot's body behaves: its solid shape, its drive, how it stays on
// its wheels, and recovery. Pure Rapier (the module is passed in), so the
// browser's arena and the battle server run exactly the same thing.
// ─────────────────────────────────────────────────────────────────────────────

export const GRAVITY = 196.2        // su/s² (1 su = 5 cm)
export const SUBSTEP = 1 / 120      // s. Fine enough that a fast arm cannot skip through.
export const TIP_ANGLE = 1.05       // rad (~60°): past this it is going over, unaided

// ── Collision groups ((memberships << 16) | filter) ─────────────────────────
// bit 0 chassis · 1 debris · 2 floor · 4 walls · 8–15 weapons of robot 0–7
const CHASSIS = 0x0001, DEBRIS = 0x0002, FLOOR = 0x0004, WALL = 0x0010
const g = (m, f) => ((m << 16) | f) >>> 0
const bit = (i) => 1 << (8 + (i % 8))
export const GROUPS = {
  chassis: g(CHASSIS, 0xFFFF),
  floor: g(FLOOR, 0xFFFF),
  wall: g(WALL, 0xFFFF),
  // A broken-off part; and one still leaving the robot it came off.
  debris: g(DEBRIS, 0xFFFF),
  debrisLeaving: g(DEBRIS, DEBRIS | FLOOR | WALL),
  // A weapon touches every chassis and every OTHER robot's weapons. Its own
  // mount is excluded by the joint. Arms ignore the floor, so a hammer swing
  // cannot vault its own robot; the fixed parts do stand on it.
  arm: (i) => g(bit(i), CHASSIS | DEBRIS | WALL | (0xFF00 & ~bit(i))),
  mount: (i) => g(bit(i), CHASSIS | DEBRIS | WALL | FLOOR | (0xFF00 & ~bit(i))),
  // Shots, sight lines and the camera: not debris, not weapons.
  query: g(0xFFFF, 0x00FD),
}

/**
 * Two robots with their weapons locked together can make the solver invent energy: each step
 * pushes harder than the last, until one is fired across the arena. No throw, hit or drive in the
 * game goes this fast, so anything above it is that, and stops here. Falling is left alone.
 */
export const TOP_SPEED = { side: 80, up: 75, spin: 25 }     // su/s, su/s, rad/s
export function calm(body) {
  const v = body.linvel(), side = Math.hypot(v.x, v.z), k = side > TOP_SPEED.side ? TOP_SPEED.side / side : 1
  if (k < 1 || v.y > TOP_SPEED.up) body.setLinvel({ x: v.x * k, y: Math.min(v.y, TOP_SPEED.up), z: v.z * k }, true)
  const w = body.angvel(), spin = Math.hypot(w.x, w.y, w.z)
  if (spin > TOP_SPEED.spin) { const s = TOP_SPEED.spin / spin; body.setAngvel({ x: w.x * s, y: w.y * s, z: w.z * s }, true) }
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

/**
 * Parts came off: the robot's solid shape shrinks to what is left. The old hull
 * stays as an untouchable carrier of the robot's mass (the host lowers that mass
 * itself), and a massless hull of the new size takes over the collisions.
 * `at` = the new box's centre in the body's frame. Returns the new collider.
 */
export function reshapeChassis(R, world, body, old, half, at) {
  const desc = chassisDesc(R, half).setDensity(0).setTranslation(at.x, at.y, at.z)
    .setCollisionGroups(GROUPS.chassis).setActiveEvents(R.ActiveEvents.COLLISION_EVENTS)
  const col = world.createCollider(desc, body)
  if (old) { if (old.__shape) world.removeCollider(old, true); else old.setCollisionGroups(0) }
  col.__shape = true
  return col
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
export function airborne(body, half) {
  const q = body.rotation(), p = body.translation()
  const a = axisOf(q, 1, 0, 0).y, b = axisOf(q, 0, 1, 0).y, c = axisOf(q, 0, 0, 1).y
  return p.y - (Math.abs(a) * half.x + Math.abs(b) * half.y + Math.abs(c) * half.z) > 0.4
}

const PROPPED_MS = 400              // held up this long is resting on something
const PROPPED_SPEED = 3             // su/s. A falling robot passes this in 0.03 s.
const PROPPED_GRIP = 0.35

/**
 * Off the floor but not flying: resting on its own weapon, a wall or the other
 * robot. A robot in the air is always gaining or losing height, so one that
 * stays off the floor without doing so is held up by something. It keeps enough
 * grip and balance to work itself loose, or it would hang there, dead to its
 * player's keys. Being carried by a weapon is the weapon's business, not this.
 */
export function propped(body, r, now) {
  if (now < (r.carriedUntil || 0) || Math.abs(body.linvel().y) > PROPPED_SPEED || !airborne(body, r.half)) { r.proppedAt = null; return false }
  r.proppedAt ??= now
  return now - r.proppedAt >= PROPPED_MS
}

/**
 * 0..1 of the wheels' grip. Wheels only push while they are on the floor: a
 * robot that is over, in the air, carried, or freshly hit has lost some or all.
 */
export function traction(body, r, now) {
  if (tiltOf(body.rotation()) > TIP_ANGLE || now < (r.slipUntil || 0)) return 0
  if (airborne(body, r.half)) return propped(body, r, now) ? PROPPED_GRIP : 0
  if (now < (r.carriedUntil || 0)) return 0.15
  return r.gripped ? 0.35 : 1
}

/** Drive toward the asked-for speed and turn rate. Local +Z is forward. */
export function drive(body, r, input, { maxSpeed, accel, turn, turnGain, pull = 0 }) {
  const f = axisOf(body.rotation(), 0, 0, 1), v = body.linvel(), m = r.mass || body.mass()
  body.applyImpulse({ x: (f.x * input.fwd * maxSpeed - v.x) * m * accel, y: 0, z: (f.z * input.fwd * maxSpeed - v.z) * m * accel }, true)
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
  if (tilt > TIP_ANGLE || now < (r.carriedUntil || 0) || (airborne(body, r.half) && !propped(body, r, now))) return tilt
  const assist = Math.max(min, (1 - r.comFrac) * Math.min(1, 0.55 + 0.45 * r.stance))
  const up = axisOf(q, 0, 1, 0), w = body.angvel(), I = (r.tipInertia || r.mass) * assist * dt
  body.applyTorqueImpulse({ x: (-up.z * k - w.x * c) * I, y: 0, z: (up.x * k - w.z * c) * I }, true)
  return tilt
}

// ── Ramming ─────────────────────────────────────────────────────────────────
/**
 * Damage from two robots colliding: the momentum actually exchanged (reduced
 * mass × closing speed), so it is dominated by the lighter of the two.
 */
export function ramDamage(closing, ma, mb) {
  if (closing < 3) return 0
  const mu = (ma * mb) / Math.max(1e-3, ma + mb)
  return balanceRam(1.1 * (closing - 3) * Math.max(0.35, Math.min(2.5, mu / 12)))
}

// ── Recovery ────────────────────────────────────────────────────────────────
export const RECOVER_COOLDOWN = 5   // s
const RECOVER_TIME = 0.5            // s

/** The nearest clear floor: inside the walls, off the pits, inside nobody. */
export function safeSpot(r, p, others, { half, pitInner = null, inset = 0 }) {
  const rad = Math.min(r.radius, half / 2), lim = half - inset - rad - 0.6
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

/**
 * Over the wall in an arena where leaving is not a way to lose: set the robot
 * down on the nearest clear floor, facing the way it was. Without this it falls
 * for ever and its player has nothing left to drive.
 */
export function returnToArena(body, r, others, arena) {
  const p = body.translation(), f = axisOf(body.rotation(), 0, 0, 1), yaw = Math.atan2(f.x, f.z)
  body.setTranslation(safeSpot(r, p, others, arena) || { x: 0, y: r.half.y + 0.1, z: 0 }, true)
  body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true)
  body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  r.recover = null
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
