import * as THREE from 'three'

// ─────────────────────────────────────────────────────────────────────────────
// The wheels turn.
//
// Each wheel rides a motor's shaft (rotorGroup), as in the editor's simulation,
// or is a part flagged `userData.roller` (the built-in opponents' wheels; its
// axle is its own Y, and its pose is set afresh before every step).
// In a battle it turns by how fast ITS OWN side of the robot moves over the
// floor, so it rolls instead of being dragged: both wheels forward to drive,
// opposite ways to turn on the spot, faster on the outside of a curve.
//
// A motor that is told to turn keeps turning when its wheel cannot grip (in the
// air, on its back) or cannot move the robot (pushing against something).
//
// Worked out from where the robot is, which a screen knows online too.
// Cosmetic only: nothing here moves a body.
// ─────────────────────────────────────────────────────────────────────────────

const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }
const _axle = new THREE.Vector3(), _at = new THREE.Vector3(), _q = new THREE.Quaternion(), _box = new THREE.Box3()

const BLOCKED = 0.25   // moving slower than this share of what was asked = held back
const SLIP = 0.4       // how fast a held-back wheel spins, of the asked speed

export class WheelRoll {
  constructor() {
    this._wheels = new Map()   // rotorGroup → { radius, group angle, mesh angle }
    this._seen = new Map()     // robot id → last pose and speeds
    this._rollers = new Map()  // flagged wheel part → { angle, radius }
  }

  /**
   * `robots`: [{ id, movers }] · `list`: [{ id, pos, quat, tipped, airborne }]
   * · `command(id)`: { speed, turn } the motors are being asked for, or null.
   */
  step(dt, robots, list, command) {
    if (!(dt > 0)) return
    for (const pose of list) {
      const robot = robots.find(r => r.id === pose.id)
      if (!robot) continue
      const q = pose.quat
      const fx = 2 * (q.x * q.z + q.w * q.y), fz = 1 - 2 * (q.x * q.x + q.y * q.y)
      const heading = Math.atan2(fx, fz)
      let s = this._seen.get(pose.id)
      if (!s) this._seen.set(pose.id, s = { x: pose.pos.x, z: pose.pos.z, heading, vx: 0, vz: 0, spin: 0 })
      let vx = (pose.pos.x - s.x) / dt, vz = (pose.pos.z - s.z) / dt
      let turned = heading - s.heading
      turned = Math.atan2(Math.sin(turned), Math.cos(turned))
      let spin = turned / dt
      s.x = pose.pos.x; s.z = pose.pos.z; s.heading = heading
      if (Math.hypot(vx, vz) > 120) { vx = 0; vz = 0; spin = 0 }   // put back by a reset, not driven
      const ease = Math.min(1, dt * 18)                            // online poses arrive unevenly
      s.vx += (vx - s.vx) * ease; s.vz += (vz - s.vz) * ease; s.spin += (spin - s.spin) * ease

      const asked = command?.(pose.id)
      const len = Math.hypot(fx, fz) || 1
      for (const mover of robot.movers) {
        const motor = mover.mesh
        const roller = !!motor?.userData.roller
        const group = roller ? motor : motor?.userData.rotorGroup, axis = roller ? 'y' : motor?.userData.rotorAxis
        if (!group || !AXES[axis] || !group.parent || (!roller && !group.children.length)) continue
        _axle.copy(AXES[axis]).applyQuaternion((roller ? group : group.parent).getWorldQuaternion(_q))
        const wheel = roller ? this._roller(group) : this._wheel(motor, group, axis)
        group.getWorldPosition(_at)
        const dx = _at.x - pose.pos.x, dz = _at.z - pose.pos.z
        // How fast the floor passes under this wheel, as a turn of its axle.
        const roll = (x, z) => (z * _axle.x - x * _axle.z) / wheel.radius
        // An axle that points up or along the robot carries no road wheel.
        if (Math.abs(_axle.x * fz - _axle.z * fx) / len < 0.5) continue
        let rate = roll(s.vx + s.spin * dz, s.vz - s.spin * dx)
        if (asked) {
          const w = asked.turn
          const want = roll((fx / len) * asked.speed + w * dz, (fz / len) * asked.speed - w * dx)
          if (pose.tipped || pose.airborne) rate = want
          else if (Math.abs(rate) < Math.abs(want) * BLOCKED) rate = want * SLIP
        } else if (pose.tipped || pose.airborne) rate = 0
        if (roller) {
          wheel.angle = (wheel.angle + rate * dt) % (Math.PI * 2)
          group.quaternion.multiply(_q.setFromAxisAngle(AXES.y, wheel.angle))
        } else this._turn(motor, group, axis, rate * dt)
      }
    }
  }

  _wheel(motor, group, axis) {
    let w = this._wheels.get(group)
    if (!w) {
      // Measured once, standing on its wheels at the start of the match.
      _box.setFromObject(group)
      w = { motor, axis, radius: Math.max(0.4, (_box.max.y - _box.min.y) / 2 || 1), group: group.rotation[axis], mesh: motor.userData.rotorMesh?.rotation[axis] ?? 0 }
      this._wheels.set(group, w)
    }
    return w
  }

  _roller(mesh) {
    let w = this._rollers.get(mesh)
    if (!w) this._rollers.set(mesh, w = { angle: 0, radius: Math.max(0.4, mesh.getWorldScale(_at).x) })
    return w
  }

  _turn(motor, group, axis, angle) {
    group.rotation[axis] += angle
    const shaft = motor.userData.rotorMesh
    if (shaft && shaft !== group) shaft.rotation[axis] += angle
  }

  /** Back to how the editor had them. */
  clear() {
    for (const [group, w] of this._wheels) {
      group.rotation[w.axis] = w.group
      const shaft = w.motor.userData.rotorMesh
      if (shaft && shaft !== group) shaft.rotation[w.axis] = w.mesh
    }
    this._wheels.clear()
    this._rollers.clear()
    this._seen.clear()
  }
}
