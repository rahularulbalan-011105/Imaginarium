import * as THREE from 'three'
import HULLS from './weaponHulls.json'
import { GROUPS, GRAVITY, calm } from './robotDynamics.js'

// ─────────────────────────────────────────────────────────────────────────────
// A contact weapon as real solid matter.
//
//   fixed parts     hulls on the robot's own body
//   swinging parts  their own dynamic body on a revolute joint, turned by a
//                   spring motor. The motor can stall, so a heavy opponent is
//                   harder to lift, and the load pushes back on the owner.
//   spinning parts  solid hulls on the robot (or on the arm they ride)
//
// The angle the player SEES is read back from the joint, never animated. Rapier
// is passed in; the browser and the battle server share this file.
// ─────────────────────────────────────────────────────────────────────────────

const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }

// Motor strength, in "owner's weight × reach" per radian off target.
const STRENGTH = {
  flipper: { strike: 3.5, hold: 1.5, zeta: 0.6 },
  lifter: { hold: 7, zeta: 0.6 },
  striker: { strike: 2, hold: 1, zeta: 0.3 },
  saw: { hold: 2, zeta: 0.5 },
  jaw: { hold: 2, zeta: 0.5 },
  grabber: { hold: 1.2, zeta: 0.5 },
}

const ARM_SPEED = 200     // su/s an arm may move against its own robot; no swing comes near it

const flat = (pts) => { const a = new Float32Array(pts.length * 3); pts.forEach((p, i) => p.toArray(a, i * 3)); return a }
const wrap = (t) => (t > Math.PI ? t - 2 * Math.PI : t < -Math.PI ? t + 2 * Math.PI : t)

export class WeaponPhysics {
  /**
   * @param frames  role → Matrix4: each part's local (author) space in the robot
   *                body's space, so size and mounting are already in it. A
   *                missing role is a part that is not there.
   */
  constructor({ R, world, body, weaponId, def, frames, mass, index = 0 }) {
    Object.assign(this, { R, world, body, def, weaponId, frames, mass, index })
    this.arms = []; this.fixed = []; this.spinners = []; this._live = []
    for (const role of def.fixed) for (const h of this._points(role)) this._solid(h, body, this.fixed, GROUPS.mount(index), def.kind === 'jaw' ? 0.08 : 0.5)
    const inner = def.groups.find(x => x.inner)
    for (const grp of def.groups) {
      if (grp.inner) continue
      const roles = grp.parts.filter(r => frames[r])
      if (!roles.length) continue
      if (def.channels[grp.channel].type === 'spin') this._spinner(grp, roles, body, this.spinners, GROUPS.mount(index))
      else for (const side of grp.split ? [1, -1] : [1]) this._arm(grp, roles, side, inner)
    }
  }

  /** A part's hulls, in the robot body's space. `keep` ±1 = one side only. */
  _points(role, keep = 0) {
    const F = this.frames[role], out = []
    if (!F) return out
    for (const h of HULLS[this.weaponId]?.[role] || []) {
      const pts = []
      let z = 0
      for (let i = 0; i < h.length; i += 3) { z += h[i + 2]; pts.push(new THREE.Vector3(h[i], h[i + 1], h[i + 2]).applyMatrix4(F)) }
      if (!keep || (z >= 0 ? 1 : -1) === keep) out.push(pts)
    }
    return out
  }

  _collider(points, body, into, groups, friction, mass, at = null) {
    const desc = this.R.ColliderDesc.convexHull(flat(points))
    if (!desc) return null
    desc.setFriction(friction).setFrictionCombineRule(this.R.CoefficientCombineRule.Min).setRestitution(0).setCollisionGroups(groups)
    if (at) desc.setTranslation(at.x, at.y, at.z)
    if (mass > 0) desc.setMass(mass); else desc.setDensity(0)
    const col = this.world.createCollider(desc, body)
    into.push(col)
    return col
  }

  _solid(points, body, into, groups, friction, mass = 0) { return this._collider(points, body, into, groups, friction, mass) }

  _hinge(grp, role) {
    const F = this.frames[role]
    return {
      pivot: new THREE.Vector3(...grp.pivot).applyMatrix4(F),
      axis: AX[grp.axis].clone().transformDirection(F).multiplyScalar(grp.sign).normalize(),
    }
  }

  // Solid from any angle: the hull swept once round its axle. A bar is different:
  // standing still it is only a bar, and only at speed does it fill the circle.
  _spinner(grp, roles, body, into, groups, mass = 0) {
    const bar = this.def.sweep === false
    for (const role of roles) {
      const { pivot, axis } = this._hinge(grp, role)
      for (const h of this._points(role)) {
        const rel = h.map(p => p.sub(pivot)), pts = []
        for (let i = 0; i < 16; i++) for (const p of rel) pts.push(p.clone().applyAxisAngle(axis, (i / 16) * Math.PI * 2))
        const disc = this._collider(pts, body, into, groups, 0.4, mass, pivot)
        const col = bar && this._collider(rel, body, into, groups, 0.4, mass, pivot)
        if (col && disc) { disc.setEnabled(false); this._live.push({ col, disc, axis, channel: grp.channel, at: 0, fast: false }) }
      }
    }
  }

  _arm(grp, roles, side, inner) {
    // A split part is two mirrored arms, each on its own pin.
    const hinge = grp.split ? { ...grp, pivot: [grp.pivot[0], grp.pivot[1], grp.pivot[2] * side], sign: grp.sign * side } : grp
    const { pivot, axis } = this._hinge(hinge, roles[0])
    const c = this.def.channels[grp.channel], start = c.type === 'strike' ? c.rest : c.start
    const hulls = roles.filter(r => !inner?.parts.includes(r)).flatMap(r => this._points(r, grp.split ? side : 0))
    const blades = inner ? inner.parts.filter(r => this.frames[r]) : []
    const armMass = Math.max(0.15, this.mass * 0.08) / Math.max(1, hulls.length + blades.length)
    let L = 0.5
    for (const h of hulls) for (const p of h) L = Math.max(L, p.distanceTo(pivot))

    const arm = { channel: grp.channel, pivot, axis, side, colliders: [], angle: start }
    arm.body = this.world.createRigidBody(this.R.RigidBodyDesc.dynamic().setCcdEnabled(true).setCanSleep(false).setGravityScale(0).setAngularDamping(0.2))
    this._place(arm, start)
    const friction = this.def.kind === 'flipper' || this.def.kind === 'lifter' ? 0.12 : 0.6
    for (const h of hulls) this._solid(h, arm.body, arm.colliders, GROUPS.arm(this.index), friction, armMass)
    if (blades.length) this._spinner(inner, blades, arm.body, arm.colliders, GROUPS.arm(this.index), armMass)

    arm.joint = this.world.createImpulseJoint(this.R.JointData.revolute(pivot, pivot, axis), this.body, arm.body, true)
    arm.joint.setContactsEnabled(false)
    arm.joint.configureMotorModel(this.R.MotorModel.ForceBased)
    const [a, b] = c.type === 'strike' ? [c.rest, c.hit] : [c.min, c.max]
    arm.joint.setLimits(Math.min(a, b) - 0.03, Math.max(a, b) + 0.03)
    arm.unit = this.mass * GRAVITY * L
    arm.inertia = (armMass + this.mass * 0.4) * L * L * 0.33
    this.arms.push(arm)
  }

  // Put an arm where its joint says it is, moving with the robot.
  _place(arm, angle) {
    const p = this.body.translation(), q = this.body.rotation(), v = this.body.linvel(), w = this.body.angvel()
    const Q = new THREE.Quaternion(q.x, q.y, q.z, q.w), turn = new THREE.Quaternion().setFromAxisAngle(arm.axis, angle)
    const off = arm.pivot.clone().sub(arm.pivot.clone().applyQuaternion(turn)).applyQuaternion(Q)
    Q.multiply(turn)
    arm.body.setTranslation({ x: p.x + off.x, y: p.y + off.y, z: p.z + off.z }, true)
    arm.body.setRotation({ x: Q.x, y: Q.y, z: Q.z, w: Q.w }, true)
    arm.body.setLinvel({ x: v.x, y: v.y, z: v.z }, true)
    arm.body.setAngvel({ x: w.x, y: w.y, z: w.z }, true)
  }

  /** After the robot has been moved by hand (recovery, spawn). */
  snap() { for (const a of this.arms) this._place(a, a.angle) }

  /** Set the motors for the next physics step. `power` 0..1. */
  drive(channels, power = 1) {
    const s = STRENGTH[this.def.kind] || STRENGTH.saw
    for (const a of this.arms) {
      const ch = channels[a.channel], c = ch.c
      const striking = c.type === 'strike' && (ch.state === 'striking' || ch.state === 'holding')
      // A flipper is regulated to what is on it: full pressure under a light robot
      // would fire it straight up, flat, instead of turning it over.
      const ease = striking && this.def.kind === 'flipper' ? Math.max(0.2, Math.min(1, (this.load ?? this.mass) / this.mass)) : 1
      const k = ease * Math.max(0.02, power * (ch.tired ? 0.1 : 1)) * a.unit * (striking ? s.strike : s.hold)
      const d = 2 * Math.sqrt(k * a.inertia * ease) * (striking ? s.zeta : Math.max(0.5, s.zeta))
      a.joint.configureMotorPosition(striking ? c.hit : ch.angle, k, d)
    }
    for (const l of this._live) {
      const t = channels[l.channel].angle, fast = channels[l.channel].speed > 8
      // Never fill the circle on top of somebody already inside it.
      if (fast !== l.fast && (!fast || !this.busy)) { l.fast = fast; l.disc.setEnabled(fast); l.col.setEnabled(!fast) }
      if (t === l.at) continue
      l.at = t
      const q = new THREE.Quaternion().setFromAxisAngle(l.axis, t)
      l.col.setRotationWrtParent({ x: q.x, y: q.y, z: q.z, w: q.w })
    }
  }

  /** After a physics step: take out speed the solver invented (see calm). */
  settle() {
    calm(this.body)
    const b = this.body.linvel()
    for (const a of this.arms) {
      const v = a.body.linvel(), x = v.x - b.x, y = v.y - b.y, z = v.z - b.z, n = Math.hypot(x, y, z)
      if (n <= ARM_SPEED) continue
      const k = ARM_SPEED / n, w = a.body.angvel()
      a.body.setLinvel({ x: b.x + x * k, y: b.y + y * k, z: b.z + z * k }, true)
      a.body.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true)
    }
  }

  /** Read the joints back: channel → angle, which is what must be drawn. */
  read() {
    const b = this.body.rotation(), inv = new THREE.Quaternion(b.x, b.y, b.z, b.w).invert(), out = {}
    for (const a of this.arms) {
      const r = a.body.rotation(), q = inv.clone().multiply(new THREE.Quaternion(r.x, r.y, r.z, r.w))
      a.angle = wrap(2 * Math.atan2(q.x * a.axis.x + q.y * a.axis.y + q.z * a.axis.z, q.w))
      out[a.side < 0 ? `${a.channel}2` : a.channel] = a.angle
    }
    return out
  }

  /** The colliders that do the work. */
  get working() { return this.arms.length ? this.arms.flatMap(a => a.colliders) : this.spinners }

  /** A real contact with another robot's body: world point, or null. */
  touch(target) {
    let hit = null
    for (const col of this.working) {
      this.world.contactPairsWith(col, (other) => {
        if (hit || other.parent()?.handle !== target.handle) return
        this.world.contactPair(col, other, (m) => {
          if (hit || !m.numSolverContacts()) return
          const p = m.solverContactPoint(0)
          if (p) hit = { x: p.x, y: p.y, z: p.z }
        })
      })
      if (hit) return hit
    }
    return null
  }

  /** The moving half came off. */
  dropMoving() {
    for (const a of this.arms) this.world.removeRigidBody(a.body)
    for (const c of this.spinners) this.world.removeCollider(c, true)
    this.arms = []; this.spinners = []; this._live = []
  }

  /** The whole weapon came off the robot: nothing of it stays on the robot's body. */
  dropAll() {
    this.dropMoving()
    for (const c of this.fixed) if (this.world.getCollider?.(c.handle)) this.world.removeCollider(c, true)
    this.fixed = []
  }

  /** The fixed half's hulls go with the robot's body; only arms need removing. */
  dispose() {
    for (const a of this.arms) this.world.removeRigidBody(a.body)
    this.arms = []; this.fixed = []; this.spinners = []; this._live = []
  }
}
