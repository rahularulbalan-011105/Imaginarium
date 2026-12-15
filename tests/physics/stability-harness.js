// Plays real matches on the battle server's simulation and watches every robot for
// the two ways one can LOOK stuck in the air:
//   hang    nothing touches it, yet it is not falling (its speed does not change
//           the way gravity changes it)
//   ghost   it rests, but the thing holding it up is far from anything you can see
import { Match } from '../../server/match.js'
import { PHASE } from '../../src/net/protocol.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { GRAVITY, axisOf } from '../../src/combat/robotDynamics.js'

export async function makeMatch(a, b, opts = {}) {
  const sent = []
  const players = [['A', a], ['B', b]].map(([id, p]) => { const c = sanitizeRobotPayload(p); if (!c.ok) throw new Error(c.reason); return { id, robot: c.robot } })
  const m = new Match(players, (e, d) => sent.push([e, d]), opts)
  await m.build()
  m.phase = PHASE.active
  return { m, sent, A: m.robots.get('A'), B: m.robots.get('B') }
}

/** Every real contact on a robot (its arms too): { p, up, other }. `up` = how much of it pushes up, −1..1. */
export function contactsOf(m, r) {
  const out = [], own = new Set([r.body.handle]), bodies = [r.body]
  for (const u of r.units) for (const a of u.phys.arms) { own.add(a.body.handle); bodies.push(a.body) }
  for (const b of bodies) for (let i = 0; i < b.numColliders(); i++) {
    const c = b.collider(i)
    m.world.contactPairsWith(c, (o) => {
      const h = o.parent()?.handle
      if (own.has(h)) return
      m.world.contactPair(c, o, (f, flipped) => {
        const n = f.normal(), up = (flipped ? 1 : -1) * n.y
        for (let k = 0; k < f.numSolverContacts(); k++) { const p = f.solverContactPoint(k); if (p) out.push({ p, up, other: h ?? 'world', otherY: o.translation().y }) }
      })
    })
  }
  return out
}

/** Distance from a world point to the nearest part of a robot you can see. */
export function seenGap(r, p) {
  const c = r.body.translation(), q = r.body.rotation(), d = { x: p.x - c.x, y: p.y - c.y, z: p.z - c.z }
  const ax = ['x', 'y', 'z'].map((k, i) => { const v = axisOf(q, +(i === 0), +(i === 1), +(i === 2)); return d.x * v.x + d.y * v.y + d.z * v.z })
  let best = Infinity
  for (const b of r.parts?.parts || []) {
    if (r.lost.has(b.id)) continue
    const B = b.c ? b : b.spec, e = ['x', 'y', 'z'].map((k, i) => Math.max(0, Math.abs(ax[i] - B.c[k]) - B.h[k]))
    best = Math.min(best, Math.hypot(...e))
  }
  return best
}

export class Watch {
  constructor(m) { this.m = m; this.s = new Map(); this.hang = []; this.ghost = []; this.worstGap = 0; this.air = 0; this.rest = 0 }
  step(dt = 1 / 60) {
    for (const r of this.m.robots.values()) {
      const s = this.s.get(r.id) || { free: 0, vy: 0, gap: 0 }; this.s.set(r.id, s)
      const v = r.body.linvel(), y = r.body.translation().y, C = contactsOf(this.m, r)
      if (!C.length) {
        if (!s.free) { s.vy = v.y; s.as = [] } else { s.as.push((v.y - s.vy) / dt); s.vy = v.y }
        s.free += dt; this.air += dt
        if (s.free >= 0.1) {
          const a = [...s.as].sort((p, q) => p - q)[s.as.length >> 1]      // median: one blow in mid-air is not a hang
          if (a > -0.6 * GRAVITY) { this.hang.push({ id: r.id, t: this.m.activeMs / 1000, y: +y.toFixed(2), a: Math.round(a), recover: !!r.recover }) }
          s.free = 0
        }
      } else s.free = 0
      // Resting: which visible thing is nearest to what holds it up?
      const up = C.filter(c => c.up > 0.5)
      if (up.length && Math.abs(v.y) < 1.5) {
        this.rest += dt
        // One robot on another: what you see is the gap on BOTH sides of the contact.
        const foes = [...this.m.robots.values()].filter(o => o !== r)
        const g = Math.min(...up.map(c => { const o = foes.find(f => f.body.handle === c.other); return Math.max(seenGap(r, c.p), o ? seenGap(o, c.p) : 0) }))
        this.worstGap = Math.max(this.worstGap, s.gap >= 0.25 ? g : 0)
        s.gap = g > 1.2 ? s.gap + dt : 0
        if (s.gap >= 0.25 && !s.told) { s.told = true; this.ghost.push({ id: r.id, t: +(this.m.activeMs / 1000).toFixed(2), y: +y.toFixed(2), gap: +g.toFixed(2) }) } else if (!s.gap) s.told = false
      } else s.gap = 0
    }
  }
}
