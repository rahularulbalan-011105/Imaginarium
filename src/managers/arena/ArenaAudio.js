// ─────────────────────────────────────────────────────────────────────────────
// ArenaAudio — combat audio hook layer: real samples where we have them,
// synthesized placeholders everywhere else.
//
// Every combat event routes through play(event). An event listed in SAMPLES
// plays a decoded mp3 from public/sounds/; every other event falls through to
// the synthesized GENERATORS below. The fall-through is also the failure path:
// until the fetch finishes — and forever, if it fails or the file is missing —
// the synth voice plays instead, so the arena is never silent and never waits
// on the network. This is why the generators stay.
//
// Sampled: fire_primary (autocannon), fire_shotgun, fire_rocket (launch),
//          explosion (rocket detonation), fire_flame (a sustained LOOP, held
//          open by hold() rather than retriggered — see below).
// Events: fire_primary, fire_secondary, fire_shotgun, fire_rocket, melee_swing,
//         reload, dry_fire,
//         impact_light / impact_pellet / impact_heavy, sizzle, armor_impact,
//         impact_steel / impact_aluminium / impact_plastic   (material clangs),
//         armor_break, part_break, part_snap, zap, clank, explosion,
//         overheat, overheat_warn, ko_horn, destruction,
//         count_beep, count_go, victory, defeat, scrape,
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

const BASE = import.meta.env.BASE_URL

// ─── Sampled events ──────────────────────────────────────────────────────────
// Every number here was measured off the shipped file's RMS envelope, not
// guessed. `tools/optimize-sounds.mjs` already trimmed digital silence from
// both ends, so offsets are small — but the windows still matter, because a
// weapon's fire rate and its sample's length are set by different people:
//
//   dur      how much of the sample we let through. The autocannon fires at
//            8 Hz (125 ms); its sample is a 1.6 s cannon boom. Played whole it
//            would stack ~12 voices into mush, so it is cut to the transient.
//   release  fade applied at the end of `dur`, so a cut is never a click.
//   jitter   ± playback-rate variation per shot. Without it, repeats of one
//            buffer phase-comb into a buzz and a 3-rocket burst sounds like
//            one sample played three times instead of three rockets.
//   gain     balanced against the synth voices, which run 0.1–0.5 into the
//            same 0.35 master.
const SAMPLES = {
  // Autocannon — only the first 300 ms of a 1.58 s boom survives 8 Hz fire.
  fire_primary: { file: 'weapon_cannon', gain: 0.5, dur: 0.3, release: 0.08, jitter: 0.05 },
  // Shotgun at 1.2 Hz has room for the body and most of the tail.
  fire_shotgun: { file: 'weapon_shotgun', gain: 0.6, dur: 1.2, release: 0.14, jitter: 0.03 },
  // Rocket launch — the whoosh is the point, so it runs nearly whole.
  fire_rocket: { file: 'rocket_launch', gain: 0.55, dur: 1.0, release: 0.12, jitter: 0.06 },
  // Rocket detonation. The loudest thing in the match. The source's last
  // ~0.9 s is inaudible decay, so it stops at 2.0 s.
  explosion: { file: 'rocket_explosion', gain: 0.85, dur: 2.0, release: 0.25, jitter: 0.04 },
  // Flamethrower — NOT a one-shot. It fires at 14 Hz; retriggering a 6 s
  // sample 14 times a second would be an avalanche. It is a held loop:
  //   from  where playback starts — just before ignition at 0.60 s, so the
  //         igniter whoosh is heard once when the trigger goes down.
  //   start/end  the steady flame bed it cycles inside afterwards, chosen
  //         inside the level plateau so the seam is inaudible.
  fire_flame: { file: 'weapon_flame', gain: 0.5, loop: { from: 0.45, start: 0.7, end: 5.7 }, fade: 0.08 },
}

// How long a held loop keeps running after the last hold() call before it
// fades out. The flamethrower ticks every ~71 ms; 0.2 s rides out a dropped
// frame without the flame audibly hanging on after the trigger is released.
const HOLD_GRACE = 0.2

class ArenaAudio {
  constructor() {
    this._ctx = null
    this._master = null
    this._enabled = true
    this._moveGain = null
    this._moveOsc = null
    this._lastPlay = {}   // event → last time (throttle)
    this._buffers = {}    // event → decoded AudioBuffer
    this._failed = {}     // event → true once it can never load (stay on synth)
    this._loading = null  // in-flight preload promise (idempotent)
    this._held = {}       // event → { src, gain, until } for sustained loops
    this._holdTimer = null
  }

  setEnabled(v) { this._enabled = v; if (!v) { this.stopMove(); this.releaseAll() } }

  /**
   * Turn everything down to `k` of its volume (a replay plays its moment over
   * a quieter arena), or back up with 1. Smooth, never a click.
   */
  setDuck(k = 1) {
    this._duck = Math.max(0, Math.min(1, k))
    const g = (this._volume ?? 0.35) * this._duck
    if (this._master && this._ctx) this._master.gain.setTargetAtTime(g, this._ctx.currentTime, 0.12)
  }

  /** Master volume 0..1 (0 = silent but still wired up). */
  setVolume(v) {
    const g = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.35))
    if (this._master && this._ctx) this._master.gain.setTargetAtTime(g * (this._duck ?? 1), this._ctx.currentTime, 0.05)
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
      this.preload()
    } catch (_) { /* audio unavailable — silent */ }
  }

  // ── Samples ─────────────────────────────────────────────────────────────────
  // Fetch + decode every sampled event once. Called from resume(), so it rides
  // the same user gesture that unlocks the context and never runs at startup —
  // the arena's sounds are ~157 KB that a user who never opens the arena never
  // pays for. Idempotent; a failure is remembered so we don't retry per shot.
  preload() {
    if (this._loading || !this._ctx) return this._loading
    const ctx = this._ctx
    this._loading = Promise.all(Object.entries(SAMPLES).map(async ([event, s]) => {
      if (this._buffers[event] || this._failed[event]) return
      try {
        const res = await fetch(`${BASE}sounds/${s.file}.mp3`)
        if (!res.ok) throw new Error(res.status)
        this._buffers[event] = await ctx.decodeAudioData(await res.arrayBuffer())
      } catch (_) {
        // Missing or undecodable: this event stays on its synth voice for good.
        this._failed[event] = true
      }
    }))
    return this._loading
  }

  /** True once `event` will play a real sample (tests + diagnostics). */
  hasSample(event) { return !!this._buffers[event] }

  // One shot of a sampled event. Window + release envelope + rate jitter.
  _sample(event, opts = {}) {
    const s = SAMPLES[event], buf = this._buffers[event]
    if (!s || !buf) return false
    const ctx = this._ctx, t = ctx.currentTime
    const src = ctx.createBufferSource()
    src.buffer = buf
    if (s.jitter) src.playbackRate.value = 1 + (Math.random() * 2 - 1) * s.jitter
    const g = ctx.createGain()
    // `level` (1–3) and `frac` let a caller scale a hit the way the synth
    // voices already do, so sampled and synth events respond to the same opts.
    const scale = opts.gain ?? (opts.level ? 0.7 + 0.15 * opts.level : 1)
    const peak = Math.max(0.0001, s.gain * scale)
    g.gain.setValueAtTime(peak, t)
    src.connect(g).connect(this._bus || this._master)
    const off = s.offset || 0
    const dur = Math.min(s.dur ?? buf.duration, buf.duration - off)
    const rel = Math.min(s.release ?? 0.05, dur * 0.5)
    if (dur < buf.duration - off) {
      // Ramp out before the hard stop, or the cut clicks.
      g.gain.setValueAtTime(peak, t + dur - rel)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    }
    src.start(t, off, dur + 0.01)
    src.stop(t + dur + 0.02)
    return true
  }

  // ── Sustained (held) loops ──────────────────────────────────────────────────
  // For a weapon that fires continuously. The caller just keeps calling hold()
  // while the trigger is down — at whatever rate it already fires — and the
  // loop starts on the first call, stays open, and fades itself out HOLD_GRACE
  // after the calls stop. No start/stop bookkeeping at the call site, which is
  // what makes it safe to drive from a 14 Hz fire hook.
  hold(event, grace = HOLD_GRACE) {
    if (!this._enabled || !this._ctx) return
    const s = SAMPLES[event]
    if (!s?.loop || !this._buffers[event]) {
      // No sample (yet): fall back to the synth voice, throttled so a 14 Hz
      // trigger doesn't machine-gun it.
      this.play(event, { minGap: 0.14 })
      return
    }
    const ctx = this._ctx
    let v = this._held[event]
    v = this._held[event] = v || {}
    v.until = ctx.currentTime + grace
    if (!v.src) {
      const src = ctx.createBufferSource()
      src.buffer = this._buffers[event]
      src.loop = true
      src.loopStart = s.loop.start
      src.loopEnd = Math.min(s.loop.end, src.buffer.duration)
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, ctx.currentTime)
      g.gain.exponentialRampToValueAtTime(s.gain, ctx.currentTime + (s.fade || 0.06))
      src.connect(g).connect(this._master)
      src.start(ctx.currentTime, s.loop.from ?? s.loop.start)
      v.src = src; v.gain = g
      this._startHoldWatch()
    }
  }

  // One interval while anything is held — no per-call timer churn, and it
  // stops itself when the last loop ends.
  _startHoldWatch() {
    if (this._holdTimer) return
    this._holdTimer = setInterval(() => {
      const ctx = this._ctx
      let any = false
      for (const event in this._held) {
        const v = this._held[event]
        if (!v?.src) continue
        if (ctx && v.until > ctx.currentTime) { any = true; continue }
        this.release(event)
      }
      if (!any) { clearInterval(this._holdTimer); this._holdTimer = null }
    }, 60)
  }

  /** Fade out and drop a held loop now (trigger released, or arena exit). */
  release(event) {
    const v = this._held[event]
    if (!v?.src) return
    const s = SAMPLES[event], ctx = this._ctx
    const fade = s?.fade || 0.06
    const src = v.src, g = v.gain
    v.src = null; v.gain = null
    try {
      if (ctx && g) {
        g.gain.cancelScheduledValues(ctx.currentTime)
        g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), ctx.currentTime)
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + fade)
        src.stop(ctx.currentTime + fade + 0.02)
      } else src.stop()
    } catch (_) { /* already stopped */ }
  }

  releaseAll() { for (const event in this._held) this.release(event) }

  // ── Event dispatch ──────────────────────────────────────────────────────────
  play(event, opts = {}) {
    if (!this._enabled || !this._ctx) return
    // Throttle rapid repeats (e.g. autocannon 8Hz) so it doesn't clip.
    const now = this._ctx.currentTime
    const gap = opts.minGap ?? 0.03
    if (this._lastPlay[event] && now - this._lastPlay[event] < gap) return
    this._lastPlay[event] = now
    // Positioned: this sound's voices go through their own panner + distance
    // gain (from opts.at, or the emitter the current hit set).
    this._bus = this._spatial(opts.at || this._emit)
    try {
      // A real sample if we have one, the synth voice if we don't.
      try { if (this._sample(event, opts)) return } catch (_) { /* fall through */ }
      const gen = GENERATORS[event]
      if (gen) { try { gen(this, opts) } catch (_) {} }
    } finally { this._bus = null }
  }

  /** The camera sounds are heard from (left/right + distance). */
  setListener(camera) { this._listener = camera || null }
  /** Where the sounds about to play come from; null = not positioned. */
  emitAt(p) { this._emit = p ? { x: p.x, y: p.y, z: p.z } : null }

  // One short-lived stereo panner + gain for a positioned sound. Panning is
  // kept within ±0.75 and the far fall-off gentle: a fight is ~60 units wide
  // and an impact across the arena must still be heard.
  _spatial(at) {
    const cam = this._listener
    if (!at || !cam || !this._ctx?.createStereoPanner) return null
    const pan = spatialPan(at, cam)
    if (!pan) return null
    const p = this._ctx.createStereoPanner(); p.pan.value = pan.pan
    const g = this._ctx.createGain(); g.gain.value = pan.gain
    p.connect(g).connect(this._master)
    setTimeout(() => { try { g.disconnect() } catch (_) {} }, 4000)   // every voice here is under 2 s
    return p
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

  // The hum of a spinning weapon, 0..1 of its full speed.
  whirr(level) {
    if (!this._ctx) return
    if (!this._enabled || !(level > 0.03)) { this._whirrGain?.gain.setTargetAtTime(0, this._ctx.currentTime, 0.12); return }
    if (!this._whirrOsc) {
      this._whirrOsc = this._ctx.createOscillator(); this._whirrOsc.type = 'triangle'
      this._whirrGain = this._ctx.createGain(); this._whirrGain.gain.value = 0
      this._whirrOsc.connect(this._whirrGain).connect(this._master)
      this._whirrOsc.start()
    }
    this._whirrOsc.frequency.setTargetAtTime(110 + level * 320, this._ctx.currentTime, 0.1)
    this._whirrGain.gain.setTargetAtTime(level * 0.08, this._ctx.currentTime, 0.1)
  }

  stopMove() {
    if (this._moveGain && this._ctx) this._moveGain.gain.setTargetAtTime(0, this._ctx.currentTime, 0.1)
  }

  clear() {
    this.stopMove()
    // A flame loop that survived arena exit would keep roaring over the editor.
    this.releaseAll()
    if (this._holdTimer) { clearInterval(this._holdTimer); this._holdTimer = null }
    if (this._whirrOsc) { try { this._whirrOsc.stop() } catch (_) {} this._whirrOsc = null; this._whirrGain = null }
    if (this._moveOsc) { try { this._moveOsc.stop() } catch (_) {} this._moveOsc = null; this._moveGain = null }
    this._lastPlay = {}
    // Decoded buffers are KEPT — they are the expensive part, the match is
    // likely to be replayed, and they are a few hundred KB of PCM, not a leak.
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
    osc.connect(g).connect((this._bus || this._master))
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
    src.connect(filt).connect(g).connect((this._bus || this._master))
    src.start(t)
  }
}

/**
 * Left/right and loudness of a sound at world point `at`, heard from `cam`
 * (a THREE camera). Pure; exported for tests. Returns { pan, gain }.
 */
export function spatialPan(at, cam) {
  const m = cam.matrixWorldInverse?.elements
  if (!m) return null
  // Camera-space position (column-major 4x4).
  const x = m[0] * at.x + m[4] * at.y + m[8] * at.z + m[12]
  const y = m[1] * at.x + m[5] * at.y + m[9] * at.z + m[13]
  const z = m[2] * at.x + m[6] * at.y + m[10] * at.z + m[14]
  const d = Math.hypot(x, y, z)
  const pan = Math.max(-0.75, Math.min(0.75, Math.atan2(x, -z) / (Math.PI / 2) * 0.75))
  const gain = Math.max(0.45, Math.min(1, 1.25 - d / 60))
  return { pan: Number.isFinite(pan) ? pan : 0, gain }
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
  // ── Weapon families (original synth voices) ───────────────────────────────
  // A spinner biting: a short grind with a bright metallic ring on top.
  impact_spinner: (a, o) => {
    const f = Math.max(0, Math.min(1, o?.frac ?? 0.05)), g = 0.12 + 0.2 * Math.sqrt(f)
    a._noise({ dur: 0.12, gain: g * 0.8, hp: 1800 })
    a._tone({ type: 'sawtooth', f0: 520, f1: 240, dur: 0.12, gain: g * 0.35 })
    a._tone({ type: 'triangle', f0: 2100, f1: 1700, dur: 0.22, gain: g * 0.3, delay: 0.01 })
  },
  // A saw on metal: a hiss of hot sparks, high and thin.
  impact_saw: (a) => { a._noise({ dur: 0.16, gain: 0.16, hp: 3600 }); a._tone({ type: 'sawtooth', f0: 1400, f1: 1100, dur: 0.14, gain: 0.05 }) },
  // A flipper or forks taking the weight: a pneumatic thunk.
  impact_lift: (a) => { a._noise({ dur: 0.08, gain: 0.22, lp: 900 }); a._tone({ type: 'sine', f0: 110, f1: 70, dur: 0.22, gain: 0.3 }); a._noise({ dur: 0.12, gain: 0.08, hp: 2500, delay: 0.04 }) },
  // The emphasis under a critical hit: a deep boom with a ring on it.
  impact_slam: (a, o) => {
    const f = Math.max(0, Math.min(1, o?.frac ?? 0.1)), g = 0.22 + 0.15 * Math.sqrt(f)
    a._tone({ type: 'sine', f0: 95, f1: 32, dur: 0.6, gain: g })
    a._noise({ dur: 0.18, gain: g * 0.7, lp: 1200 })
    a._tone({ type: 'triangle', f0: 1300, f1: 1150, dur: 0.5, gain: g * 0.18, delay: 0.02 })
  },
  // A robot landing after a flip: a body hitting the floor.
  landing_thud: (a, o) => { const k = Math.max(0, Math.min(1, o?.frac ?? 0.4)); a._tone({ type: 'sine', f0: 80 + 30 * k, f1: 38, dur: 0.3, gain: 0.22 + 0.15 * k }); a._noise({ dur: 0.09, gain: 0.14 + 0.1 * k, lp: 700 }) },
  // A weapon giving out: a motor grinding down, then a clatter.
  weapon_fail: (a) => {
    a._tone({ type: 'sawtooth', f0: 340, f1: 45, dur: 0.7, gain: 0.16 })
    a._noise({ dur: 0.25, gain: 0.16, hp: 1600, delay: 0.05 })
    a._tone({ type: 'triangle', f0: 900, f1: 420, dur: 0.1, gain: 0.12, delay: 0.45 })
  },
  // Into a replay: a soft low swell, so slow motion is announced, not sprung.
  cine_whoosh: (a) => { a._noise({ dur: 0.5, gain: 0.08, lp: 600 }); a._tone({ type: 'sine', f0: 60, f1: 120, dur: 0.5, gain: 0.08 }) },
  // A robot going into a pit: a falling tone.
  pit_fall: (a) => { a._tone({ type: 'sine', f0: 420, f1: 70, dur: 0.9, gain: 0.18 }); a._noise({ dur: 0.3, gain: 0.08, lp: 900, delay: 0.5 }) },

  // End of the match. A low, flat, two-stage horn — a boxing bell would be
  // charming and wrong; this is the sound a match clock makes.
  // Match flow. The countdown is three short identical beeps and a higher,
  // longer one on GO, so a player who is not looking at the numbers still
  // knows when to move. Victory rises, defeat falls; a draw is just the horn.
  count_beep: (a) => { a._tone({ type: 'sine', f0: 880, dur: 0.12, gain: 0.22 }); a._tone({ type: 'triangle', f0: 1760, dur: 0.06, gain: 0.05 }) },
  count_go:   (a) => { a._tone({ type: 'sine', f0: 1320, dur: 0.42, gain: 0.26 }); a._tone({ type: 'triangle', f0: 2640, dur: 0.2, gain: 0.07 }) },
  victory: (a) => {
    for (const [f, d] of [[523, 0], [659, 0.13], [784, 0.26], [1047, 0.39]]) a._tone({ type: 'triangle', f0: f, dur: d === 0.39 ? 0.7 : 0.16, gain: 0.2, delay: d })
    a._tone({ type: 'sine', f0: 262, dur: 1.0, gain: 0.14, delay: 0.39 })
  },
  defeat: (a) => {
    for (const [f, d] of [[392, 0], [349, 0.2], [311, 0.4]]) a._tone({ type: 'triangle', f0: f, dur: d === 0.4 ? 0.75 : 0.22, gain: 0.19, delay: d })
    a._tone({ type: 'sine', f0: 98, f1: 82, dur: 1.1, gain: 0.16, delay: 0.4 })
  },
  // Metal dragged over metal: a band of filtered noise, no ring (that is a clang).
  scrape: (a, o) => {
    const f = Math.max(0, Math.min(1, o?.frac ?? 0.05))
    a._noise({ dur: 0.22 + f * 0.25, gain: 0.08 + f * 0.12, hp: 2200 })
    a._noise({ dur: 0.18, gain: 0.05, lp: 900 })
  },
  ko_horn: (a) => {
    a._tone({ type: 'sawtooth', f0: 165, dur: 0.55, gain: 0.26 })
    a._tone({ type: 'sawtooth', f0: 110, dur: 0.55, gain: 0.3, delay: 0.005 })
    a._tone({ type: 'sawtooth', f0: 165, dur: 0.85, gain: 0.26, delay: 0.62 })
    a._tone({ type: 'sawtooth', f0: 110, dur: 0.85, gain: 0.3, delay: 0.625 })
  },
}

export const arenaAudio = new ArenaAudio()

// Exported for the tests, which check the windows against the weapons' real
// fire rates — the two have to be tuned together.
export { SAMPLES, GENERATORS }
