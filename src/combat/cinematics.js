import { contactWeapon } from './contactWeapons.js'

// ─────────────────────────────────────────────────────────────────────────────
// Cinematics — the pure half of the arena's impact presentation.
//
// Nothing in here touches Three.js, a store or the physics world, so the battle
// server, the tests and the browser all read the same answers:
//
//   classifyImpact   how big was that hit? light … destructive (+ final)
//   weaponFamily     which kind of weapon dealt it (for its own look and sound)
//   titleFor         the one short word worth showing for it, if any
//   ReplayBuffer     the last few seconds of the fight, as compact transforms
//   pickDecisive     which recorded moment actually won the match (or none)
//   chooseShot       where a replay camera should stand to see it
//
// Presentation only. A severity never changes a damage number: it is read off
// the damage the shared rules already dealt.
// ─────────────────────────────────────────────────────────────────────────────

export const CINEMATIC = {
  // Impact size = the hit / the robot's whole structure (armour + core).
  severity: { normal: 0.02, heavy: 0.06, critical: 0.12 },
  // Instant replays during a match (Practice only — see CinematicDirector).
  replayMinRank: 3,            // critical and up
  minInterval: 20,             // s between two mid-match replays
  // The rolling memory. 30 Hz is twice what a smooth slow-motion needs between
  // interpolated frames; 10 s covers an approach, a hit and the aftermath.
  hz: 30,
  seconds: 10,
  critical: { before: 1.6, after: 1.2, slow: 0.25, slowSpan: [-0.35, 0.7], maxReal: 5 },
  final:    { before: 2.2, after: 2.4, slow: 0.3, slowSpan: [-0.4, 0.9], maxReal: 9, reveal: 1.6 },
  // How long before a pit fall / knockout a hit can still be what caused it.
  causeWindow: { pit: 6, knockout: 8 },
}

export const LEVELS = ['light', 'normal', 'heavy', 'critical', 'destructive', 'final']
export const rankOf = (level) => Math.max(0, LEVELS.indexOf(level))

/**
 * How big an impact was, from what the shared rules already decided.
 *
 *   frac         impact / structure (0..)
 *   partBroke    a part came off its mount in this hit
 *   weaponBroke  a weapon reached Disabled in this hit
 *   armorBreak   the armour layer gave out in this hit
 *   destroyed    the robot was destroyed by this hit
 */
export function classifyImpact({ frac = 0, partBroke = false, weaponBroke = false, armorBreak = false, destroyed = false } = {}) {
  const S = CINEMATIC.severity
  let level = frac >= S.critical ? 'critical' : frac >= S.heavy ? 'heavy' : frac >= S.normal ? 'normal' : 'light'
  if (destroyed || weaponBroke || partBroke || armorBreak) level = 'destructive'
  return { level, rank: rankOf(level) }
}

/**
 * The weapon behind a damage event, as a family the effects can draw:
 *   spinner-v (vertical / drum / eggbeater), spinner-h (bar / disc), striker,
 *   saw, flipper, lifter, jaw, grabber, ram (a plain collision) or gun.
 */
export function weaponFamily(weaponKey, damageType = null) {
  if (typeof weaponKey === 'string' && weaponKey.startsWith('contact:')) {
    const id = weaponKey.slice(8), def = contactWeapon(id)
    if (!def) return 'ram'
    if (def.kind === 'spinner') return def.groups?.[0]?.axis === 'y' ? 'spinner-h' : 'spinner-v'
    return def.kind
  }
  if (weaponKey) return 'gun'
  return damageType === 'collision' ? 'ram' : null
}

/** The one title an impact has earned — only ever one the event supports. */
export function titleFor({ level, weaponBroke, armorBreak, partBroke, flip, family } = {}) {
  if (flip) return 'AMAZING FLIP!'
  if (weaponBroke) return 'WEAPON BROKEN!'
  if (armorBreak) return 'ARMOUR DESTROYED!'
  if (partBroke) return family === 'gun' ? 'PART SHOT OFF!' : 'PART KNOCKED OFF!'
  if (level === 'critical') return 'CRITICAL HIT!'
  return null
}

// ── The rolling memory ───────────────────────────────────────────────────────
//
// A fixed ring of frames. Each frame holds, for every tracked object, its LOCAL
// position + rotation + whether it is visible: 8 floats. Local, because some
// parts are drawn inside others (a wheel inside its motor), and putting back
// the local transform of every tracked object rebuilds the exact picture, nested
// or not. Nothing grows during a match: the memory is allocated once.

const STRIDE = 8

export class ReplayBuffer {
  constructor(count, { hz = CINEMATIC.hz, seconds = CINEMATIC.seconds } = {}) {
    this.count = count
    this.hz = hz
    this.seconds = seconds
    this.cap = Math.ceil(hz * seconds) + 2
    this.data = new Float32Array(this.cap * count * STRIDE)
    this.times = new Float64Array(this.cap)
    this.head = 0
    this.size = 0
    this._last = -Infinity
    this.events = []
    this.maxEvents = 256
  }

  /** Is a frame due at time t (seconds)? */
  due(t) { return t - this._last >= 1 / this.hz - 1e-6 }

  /** `write(i, data, offset)` fills the 8 floats of object i. */
  push(t, write) {
    const slot = this.head, base = slot * this.count * STRIDE
    this.times[slot] = t
    for (let i = 0; i < this.count; i++) write(i, this.data, base + i * STRIDE)
    this.head = (this.head + 1) % this.cap
    this.size = Math.min(this.size + 1, this.cap)
    this._last = t
    // Events older than the frames are useless: a replay could not show them.
    const old = this.start
    let n = 0
    while (n < this.events.length && this.events[n].t < old) n++
    if (n) this.events.splice(0, n)
  }

  /** Something that happened at a moment (an impact, a fall, a break). */
  note(evt) {
    this.events.push(evt)
    if (this.events.length > this.maxEvents) this.events.shift()
    return evt
  }

  eventsBetween(t0, t1) { return this.events.filter(e => e.t > t0 && e.t <= t1) }

  _slot(k) { return (this.head - this.size + k + this.cap) % this.cap }
  get start() { return this.size ? this.times[this._slot(0)] : 0 }
  get end() { return this.size ? this.times[this._slot(this.size - 1)] : 0 }

  /** The two frames around t and how far between them (0..1). */
  locate(t) {
    if (!this.size) return null
    let lo = 0, hi = this.size - 1
    if (t <= this.times[this._slot(0)]) return { a: this._slot(0), b: this._slot(0), k: 0 }
    if (t >= this.times[this._slot(hi)]) return { a: this._slot(hi), b: this._slot(hi), k: 0 }
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.times[this._slot(mid)] <= t) lo = mid; else hi = mid }
    const a = this._slot(lo), b = this._slot(hi), span = this.times[b] - this.times[a]
    return { a, b, k: span > 0 ? (t - this.times[a]) / span : 0 }
  }

  /**
   * Object i at time t, into out[0..7]. Position lerps, rotation takes the short
   * way round, and visibility is never blended: it is what the EARLIER frame
   * said, so a part shown gone stays gone until the frame that brought it back
   * — which, for a part that broke off, never comes.
   */
  sample(t, i, out, at = this.locate(t)) {
    if (!at) return false
    const d = this.data, A = at.a * this.count * STRIDE + i * STRIDE, Bo = at.b * this.count * STRIDE + i * STRIDE, k = at.k
    for (let j = 0; j < 3; j++) out[j] = d[A + j] + (d[Bo + j] - d[A + j]) * k
    let bx = d[Bo + 3], by = d[Bo + 4], bz = d[Bo + 5], bw = d[Bo + 6]
    if (d[A + 3] * bx + d[A + 4] * by + d[A + 5] * bz + d[A + 6] * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw }
    const x = d[A + 3] + (bx - d[A + 3]) * k, y = d[A + 4] + (by - d[A + 4]) * k
    const z = d[A + 5] + (bz - d[A + 5]) * k, w = d[A + 6] + (bw - d[A + 6]) * k
    const n = Math.hypot(x, y, z, w) || 1
    out[3] = x / n; out[4] = y / n; out[5] = z / n; out[6] = w / n
    out[7] = d[A + 7]
    return true
  }

  bytes() { return this.data.byteLength + this.times.byteLength }

  clear() { this.head = this.size = 0; this._last = -Infinity; this.events.length = 0 }
}

// ── Which moment won it ──────────────────────────────────────────────────────

const NO_STRIKE = new Set(['time', 'decision', 'judges', 'stalemate', 'left', 'forfeit', 'draw'])

/**
 * The recorded moment that actually decided the match, or null.
 *
 * A pit win is the robot going in; what put it there is the winner's last hit
 * on it shortly before, if there was one (a plain shove deals no damage and has
 * no hit). A knockout is the loser being destroyed; its cause is the winner's
 * last hit before that. A match won on time, by the judges, by a forfeit or a
 * disconnection had no winning blow, and none is made up.
 *
 * events: [{ t, type: 'hit'|'pit'|'ko'|'flip', attackerId, targetId, rank }]
 */
export function pickDecisive(events, { winnerId, loserId, method, start = -Infinity, end = Infinity } = {}) {
  if (!winnerId || !loserId || NO_STRIKE.has(method)) return null
  const kind = method === 'pit' ? 'pit' : method === 'knockout' ? 'knockout' : null
  if (!kind) return null
  const W = CINEMATIC.causeWindow[kind]
  const endEvt = [...events].reverse().find(e => e.targetId === loserId && e.type === (kind === 'pit' ? 'pit' : 'ko'))
  if (!endEvt || endEvt.t < start) return null
  const near = (e) => e.t <= endEvt.t + 0.05 && e.t >= endEvt.t - W && e.t >= start
  const hits = events.filter(e => near(e) && e.targetId === loserId && e.attackerId === winnerId && (e.type === 'hit' || e.type === 'flip'))
  // A flip that sent it over counts above any graze; otherwise the last real hit.
  const cause = hits.filter(e => e.type === 'flip').pop() || hits.filter(e => (e.rank ?? 0) >= 1).pop() || hits.pop() || null
  if (kind === 'knockout' && !cause) return null           // counted out long after any blow: nothing to show
  const focusT = cause ? cause.t : endEvt.t
  const C = CINEMATIC.final
  const from = Math.max(start, focusT - C.before)
  const to = Math.min(end, Math.max(focusT + C.after, endEvt.t + 0.8))
  return { kind, focusT, endT: endEvt.t, from, to, cause, end: endEvt }
}

/**
 * How a replay plays time: normal speed into the moment, slow through it, normal
 * out. Returns the playback rate at replay time t.
 */
export function replayRate(t, focusT, { slow, slowSpan: [a, b] }) {
  const ease = 0.25
  const x = t - focusT
  if (x >= a && x <= b) return slow
  const d = x < a ? a - x : x - b
  return d >= ease ? 1 : slow + (1 - slow) * (d / ease)
}

/** How long a window takes to play at that rate profile (real seconds). */
export function replayLength(from, to, focusT, profile, step = 1 / 120) {
  let t = from, real = 0
  while (t < to) { t += step * replayRate(t, focusT, profile); real += step }
  return real
}

// ── Where the camera stands ──────────────────────────────────────────────────

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const len2 = (v) => v.x * v.x + v.z * v.z

/** Does the segment p→q pass through the sphere (c, r)? */
export function segmentHitsSphere(p, q, c, r) {
  const d = sub(q, p), f = sub(p, c)
  const a = d.x * d.x + d.y * d.y + d.z * d.z
  if (a < 1e-9) return false
  const t = Math.max(0, Math.min(1, -(f.x * d.x + f.y * d.y + f.z * d.z) / a))
  const x = p.x + d.x * t - c.x, y = p.y + d.y * t - c.y, z = p.z + d.z * t - c.z
  return x * x + y * y + z * z < r * r
}

/**
 * A camera position that shows an interaction: both robots, the point where
 * they met, from the side or three-quarters, inside the walls, and not looking
 * through either robot.
 *
 *   focus    the contact point
 *   a, b     attacker and target centres ({x,y,z})
 *   ra, rb   their radii (half their longest reach)
 *   half     the arena's half-width; the walls are at ±half
 *   style    'impact' (close), 'overview' (wide), 'aftermath' (on the target), 'low'
 *   normal   optional outward normal of the struck surface: close shots then
 *            prefer angles in FRONT of it, so the dent / crack forming is seen
 *            face-on rather than edge-on
 */
export function chooseShot({ focus, a, b, ra = 2, rb = 2, half = 26, style = 'impact', fov = 42, normal = null }) {
  let d = { x: b.x - a.x, y: 0, z: b.z - a.z }
  if (len2(d) < 1e-6) d = { x: 1, y: 0, z: 0 }
  const n = Math.sqrt(len2(d)); d = { x: d.x / n, y: 0, z: d.z / n }
  const perp = { x: -d.z, y: 0, z: d.x }
  const span = Math.sqrt(len2(sub(b, a))) / 2 + Math.max(ra, rb)
  const base = style === 'overview' ? span * 2.6 + 6 : style === 'aftermath' ? rb * 3.2 + 5 : span * 1.7 + 4
  const target = style === 'aftermath' ? b : focus
  const elevs = style === 'low' ? [0.12, 0.22] : style === 'overview' ? [0.5, 0.65] : [0.28, 0.42]
  // Side views first: they show the gap closing and both robots at once.
  const angles = [Math.PI / 2, -Math.PI / 2, Math.PI / 3, -Math.PI / 3, (2 * Math.PI) / 3, -(2 * Math.PI) / 3, Math.PI / 6, -Math.PI / 6]
  const wall = 1.2
  const nl0 = normal ? Math.hypot(normal.x, normal.y || 0, normal.z) : 0
  const faceN = nl0 > 1e-6 ? { x: normal.x / nl0, y: (normal.y || 0) / nl0, z: normal.z / nl0 } : null
  let best = null
  for (const th of angles) {
    for (const e of elevs) {
      for (const shrink of [1, 0.8, 0.62]) {
        const dist = base * shrink
        const h = { x: Math.cos(th) * d.x + Math.sin(th) * perp.x, z: Math.cos(th) * d.z + Math.sin(th) * perp.z }
        const pos = { x: target.x + h.x * dist * Math.cos(e), y: Math.max(0.8, target.y + dist * Math.sin(e)), z: target.z + h.z * dist * Math.cos(e) }
        if (Math.abs(pos.x) > half - wall || Math.abs(pos.z) > half - wall) continue
        // Inside a robot is never a shot.
        if (len2(sub(pos, a)) < (ra + 1) ** 2 || len2(sub(pos, b)) < (rb + 1) ** 2) continue
        // Looking through one robot to see the other hides the moment.
        const blocked = segmentHitsSphere(pos, b, a, ra * 0.7) || segmentHitsSphere(pos, a, b, rb * 0.7)
        let score = Math.abs(Math.sin(th)) * 2 + (shrink === 1 ? 0.6 : shrink === 0.8 ? 0.3 : 0) - (blocked ? 3 : 0) - Math.abs(e - elevs[0]) * 0.4
        if (faceN && style !== 'overview') {
          const facing = (h.x * faceN.x + h.z * faceN.z) * Math.cos(e) + Math.sin(e) * faceN.y
          score += facing > 0.15 ? 2.6 * facing : -2
        }
        if (!best || score > best.score) best = { pos, target: { x: target.x, y: target.y, z: target.z }, fov, score, angle: th, elev: e, blocked }
        break
      }
    }
  }
  // Nothing fits (a tiny arena and two huge robots): straight above, which
  // always shows both and can never be inside a wall.
  return best || { pos: { x: target.x, y: target.y + base, z: target.z + 0.01 }, target: { ...target }, fov, score: -9, angle: 0, elev: Math.PI / 2, blocked: false }
}
