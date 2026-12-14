import { VFX, scrapeIntensity } from './vfxRules.js'

// ─────────────────────────────────────────────────────────────────────────────
// What is touching what — read off the physics world for the visual effects.
//
//   wallHits()  a robot arriving hard against an arena wall
//   scrapes()   a weapon (or a wedge) sliding on the arena floor
//   touchPoint() where two robots actually meet
//
// READ ONLY. It never applies a force, changes a collider or touches health, so
// a match runs identically with it or without it. The browser's arena and the
// battle server both use it (Rapier objects are passed in).
//
// Weapon arms are built not to collide with the floor (a hammer must not vault
// its own robot). For them the contact is Rapier's own geometric query between
// the arm's hull and the floor's collider, which ignores collision groups.
// ─────────────────────────────────────────────────────────────────────────────

const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })
const rot = (q, v) => {
  const t = cross(q, v)
  t.x *= 2; t.y *= 2; t.z *= 2
  const u = cross(q, t)
  return { x: v.x + q.w * t.x + u.x, y: v.y + q.w * t.y + u.y, z: v.z + q.w * t.z + u.z }
}
// Height of a local point in world, without building the whole vector.
const heightOf = (q, t, v) => t.y + 2 * (q.x * q.y + q.w * q.z) * v.x + (1 - 2 * (q.x * q.x + q.z * q.z)) * v.y + 2 * (q.y * q.z - q.w * q.x) * v.z

/** Velocity of the material point of a body at world point p. */
export function pointVelocity(body, p) {
  const v = body.linvel(), w = body.angvel(), c = body.worldCom?.() || body.translation()
  const s = cross(w, { x: p.x - c.x, y: p.y - c.y, z: p.z - c.z })
  return { x: v.x + s.x, y: v.y + s.y, z: v.z + s.z }
}

/** The part of a velocity that slides along a surface with normal n. */
export function tangential(v, n) {
  const d = v.x * n.x + v.y * n.y + v.z * n.z
  return { x: v.x - n.x * d, y: v.y - n.y * d, z: v.z - n.z * d }
}

const UP = { x: 0, y: 1, z: 0 }
const len = (v) => Math.hypot(v.x, v.y, v.z)

export class ContactSense {
  /** floors / walls: the arena's static colliders. */
  constructor({ world, floors = [], walls = [], gravity = 196.2, substep = 1 / 120 }) {
    Object.assign(this, { world, floors, walls, gravity, substep })
    this._on = new Map()        // wall touches going on: `${robot}|${wall}` → true
    this._last = new Map()      // robot → when its last wall hit was reported
    this._touch = new Map()     // `${robot}|${wall}` → when it last touched
    this._v = new Map()         // robot → its velocity after each of the last 3 steps
  }

  /**
   * Call after every physics step. robots: [{ id, body }]. Reports a wall only
   * on arrival: a robot leaning on it, or sliding along it, stays silent.
   */
  wallHits(robots, now) {
    const out = [], on = new Map(), byBody = new Map(robots.filter(r => r.body).map(r => [r.body.handle, r]))
    this.walls.forEach((wall, i) => {
      this.world.contactPairsWith(wall, (other) => {
        const r = byBody.get(other.parent?.()?.handle)
        if (!r || on.has(`${r.id}|${i}`)) return
        let p = null, n = null
        this.world.contactPair(wall, other, (m, flipped) => {
          if (p || !m.numSolverContacts()) return
          p = m.solverContactPoint(0)
          n = m.normal()
          if (flipped) n = { x: -n.x, y: -n.y, z: -n.z }
        })
        if (!p) return
        on.set(`${r.id}|${i}`, true)
        const before = this._touch.get(`${r.id}|${i}`) ?? -1e9
        this._touch.set(`${r.id}|${i}`, now)
        if (this._on.has(`${r.id}|${i}`)) return
        // The solver already brakes a robot a step or two before the touch shows:
        // take how fast it was closing on the wall just before that.
        const speed = Math.max(...(this._v.get(r.id) || [r.body.linvel()]).map(v => -(v.x * n.x + v.y * n.y + v.z * n.z)))
        if (speed < VFX.dust.wall.minSpeed || now - (this._last.get(r.id) ?? -1e9) < VFX.dust.wall.cooldownMs) return
        if (now - before < VFX.dust.wall.clearMs && speed < VFX.dust.wall.heavy) return
        this._last.set(r.id, now)
        out.push({ id: r.id, point: { x: p.x, y: p.y, z: p.z }, normal: { x: n.x, y: n.y, z: n.z }, speed })
      })
    })
    this._on = on
    for (const r of robots) if (r.body) { const v = r.body.linvel(); this._v.set(r.id, [...(this._v.get(r.id) || []).slice(-2), { x: v.x, y: v.y, z: v.z }]) }
    return out
  }

  /** Where two bodies are touching right now, or null. */
  touchPoint(a, b) { return touchPoint(this.world, a, b) }

  // The floor under a collider: the touching point, and how hard it is pressed
  // there (as a share of `weight`). `solver` false = it does not collide with the
  // floor (arms): how deep it has been driven in stands for the pressure.
  _floorContact(col, weight, solver) {
    for (const floor of this.floors) {
      const c = col.contactCollider(floor, VFX.scrape.margin)
      if (!c) continue
      let load = 0
      if (solver) {
        this.world.contactPair(col, floor, (m) => { for (let i = 0; i < m.numContacts(); i++) load += m.contactImpulse(i) })
        load /= this.substep * Math.max(1e-6, weight)
      } else load = c.distance < 0 ? Math.min(1, -c.distance / 0.3) : 0
      const p = c.point2
      return { point: { x: p.x, y: p.y, z: p.z }, load }
    }
    return null
  }

  /**
   * One robot's strongest floor scrape per weapon.
   *
   * @param robot   { id, body, mass }
   * @param units   [{ phys, channels, gone }] its contact weapons, in slot order
   * @param materialOf (slot, role) → build-material key of the touching part
   * @param blades  [{ key, c, h, material }] wedges of its own, as boxes in the
   *                robot's frame
   * @returns [{ key, point, dir, speed, k }]  dir = where the sparks fly (unit)
   */
  scrapes(robot, units = [], materialOf = () => 'iron', blades = []) {
    const out = [], weight = robot.mass * this.gravity
    units.forEach((u, slot) => {
      if (!u.phys || u.gone) return
      let best = null
      for (const s of u.phys.solids) {
        if (!s.col.isEnabled()) continue
        const t = s.col.translation(), q = s.col.rotation()
        // Cheap first: is any corner of this hull down at the floor at all?
        if (t.y - s.r > VFX.scrape.margin) continue
        let low = Infinity
        for (const p of s.points) { const y = heightOf(q, t, p); if (y < low) low = y }
        if (low > VFX.scrape.margin || low < -2) continue
        const hit = this._floorContact(s.col, weight, !s.arm)
        if (!hit) continue
        const body = s.arm ? s.arm.body : robot.body
        let v = pointVelocity(body, hit.point), spinning = 0
        if (s.spin) {
          // The collider does not turn with the blade; the surface of the blade does.
          const bt = body.translation(), bq = body.rotation(), P = rot(bq, s.spin.pivot), A = rot(bq, s.spin.axis), w = u.channels[s.spin.channel]?.speed || 0
          const r = { x: hit.point.x - bt.x - P.x, y: hit.point.y - bt.y - P.y, z: hit.point.z - bt.z - P.z }
          const sv = cross({ x: A.x * w, y: A.y * w, z: A.z * w }, r)
          spinning = len(tangential(sv, UP))
          v = { x: v.x + sv.x, y: v.y + sv.y, z: v.z + sv.z }
        }
        const slide = tangential(v, UP), speed = len(slide)
        const k = scrapeIntensity({ speed, load: hit.load, material: materialOf(slot, s.role) })
        if (k > 0 && (!best || k > best.k)) best = { key: `w${slot}`, point: hit.point, dir: sprayDir(slide, spinning > speed * 0.5), speed, k }
      }
      if (best) out.push(best)
    })
    if (blades.length) {
      const t = robot.body.translation(), q = robot.body.rotation()
      for (const b of blades) {
        let low = null
        for (let i = 0; i < 8; i++) {
          const p = rot(q, { x: b.c.x + (i & 1 ? b.h.x : -b.h.x), y: b.c.y + (i & 2 ? b.h.y : -b.h.y), z: b.c.z + (i & 4 ? b.h.z : -b.h.z) })
          const w = { x: t.x + p.x, y: t.y + p.y, z: t.z + p.z }
          if (!low || w.y < low.y - 1e-3) low = { ...w, n: 1 }
          else if (Math.abs(w.y - low.y) <= 0.05) { low.x += w.x; low.z += w.z; low.n++ }
        }
        // `low.x / n`: a flat edge is touched in its middle, not at one corner.
        const point = { x: low.x / low.n, y: low.y, z: low.z / low.n }
        if (point.y > VFX.scrape.margin * 2 || point.y < -2) continue
        // The wedge is inside the robot's one solid hull: that hull has to be
        // pressing on the floor, or the wedge is only passing over it.
        let load = 0
        for (let i = 0; i < robot.body.numColliders(); i++) for (const f of this.floors) this.world.contactPair(robot.body.collider(i), f, (m) => { for (let j = 0; j < m.numContacts(); j++) load += m.contactImpulse(j) })
        load = (load / (this.substep * weight)) * 0.4
        const slide = tangential(pointVelocity(robot.body, point), UP), speed = len(slide)
        const k = scrapeIntensity({ speed, load, material: b.material })
        if (k > 0) out.push({ key: b.key, point, dir: sprayDir(slide, false), speed, k })
      }
    }
    return out
  }

  /** A loose body (a part that came off) sliding on the floor. */
  looseScrape(body, mass, material) {
    const col = body.numColliders() ? body.collider(0) : null
    if (!col || body.isSleeping()) return null
    const hit = this._floorContact(col, mass * this.gravity, true)
    if (!hit) return null
    const slide = tangential(pointVelocity(body, hit.point), UP), speed = len(slide)
    const k = scrapeIntensity({ speed, load: hit.load, material })
    return k > 0 ? { point: hit.point, dir: sprayDir(slide, false), speed, k } : null
  }
}

// A spinning blade throws its sparks the way its edge is moving. Something
// dragged along leaves them behind it, like a car scraping along a road.
function sprayDir(slide, spinning) {
  const n = Math.hypot(slide.x, slide.z) || 1, s = spinning ? 1 : -1
  return { x: (slide.x / n) * s, y: 0, z: (slide.z / n) * s }
}

export function touchPoint(world, a, b) {
  let at = null
  for (let i = 0; i < a.numColliders() && !at; i++) {
    const ca = a.collider(i)
    world.contactPairsWith(ca, (cb) => {
      if (at || cb.parent?.()?.handle !== b.handle) return
      world.contactPair(ca, cb, (m) => {
        if (at || !m.numSolverContacts()) return
        const p = m.solverContactPoint(0)
        if (p) at = { x: p.x, y: p.y, z: p.z }
      })
    })
  }
  return at
}

/** A robot's own wedges: shapes made to run along the floor. */
export const isBlade = (o) => !!o && !o.weaponAssembly && !o.weaponId && (o.type === 'wedge' || /\b(wedge|ram|plow|plough|scoop|skirt)\b/i.test(String(o.name || '').replace(/_/g, ' ')))
