// ─────────────────────────────────────────────────────────────────────────────
// Visible battle damage — the maths, with no three.js in it (tested headless).
//
// A hit that really met a part's surface pushes that part's own geometry in
// around the contact: a dent with a smooth edge, sized by how hard the hit was
// and by what the part is made of. Plastic dents a little and cracks early,
// aluminium dents deep and tears late, iron barely dents and cracks only when
// it is nearly finished. These are LOOKS: nothing here changes damage, health,
// colliders or the result. Gameplay numbers live in battleBalance.js and
// buildMaterials.js; these are separate on purpose.
//
// Every dent and crack is a list of timed steps, so the damage a robot shows is
// a pure function of match time. A replay asks for the damage "as it was at
// t", and sees dents form and cracks run at replay speed, starting from the
// damage that was already there — nothing is re-simulated.
// ─────────────────────────────────────────────────────────────────────────────

/** Visual damage profiles, one per build material. Lengths are scene units. */
export const DEFORM_PROFILES = {
  plastic: {
    dentRadius: 0.85,     // × the base radius of a hit
    depthRatio: 0.12,     // dent depth as a share of its radius
    maxRatio: 0.22,       // deepest a dent may get (share of its radius)
    crackFrom: 0.08,      // part integrity lost before hits start cracking it
    crackEvery: 0.12,     // a new crack per this much more integrity lost
    crackRank: 2,         // past crackFrom, a hit of this rank or harder always cracks (or extends a crack)
    crackScale: 2.3,      // crack size × dent radius
    crackLook: 'plastic',
    scratchLook: 'scuff', // stress-whitened scuffs, not bare metal
    scrape: true,
  },
  aluminium: {
    dentRadius: 1.0,
    depthRatio: 0.26,
    maxRatio: 0.42,
    crackFrom: 0.3,
    crackEvery: 0.18,
    crackRank: 3,
    crackScale: 1.7,
    crackLook: 'tear',
    scratchLook: 'scrape',
    scrape: true,
  },
  iron: {
    dentRadius: 0.8,
    depthRatio: 0.1,
    maxRatio: 0.2,
    crackFrom: 0.45,
    crackEvery: 0.22,
    crackRank: 3,
    crackScale: 1.4,
    crackLook: 'fracture',
    scratchLook: 'scrape',
    scrape: true,
  },
}

const ALIAS = { steel: 'iron', metal: 'iron' }

export function profileFor(material) {
  return DEFORM_PROFILES[material] || DEFORM_PROFILES[ALIAS[material]] || DEFORM_PROFILES.plastic
}

export const DEFORM = {
  formTime: 0.22,        // s — a dent presses in and settles over this long
  overshoot: 0.16,       // presses this much deeper than it settles
  growTime: 0.4,         // s — a crack runs to full length over this long
  minFrac: 0.004,        // a hit smaller than this share of the robot leaves no dent
  maxDents: 10,          // per mesh; more hits deepen the nearest instead
  mergeRadius: 0.6,      // × radius: a hit this close to a dent deepens that dent
  maxCracks: 32,         // crack/scratch decals per robot; past this, hits EXTEND the nearest one (never hide one)
  crackFirst: 0.55,      // how far a new crack runs on its first hit (share of its full pattern)
  crackExtend: 0.12,     // each later hit near it runs it this much further
  crackJoin: 0.6,        // × crack size: a hit this close to a crack extends it instead of starting another
  scratchFirst: 0.6,     // scratches likewise accumulate along one mark
  scratchExtend: 0.25,
  minCrackShare: 0.3,    // a crack is never smaller than this share of the part's largest size (readable from the chase camera)
  maxCrackShare: 0.9,    // …nor larger than this share
  thinShare: 0.4,        // a dent never goes deeper than this share of the part's thickness
  partShare: 0.45,       // a dent's radius never exceeds this share of the part's largest size
}

/** How big a dent a hit makes: radius and depth, before material caps. */
export function dentSize({ frac, family, profile, partSize }) {
  const f = Math.max(0, frac || 0)
  const blunt = family === 'striker' || family === 'flipper' || family === 'lifter' || family === 'ram'
  const base = (0.5 + 3 * Math.sqrt(f)) * (blunt ? 1.15 : 1)
  let radius = base * profile.dentRadius
  if (partSize > 0) radius = Math.min(radius, partSize * DEFORM.partShare)
  const depth = radius * profile.depthRatio * Math.min(1, 0.3 + 6 * f) * (blunt ? 1.2 : 1)
  return { radius, depth }
}

/** Smooth bowl: 1 at the centre, 0 at the rim, flat at both. s = distance / radius. */
export function falloff(s) {
  if (s >= 1) return 0
  const k = 1 - s * s
  return k * k
}

/** A dent's press-in curve: 0 → past 1 (compression) → settles at 1. */
export function pressCurve(x) {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const o = 1 + DEFORM.overshoot
  if (x < 0.55) { const u = x / 0.55; return o * (1 - (1 - u) * (1 - u)) }
  const u = (x - 0.55) / 0.45
  return o - DEFORM.overshoot * (u * u * (3 - 2 * u))
}

/** Depth of a dent at time t from its steps [{t, d}] (d = depth added by that hit). */
export function depthAt(steps, t) {
  let sum = 0
  for (const s of steps) {
    if (t < s.t) break
    sum += s.d * pressCurve((t - s.t) / DEFORM.formTime)
  }
  return sum
}

/** How far a crack has run (0..1) at time t. */
export function growthAt(t0, t) {
  if (t < t0) return 0
  const x = Math.min(1, (t - t0) / DEFORM.growTime)
  return 1 - (1 - x) * (1 - x) * (1 - x)
}

/**
 * Should this hit start a crack? Cracks follow how much of the part is gone,
 * not luck: one at `crackFrom`, then one more per `crackEvery`. A heavy hit
 * (rank ≥ 3) on a part past its threshold always cracks it.
 */
export function cracksDue(profile, lostBefore, lostAfter, rank) {
  if (lostAfter < profile.crackFrom) return 0
  const step = (x) => x < profile.crackFrom ? 0 : 1 + Math.floor((x - profile.crackFrom) / profile.crackEvery)
  const n = step(lostAfter) - step(lostBefore)
  return n > 0 ? n : (rank >= (profile.crackRank ?? 3) ? 1 : 0)
}

/**
 * How far a crack (or scratch) has run at time t: 0..1 of its full pattern.
 * steps: [{ t, add }] — the hit that started it, then every hit that extended
 * it. Only ever grows with t, so a crack never fades: a replay asking for an
 * earlier t sees less of it, never a different one.
 */
export function crackReachAt(steps, t) {
  let sum = 0
  for (const s of steps) {
    if (t < s.t) break
    sum += s.add * growthAt(s.t, t)
  }
  return Math.min(1, sum)
}

/** How pronounced a crack is at t (0..1): deeper, darker and wider with every hit that has reached it. */
export function crackStrengthAt(steps, t) {
  let n = 0
  for (const s of steps) { if (t < s.t) break; n += growthAt(s.t, t) }
  return n <= 0 ? 0 : Math.min(1, 0.45 + 0.11 * (n - 1) + 0.1 * Math.min(1, n))
}

/** Size of a crack decal on a part: from the dent, but never too small to read nor bigger than the part. */
export function crackSize(dentRadius, profile, partSize, extra = 1) {
  let s = dentRadius * profile.crackScale * extra
  if (partSize > 0) s = Math.min(Math.max(s, partSize * DEFORM.minCrackShare), partSize * DEFORM.maxCrackShare)
  return s
}

/**
 * Index of the nearest entry (each { c: {x,y,z}, size }) within `share × size`
 * of p, or -1. Used to grow one crack or scratch instead of stacking another.
 */
export function nearestWithin(list, p, share) {
  let best = -1, bestD = Infinity
  for (let i = 0; i < list.length; i++) {
    const e = list[i]
    const d = Math.hypot(e.c.x - p.x, e.c.y - p.y, e.c.z - p.z)
    if (d < e.size * share && d < bestD) { bestD = d; best = i }
  }
  return best
}

/**
 * Where a new permanent impact mark goes when a robot already carries `max`:
 * never dropped and never recycling an older one — it is merged into the
 * nearest mark of the same type on the same part (which grows a little).
 * marks: [{ host, type, c: {x,y,z} }]. Returns { merge: index } or { merge: -1 } (add a new one).
 */
export function markSlot(marks, host, type, p, max, near = 0) {
  let best = -1, bestD = Infinity
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i]
    if (m.host !== host || m.type !== type) continue
    const d = Math.hypot(m.c.x - p.x, m.c.y - p.y, m.c.z - p.z)
    if (d < bestD) { bestD = d; best = i }
  }
  if (best >= 0 && bestD < near) return { merge: best }
  if (marks.length < max) return { merge: -1 }
  if (best >= 0) return { merge: best }
  // No mark of this type on this part yet: the nearest mark of ANY type on it.
  for (let i = 0; i < marks.length; i++) {
    const m = marks[i]
    if (m.host !== host) continue
    const d = Math.hypot(m.c.x - p.x, m.c.y - p.y, m.c.z - p.z)
    if (d < bestD) { bestD = d; best = i }
  }
  return { merge: best }      // -1 only when the part has no marks at all: then it gets its first one
}

// ── Deterministic randomness (both online screens draw the same crack) ──────
export function hashString(str, salt = 0) {
  let h = 2166136261 ^ salt
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A crack as line segments in a unit square ([-1, 1]²), each with the order in
 * which it appears (0 = first, 1 = last), so a crack can be drawn running out
 * from the impact. `look`: plastic (long, branching), tear (short, jagged,
 * along one line), fracture (a few stiff straight runs), scrape (parallel streaks).
 */
export function crackPattern(seed, look = 'plastic') {
  const r = rng(seed)
  const segs = []
  const run = (x, y, ang, len, steps, jitter, w, o0, o1, depth) => {
    let px = x, py = y
    for (let i = 0; i < steps; i++) {
      ang += (r() - 0.5) * jitter
      const l = len / steps
      const nx = px + Math.cos(ang) * l, ny = py + Math.sin(ang) * l
      const oa = o0 + (o1 - o0) * (i / steps), ob = o0 + (o1 - o0) * ((i + 1) / steps)
      segs.push({ x0: px, y0: py, x1: nx, y1: ny, w: w * (1 - 0.55 * i / steps), o0: oa, o1: ob })
      if (depth > 0 && r() < (look === 'plastic' ? 0.35 : 0.18)) {
        run(nx, ny, ang + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.7), len * (0.25 + r() * 0.3), Math.max(2, steps >> 1), jitter, w * 0.6, ob, Math.min(1, ob + 0.35), depth - 1)
      }
      px = nx; py = ny
    }
  }
  if (look === 'scrape' || look === 'scuff') {
    const n = 3 + Math.floor(r() * 4)
    for (let i = 0; i < n; i++) {
      const y = (r() - 0.5) * 0.8, x0 = -0.9 + r() * 0.6, x1 = 0.2 + r() * 0.7
      segs.push({ x0, y0: y, x1, y1: y + (r() - 0.5) * 0.06, w: 0.006 + r() * 0.012, o0: 0, o1: 1 })
    }
    return segs
  }
  const arms = look === 'plastic' ? 3 + Math.floor(r() * 3) : look === 'tear' ? 2 : 2 + Math.floor(r() * 2)
  const base = r() * Math.PI * 2
  for (let i = 0; i < arms; i++) {
    const ang = look === 'tear' ? base + i * Math.PI + (r() - 0.5) * 0.3 : base + (i / arms) * Math.PI * 2 + (r() - 0.5) * 0.8
    const len = (look === 'fracture' ? 0.55 : 0.7) + r() * 0.3
    const jitter = look === 'plastic' ? 0.9 : look === 'tear' ? 1.3 : 0.35
    const w = look === 'tear' ? 0.05 : look === 'fracture' ? 0.04 : 0.032
    run(0, 0, ang, len, look === 'fracture' ? 3 : 6, jitter, w, 0, 1, look === 'fracture' ? 1 : 2)
  }
  return segs
}

/**
 * Where a dent goes on a mesh: merge into an existing one when the hit lands
 * close to it (repeated hits deepen one spot), else a new one. When the mesh
 * already carries `maxDents`, the nearest dent takes the hit.
 * dents: [{ c: {x,y,z}, radius }], p = hit point (same space). Returns an index or -1.
 */
export function dentSlot(dents, p) {
  let best = -1, bestD = Infinity
  for (let i = 0; i < dents.length; i++) {
    const d = dents[i]
    const dist = Math.hypot(d.c.x - p.x, d.c.y - p.y, d.c.z - p.z)
    if (dist < bestD) { bestD = dist; best = i }
  }
  if (best >= 0 && bestD < dents[best].radius * DEFORM.mergeRadius) return best
  if (dents.length >= DEFORM.maxDents) return best
  return -1
}

/**
 * Split every triangle whose longest edge is longer than `edge` (midpoints,
 * 4 children per level, at most `maxLevel` levels), so a flat box face gets
 * enough vertices to bend. Works on NON-indexed attribute arrays of any item
 * size (positions, normals, uvs, colours); group ranges are rebuilt.
 * Returns { arrays, count, groups } or null when the result would exceed maxVerts.
 */
export function subdivide({ arrays, sizes, count, groups }, edge, maxLevel = 4, maxVerts = 12000) {
  const P = arrays[0]
  const tris = count / 3
  const level = new Uint8Array(tris)
  let total = 0
  for (let t = 0; t < tris; t++) {
    const i = t * 9
    const e = Math.max(
      Math.hypot(P[i] - P[i + 3], P[i + 1] - P[i + 4], P[i + 2] - P[i + 5]),
      Math.hypot(P[i + 3] - P[i + 6], P[i + 4] - P[i + 7], P[i + 5] - P[i + 8]),
      Math.hypot(P[i + 6] - P[i], P[i + 7] - P[i + 1], P[i + 8] - P[i + 2]))
    const k = e > edge ? Math.min(maxLevel, Math.ceil(Math.log2(e / edge))) : 0
    level[t] = k
    total += 3 * (1 << (2 * k))
  }
  if (total > maxVerts) return null
  if (total === count) return { arrays, count, groups }
  const out = sizes.map(s => new Float32Array(total * s))
  const wr = new Int32Array(sizes.length)
  const emit = (vals) => { for (let a = 0; a < sizes.length; a++) { const s = sizes[a], o = out[a]; for (let k = 0; k < s; k++) o[wr[a]++] = vals[a][k] } }
  const mid = (u, v) => u.map((x, a) => { const r = new Array(x.length); for (let k = 0; k < x.length; k++) r[k] = (x[k] + v[a][k]) * 0.5; return r })
  const split = (A, B, C, k) => {
    if (k === 0) { emit(A); emit(B); emit(C); return }
    const ab = mid(A, B), bc = mid(B, C), ca = mid(C, A)
    split(A, ab, ca, k - 1); split(ab, B, bc, k - 1); split(ca, bc, C, k - 1); split(ab, bc, ca, k - 1)
  }
  const vert = (i) => sizes.map((s, a) => { const r = new Array(s); for (let k = 0; k < s; k++) r[k] = arrays[a][i * s + k]; return r })
  // Group starts move: count the new vertices each old triangle became.
  const newStart = new Int32Array(tris + 1)
  for (let t = 0; t < tris; t++) {
    newStart[t + 1] = newStart[t] + 3 * (1 << (2 * level[t]))
    if (level[t] === 0) { for (let v = 0; v < 3; v++) { const x = vert(t * 3 + v); emit(x) } }
    else split(vert(t * 3), vert(t * 3 + 1), vert(t * 3 + 2), level[t])
  }
  const g2 = (groups || []).map(g => {
    const t0 = Math.floor(g.start / 3), t1 = Math.min(tris, Math.floor((g.start + g.count) / 3))
    return { start: newStart[t0], count: newStart[t1] - newStart[t0], materialIndex: g.materialIndex }
  })
  return { arrays: out, count: total, groups: g2 }
}
