// ─────────────────────────────────────────────────────────────────────────────
// Seeded randomness for combat.
//
// A match is given one seed. Everything in the SIMULATION that needs a random
// number — pellet spread, which part a blast loads, how a torn part tumbles —
// draws from a stream derived from that seed, so the same seed and the same
// inputs produce the same fight. That is what makes a replay a replay rather
// than a re-enactment.
//
// Presentation keeps using Math.random() on purpose: sparks, smoke, damage
// number jitter and audio variation have no effect on the outcome, and seeding
// them would make a replay look eerily identical rather than merely play out
// the same. Only things that change what HAPPENS belong here.
//
// mulberry32: tiny, fast, good enough for a game, and — unlike Math.random —
// identical in every browser.
// ─────────────────────────────────────────────────────────────────────────────

export function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A 32-bit seed from a string, so a replay id or a room code can seed a match. */
export function seedFrom(str) {
  let h = 2166136261 >>> 0
  const s = String(str ?? '')
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

/** A fresh seed for a new match. */
export function newSeed() {
  return (Math.floor(Math.random() * 0xFFFFFFFF) >>> 0) || 1
}

/**
 * Named streams off one seed. Separate streams mean that adding a draw in one
 * system cannot shift the numbers every other system sees — without this, a
 * tweak to weapon spread would silently change how every part tumbles, and old
 * replays would stop matching.
 */
class CombatRandom {
  constructor(seed = 1) { this.reset(seed) }

  reset(seed) {
    this.seed = seed >>> 0
    this._streams = new Map()
  }

  /** The stream for a subsystem ('weapon', 'damage', 'debris', …). */
  stream(name) {
    let s = this._streams.get(name)
    if (!s) { s = mulberry32((this.seed ^ seedFrom(name)) >>> 0); this._streams.set(name, s) }
    return s
  }

  /** 0..1 from a named stream. */
  next(name) { return this.stream(name)() }
  /** Uniform in [a,b). */
  range(name, a, b) { return a + this.next(name) * (b - a) }
  /** Symmetric spread in [-m,+m). */
  spread(name, m) { return (this.next(name) * 2 - 1) * m }
  /** True with probability p. */
  chance(name, p) { return this.next(name) < p }
  /** A random element. */
  pick(name, arr) { return arr.length ? arr[Math.floor(this.next(name) * arr.length) % arr.length] : undefined }
}

/** The match-wide instance. CombatManager reseeds it at the start of every match. */
export const combatRandom = new CombatRandom(1)
