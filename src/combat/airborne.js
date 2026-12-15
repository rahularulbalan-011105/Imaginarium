import { GRAVITY, lowestY } from './robotDynamics.js'

// ─────────────────────────────────────────────────────────────────────────────
// Watches that a robot with nothing under it really falls.
//
// Nothing here moves a robot. It looks; and if a body is in the air, touched by
// nothing, and gravity is not acting on it, it puts right what stops it (asleep,
// not dynamic, gravity switched off, a joint to something that is gone) and says
// so. Physics then does the rest. A normal throw, the top of a jump, a robot on
// another robot, on a lifter or in a grip is never reported: either it is being
// accelerated as gravity would, or something is touching it.
// ─────────────────────────────────────────────────────────────────────────────

const WINDOW = 0.1                  // s of free flight looked at together
const MIN_FALL = 0.35 * GRAVITY     // air drag and a weapon arm's own weight take some of it

/** Is anything that is not part of the robot touching it? */
export function touched(world, r) {
  const arms = (r.units || []).flatMap(u => u.phys?.arms || []), own = new Set([r.body.handle, ...arms.map(a => a.body.handle)])
  let n = 0
  for (const b of [r.body, ...arms.map(a => a.body)]) {
    for (let i = 0; i < b.numColliders() && !n; i++) {
      const c = b.collider(i)
      world.contactPairsWith(c, (o) => {
        if (n || own.has(o.parent()?.handle)) return
        world.contactPair(c, o, (m) => { n += m.numSolverContacts() })
      })
    }
  }
  return n > 0
}

/** Everything worth knowing about a robot in the air (developers). */
export function airborneReport(world, r, now = 0) {
  const p = r.body.translation(), v = r.body.linvel(), w = r.body.angvel()
  return {
    id: r.id, at: now, position: { x: p.x, y: p.y, z: p.z }, linvel: { x: v.x, y: v.y, z: v.z }, angvel: { x: w.x, y: w.y, z: w.z },
    clear: lowestY(r.body, r), touched: touched(world, r), gravity: world.gravity.y, gravityScale: r.body.gravityScale(), bodyType: r.body.bodyType(),
    sleeping: r.body.isSleeping(), mass: r.body.mass(), joints: (r.units || []).reduce((n, u) => n + (u.phys?.arms.length || 0), 0),
    timestep: world.timestep, recovering: !!r.recover, lifted: now < (r.carriedUntil || 0), gripped: !!r.gripped,
  }
}

export class FallWatch {
  constructor() { this.seen = new Map(); this.found = [] }

  /** After each game step. r = { id, body, half, hulls, units, recover }. Returns a report, or null. */
  step(world, r, dt, now = 0) {
    // Cheap first: a robot on the floor (nearly always) costs one height check.
    if (r.recover || lowestY(r.body, r) < 0.4 || touched(world, r)) { this.seen.delete(r.id); return null }
    const vy = r.body.linvel().y, s = this.seen.get(r.id)
    if (!s) { this.seen.set(r.id, { t: 0, vy }); return null }
    s.t += dt
    if (s.t < WINDOW) return null
    const fell = (s.vy - vy) / s.t
    this.seen.set(r.id, { t: 0, vy })
    if (fell >= MIN_FALL) return null
    const report = { ...airborneReport(world, r, now), fell, fixed: release(world, r) }
    this.found.push(report); if (this.found.length > 20) this.found.shift()
    return report
  }

  clear() { this.seen.clear(); this.found = [] }
}

/** Put right whatever keeps gravity from acting. Never moves or pushes the robot. */
function release(world, r) {
  const b = r.body, did = []
  if (b.isSleeping()) did.push('asleep')
  if (!b.isDynamic()) { b.setBodyType(0, true); did.push('not-dynamic') }
  if (b.gravityScale() !== 1) { b.setGravityScale(1, true); did.push('gravity-off') }
  for (const u of r.units || []) {
    // An arm whose joint or body no longer exists holds nothing any more.
    if (u.phys) u.phys.arms = u.phys.arms.filter((a) => {
      const ok = world.getRigidBody(a.body.handle) && world.getImpulseJoint(a.joint.handle)
      if (!ok) did.push('dead-joint')
      return ok
    })
  }
  b.wakeUp()
  return did
}
