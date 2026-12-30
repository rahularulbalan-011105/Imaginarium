import { balanceHit, BALANCE } from './battleBalance.js'
import { calm } from './robotDynamics.js'
import { contactWeapon, makeChannels, command, stepChannel, spinFrac, quiet, halt, stateWords } from './contactWeapons.js'

// ─────────────────────────────────────────────────────────────────────────────
// One mounted contact weapon, simulated. No meshes, no stores: the browser's
// arena and the battle server both run this, so there is one set of rules.
//
//   do()    a key, a button, the AI or a network message asks for an action
//   pre()   before a physics step: run the actuators, set the motors
//   post()  after it: read the joints, and act on contacts Rapier really found
//
// A "robot" here is any object with { id, body, mass, half, size? } plus the
// short-lived flags this sets on the one being hit:
//   slipUntil     wheels have no grip (struck)
//   carriedUntil  being lifted: no help staying level, almost no grip
//   gripped       held by a jaw or claws
// ─────────────────────────────────────────────────────────────────────────────

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

export class WeaponUnit {
  constructor(weaponId, phys = null) {
    this.weaponId = weaponId
    this.def = contactWeapon(weaponId)
    this.channels = this.def ? makeChannels(this.def) : {}
    this.phys = phys
    this.angles = {}           // joint angles as physics left them
    this.hitAt = 0; this.hits = 0; this.cycleHit = -1
    this.grip = null; this.gripRestAt = 0; this.liftAt = 0; this.touching = null
  }

  /** Ask for an action. true = it did something. */
  do(actionId, phase = 'press', mode = null) {
    const a = this.def.actions.find(x => x.id === actionId)
    if (!a) return false
    const ch = this.channels[a.channel]
    // A spinning weapon runs while its key is held, whatever an older saved setting or client says.
    if (ch.c.type === 'spin') {
      if (a.arm) this.channels[a.arm].target = this.channels[a.arm].c[phase === 'release' ? 'min' : 'max']
      return command(ch, a.op, phase)
    }
    const m = mode || a.mode
    if (phase === 'release') {
      if (m !== 'hold') return false
      return command(ch, a.op, 'release')
    }
    return command(ch, a.op)
  }

  /** Nobody is holding the key any more: a spinning weapon slows down, a saw lifts. */
  letGo() { for (const a of this.def?.actions || []) if (this.channels[a.channel].c.type === 'spin') this.do(a.id, 'release') }

  /** The player has left the window: spinning stops at once. */
  halt() { this.letGo(); halt({ spin: this.channels.spin }) }

  pre(dt, power = 1) {
    for (const ch of Object.values(this.channels)) stepChannel(ch, dt, power)
    if (this.phys) { this.phys.busy = !!this.touching; this.phys.drive(this.channels, power) }
  }

  /** The angle to draw for a channel. */
  angle(channel, side = 1) {
    return this.angles[side < 0 ? `${channel}2` : channel] ?? this.channels[channel].angle
  }

  read() { if (this.phys) { this.phys.settle(); this.angles = this.phys.read() } }

  /**
   * @param host { apply(evt), locate(targetId, point, dir), shield(targetId, partId), onHit(robot, unit, target) }
   */
  post(robot, targets, now, power, host) {
    this.read()
    this.power = power
    if (!power) { this.grip = null; this.touching = null; return }
    for (const t of targets) {
      const point = this.phys?.touch(t.body) || null
      if (point) calm(t.body)
      this.touching = point ? t.id : this.touching === t.id ? null : this.touching
      this._act(robot, t, point, now, host)
    }
  }

  _act(robot, t, p, now, host) {
    const { def } = this, h = def.hit, sec = now / 1000
    switch (def.kind) {
      case 'spinner': case 'saw': {
        const ch = this.channels.spin, f = spinFrac(ch)
        if (!p || f < 0.25 || sec < this.hitAt) return
        this.hitAt = sec + h.every
        const k = def.kind === 'saw' ? f : f * f
        this._damage(robot, t, p, k, host)
        this._push(robot, t, { knock: h.knock * k, up: (h.launch || 0) * k, recoil: h.recoil * k }, now)
        ch.speed *= 1 - h.spinLoss * k
        return
      }
      case 'striker': {
        const ch = this.channels.strike
        // A swing lands once, and only on the way down.
        if (!p || ch.cycle === this.cycleHit || !(ch.state === 'striking' || (ch.state === 'holding' && ch.t < 0.1))) return
        this.cycleHit = ch.cycle
        this._damage(robot, t, p, 1, host)
        this._push(robot, t, { knock: h.knock }, now)
        return
      }
      case 'flipper': {
        const ch = this.channels.strike, up = ch.state === 'striking' || ch.state === 'holding'
        if (p) this.phys.load = t.mass
        // Bounded: a featherweight is thrown high, not out of the building.
        const v = t.body.linvel()
        if (v.y > 48 && now < (t.carriedUntil || 0)) t.body.setLinvel({ x: v.x, y: 48, z: v.z }, true)
        if (!p) return
        // The plate does the lifting. All this does is stop the other robot's
        // suspension from holding it down while it is on the plate.
        if (up) t.carriedUntil = Math.max(t.carriedUntil || 0, now + 250)
        if (up && ch.cycle !== this.cycleHit) { this.cycleHit = ch.cycle; this._damage(robot, t, p, 1, host) }
        return
      }
      case 'lifter': {
        const ch = this.channels.arm, raised = (ch.c.start - this.angle('arm')) / (ch.c.max - ch.c.min)
        if (raised < 0.08) { this.liftAt = 0; ch.tired = false }
        if (!p) return
        // Lying on lowered forks is only lying on a ramp: you can drive off it.
        if (raised < 0.08) return
        if (!this.liftAt) this.liftAt = sec
        // It can hold for a few seconds, then the arm gives out and lets down.
        if (sec - this.liftAt > def.holdSeconds) ch.tired = true
        // A spent arm carries nobody: the other robot has its wheels back.
        if (!ch.tired) t.carriedUntil = Math.max(t.carriedUntil || 0, now + 120)
        if (sec >= this.hitAt) { this.hitAt = sec + h.every; this._damage(robot, t, p, 1, host) }
        return
      }
      case 'jaw': case 'grabber': {
        const ch = this.channels.arm
        if (ch.target !== ch.c.max) { this.grip = null; this.hits = 0; return }
        const moving = this.angle('arm') - ch.c.min > 0.02
        if (p && moving && !this.grip && sec > this.gripRestAt) this._grab(robot, t, sec)
        if (this.grip?.id === t.id) this._hold(robot, t, sec)
        if (p && moving && sec >= this.hitAt && this.hits < h.maxHits) {
          this.hitAt = sec + h.every; this.hits++
          this._damage(robot, t, p, 1, host)
        }
      }
    }
  }

  _grab(robot, t, sec) {
    const P = robot.body.translation(), T = t.body.translation(), yaw = yawOf(robot.body.rotation())
    const dx = T.x - P.x, dz = T.z - P.z
    this.grip = { id: t.id, until: sec + this.def.holdSeconds, fwd: dx * Math.sin(yaw) + dz * Math.cos(yaw), side: dx * Math.cos(yaw) - dz * Math.sin(yaw) }
  }

  // A firm but breakable grip: it can drag the other robot, never teleport it,
  // and it lets go on its own.
  _hold(robot, t, sec) {
    const P = robot.body.translation(), T = t.body.translation(), va = robot.body.linvel(), vb = t.body.linvel(), yaw = yawOf(robot.body.rotation())
    const ex = P.x + this.grip.fwd * Math.sin(yaw) + this.grip.side * Math.cos(yaw) - T.x
    const ez = P.z + this.grip.fwd * Math.cos(yaw) - this.grip.side * Math.sin(yaw) - T.z
    if (sec > this.grip.until || Math.hypot(ex, ez) > 4 || T.y < -1) { this.grip = null; this.gripRestAt = sec + 1.5; return }
    const k = this.def.gripK * 0.5 * clamp(robot.mass / t.mass, 0.25, 1) * t.mass
    t.body.applyImpulse({ x: clamp(va.x + ex * 6 - vb.x, -14, 14) * k, y: 0, z: clamp(va.z + ez * 6 - vb.z, -14, 14) * k }, true)
    t.gripped = true
  }

  _damage(robot, t, p, k, host) {
    const h = this.def.hit, T = t.body.translation()
    const d = { x: T.x - p.x, y: (T.y - p.y) * 0.5, z: T.z - p.z }, n = Math.hypot(d.x, d.y, d.z)
    const dir = n > 1e-3 ? { x: d.x / n, y: d.y / n, z: d.z / n } : { x: 0, y: -1, z: 0 }
    const at = host.locate?.(t.id, p, dir) || null
    // How hard, after the battle balance (battleBalance.js) and how worn the weapon is.
    let { armor, core } = balanceHit(this.weaponId, { armor: (h.armor || 0) * k, core: (h.core || 0) * k }, this.power ?? 1)
    const impact = armor + core
    const sh = at?.partId ? host.shield?.(t.id, at.partId) : null
    if (sh) { const a = armor * sh.mul; core = core * sh.mul + a * sh.toCore; armor = a * (1 - sh.toCore) }
    const N = at?.normal, P = at?.point || p
    host.apply({
      targetId: t.id, sourceId: robot.id, damageType: 'collision', weaponKey: `contact:${this.weaponId}`,
      amounts: { armor, core, stability: (h.stability || 0) * k },
      crit: !!h.crit, critMul: 1.5, impact,
      hitPoint: { x: P.x, y: P.y, z: P.z }, hitDir: dir,
      partId: at?.partId ?? null, hitNormal: N ? { x: N.x, y: N.y, z: N.z } : null,
    })
    host.onHit?.(robot, this, t, impact)
    // A spinner's own frame takes a tenth of the blow it lands.
    if (this.def.kind === 'spinner' && impact >= 5) host.apply({ targetId: robot.id, damageType: 'collision', amounts: { armor: Math.round(impact * 0.1) } })
    // Hitting things wears the weapon out too.
    if (impact > 0) host.wear?.(robot, this, impact * BALANCE.selfWear)
  }

  _push(robot, t, f, now) {
    const P = robot.body.translation(), T = t.body.translation()
    let x = T.x - P.x, z = T.z - P.z
    const n = Math.hypot(x, z) || 1
    x /= n; z /= n
    const m = t.mass * clamp(robot.mass / t.mass, 0.45, 1.25)
    t.body.applyImpulse({ x: x * (f.knock || 0) * m, y: (f.up || 0) * m, z: z * (f.knock || 0) * m }, true)
    if (f.recoil) robot.body.applyImpulse({ x: -x * f.recoil * robot.mass, y: 0, z: -z * f.recoil * robot.mass }, true)
    // A solid blow breaks the wheels' grip for a moment, or the drive would
    // cancel the knock-back inside three frames.
    const stun = Math.min(0.45, ((f.knock || 0) + (f.up || 0) * 0.3) / 40)
    t.slipUntil = Math.max(t.slipUntil || 0, now + stun * 1000)
    if (f.recoil > 2) robot.slipUntil = Math.max(robot.slipUntil || 0, now + 120)
  }

  quiet() { quiet(this.channels); this.grip = null }
  words() { return stateWords(this.weaponId, this.channels) }
}

const yawOf = (q) => Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y))
