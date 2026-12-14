import * as THREE from 'three'
import { SpriteSheets, SHEETS } from './SpriteSheets.js'
import { VFX, DustGate, dustLook, scrapeLength } from '../../combat/vfxRules.js'

// ─────────────────────────────────────────────────────────────────────────────
// SheetEffects — the three sprite-sheet effects of a battle, as the battle asks
// for them. Owned by HitEffects (the arena's one particle pool), which steps and
// clears it. Rules and thresholds: combat/vfxRules.js. Drawing: SpriteSheets.js.
//
//   dust()    one cloud where something really struck, fixed in the world
//   burn()    smoke and fire that stays on a component, set anew every frame
//   scrape()  sparks at a floor contact, for as long as it keeps being reported
//
// Dust and scrapes are also written to a short log with their match time. An
// instant replay plays that log back at its own speed, so both look as they did
// and nothing is decided twice. Burning parts need no log: they know since when
// they burn.
// ─────────────────────────────────────────────────────────────────────────────

const LOG_SECONDS = 12
// How much of a cell its picture fills: sizes in vfxRules are sizes you SEE.
const FILL = { dust: 0.78, overheat: 0.9 }
const _p = new THREE.Vector3(), _d = new THREE.Vector3()

export class SheetEffects {
  constructor() {
    this.sheets = new SpriteSheets()
    this.clock = () => 0
    this._gate = new DustGate()
    this._burns = new Map()        // part key → { i, seen }
    this._scrapes = new Map()      // contact key → { i, heard, k }
    this._log = []
    this._at = null                // replay time, or null = live
    this._tick = 0
    this.budget = VFX.quality.medium
    this.total = { dust: 0, scrapes: 0 }
  }

  // Golden-ratio steps: start points as far apart as they can be, however many.
  _phase() { return (this._ph = ((this._ph ?? 0) + 0.618034) % 1) }

  configure(scene, view) { this.sheets.configure(scene, view); return this }

  /** 'low' | 'medium' | 'high' — how much is drawn at once, never what happened. */
  setQuality(q) {
    this.budget = VFX.quality[q] || VFX.quality.medium
    this.sheets.cull = this.budget.cull
  }

  // ── Dust ──────────────────────────────────────────────────────────────────

  /**
   * @param category 'minor' | 'normal' | 'heavy' | 'critical' | 'landing'
   * @param radius   size of the robot (or the part) it belongs to, su
   * @param pair     what hit what: the same two things make one cloud at a time
   */
  dust(point, category, radius = 2, { pair = null, gated = true, log = true } = {}) {
    const look = dustLook(category, radius)
    if (!look || point.y < -1) return null                       // down a pit there is no floor to raise it from
    if (gated && !this._gate.allow(this.clock(), point, radius, pair)) return null
    if (log) this._write({ type: 'dust', p: [point.x, point.y, point.z], category, radius })
    // Low on the robot or on the floor: it rolls out over the ground. Higher up it
    // bursts around the point that was struck.
    const size = look.width / FILL.dust, low = point.y < look.width * 0.3
    const live = this.sheets.count('dust')
    if (live >= this.budget.dust) return null
    this.total.dust++
    return this.sheets.play('dust', { pos: _p.set(point.x, low ? 0.02 : point.y, point.z), size, opacity: look.opacity, speed: look.speed, anchor: low ? null : 'centre' })
  }

  // ── Overheat ──────────────────────────────────────────────────────────────

  /**
   * This part is burning this frame. Keep calling it; when the calls stop, it
   * fades out. Nothing restarts while they go on.
   * @param top     world point the smoke leaves from
   * @param height  how tall it stands, su
   */
  burn(key, top, height, level = 'full') {
    let b = this._burns.get(key)
    if (b && !b.i.alive) { this._burns.delete(key); b = null }
    const O = VFX.overheat, k = level === 'reduced' ? O.reducedScale : 1
    const size = (height * k / FILL.overheat) * this.sheets.aspect('overheat'), opacity = O.opacity * (level === 'reduced' ? O.reducedOpacity : 1)
    if (!b) {
      // Each starts at its own moment of the loop, so two never move in step.
      const i = this.sheets.play('overheat', { pos: top, size, opacity, at: this._phase() * SHEETS.overheat.frameCount / SHEETS.overheat.fps })
      if (!i) return
      b = { i, seen: 0 }
      this._burns.set(key, b)
    }
    b.i.ending = false
    b.i.pos.copy(top)
    b.i.size = size; b.i.opacity = opacity
    b.seen = this._tick
  }

  // ── Scrape ────────────────────────────────────────────────────────────────

  /** A contact scraping the floor right now. Call at least ten times a second. */
  scrape(key, point, dir, k, radius = 2, { log = true } = {}) {
    if (log) this._write({ type: 'scrape', key, p: [point.x, point.y, point.z], d: [dir.x, dir.z], k, radius })
    let s = this._scrapes.get(key)
    if (s && (!s.i.alive || s.i.ending)) { this._scrapes.delete(key); s = null }     // the old spray finishes where it is
    // The whole cell is wider than the spray: from its origin to the left edge.
    const size = scrapeLength(k, radius) / SHEETS.sparks.anchor.x
    _d.set(dir.x, 0, dir.z).normalize()
    if (!s) {
      if (this._scrapes.size >= this.budget.scrape) return
      const i = this.sheets.play('sparks', { pos: _p.set(point.x, 0.04, point.z), dir: _d, size, opacity: 0.6 + 0.4 * k, at: this._phase() * SHEETS.sparks.frameCount / SHEETS.sparks.fps })
      if (!i) return
      this.total.scrapes++
      this._scrapes.set(key, { i, heard: 0 })
      return
    }
    s.heard = 0
    s.i.pos.set(point.x, 0.04, point.z)
    s.i.dir.lerp(_d, 0.5)
    if (s.i.dir.lengthSq() < 0.05) s.i.dir.copy(_d); else s.i.dir.normalize()
    s.i.size += (size - s.i.size) * 0.4
    s.i.opacity = 0.6 + 0.4 * k
  }

  // ── Time ──────────────────────────────────────────────────────────────────

  step(dt) {
    for (const [key, b] of this._burns) {
      if (b.seen >= this._tick - 1) continue                      // set this frame or the last one
      this.sheets.stop(b.i)
      this._burns.delete(key)
    }
    for (const [key, s] of this._scrapes) {
      s.heard += dt
      if (s.heard <= VFX.scrape.hold) continue
      this.sheets.stop(s.i)
      this._scrapes.delete(key)
    }
    if (dt > 0) this._tick++
    this.sheets.step(dt)
  }

  _write(e) {
    if (this._at != null) return
    const t = this.clock()
    e.t = t
    this._log.push(e)
    if (this._log.length > 64 && this._log[0].t < t - LOG_SECONDS) this._log = this._log.filter(x => x.t >= t - LOG_SECONDS)
  }

  /** An instant replay has reached match time t: draw what happened since the last call. null = back to live. */
  replayTo(t) {
    if (t == null) { this._at = null; return }
    const from = this._at == null || t < this._at ? t - 0.034 : this._at
    this._at = t
    for (const e of this._log) {
      if (e.t <= from || e.t > t) continue
      _v.set(...e.p)
      if (e.type === 'dust') this.dust(_v, e.category, e.radius, { gated: false, log: false })
      else this.scrape(e.key, _v, { x: e.d[0], z: e.d[1] }, e.k, e.radius, { log: false })
    }
  }

  /** Put away dust and sparks (a replay starts or ends). Burning parts keep burning. */
  hush() {
    this.sheets.hush('dust'); this.sheets.hush('sparks')
    this._scrapes.clear()
  }

  stats() { return { dust: this.sheets.count('dust'), burning: this.sheets.count('overheat'), scraping: this.sheets.count('sparks'), log: this._log.length } }

  clear() {
    this.sheets.clear()
    this._gate.clear()
    this._burns.clear(); this._scrapes.clear()
    this._log = []
    this._at = null
    this.total = { dust: 0, scrapes: 0 }
  }
}

const _v = new THREE.Vector3()
