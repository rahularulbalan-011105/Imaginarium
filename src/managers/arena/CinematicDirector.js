import * as THREE from 'three'
import { CINEMATIC, ReplayBuffer, chooseShot, replayRate, replayLength, rankOf } from '../../combat/cinematics.js'
import { arenaAudio } from './ArenaAudio.js'

// ─────────────────────────────────────────────────────────────────────────────
// CinematicDirector — instant replays of what actually happened.
//
// RECORDING. While a match runs, the last ten seconds of every mesh the arena
// poses (chassis, every part, every moving weapon part, every piece that came
// off) are kept as LOCAL transforms in a fixed ring (combat/cinematics.js
// ReplayBuffer). Impacts, falls and flips are noted with their times. The same
// recording runs online, from the robots as the server's snapshots drew them.
//
// PLAYBACK never re-runs anything. It puts recorded transforms back on the same
// meshes, plays the recorded impacts' sparks again, and moves the camera. No
// damage, no impulse, no physics step, no weapon command: the live world is
// held still underneath (CombatManager stops stepping it) and, when the replay
// ends, every mesh is put back exactly where it was before it began.
//
// It also NOTICES three things from the robots' recorded poses, the same way
// in Practice and online: a robot landing hard, a robot flipped over by a
// weapon, and a robot dropping into a pit.
// ─────────────────────────────────────────────────────────────────────────────

const _out = new Float32Array(8)
const _p = new THREE.Vector3()

export class CinematicDirector {
  constructor() {
    this.buffer = null
    this.playing = null
    this._meshes = []
    this._roots = new Map()      // robotId → { index, restY, lastY, vy, air, upT, upright, pit, size }
    this._lastHit = new Map()    // targetId → last hit event on it
    this._lastReplayAt = -Infinity
    this._saved = null
  }

  /**
   * robots: [{ id, root: Object3D, radius, height }]
   * meshes: every Object3D the arena moves during a match
   */
  begin({ robots, meshes, effects, camera, plan, onEvent, onState, reducedMotion = false }) {
    this.clear()
    const seen = new Set()
    this._meshes = meshes.filter(m => m && !seen.has(m) && seen.add(m))
    for (const r of robots) {
      let i = this._meshes.indexOf(r.root)
      if (i < 0) { this._meshes.push(r.root); i = this._meshes.length - 1 }
      this._roots.set(r.id, { index: i, radius: r.radius || 2, height: r.height || 2, restY: null, lastY: null, vy: 0, air: 0, upT: 0, flippedAt: -Infinity, pit: false })
    }
    this.buffer = new ReplayBuffer(this._meshes.length)
    this._effects = effects
    this._camera = camera
    this._t = 0
    this._plan = plan
    this._onEvent = onEvent
    this._onState = onState
    this.reducedMotion = reducedMotion
    return this
  }

  // Its own clock: seconds of match that were actually played and drawn. A
  // paused match or a replay adds nothing, and nothing outside can reset it.
  get now() { return this._t ?? 0 }

  /** After the meshes were placed this frame. Cheap: one write every 1/30 s. */
  record(dt) {
    const B = this.buffer
    if (!B || this.playing) return
    if (dt > 0) this._t += dt
    const t = this._t
    if (!B.due(t)) return
    const M = this._meshes
    B.push(t, (i, d, o) => {
      const m = M[i]
      d[o] = m.position.x; d[o + 1] = m.position.y; d[o + 2] = m.position.z
      d[o + 3] = m.quaternion.x; d[o + 4] = m.quaternion.y; d[o + 5] = m.quaternion.z; d[o + 6] = m.quaternion.w
      d[o + 7] = m.visible && m.parent ? 1 : 0
    })
    this._watch(t)
  }

  /** Something happened now. Returns the stored event. */
  note(evt) {
    if (!this.buffer || this.playing) return null
    const e = { ...evt, t: evt.t ?? this.now }
    if (e.type === 'hit' && e.targetId) this._lastHit.set(e.targetId, e)
    return this.buffer.note(e)
  }

  // Landings, flips, pit falls — read off the recorded root poses.
  _watch(t) {
    for (const [id, R] of this._roots) {
      const m = this._meshes[R.index]
      m.getWorldPosition(_p)
      const q = m.getWorldQuaternion(new THREE.Quaternion())
      const upY = 1 - 2 * (q.x * q.x + q.z * q.z)
      if (R.restY == null) R.restY = _p.y
      const dt = 1 / this.buffer.hz
      const vy = R.lastY == null ? 0 : (_p.y - R.lastY) / dt
      R.lastY = _p.y
      // Off the floor for a while, then down hard: a landing.
      const high = _p.y > R.restY + Math.max(1, R.height * 0.5)
      R.air = high ? R.air + dt : (R.air > 0.2 && R.vy < -18 && _p.y > (this._plan?.fallY ?? -2) ? this._land(id, R, t) : 0)
      R.vy = vy
      // Upright a moment ago, upside down now, right after a weapon hit it.
      if (upY > 0.6) R.upT = t
      if (upY < -0.2 && t - R.upT < 1.6 && t - R.flippedAt > 4) {
        const h = this._lastHit.get(id)
        if (h && t - h.t < 1.6 && h.attackerId && h.attackerId !== id && ['flipper', 'lifter', 'spinner-v', 'striker'].includes(h.family)) {
          R.flippedAt = t
          this._emit({ type: 'flip', t, attackerId: h.attackerId, targetId: id, rank: rankOf('critical'), level: 'critical', title: 'AMAZING FLIP!', point: h.point, normal: h.normal, dir: h.dir, family: h.family })
        }
      }
      // Its middle under the floor, in a pit: it fell in. Once per robot.
      if (!R.pit && this._plan?.pits && _p.y < (this._plan.fallY ?? -2)) {
        R.pit = true
        this._emit({ type: 'pit', t, targetId: id, rank: rankOf('destructive'), point: { x: _p.x, y: 0, z: _p.z }, normal: { x: 0, y: 1, z: 0 } })
      }
    }
  }

  _land(id, R, t) {
    const speed = -R.vy
    this._emit({ type: 'land', t, targetId: id, attackerId: null, speed, rank: speed > 45 ? 2 : 1, point: { x: _p.x, y: 0.15, z: _p.z }, normal: { x: 0, y: 1, z: 0 } })
    return 0
  }

  _emit(e) { this.buffer.note(e); this._onEvent?.(e) }

  /** The rules said this robot went into a pit (Practice knows exactly when). */
  markPit(id) {
    const R = this._roots.get(id)
    if (!R || R.pit || !this.buffer || this.playing) return
    R.pit = true
    const m = this._meshes[R.index]
    m.getWorldPosition(_p)
    this._emit({ type: 'pit', t: this.now, targetId: id, rank: rankOf('destructive'), point: { x: _p.x, y: 0, z: _p.z }, normal: { x: 0, y: 1, z: 0 } })
  }

  /** The last recorded hit on a robot (who, with what, where). */
  lastHitOn(id) { return this._lastHit.get(id) || null }

  /** Can a mid-match replay play now? (Practice only — the caller checks that.) */
  canReplay(evt) {
    if (!this.buffer || this.playing) return false
    return (evt.rank ?? 0) >= CINEMATIC.replayMinRank && evt.t - this._lastReplayAt >= CINEMATIC.minInterval
  }

  // ── Playback ────────────────────────────────────────────────────────────────

  /** A mid-match critical hit (Practice). */
  playCritical(evt, onDone) {
    const C = CINEMATIC.critical, B = this.buffer
    if (!B || !B.size) return false
    const from = Math.max(B.start, evt.t - C.before), to = Math.min(B.end, evt.t + C.after)
    if (to - from < 0.5) return false
    this._lastReplayAt = evt.t
    return this._play({ kind: 'critical', from, to, focusT: evt.t, profile: C, focus: evt, attackerId: evt.attackerId, targetId: evt.targetId, title: evt.title || 'CRITICAL HIT!' }, onDone)
  }

  /** The match-winning moment (see pickDecisive). */
  playFinal(d, { winnerId, loserId, title }, onDone) {
    const B = this.buffer
    if (!B || !B.size || !d) return false
    const from = Math.max(B.start, d.from), to = Math.min(B.end, d.to)
    if (to - from < 0.5) return false
    const focus = d.cause || d.end
    return this._play({ kind: 'final', from, to, focusT: d.focusT, profile: CINEMATIC.final, focus, attackerId: winnerId, targetId: loserId, title, endT: d.endT }, onDone)
  }

  _play(p, onDone) {
    if (this.playing) this._stop(false)
    const M = this._meshes
    // What the world looks like right now — put back exactly when this ends.
    this._saved = new Float32Array(M.length * 8)
    M.forEach((m, i) => {
      const o = i * 8, s = this._saved
      s[o] = m.position.x; s[o + 1] = m.position.y; s[o + 2] = m.position.z
      s[o + 3] = m.quaternion.x; s[o + 4] = m.quaternion.y; s[o + 5] = m.quaternion.z; s[o + 6] = m.quaternion.w
      s[o + 7] = m.visible ? 1 : 0
    })
    this._effects.hushParticles()
    this.playing = {
      ...p, t: p.from, onDone, real: 0,
      length: Math.min(p.profile.maxReal, replayLength(p.from, p.to, p.focusT, p.profile)),
      phase: null, fired: new Set(), stateAt: 0,
    }
    arenaAudio.play('cine_whoosh', { minGap: 0.5 })
    arenaAudio.setDuck(0.45)
    this._apply(p.from)
    this._frame(0)
    this._publish(true)
    return true
  }

  /** One real-time frame of playback. */
  step(dt) {
    const P = this.playing
    if (!P) return
    const rate = replayRate(P.t, P.focusT, P.profile)
    const prev = P.t
    P.t = Math.min(P.to, P.t + dt * rate)
    P.real += dt
    this._apply(P.t)
    // Recorded impacts, drawn again at the moment they happened.
    for (const e of this.buffer.eventsBetween(prev, P.t)) {
      if (P.fired.has(e)) continue
      P.fired.add(e)
      if (e.type === 'hit' && (e.rank ?? 0) >= 1) this._effects.replayImpact(e, { sound: true })
      else if (e.type === 'land') this._effects.replayImpact(e, { sound: true })
      else if (e.type === 'pit') arenaAudio.play('pit_fall', { minGap: 0.5 })
      if (e === P.focus && !this.reducedMotion) this._camera.shake.add(0.35 + 0.08 * (e.rank ?? 3))
    }
    // Sparks and smoke move at the replay's speed: slow motion is slow everywhere.
    this._effects.stepParticles(dt * rate)
    this._frame(dt)
    this._publish(false, rate)
    if (P.t >= P.to || P.real >= P.length + 0.4) this._stop(true)
  }

  skip() { if (this.playing) this._stop(true) }

  _apply(t) {
    const B = this.buffer, at = B.locate(t)
    if (!at) return
    const M = this._meshes
    for (let i = 0; i < M.length; i++) {
      B.sample(t, i, _out, at)
      const m = M[i]
      m.position.set(_out[0], _out[1], _out[2])
      m.quaternion.set(_out[3], _out[4], _out[5], _out[6])
      m.visible = _out[7] > 0.5
    }
    // Dents and cracks as they were at t (so they press in and run at replay speed).
    this._effects.damageAt?.(t)
  }

  // Robot centre at the replay's current moment (its root as it is drawn now).
  _at(id) {
    const R = this._roots.get(id)
    if (!R) return null
    const m = this._meshes[R.index]
    m.getWorldPosition(_p)
    return { x: _p.x, y: _p.y, z: _p.z, r: R.radius }
  }

  // Which angle for this moment of the replay.
  _frame(dt) {
    const P = this.playing
    const a = this._at(P.attackerId) || this._at([...this._roots.keys()][0])
    const b = this._at(P.targetId) || a
    if (!a || !b) return
    const focus = P.focus?.point || { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }
    const half = this._plan?.half ?? 26
    const still = this.reducedMotion
    let phase, style
    if (P.kind === 'critical') { phase = 'impact'; style = 'impact' }
    else if (P.t < P.focusT - 0.6) { phase = 'overview'; style = 'overview' }
    else if (P.t < P.focusT + 0.9) { phase = 'impact'; style = 'impact' }
    else { phase = 'aftermath'; style = 'aftermath' }
    if (phase !== P.phase) {
      P.phase = phase
      const s = chooseShot({ focus, a, b, ra: a.r, rb: b.r, half, style, fov: style === 'impact' ? 38 : 46, normal: style === 'impact' ? P.focus?.normal : null })
      P.shotInfo = { phase, angle: +s.angle.toFixed(2), elev: +s.elev.toFixed(2), blocked: s.blocked }
      this._camera.shot({ pos: s.pos, target: s.target, fov: s.fov, cut: true, orbit: still ? 0 : (style === 'impact' ? 0.16 : 0.06), dolly: still ? 0 : style === 'impact' ? 0.05 : 0 })
    } else if (phase === 'aftermath') {
      // Keep the robot that lost in the middle of the picture as it goes.
      this._camera._cut && this._camera._cut.target.set(b.x, b.y, b.z)
    }
  }

  _publish(force, rate = 1) {
    const P = this.playing
    const now = performance.now()
    if (!force && now - P.stateAt < 100) return
    P.stateAt = now
    this._onState?.({ kind: P.kind, title: P.title, progress: Math.min(1, (P.t - P.from) / Math.max(0.01, P.to - P.from)), speed: Math.round(rate * 100) / 100 })
  }

  _stop(callback) {
    const P = this.playing
    if (!P) return
    // Put the world back exactly as it was before the replay began.
    const M = this._meshes, s = this._saved
    if (s) M.forEach((m, i) => {
      const o = i * 8
      m.position.set(s[o], s[o + 1], s[o + 2])
      m.quaternion.set(s[o + 3], s[o + 4], s[o + 5], s[o + 6])
      m.visible = s[o + 7] > 0.5
    })
    this._saved = null
    this.playing = null
    this._effects.hushParticles()
    this._effects.damageAt?.(null)
    this._camera.shot(null)
    arenaAudio.setDuck(1)
    this._onState?.(null)
    if (callback) P.onDone?.(P)
  }

  stats() {
    const B = this.buffer
    return {
      tracks: this._meshes.length, frames: B?.size ?? 0, seconds: B ? +(B.end - B.start).toFixed(2) : 0,
      bytes: B?.bytes() ?? 0, events: B?.events.length ?? 0,
      playing: this.playing ? { kind: this.playing.kind, t: +this.playing.t.toFixed(2), phase: this.playing.phase, shot: this.playing.shotInfo } : null,
    }
  }

  clear() {
    if (this.playing) this._stop(false)
    this.buffer = null
    this._meshes = []
    this._roots.clear()
    this._lastHit.clear()
    this._lastReplayAt = -Infinity
  }
}
