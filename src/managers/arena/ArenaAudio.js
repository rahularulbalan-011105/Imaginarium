// ─────────────────────────────────────────────────────────────────────────────
// ArenaAudio — combat audio hook layer with synthesized PLACEHOLDER sounds.
//
// Every combat event routes through play(event). Sounds are generated with the
// WebAudio API (oscillator/noise bursts) so NO asset files are needed yet — but
// the seam is a simple event→generator registry, so swapping in real samples
// later is a one-line change per event (replace the generator with a buffer play).
//
// Events: fire_primary, fire_secondary, fire_shotgun, fire_rocket, melee_swing,
//         reload, dry_fire,
//         impact_light / impact_pellet / impact_heavy, sizzle, armor_impact,
//         impact_steel / impact_aluminium / impact_plastic   (material clangs),
//         armor_break, part_break, part_snap, zap, clank, explosion,
//         overheat, overheat_warn, ko_horn, destruction,
//         move (looping servo hum).
// The AudioContext is created lazily and resumed on the first user gesture
// (the arena launch button click), per browser autoplay policy.
//
// A material impact is not a different volume of the same clang: steel is a
// long bright ring over a hard transient, aluminium is a shorter duller ring,
// and plastic has no ring at all — a knock and a crack. `opts.frac` (how hard
// the hit landed, as a share of the robot's structure) opens the pitch and
// loudness continuously, so a glancing round and a full-force slam on the same
// plate are audibly different events.
// ─────────────────────────────────────────────────────────────────────────────

class ArenaAudio {
  constructor() {
    this._ctx = null
    this._master = null
    this._enabled = true
    this._moveGain = null
    this._moveOsc = null
    this._lastPlay = {}   // event → last time (throttle)
  }

  setEnabled(v) { this._enabled = v; if (!v) this.stopMove() }

  /** Master volume 0..1 (0 = silent but still wired up). */
  setVolume(v) {
    const g = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.35))
    if (this._master && this._ctx) this._master.gain.setTargetAtTime(g, this._ctx.currentTime, 0.05)
    this._volume = g
  }

  // Create/resume the context. Call on a user gesture (arena start).
  resume() {
    if (!this._enabled) return
    try {
      if (!this._ctx) {
        const AC = window.AudioContext || window.webkitAudioContext
        if (!AC) return
        this._ctx = new AC()
        this._master = this._ctx.createGain()
        this._master.gain.value = 0.35
        this._master.connect(this._ctx.destination)
      }
      if (this._ctx.state === 'suspended') this._ctx.resume()
    } catch (_) { /* audio unavailable — silent */ }
  }

  // ── Event dispatch ──────────────────────────────────────────────────────────
  play(event, opts = {}) {
    if (!this._enabled || !this._ctx) return
    // Throttle rapid repeats (e.g. autocannon 8Hz) so it doesn't clip.
    const now = this._ctx.currentTime
    const gap = opts.minGap ?? 0.03
    if (this._lastPlay[event] && now - this._lastPlay[event] < gap) return
    this._lastPlay[event] = now
    const gen = GENERATORS[event]
    if (gen) { try { gen(this, opts) } catch (_) {} }
  }

  // Looping servo/motor hum while the player moves (volume tracks speed 0..1).
  move(intensity) {
    if (!this._enabled || !this._ctx) return
    const target = Math.max(0, Math.min(1, intensity)) * 0.06
    if (target <= 0.001) { this.stopMove(); return }
    if (!this._moveOsc) {
      this._moveOsc = this._ctx.createOscillator()
      this._moveOsc.type = 'sawtooth'
      this._moveOsc.frequency.value = 70
      this._moveGain = this._ctx.createGain()
      this._moveGain.gain.value = 0
      this._moveOsc.connect(this._moveGain).connect(this._master)
      this._moveOsc.start()
    }
    this._moveOsc.frequency.setTargetAtTime(60 + intensity * 55, this._ctx.currentTime, 0.1)
    this._moveGain.gain.setTargetAtTime(target, this._ctx.currentTime, 0.08)
  }

  stopMove() {
    if (this._moveGain && this._ctx) this._moveGain.gain.setTargetAtTime(0, this._ctx.currentTime, 0.1)
  }

  clear() {
    this.stopMove()
    if (this._moveOsc) { try { this._moveOsc.stop() } catch (_) {} this._moveOsc = null; this._moveGain = null }
    this._lastPlay = {}
  }

  // ── Low-level synth primitives ──────────────────────────────────────────────
  _tone({ type = 'sine', f0, f1, dur, gain = 0.3, delay = 0 }) {
    const ctx = this._ctx, t = ctx.currentTime + delay
    const osc = ctx.createOscillator(); osc.type = type
    osc.frequency.setValueAtTime(f0, t)
    if (f1 != null) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur)
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gain, t + 0.005)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(g).connect(this._master)
    osc.start(t); osc.stop(t + dur + 0.02)
  }

  // `hp` (optional) switches the filter to a highpass at that frequency (hiss/crack).
  _noise({ dur, gain = 0.3, lp = 4000, hp = 0, delay = 0 }) {
    const ctx = this._ctx, t = ctx.currentTime + delay
    const n = Math.floor(ctx.sampleRate * dur)
    const buf = ctx.createBuffer(1, n, ctx.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n)
    const src = ctx.createBufferSource(); src.buffer = buf
    const filt = ctx.createBiquadFilter(); filt.type = hp ? 'highpass' : 'lowpass'; filt.frequency.value = hp || lp
    const g = ctx.createGain(); g.gain.value = gain
    src.connect(filt).connect(g).connect(this._master)
    src.start(t)
  }
}

// event → generator. Swap any of these for sample playback later.
const GENERATORS = {
  fire_primary:   (a) => { a._tone({ type: 'square', f0: 320, f1: 120, dur: 0.09, gain: 0.22 }); a._noise({ dur: 0.06, gain: 0.14, lp: 3000 }) },
  fire_secondary: (a) => { a._noise({ dur: 0.14, gain: 0.24, lp: 1600 }); a._tone({ type: 'sawtooth', f0: 180, f1: 60, dur: 0.14, gain: 0.16 }) },
  hit:            (a) => { a._tone({ type: 'triangle', f0: 900, f1: 400, dur: 0.05, gain: 0.16 }) },
  armor_impact:   (a) => { a._tone({ type: 'square', f0: 220, f1: 110, dur: 0.08, gain: 0.16 }); a._noise({ dur: 0.05, gain: 0.1, lp: 2500 }) },
  explosion:      (a) => { a._noise({ dur: 0.5, gain: 0.5, lp: 1800 }); a._tone({ type: 'sine', f0: 90, f1: 30, dur: 0.5, gain: 0.35 }) },
  destruction:    (a) => { a._noise({ dur: 0.8, gain: 0.6, lp: 1400 }); a._tone({ type: 'sine', f0: 120, f1: 25, dur: 0.8, gain: 0.4 }); a._tone({ type: 'sawtooth', f0: 200, f1: 40, dur: 0.6, gain: 0.2, delay: 0.05 }) },
  overheat:       (a) => { a._tone({ type: 'sine', f0: 660, f1: 990, dur: 0.18, gain: 0.18 }); a._tone({ type: 'sine', f0: 660, f1: 990, dur: 0.18, gain: 0.18, delay: 0.22 }) },
  // Weapon reports.
  fire_shotgun:   (a) => { a._noise({ dur: 0.2, gain: 0.34, lp: 1300 }); a._tone({ type: 'sine', f0: 130, f1: 45, dur: 0.18, gain: 0.28 }) },
  fire_rocket:    (a) => { a._noise({ dur: 0.34, gain: 0.2, hp: 900 }); a._tone({ type: 'sawtooth', f0: 110, f1: 220, dur: 0.3, gain: 0.12 }) },
  melee_swing:    (a) => { a._noise({ dur: 0.13, gain: 0.16, hp: 1400 }); a._tone({ type: 'sine', f0: 210, f1: 90, dur: 0.12, gain: 0.14 }) },
  // Impacts, by weight (opts.level 1–3 scales loudness a little).
  impact_light:   (a, o) => { const g = 0.1 + 0.03 * (o.level || 2); a._tone({ type: 'triangle', f0: 1500 + Math.random() * 500, f1: 600, dur: 0.035, gain: g }); a._noise({ dur: 0.025, gain: g * 0.6, hp: 2500 }) },
  impact_pellet:  (a) => { a._noise({ dur: 0.07, gain: 0.2, lp: 3200 }); a._tone({ type: 'triangle', f0: 1100, f1: 500, dur: 0.05, gain: 0.1 }) },
  impact_heavy:   (a) => { a._tone({ type: 'sine', f0: 150, f1: 48, dur: 0.2, gain: 0.34 }); a._tone({ type: 'square', f0: 310, f1: 140, dur: 0.09, gain: 0.13 }); a._noise({ dur: 0.1, gain: 0.2, lp: 1500 }) },
  sizzle:         (a) => { a._noise({ dur: 0.16, gain: 0.07, hp: 3200 }) },
  // Things breaking.
  armor_break:    (a) => { a._noise({ dur: 0.16, gain: 0.26, hp: 1800 }); a._tone({ type: 'square', f0: 520, f1: 190, dur: 0.14, gain: 0.16 }); a._tone({ type: 'triangle', f0: 1900, f1: 900, dur: 0.1, gain: 0.1, delay: 0.03 }) },
  part_break:     (a) => { a._noise({ dur: 0.07, gain: 0.34, hp: 1200 }); a._tone({ type: 'square', f0: 420, f1: 110, dur: 0.18, gain: 0.2 }); a._tone({ type: 'sine', f0: 170, f1: 55, dur: 0.22, gain: 0.26, delay: 0.02 }) },
  zap:            (a) => { a._tone({ type: 'sawtooth', f0: 2200, f1: 380, dur: 0.06, gain: 0.07 }); a._noise({ dur: 0.05, gain: 0.06, hp: 4000 }) },
  clank:          (a) => { a._tone({ type: 'triangle', f0: 760, f1: 330, dur: 0.09, gain: 0.15 }); a._tone({ type: 'square', f0: 190, f1: 120, dur: 0.06, gain: 0.08 }) },

  // ── Material impacts ──────────────────────────────────────────────────────
  // STEEL: a hard transient plus a long, bright, slowly decaying ring. Two
  // detuned partials, because one sine reads as a beep and never as metal.
  impact_steel: (a, o) => {
    const f = Math.max(0, Math.min(1, o?.frac ?? 0.05))
    const g = 0.12 + 0.2 * Math.sqrt(f)
    a._noise({ dur: 0.03, gain: g * 0.9, hp: 3000 })                                 // the strike itself
    a._tone({ type: 'triangle', f0: 1750 + f * 500, f1: 1500, dur: 0.34, gain: g * 0.55 })
    a._tone({ type: 'sine', f0: 2630, f1: 2300, dur: 0.26, gain: g * 0.3, delay: 0.004 })
    a._tone({ type: 'sine', f0: 420, f1: 300, dur: 0.14, gain: g * 0.4 })            // body of the plate
  },
  // ALUMINIUM: the same shape, shorter and duller — less mass behind it.
  impact_aluminium: (a, o) => {
    const f = Math.max(0, Math.min(1, o?.frac ?? 0.05))
    const g = 0.1 + 0.18 * Math.sqrt(f)
    a._noise({ dur: 0.03, gain: g * 0.8, hp: 2400 })
    a._tone({ type: 'triangle', f0: 1180 + f * 340, f1: 900, dur: 0.17, gain: g * 0.5 })
    a._tone({ type: 'sine', f0: 330, f1: 220, dur: 0.11, gain: g * 0.38 })
  },
  // PLASTIC: a knock and a crack. No ring, no sparkle — a lowpassed thud with
  // a brittle snap on top, which is what a shell actually sounds like.
  impact_plastic: (a, o) => {
    const f = Math.max(0, Math.min(1, o?.frac ?? 0.05))
    const g = 0.11 + 0.17 * Math.sqrt(f)
    a._tone({ type: 'sine', f0: 240 + f * 120, f1: 95, dur: 0.1, gain: g })
    a._noise({ dur: 0.05, gain: g * 0.55, lp: 1500 })
    if (f > 0.03) a._noise({ dur: 0.035, gain: g * 0.4, hp: 2200, delay: 0.012 })    // the crack
  },

  // ── Weapon handling ───────────────────────────────────────────────────────
  // A magazine change: the mechanical sequence, not a single click — out, in,
  // bolt home. It is the cue that tells a player why their gun stopped.
  reload: (a) => {
    a._tone({ type: 'square', f0: 300, f1: 180, dur: 0.045, gain: 0.1 })
    a._noise({ dur: 0.04, gain: 0.08, hp: 1800, delay: 0.09 })
    a._tone({ type: 'square', f0: 220, f1: 140, dur: 0.05, gain: 0.11, delay: 0.09 })
    a._tone({ type: 'triangle', f0: 620, f1: 300, dur: 0.06, gain: 0.1, delay: 0.21 })
  },
  // Trigger pulled on an empty or offline weapon.
  dry_fire: (a) => { a._tone({ type: 'square', f0: 420, f1: 260, dur: 0.03, gain: 0.07 }) },

  // ── Warnings ──────────────────────────────────────────────────────────────
  // Approaching overheat: a rising two-tone that repeats. Distinct from the
  // `overheat` event, which is the moment the weapon actually cuts out.
  overheat_warn: (a) => {
    a._tone({ type: 'square', f0: 880, dur: 0.07, gain: 0.08 })
    a._tone({ type: 'square', f0: 1180, dur: 0.07, gain: 0.08, delay: 0.1 })
  },
  // A part tearing off its mount: the mount letting go, then the part landing.
  part_snap: (a) => {
    a._noise({ dur: 0.05, gain: 0.3, hp: 2600 })
    a._tone({ type: 'square', f0: 700, f1: 160, dur: 0.1, gain: 0.18 })
    a._tone({ type: 'sine', f0: 150, f1: 60, dur: 0.3, gain: 0.24, delay: 0.04 })
  },
  // End of the match. A low, flat, two-stage horn — a boxing bell would be
  // charming and wrong; this is the sound a match clock makes.
  ko_horn: (a) => {
    a._tone({ type: 'sawtooth', f0: 165, dur: 0.55, gain: 0.26 })
    a._tone({ type: 'sawtooth', f0: 110, dur: 0.55, gain: 0.3, delay: 0.005 })
    a._tone({ type: 'sawtooth', f0: 165, dur: 0.85, gain: 0.26, delay: 0.62 })
    a._tone({ type: 'sawtooth', f0: 110, dur: 0.85, gain: 0.3, delay: 0.625 })
  },
}

export const arenaAudio = new ArenaAudio()
