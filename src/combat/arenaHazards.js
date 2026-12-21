import { cageBlocks } from './arenaLayout.js'

// ─────────────────────────────────────────────────────────────────────────────
// The Cage's working hazards: saws that rise through the floor, and the floor
// screws that grab whatever is pushed into them.
//
// Where a saw is depends ONLY on the plan and on how long the round has been
// fought (ms), so the browser, the battle server and both online players see the
// same blade at the same moment and nothing about it has to be sent.
// Practice and the server both run step(); an online browser only draws.
// ─────────────────────────────────────────────────────────────────────────────

export const HAZARD = {
  firstAt: 5000,                                       // ms of fighting before the first saws
  cycle: 4200, warn: 900, rise: 180, down: 3400,       // within a cycle: warning light, up, back down
  tick: 0.25,                                          // s between bites
  saw: { damage: 7, lift: 16, push: 10 },              // lift / push: speed given to the robot, su/s
  screw: { damage: 4, speed: 7 },                      // speed: how fast it carries a robot along, su/s
  hold: 1200, free: 2000, spit: 26,                    // a screw lets go after `hold` ms, throws the robot off (su/s), and leaves it alone for `free` ms
  spin: { saw: 26, screw: 7 },                         // rad/s, what you see
}
const ORDER = [0, 2, 1, 3]

/** A start square's side: grows with the robot, but always leaves room for the centre mark. */
export const padSize = (plan, i) => Math.min(plan.half * 0.4, Math.max(6, Math.max(plan.robots[i].w, plan.robots[i].l) + 2))

/** The saw slots: { x, z, w, d, r, pair, group }. Groups are mirrored, so neither end is worse. */
export function cageSlots(plan) {
  if (!plan?.cage) return []
  const h = plan.half, w = h * 0.085, d = w * 0.62, blocks = cageBlocks(plan), out = []
  const pairs = [[0.26, 0.5], [-0.26, -0.5], [-0.26, 0.5], [0.26, -0.5], [0.58, 0.32], [-0.58, -0.32], [-0.58, 0.32], [0.58, -0.32]]
  pairs.forEach(([px, pz], pair) => {
    const x = px * h, z = pz * h, reach = w * 1.2
    const onPad = plan.spawns.slice(0, 2).some((s, i) => { const p = padSize(plan, i) / 2; return Math.abs(x - s.x) < p + reach && Math.abs(z - s.z) < p + d })
    if (onPad || blocks.some(b => Math.abs(x - b.center.x) < b.half.x + reach && Math.abs(z - b.center.z) < b.half.z + d)) return
    for (const o of [-0.62, 0.62]) out.push({ x: x + o * w, z, w, d, r: w * 0.46, pair, group: pair >> 1 })
  })
  return out
}

/** One group of saws at a time: { up: 0..1 how far out, warn: is its light on }. */
export function sawState(t, group, groups) {
  const s = t - HAZARD.firstAt + HAZARD.warn
  if (!(s >= 0) || !groups.length) return { up: 0, warn: false }
  const order = ORDER.filter(g => groups.includes(g)), k = Math.floor(s / HAZARD.cycle), u = s - k * HAZARD.cycle
  if (order[k % order.length] !== group) return { up: 0, warn: false }
  const up = u < HAZARD.warn ? 0 : Math.min(1, (u - HAZARD.warn) / HAZARD.rise, Math.max(0, (HAZARD.down + HAZARD.rise - u) / HAZARD.rise))
  return { up, warn: u < HAZARD.down }
}

const turn = (q, v, s) => {   // rotate v by q (s = 1) or by its inverse (s = -1)
  const x = q.x * s, y = q.y * s, z = q.z * s, tx = 2 * (y * v.z - z * v.y), ty = 2 * (z * v.x - x * v.z), tz = 2 * (x * v.y - y * v.x)
  return { x: v.x + q.w * tx + y * tz - z * ty, y: v.y + q.w * ty + z * tx - x * tz, z: v.z + q.w * tz + x * ty - y * tx }
}

export class ArenaHazards {
  constructor(plan) {
    this.plan = plan
    this.slots = cageSlots(plan)
    this.groups = [...new Set(this.slots.map(s => s.group))]
    this.screws = cageBlocks(plan).filter(b => b.kind === 'screw')
    this._next = {}
    this._grip = {}                    // robot id → { since, last, free } on a screw, ms
  }

  state(t, slot) { return sawState(t, slot.group, this.groups) }

  /**
   * @param t       ms fought so far
   * @param robots  [{ id, body, half, mass }]  (still fighting; the robot object itself is told when it slips)
   * @param now     the caller's own clock, ms, for the wheels' loss of grip
   * @param hit     ({ targetId, kind, damage, point, dir }) => void
   */
  step(dt, t, robots, now, hit) {
    for (const r of robots) {
      const c = r.body.translation(), q = r.body.rotation(), H = r.half
      const bite = (kind, damage, point, dir) => {
        const key = `${r.id}:${kind}`
        if (t < (this._next[key] ?? 0)) return false
        this._next[key] = t + HAZARD.tick * 1000
        hit({ targetId: r.id, kind, damage, point, dir })
        return true
      }
      // Saws: a raised blade under any part of the robot.
      for (const s of this.slots) {
        const up = this.state(t, s).up
        if (up < 0.5 || Math.hypot(s.x - c.x, s.z - c.z) > Math.hypot(H.x, H.z) + s.w) continue
        const point = [0, -0.7, 0.7].map(o => ({ x: s.x + o * s.r, y: s.r * 0.4, z: s.z })).find(p => {
          const l = turn(q, { x: p.x - c.x, y: p.y - c.y, z: p.z - c.z }, -1)
          return Math.abs(l.x) <= H.x && Math.abs(l.z) <= H.z && Math.abs(l.y) <= H.y + s.r * 0.4
        })
        if (!point) continue
        // The blade throws it off toward the open floor.
        const to = -Math.sign(s.x) || 1
        if (!bite('saw', HAZARD.saw.damage, point, { x: to * 0.5, y: 0.85, z: 0 })) continue
        r.slipUntil = Math.max(r.slipUntil || 0, now + 180)
        r.body.applyImpulseAtPoint({ x: to * r.mass * HAZARD.saw.push, y: r.mass * HAZARD.saw.lift, z: 0 }, { x: c.x + (point.x - c.x) * 0.35, y: c.y, z: c.z + (point.z - c.z) * 0.35 }, true)
      }
      // Screws: touching one drags the robot along the wall, away from the middle,
      // then spits it back out: nobody can be pinned there.
      const g = (this._grip[r.id] ||= { since: t, last: -1e9, free: -1e9 })
      if (t < g.free) continue
      const ax = turn(q, { x: 1, y: 0, z: 0 }, 1), ay = turn(q, { x: 0, y: 1, z: 0 }, 1), az = turn(q, { x: 0, y: 0, z: 1 }, 1)
      const ex = Math.abs(ax.x) * H.x + Math.abs(ay.x) * H.y + Math.abs(az.x) * H.z, ez = Math.abs(ax.z) * H.x + Math.abs(ay.z) * H.y + Math.abs(az.z) * H.z
      for (const b of this.screws) {
        if (Math.abs(b.center.x - c.x) > ex + b.half.x + 0.35 || Math.abs(b.center.z - c.z) > ez * 0.8 + b.half.z || c.y - H.y > b.half.y * 2.2) continue
        if (t - g.last > 400) g.since = t
        g.last = t
        if (t - g.since > HAZARD.hold) {
          g.free = t + HAZARD.free
          r.slipUntil = Math.max(r.slipUntil || 0, now + 350)
          r.body.applyImpulse({ x: -b.sx * r.mass * HAZARD.spit, y: r.mass * HAZARD.saw.lift, z: 0 }, true)
          break
        }
        r.slipUntil = Math.max(r.slipUntil || 0, now + 60)
        const v = r.body.linvel().z * b.sz, k = Math.min(1, dt * 24)
        if (v < HAZARD.screw.speed) r.body.applyImpulse({ x: 0, y: 0, z: b.sz * r.mass * (HAZARD.screw.speed - v) * k }, true)
        bite('screw', HAZARD.screw.damage, { x: b.center.x - b.sx * b.half.x, y: b.half.y * 1.2, z: Math.max(b.center.z - b.half.z, Math.min(b.center.z + b.half.z, c.z)) }, { x: -b.sx, y: 0.3, z: 0 })
        break
      }
    }
  }

  /** The AI's eyes: steer round a blade that is up, or about to be. */
  avoid(t, p, yaw, input, robot) {
    if (!input.fwd) return input
    const dir = Math.sign(input.fwd), fx = Math.sin(yaw) * dir, fz = Math.cos(yaw) * dir
    for (const s of this.slots) {
      if (!this.state(t, s).warn) continue
      const dx = s.x - p.x, dz = s.z - p.z, ahead = dx * fx + dz * fz, side = dx * fz - dz * fx
      if (ahead < 0 || ahead > robot.l / 2 + 7 || Math.abs(side) > robot.w / 2 + s.w * 0.5) continue
      return { ...input, fwd: input.fwd * 0.55, turn: side >= 0 ? 0.9 : -0.9 }
    }
    return input
  }
}

/** A hazard's bite as an ordinary damage event. Nobody is credited with it. */
export const hazardDamage = ({ targetId, damage, point, dir }) => ({
  targetId, sourceId: null, damageType: 'collision', amounts: { armor: damage, stability: Math.round(damage * 0.8) }, hitPoint: point, hitDir: dir,
})
