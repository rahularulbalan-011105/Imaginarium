import { buildProjectSnapshot } from '../utils/helpers.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'

// ─────────────────────────────────────────────────────────────────────────────
// Match replays.
//
// A replay records three things per frame: what each robot was TOLD to do
// (inputs), and where each robot actually ENDED UP (a pose snapshot). Inputs
// alone would need the physics to reproduce exactly, and this build of Rapier
// makes no such promise across machines — so the poses are the truth and the
// inputs are kept alongside for the HUD, for analysis, and for the day the
// physics can be trusted to re-simulate.
//
// That choice is what makes a replay honest: played back, you see what actually
// happened, not an approximation that drifts.
//
// Poses are quantised to 3 decimals and frames are written at a fixed rate
// rather than every render frame, which keeps a three-minute match in the tens
// of KB instead of megabytes.
// ─────────────────────────────────────────────────────────────────────────────

export const REPLAY_VERSION = 1
export const REPLAY_HZ = 30                 // frames per second recorded
const Q = 1000                              // 3 decimal places

const q = (v) => Math.round(v * Q) / Q

export class ReplayRecorder {
  /**
   * @param seed      the match seed (combat/rng.js) — stored so a future
   *                  deterministic re-simulation could use it
   * @param robots    [{ id, name }] in the order the arena built them
   * @param meta      anything the result screen will want (difficulty, …)
   */
  constructor({ seed, robots, meta = {} }) {
    this.seed = seed
    this.robots = robots.map(r => ({ id: r.id, name: r.name }))
    this.meta = meta
    this.frames = []
    this._t = 0
    this._last = -1
    // The designs themselves, so a replay can be opened on a machine that has
    // never seen these robots. Same format the project save/load already uses.
    this.design = buildProjectSnapshot(useSceneStore.getState(), useElectronicsStore.getState())
  }

  /**
   * Called every simulation frame. Writes a frame at REPLAY_HZ, not per render,
   * so the file size depends on match length and not on the player's frame rate.
   *
   * @param sample () => [{ id, p:{x,y,z}, r:{x,y,z,w}, in:{fwd,turn,primary,secondary,flip} }]
   */
  tick(elapsed, sample) {
    // `elapsed` is the match's REAL elapsed seconds, not accumulated dt. The
    // sim clamps dt to 50 ms a frame, so on a slow machine accumulated dt falls
    // behind the wall clock — a 12 s match recorded as 2.4 s of timeline, and
    // played back five times too fast. The clock is the truth here.
    const last = this._t
    this._t = elapsed
    if (elapsed - this._last < 1 / REPLAY_HZ && last > 0) return
    this._last = elapsed
    const robots = sample()
    if (!robots?.length) return
    this.frames.push({
      t: q(this._t),
      r: robots.map(s => ({
        id: s.id,
        p: [q(s.p.x), q(s.p.y), q(s.p.z)],
        q: [q(s.r.x), q(s.r.y), q(s.r.z), q(s.r.w)],
        i: s.in ? [s.in.fwd || 0, s.in.turn || 0, s.in.primary ? 1 : 0, s.in.secondary ? 1 : 0, s.in.flip ? 1 : 0] : null,
      })),
    })
  }

  /** The finished bundle, ready to store or export. */
  finish(result = null) {
    return {
      version: REPLAY_VERSION,
      id: `replay-${Date.now()}`,
      recordedAt: new Date().toISOString(),
      seed: this.seed,
      hz: REPLAY_HZ,
      duration: q(this._t),
      robots: this.robots,
      meta: this.meta,
      result,
      design: this.design,
      frames: this.frames,
    }
  }
}

/**
 * Plays a bundle back: given a time, returns the pose of every robot, lerped
 * between the two recorded frames so playback is smooth at any speed and is
 * not tied to the rate it was recorded at.
 */
export class ReplayPlayer {
  constructor(bundle) {
    this.bundle = bundle
    this.duration = bundle?.duration || 0
    this.t = 0
    this.speed = 1
    this.playing = true
    this._i = 0
  }

  get frames() { return this.bundle?.frames || [] }

  seek(t) {
    this.t = Math.max(0, Math.min(this.duration, t))
    this._i = 0          // re-find from the start; frame counts here are small
  }

  advance(dt) {
    if (!this.playing) return
    this.t += dt * this.speed
    if (this.t >= this.duration) { this.t = this.duration; this.playing = false }
  }

  /** Poses at the current time, or null when there is nothing to show. */
  sample() {
    const f = this.frames
    if (!f.length) return null
    if (this.t <= f[0].t) return this._poses(f[0])

    // Walk forward from the last index — playback is almost always sequential,
    // and a scrub resets it, so this stays O(1) in the normal case.
    let i = this._i
    if (f[i] && f[i].t > this.t) i = 0
    while (i < f.length - 1 && f[i + 1].t <= this.t) i++
    this._i = i

    const a = f[i], b = f[i + 1]
    if (!b) return this._poses(a)
    const span = b.t - a.t
    const k = span > 0 ? Math.max(0, Math.min(1, (this.t - a.t) / span)) : 0
    return this._lerp(a, b, k)
  }

  _poses(frame) {
    const out = {}
    for (const r of frame.r) out[r.id] = { p: { x: r.p[0], y: r.p[1], z: r.p[2] }, q: { x: r.q[0], y: r.q[1], z: r.q[2], w: r.q[3] }, i: r.i }
    return out
  }

  _lerp(a, b, k) {
    const bb = new Map(b.r.map(r => [r.id, r]))
    const out = {}
    for (const ra of a.r) {
      const rb = bb.get(ra.id) || ra
      out[ra.id] = {
        p: {
          x: ra.p[0] + (rb.p[0] - ra.p[0]) * k,
          y: ra.p[1] + (rb.p[1] - ra.p[1]) * k,
          z: ra.p[2] + (rb.p[2] - ra.p[2]) * k,
        },
        // Short-arc quaternion lerp: good enough between frames 33 ms apart,
        // and far cheaper than a full slerp every robot every frame.
        q: nlerpQ(ra.q, rb.q, k),
        i: ra.i,
      }
    }
    return out
  }
}

function nlerpQ(a, b, k) {
  let [bx, by, bz, bw] = b
  if (a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw }
  const x = a[0] + (bx - a[0]) * k, y = a[1] + (by - a[1]) * k
  const z = a[2] + (bz - a[2]) * k, w = a[3] + (bw - a[3]) * k
  const n = Math.hypot(x, y, z, w) || 1
  return { x: x / n, y: y / n, z: z / n, w: w / n }
}

/** Is this object something we can actually play? */
export function isReplayBundle(b) {
  return !!b && b.version === REPLAY_VERSION && Array.isArray(b.frames) && Array.isArray(b.robots)
}

export function replayFileName(b) {
  const who = (b?.robots || []).map(r => r.name).join(' vs ') || 'match'
  const when = (b?.recordedAt || '').slice(0, 19).replace(/[:T]/g, '-')
  return `constructa-replay ${who} ${when}.json`.replace(/\s+/g, ' ')
}
