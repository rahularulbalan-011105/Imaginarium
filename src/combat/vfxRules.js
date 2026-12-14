// ─────────────────────────────────────────────────────────────────────────────
// Battle VFX rules — every threshold and size behind the three sprite-sheet
// effects (dust cloud, engine overheat, floor-scrape sparks), in one place.
//
// Pure: no Three.js, no Rapier, no store. The browser, the battle server and the
// tests read the same answers. Visual only: nothing here is a damage number, and
// nothing that reads this may change one.
// ─────────────────────────────────────────────────────────────────────────────

export const VFX = {
  // ── Dust: one cloud where something really struck something ───────────────
  // width = the cloud's full width, in robot radii. null = draw nothing.
  dust: {
    minor: null,                                   // a tap, a saw tick
    normal: { width: 1.5, opacity: 0.5, speed: 1.25 },
    heavy: { width: 2.1, opacity: 0.65, speed: 1.1 },
    critical: { width: 2.8, opacity: 0.78, speed: 1 },
    landing: { width: 2.4, opacity: 0.7, speed: 1 },
    minWidth: 2.2, maxWidth: 15,                   // su
    // One contact = one cloud: a second one this soon, this close, is the same hit.
    mergeSeconds: 0.35, mergeDistance: 0.8,        // s · robot radii
    pairCooldown: 0.5,                             // s between two clouds for the same two things
    wall: { minSpeed: 7, heavy: 12, critical: 20, cooldownMs: 600, clearMs: 1200 },      // su/s into the wall
    // clearMs: a robot pushing against a wall bobs on it; until it has been off the
    // wall this long, only another `heavy` arrival counts.
    debris: { minSpeed: 9, minSize: 0.9 },         // a loose part: su/s on landing · su, longest side
  },

  // ── Overheat: smoke and fire on a part that is nearly or completely gone ──
  // Shares of the part's own health. The sheet has fire baked in from its first
  // frame, so a "light smoke" stage would be a small fire on a part with a third
  // of its life left: `reducedAt` is therefore off (0). Raise it to 0.35 to use it.
  overheat: {
    startAt: 0.15,
    reducedAt: 0, reducedScale: 0.6, reducedOpacity: 0.5,
    robotAt: 0.15,                                 // whole robot, when no system of its own is burning
    // Sprite height: this × the part's longest side, held between these robot radii.
    height: 3.2, minRadii: 1.1, maxRadii: 2,
    opacity: 0.92, fadeIn: 0.6, fadeOut: 0.8,
  },

  // ── Scrape: metal dragging on the arena floor ─────────────────────────────
  scrape: {
    margin: 0.03,                                  // su: this close is touching
    minSpeed: 6,                                   // su/s of sliding at the contact point
    fullSpeed: 60,                                 // … where the sparks are at their biggest
    // Share of the robot's weight on the contact. A low spinner's teeth graze the
    // floor with up to a tenth of it while it simply stands; digging in is far more.
    minLoad: 0.15,
    fullLoad: 0.7,
    // Sparks per material (0 = none). Game looks, not metallurgy.
    material: { iron: 1, aluminium: 0.45, plastic: 0, rubber: 0 },
    length: [0.9, 2.4], maxLength: 12,             // robot radii at intensity 0 → 1 · su
    hold: 0.12,                                    // s without news before the emitter stops
  },

  // ── How much at once, by graphics profile ─────────────────────────────────
  quality: {
    low: { dust: 4, smokePerRobot: 1, scrape: 2, cull: 70 },
    medium: { dust: 8, smokePerRobot: 2, scrape: 4, cull: 110 },
    high: { dust: 14, smokePerRobot: 3, scrape: 6, cull: 200 },
  },
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
const lerp = (a, b, k) => a + (b - a) * k

/** The dust category of a graded impact (cinematics.classifyImpact rank 0..5). */
export const dustForRank = (rank) => (rank >= 3 ? 'critical' : rank === 2 ? 'heavy' : rank === 1 ? 'normal' : 'minor')

/** Driven, pushed or thrown into a wall, by the speed into it. null = too soft. */
export function dustForWall(speed, W = VFX.dust.wall) {
  return speed < W.minSpeed ? null : speed >= W.critical ? 'critical' : speed >= W.heavy ? 'heavy' : 'normal'
}

/** { width, opacity, speed } in su, or null for "draw nothing". */
export function dustLook(category, radius = 2) {
  const c = VFX.dust[category]
  if (!c) return null
  return { width: clamp(c.width * radius, VFX.dust.minWidth, VFX.dust.maxWidth), opacity: c.opacity, speed: c.speed }
}

/**
 * The same contact reported twice (both robots of a ram, a drum biting three
 * times in a row) is one cloud. Robots leaning on each other never pass this.
 */
export class DustGate {
  constructor() { this._recent = []; this._pairs = new Map() }

  allow(t, p, radius = 2, pair = null) {
    const D = VFX.dust
    this._recent = this._recent.filter(r => t - r.t < D.mergeSeconds && r.t <= t)
    if (this._recent.some(r => Math.hypot(r.x - p.x, r.y - p.y, r.z - p.z) < D.mergeDistance * radius)) return false
    if (pair) {
      const last = this._pairs.get(pair)
      if (last != null && t >= last && t - last < D.pairCooldown) return false
      this._pairs.set(pair, t)
    }
    this._recent.push({ t, x: p.x, y: p.y, z: p.z })
    return true
  }

  clear() { this._recent = []; this._pairs.clear() }
}

// Which systems burn, most telling first. A plain armour plate never does.
const BURNS = { battery: 5, motor: 4, controller: 3, weapon: 2, chassis: 1 }
const DRIVERS = new Set(['l298n', 'uln2003', 'pca9685'])      // motor drivers burn like the board they serve
const systemOf = (p) => (p.critical && BURNS[p.critical] ? p.critical : DRIVERS.has(p.type) ? 'controller' : p.isWeapon ? 'weapon' : p.isRoot ? 'chassis' : null)

/** A part's own health 0..1, the same whether it is still on the robot or not. */
export const vfxHealth = (p) => (p.wrecked ? 0 : Math.max(0, 1 - p.damage / p.cap))

/**
 * Which of a robot's parts should be burning now.
 *
 * @param parts   [{ id, critical, isWeapon, isRoot, damage, cap, wrecked, group }]
 *                `group` = the weapon a part belongs to: a weapon smokes once,
 *                not once per tooth
 * @param opts    max       how many at most (graphics profile)
 *                robot     the whole robot's health 0..1 (the fallback)
 *                lit       ids already burning: they keep their place, so smoke
 *                          never hops between parts from frame to frame
 * @returns [{ id, level: 'full' | 'reduced' }]
 */
export function overheatTargets(parts, { max = 2, robot = 1, lit = new Set() } = {}) {
  const O = VFX.overheat, found = []
  for (const p of parts) {
    const sys = systemOf(p)
    if (!sys) continue
    const h = vfxHealth(p)
    const level = h <= O.startAt ? 'full' : h <= O.reducedAt ? 'reduced' : null
    if (level) found.push({ id: p.id, level, group: p.group || p.id, score: (lit.has(p.id) ? 100 : 0) + BURNS[sys] + (1 - h) })
  }
  found.sort((a, b) => b.score - a.score)
  const out = [], groups = new Set()
  for (const f of found) {
    if (groups.has(f.group)) continue
    groups.add(f.group)
    out.push({ id: f.id, level: f.level })
    if (out.length >= max) break
  }
  // Nothing of its own is burning, but the robot as a whole is all but finished
  // (a plain-shape robot has no motors or boards to single out).
  if (!out.length && robot <= O.robotAt) {
    const root = parts.find(p => p.isRoot) || parts[0]
    if (root) out.push({ id: root.id, level: 'full' })
  }
  return out
}

/** How strongly a material sparks, 0..1. An unlabelled weapon part is metal. */
export function sparkOf(material, fallback = 0) {
  const k = VFX.scrape.material[material]
  return k == null ? fallback : k
}

/**
 * 0 = no sparks, else how strong (0..1]. Speed = sliding speed at the contact
 * point; load = the share of the robot's weight resting on it.
 */
export function scrapeIntensity({ speed, load = 1, material, fallback = 0 }) {
  const S = VFX.scrape, m = sparkOf(material, fallback)
  if (m <= 0 || !(speed >= S.minSpeed) || !(load >= S.minLoad)) return 0
  const v = clamp((speed - S.minSpeed) / (S.fullSpeed - S.minSpeed), 0, 1)
  const l = clamp(load / S.fullLoad, 0, 1)
  return clamp(m * (0.2 + 0.8 * Math.sqrt(v)) * (0.6 + 0.4 * l), 0.05, 1)
}

/** The sprite's length in su for a scrape this strong. */
export const scrapeLength = (k, radius = 2) => Math.min(VFX.scrape.maxLength, lerp(VFX.scrape.length[0], VFX.scrape.length[1], clamp(k, 0, 1)) * radius)
