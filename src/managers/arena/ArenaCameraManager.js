import { robotSizeMetric } from '../../combat/robotScale.js'
import * as THREE from 'three'
import { physicsManager } from '../physics/PhysicsManager.js'
import { ArenaCameraRig } from './ArenaCameraRig.js'
import { CameraShake } from './CameraShake.js'
import { CAMERA_MODES, MODE_KEYS, DEFAULT_MODE } from './ArenaCameraModes.js'
import { useGameStore } from '../../stores/gameStore.js'

// ── Broadcast director ──────────────────────────────────────────────────────
// For streaming and spectating, a human is not driving the camera, so something
// has to. The director cuts between three shots on the strength of what just
// happened, and then LEAVES IT ALONE — a camera that cuts every half second is
// unwatchable, which is why each shot has a minimum hold.
//
//   calm     nothing much happening → Tactical, so the whole arena reads
//   combat   the robots are trading  → the normal Combat chase
//   action   something big landed    → the low, close hero shot
//
// Cues come from the combat events that already exist (CombatEffectsManager
// knows when a big hit lands, a part breaks, a robot dies). The director never
// touches the camera itself; it only picks a mode, so every bit of framing,
// collision and smoothing stays in the rig.
const DIRECTOR = {
  calm:   { mode: 'tactical', hold: 4.5 },
  combat: { mode: 'default',  hold: 2.5 },
  action: { mode: 'action',   hold: 2.2 },
}
const CALM_AFTER = 5           // s without a cue before it pulls back to Tactical

// ─────────────────────────────────────────────────────────────────────────────
// ArenaCameraManager — owns the arena camera for the duration of a match ONLY.
//
// On activate() it SNAPSHOTS the shared editor camera + OrbitControls, disables
// orbit controls, and drives the camera itself through ArenaCameraRig. On stop()
// it restores everything exactly, so the editor camera is untouched. It also owns
// the mode hotkeys (F1–F4), the F3 free-orbit mouse look, and the CameraShake that
// combat effects feed. Nothing here runs outside Arena mode.
// ─────────────────────────────────────────────────────────────────────────────

export class ArenaCameraManager {
  constructor() {
    this._camera = null
    this._controls = null
    this._rig = new ArenaCameraRig()
    this.shake = new CameraShake()
    this._mode = DEFAULT_MODE
    this._playerId = null
    this._active = false
    this._saved = null
    this._onKey = null
    this._onMouseMove = null
    // Broadcast director state.
    this._director = false
    this._shot = 'combat'
    this._hold = 0             // s left on the current shot's minimum hold
    this._quiet = 0            // s since the last cue
    this._manual = false       // the operator pressed F1–F4: stop directing
  }

  get shakeRef() { return this.shake }

  activate({ camera, orbitControls, playerRobot, view = 1, tv = null }) {
    this._tv = tv ? { ...tv, look: null } : null
    this._home = tv ? 'tv' : DEFAULT_MODE
    this._view = view
    this._camera = camera
    this._controls = orbitControls
    this._playerId = playerRobot?.bodyId ?? playerRobot?.id ?? null
    this._mode = this._home
    this.shake.reset()
    // Camera shake is the player's choice (gameStore.fx.shake); 0 = none.
    this.shake.setScale(useGameStore.getState().fx?.shake ?? 1)
    this._director = false
    this._shot = 'combat'
    this._hold = this._quiet = 0
    this._manual = false

    // Snapshot the shared camera + controls so exit restores the editor exactly.
    this._saved = {
      pos: camera.position.clone(),
      up: camera.up.clone(),
      fov: camera.fov,
      target: orbitControls ? orbitControls.target.clone() : new THREE.Vector3(),
      controlsEnabled: orbitControls ? orbitControls.enabled : true,
    }
    if (orbitControls) orbitControls.enabled = false

    // Rig distances are tuned for a ~4 su robot; a bigger robot would fill the
    // view (and hide what you aim at), so scale the arm / height / look points
    // by its size. Never below 1 — normal robots keep the tuned framing.
    this._rig.configure(camera, this._playerId, CAMERA_MODES[this._mode], framing(playerRobot), view)

    // Mode hotkeys + free-orbit mouse.
    this._onKey = (e) => {
      const code = e.code || e.key
      if (code in MODE_KEYS) {
        e.preventDefault()
        const next = MODE_KEYS[code]
        // Taking the camera by hand overrides the director until it is turned
        // back on — an operator who presses a key means it.
        this._manual = true
        this.setMode(this._mode === next ? this._home : next)   // press again → back to Default
      }
    }
    this._onMouseMove = (e) => {
      if (this._mode !== 'orbit') return
      this._rig.addOrbit(e.movementX || 0, e.movementY || 0)
    }
    window.addEventListener('keydown', this._onKey)
    window.addEventListener('mousemove', this._onMouseMove)
    this._active = true
  }

  setMode(key) {
    if (!CAMERA_MODES[key] || (key === 'tv' && !this._tv)) return
    if (this._mode === 'tv' && key !== 'tv') this._rig._initialized = false     // cut to the chase view, don't fly there
    if (key === 'tv' && this._mode !== 'tv') this._tv.look = null
    this._mode = key
    this._rig.setModeTarget(CAMERA_MODES[key])
  }

  get mode() { return this._mode }

  /** C: Combat → Follow (close) → Overview (high) → Top-down → Combat. */
  cycle() {
    const order = [...(this._tv ? ['tv'] : []), 'default', 'shoulder', 'tactical', 'topdown']
    this._manual = true
    this.setMode(order[(order.indexOf(this._mode) + 1) % order.length])
  }

  /** A slow look round a point (intro / result). null hands the view back. */
  cinematic(shot) { this._cine = shot ? { ...shot, t: 0 } : null }

  /**
   * A replay's camera: stand at `pos`, look at `target`. `cut` jumps there
   * (a camera cut between angles); otherwise it eases over `blend` seconds.
   * `orbit` (rad/s) and `dolly` (share of the distance per second) add a slow
   * move while it holds. null hands the camera back to the game, field of view
   * included.
   */
  shot(s) {
    if (!s) {
      if (this._cut && this._camera && this._cut.fov0 && this._camera.fov !== this._cut.fov0) { this._camera.fov = this._cut.fov0; this._camera.updateProjectionMatrix() }
      this._cut = null
      return
    }
    const cam = this._camera
    if (!cam) return
    const prev = this._cut
    const P = new THREE.Vector3(s.pos.x, s.pos.y, s.pos.z), T = new THREE.Vector3(s.target.x, s.target.y, s.target.z)
    this._cut = {
      pos: P, target: T, fov: s.fov ?? cam.fov, blend: s.cut ? 0 : (s.blend ?? 0.45), orbit: s.orbit || 0, dolly: s.dolly || 0,
      fov0: prev?.fov0 ?? cam.fov,
      look: prev?.look?.clone() ?? (s.cut ? T.clone() : cam.getWorldDirection(new THREE.Vector3()).multiplyScalar(P.distanceTo(T)).add(cam.position)),
    }
    if (s.cut) { cam.position.copy(P); this._cut.look.copy(T); cam.lookAt(T); if (cam.fov !== this._cut.fov) { cam.fov = this._cut.fov; cam.updateProjectionMatrix() } }
  }

  get shooting() { return !!this._cut }

  _stepShot(dt) {
    const c = this._cut, cam = this._camera
    if (c.orbit) { const off = c.pos.clone().sub(c.target).applyAxisAngle(_UP, c.orbit * dt); c.pos.copy(c.target).add(off) }
    if (c.dolly) c.pos.lerp(c.target, Math.min(0.5, c.dolly * dt))
    const k = c.blend > 0 ? 1 - Math.exp(-dt / (c.blend / 3)) : 1
    cam.position.lerp(c.pos, k)
    c.look.lerp(c.target, k)
    cam.lookAt(c.look)
    if (Math.abs(cam.fov - c.fov) > 0.05) { cam.fov += (c.fov - cam.fov) * k; cam.updateProjectionMatrix() }
    this.shake.update(dt)
    if (this.shake.active) {
      const off = this.shake.positionOffset
      cam.position.addScaledVector(new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion), off.x).addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion), off.y)
    }
  }

  // Called each frame from CombatManager.step BEFORE effects.
  /**
   * Point the camera at a different robot — how a spectator (or someone
   * watching a replay) switches between the two fighters. Re-runs the same
   * size-scaling the rig gets at the start of a match, so framing stays right
   * whichever robot you follow.
   */
  follow(robotId, robot = null) {
    if (!robotId) return false
    this._playerId = robotId
    this._rig.configure(this._camera, robotId, CAMERA_MODES[this._mode], framing(robot), this._view)
    return true
  }

  update(dt) {
    if (!this._active) return
    if (this._cut) { this._stepShot(dt); return }
    if (!this._playerId) return
    if (this._cine) {
      const c = this._cine
      c.t += dt
      const a = 0.9 + c.t * 0.22
      this._camera.position.set(c.x + Math.sin(a) * c.radius, c.height, c.z + Math.cos(a) * c.radius)
      this._camera.lookAt(c.x, c.y, c.z)
      return
    }
    this._stepDirector(dt)
    const body = physicsManager.getBody(this._playerId)
    if (!body) return
    if (this._mode === 'tv') this._stepTv(dt)
    else this._rig.update(dt, body)
    // Shake: positional jitter + small pitch/yaw on top of the settled pose
    // (never a roll — we only rotateX/rotateY in camera-local space).
    this.shake.update(dt)
    if (this.shake.active) {
      const off = this.shake.positionOffset
      // Offset in camera-local axes so shake feels attached to the view.
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this._camera.quaternion)
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this._camera.quaternion)
      this._camera.position.addScaledVector(right, off.x).addScaledVector(up, off.y)
      const r = this.shake.rotationOffset
      this._camera.rotateX(r.pitch)
      this._camera.rotateY(r.yaw)
    }
  }

  /** The Cage's broadcast camera: stays up in its corner, pans and zooms. */
  _stepTv(dt) {
    const tv = this._tv, cam = this._camera, H = tv.half
    const at = tv.ids.map(id => physicsManager.getBody(id)?.translation()).filter(Boolean)
    if (!at.length) return
    const want = new THREE.Vector3()
    for (const p of at) want.add(new THREE.Vector3(p.x, 0, p.z))
    want.divideScalar(at.length * 2)     // half way to the middle of the floor, so the arena stays in the picture
    const first = !tv.look
    if (first) { tv.look = want.clone(); tv.fov = 0 }
    const k = 1 - Math.exp(-dt * 2.6)
    tv.look.lerp(want, k)
    // Behind your corner and over the wall, leaning in a little toward the fight.
    cam.position.set(tv.side * H * 0.8 + tv.look.x * 0.25, H * 0.98, H * 1.22 + tv.look.z * 0.2)
    cam.up.set(0, 1, 0)
    cam.lookAt(tv.look)
    // Wide enough for most of the floor, and wider still if a robot would leave the frame.
    const f = cam.getWorldDirection(new THREE.Vector3()), right = new THREE.Vector3().crossVectors(f, _UP).normalize(), up = new THREE.Vector3().crossVectors(right, f)
    let tan = 0
    for (const p of at) {
      const d = new THREE.Vector3(p.x, p.y, p.z).sub(cam.position), z = Math.max(1, d.dot(f)), pad = tv.span * 0.62
      tan = Math.max(tan, (Math.abs(d.dot(up)) + pad) / z, (Math.abs(d.dot(right)) + pad) / z / (cam.aspect || 1.6))
    }
    const fov = Math.max(50, Math.min(64, THREE.MathUtils.radToDeg(Math.atan(tan)) * 2 + 3))
    tv.fov = first ? fov : tv.fov + (fov - tv.fov) * k
    if (Math.abs(cam.fov - tv.fov) > 0.02) { cam.fov = tv.fov; cam.updateProjectionMatrix() }
  }

  addShake(amount) { this.shake.add(amount) }

  /** Re-read the player's shake preference (called when they change it). */
  refreshShake() { this.shake.setScale(useGameStore.getState().fx?.shake ?? 1) }

  // ── Broadcast director ────────────────────────────────────────────────────

  /** Turn automatic camera direction on or off. Off restores the Combat view. */
  setDirector(on) {
    this._director = !!on
    this._manual = false
    this._hold = this._quiet = 0
    if (on) { this._shot = 'combat'; this.setMode(DIRECTOR.combat.mode) }
    else this.setMode(this._home || DEFAULT_MODE)
  }

  get directing() { return this._director && !this._manual }

  /**
   * Something happened worth cutting to. `weight` 0..1 — a graze is not a
   * knockout. Only a strong cue can interrupt a shot that is still on hold,
   * which is what keeps the cutting watchable.
   */
  cue(weight = 0.5) {
    if (!this.directing) return
    this._quiet = 0
    const want = weight >= 0.5 ? 'action' : 'combat'
    if (want === this._shot) { this._hold = Math.max(this._hold, DIRECTOR[want].hold * 0.6); return }
    // A big moment may cut in early; settling back down waits its turn.
    if (this._hold > 0 && !(want === 'action' && weight >= 0.75)) return
    this._shot = want
    this._hold = DIRECTOR[want].hold
    this.setMode(DIRECTOR[want].mode)
  }

  _stepDirector(dt) {
    if (!this.directing) return
    this._hold = Math.max(0, this._hold - dt)
    this._quiet += dt
    // Long enough with nothing happening: pull back and show the arena.
    if (this._quiet > CALM_AFTER && this._hold <= 0 && this._shot !== 'calm') {
      this._shot = 'calm'
      this._hold = DIRECTOR.calm.hold
      this.setMode(DIRECTOR.calm.mode)
    }
  }

  stop() {
    this._active = false
    window.removeEventListener('keydown', this._onKey)
    window.removeEventListener('mousemove', this._onMouseMove)
    this._onKey = this._onMouseMove = null
    // Restore the shared editor camera + controls exactly as they were.
    if (this._saved && this._camera) {
      this._camera.position.copy(this._saved.pos)
      this._camera.up.copy(this._saved.up)
      if (this._camera.fov !== this._saved.fov) { this._camera.fov = this._saved.fov; this._camera.updateProjectionMatrix() }
      if (this._controls) {
        this._controls.target.copy(this._saved.target)
        this._controls.enabled = this._saved.controlsEnabled
        this._controls.update()
      }
    }
    this._saved = null
    this._cut = null
    this._cine = null
    this._tv = null
    this._home = DEFAULT_MODE
    this._playerId = null
    this._director = false
    this._manual = false
    this.shake.reset()
  }
}

const _UP = new THREE.Vector3(0, 1, 0)
const REF_ROBOT_SIZE = 4.2   // su — the robot size the camera modes were tuned on

// How far to stand back from a robot. Its whole outline counts, so a long robot
// or a long weapon is all in the picture.
function framing(robot) {
  const e = robot?.env, sz = e ? { x: e.w, y: e.h, z: e.l } : robot?.size
  return sz ? Math.min(4, Math.max(0.85, Math.pow(Math.max(robotSizeMetric(sz), Math.max(sz.x, sz.z) * 0.55) / REF_ROBOT_SIZE, 0.75))) : 1
}

export const arenaCameraManager = new ArenaCameraManager()
