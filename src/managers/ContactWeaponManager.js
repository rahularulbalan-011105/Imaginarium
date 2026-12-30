import * as THREE from 'three'
import { physicsManager } from './physics/PhysicsManager.js'
import { objectManager } from './ObjectManager.js'
import { damageManager } from '../combat/DamageManager.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { weaponMembers } from '../utils/weaponAssembly.js'
import { weaponById } from '../combat/weaponCatalogue.js'
import { contactWeapon, partRole, spinFrac, aiCommands, stepChannel } from '../combat/contactWeapons.js'
import { WeaponUnit } from '../combat/weaponUnit.js'
import { WeaponPhysics } from '../combat/weaponPhysics.js'
import { arenaAudio } from './arena/ArenaAudio.js'
import { drawnAngle, blurAmount } from '../combat/spinLook.js'
import { makeSpinBlur } from './arena/SpinBlur.js'

// ─────────────────────────────────────────────────────────────────────────────
// ContactWeaponManager — the browser's side of the twelve contact weapons.
//
//   combat/contactWeapons.js  what each weapon is (data + actuators)
//   combat/weaponPhysics.js   its solid bodies, joints and motors
//   combat/weaponUnit.js      what a contact does
//   here                      which parts on screen belong to it, and drawing
//                             them at the angles physics says
//
// Nothing here moves a weapon: parts are posed from the joint angles. The one
// exception is a blade too fast for the screen to follow (combat/spinLook.js).
// ─────────────────────────────────────────────────────────────────────────────

const AXES = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _t = new THREE.Matrix4()
const _p = new THREE.Vector3(), _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3()

/** One mounted weapon on screen: its parts and its simulated unit. */
export class WeaponRig {
  constructor(rootId, objects) {
    const byId = new Map(objects.map(o => [o.id, o]))
    this.rootId = rootId
    this.weaponId = byId.get(rootId)?.weaponId
    this.def = contactWeapon(this.weaponId)
    if (!this.def) return
    this.name = weaponById(this.weaponId)?.name || 'Weapon'
    this.unit = new WeaponUnit(this.weaponId)
    this.parts = []
    this._seen = {}                  // spin channel → the angle on screen
    for (const id of weaponMembers(rootId)) {
      const mesh = objectManager.getMesh(id), obj = byId.get(id)
      if (!mesh || !obj) continue
      const role = partRole(obj), csg = obj.type === 'csg'
      const groups = this.def.groups.filter(g => csg && g.parts.includes(role))
      this.parts.push({ id, role, csg, mesh, groups, rider: objectManager.attachedObjects.has(id), gone: false, base: null, verts: null })
    }
    this.moving = this.parts.filter(p => p.groups.length)
    for (const p of this.moving) {
      p.base = { pos: p.mesh.position.clone(), quat: p.mesh.quaternion.clone() }
      const split = p.groups.find(g => g.split)
      const attr = split && p.mesh.geometry?.attributes?.position
      if (attr) p.verts = { attr, rest: attr.array.slice(), group: split }
    }
  }

  get channels() { return this.unit.channels }
  get valid() { return !!this.def && this.moving.length > 0 }
  get alive() { return this.moving.some(p => !p.gone) }
  get touching() { return this.unit.touching }
  get grip() { return this.unit.grip }

  /** Each part's own space inside a robot's frame (a Matrix4 from that frame to the world). */
  frames(robotWorld) {
    const inv = robotWorld.clone().invert(), out = {}
    for (const p of this.parts) {
      if (!p.csg || out[p.role]) continue
      p.mesh.updateWorldMatrix(true, false)
      out[p.role] = inv.clone().multiply(p.mesh.matrixWorld)
    }
    return out
  }

  /** Once per picture, before the parts are posed: how far each spinner is seen to turn. */
  _look() {
    const now = performance.now(), dt = Math.min(0.05, (now - (this._lookAt ?? now)) / 1000)
    this._lookAt = now
    for (const g of this.def.groups) {
      const ch = this.channels[g.channel]
      if (ch.c.type === 'spin') this._seen[g.channel] = drawnAngle(this._seen[g.channel] ?? ch.angle, ch.angle, ch.speed * dt, g.fold)
    }
  }

  pose() { this._look(); for (const p of this.moving) this.articulate(p) }

  /** Smear a part's outline as it speeds up. */
  _blur(part) {
    const g = part.groups.find(x => this.def.channels[x.channel].type === 'spin')
    if (!g) return
    const k = blurAmount(spinFrac(this.channels[g.channel]))
    if (part.blur === undefined && k > 0) part.blur = makeSpinBlur(part.mesh, g.axis, g.pivot)
    part.blur?.set(k)
  }

  /** Local articulation for a part (author frame) — outer group first. */
  _matrix(part, out = _m) {
    out.identity()
    for (const g of part.groups) {
      if (g.split) continue
      const [x, y, z] = g.pivot
      _r.makeRotationAxis(AXES[g.axis], (this._seen[g.channel] ?? this.unit.angle(g.channel)) * g.sign)
      out.multiply(_t.makeTranslation(x, y, z)).multiply(_r).multiply(_t.makeTranslation(-x, -y, -z))
    }
    return out
  }

  /** Articulate on top of whatever pose the part already has. */
  articulate(part) {
    if (part.gone) { part.blur?.set(0); return }
    this._blur(part)
    if (part.verts) { this._split(part); return }
    const m = part.mesh
    if (part.rider) { m.position.copy(part.base.pos); m.quaternion.copy(part.base.quat) }
    this._matrix(part).decompose(_p, _q, _s)
    _p.multiply(m.scale).applyQuaternion(m.quaternion)
    m.position.add(_p)
    m.quaternion.multiply(_q)
  }

  // A mesh holding two mirrored pieces: turn each half about its own pin.
  _split(part) {
    const { attr, rest, group: g } = part.verts
    const a = this.unit.angle(g.channel, 1) * g.sign, b = -this.unit.angle(g.channel, -1) * g.sign
    if (part.verts.at === a + b * 10) return
    part.verts.at = a + b * 10
    const [px, , pz] = g.pivot, arr = attr.array
    for (let i = 0; i < rest.length; i += 3) {
      const side = rest[i + 2] >= 0 ? 1 : -1, t = side > 0 ? a : b
      const c = Math.cos(t), s = Math.sin(t), x = rest[i] - px, z = rest[i + 2] - pz * side
      arr[i] = px + x * c + z * s
      arr[i + 2] = pz * side - x * s + z * c
    }
    attr.needsUpdate = true
  }

  /** Editor preview: no arena is posing the part, so start from its rest pose. */
  poseFromBase() {
    this._look()
    for (const p of this.moving) {
      if (!p.rider) { p.mesh.position.copy(p.base.pos); p.mesh.quaternion.copy(p.base.quat) }
      this.articulate(p)
    }
  }

  restore() {
    for (const p of this.moving) {
      p.blur?.dispose(); p.blur = undefined
      if (p.verts) { p.verts.attr.array.set(p.verts.rest); p.verts.attr.needsUpdate = true; p.verts.at = null }
      if (p.base && p.rider && !p.gone) { p.mesh.position.copy(p.base.pos); p.mesh.quaternion.copy(p.base.quat) }
    }
  }
}

/** Roots of the contact weapons on one robot, in a stable order. */
export function contactWeaponsOn(robotId) {
  const objs = useSceneStore.getState().objects
  const members = new Set(assemblyMembers(robotId))
  return objs.filter(o => members.has(o.id) && contactWeapon(o.weaponId)).map(o => ({ rootId: o.id, weaponId: o.weaponId, name: weaponById(o.weaponId)?.name || o.weaponId }))
}

/** Where each contact weapon's parts sit on a robot, as plain numbers (to send). */
export function weaponFrames(robotId, robotWorld) {
  const objs = useSceneStore.getState().objects
  return contactWeaponsOn(robotId).map(w => new WeaponRig(w.rootId, objs)).filter(r => r.valid)
    .map(r => ({ weaponId: r.weaponId, ids: Object.fromEntries(r.parts.filter(p => p.csg).map(p => [p.role, p.id])), frames: Object.fromEntries(Object.entries(r.frames(robotWorld)).map(([k, m]) => [k, m.toArray()])) }))
}

class ContactWeaponManager {
  constructor() { this._rigs = new Map(); this._host = null; this.away = false }

  configure(host) { this._host = host; return this }

  /** Give a robot its weapons. `solid` = simulate them here (not when a server does). */
  equip(robot, index = 0, solid = true) {
    const objs = useSceneStore.getState().objects
    const rigs = contactWeaponsOn(robot.id).map(w => new WeaponRig(w.rootId, objs)).filter(r => r.valid)
    const p = robot.body.translation(), q = robot.body.rotation()
    const world = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.y, p.z), new THREE.Quaternion(q.x, q.y, q.z, q.w), new THREE.Vector3(1, 1, 1))
    rigs.forEach((rig, slot) => {
      rig.slot = slot
      const frames = rig.frames(world)
      // How far the working edge reaches from the robot's centre (for the AI).
      rig.reach = Math.max(1, ...rig.def.reach.map(e => { const F = frames[rig.def.groups[0].parts[0]]; if (!F) return 1; _v.set(...e).applyMatrix4(F); return Math.hypot(_v.x, _v.z) }))
      if (solid) rig.unit.phys = new WeaponPhysics({ R: physicsManager.R, world: physicsManager.world, body: robot.body, weaponId: rig.weaponId, def: rig.def, frames, mass: robot.mass, index })
    })
    this._rigs.set(robot.id, rigs)
    return rigs
  }

  rigs(robotId) { return this._rigs.get(robotId) || [] }
  has(robotId) { return this.rigs(robotId).length > 0 }

  /** Ask a weapon to do something. The only way any weapon ever acts here. */
  do(robotId, slot, actionId, phase = 'press', mode = null) {
    const rig = this.rigs(robotId)[slot]
    // Letting go always counts, or a weapon would run on with nobody holding its key.
    if (rig && phase === 'release') return rig.unit.do(actionId, phase, mode)
    if (!rig?.alive || (this.away && rig.channels.spin)) return false
    const actor = this._host?.getActor(robotId)
    if (!actor || actor.state === 'destroyed' || actor.powerDown) return false
    const ok = rig.unit.do(actionId, phase, mode)
    if (ok && phase === 'press') {
      if (actionId === 'strike' || actionId === 'flip') arenaAudio.play('melee_swing', { minGap: 0.05 })
      this._host?.onUse?.(robotId, rig)
    }
    return ok
  }

  /**
   * The player left the window (`true`) or came back. Every spinning weapon, theirs and the bot's,
   * stops dead and falls silent, and none starts again until they are back.
   */
  setAway(away) {
    if (this.away === away) return
    this.away = away
    if (away) this.haltAll()
  }

  /** Every spinning weapon stops dead and falls silent. */
  haltAll() {
    for (const list of this._rigs.values()) for (const r of list) if (r.channels.spin) r.unit.halt()
    arenaAudio.whirr?.(0)
  }

  /**
   * Online: one frame of a spinning weapon at the speed the server gave it. The blade, the bar and
   * the hum all read this. `angle` is where the server has the blade: it turns at its own speed and
   * eases onto that, so both screens show the same blade without it ever twitching.
   */
  drawSpin(ch, speed, dt, angle = null) {
    ch.speed = speed
    const next = ch.angle + speed * dt, off = angle == null || !speed ? 0 : Math.atan2(Math.sin(angle - next), Math.cos(angle - next))
    ch.angle = (next + off * (1 - Math.exp(-dt * 6)) + Math.PI * 2) % (Math.PI * 2)
  }

  /** The AI uses the same do() a key press does. */
  ai(robot, target, t, skill) {
    const P = robot.body.translation(), T = target.body.translation(), rot = robot.body.rotation()
    const dx = T.x - P.x, dz = T.z - P.z
    _v.set(0, 0, 1).applyQuaternion(_q.set(rot.x, rot.y, rot.z, rot.w))
    const facing = Math.abs(Math.atan2(_v.x * dz - _v.z * dx, _v.x * dx + _v.z * dz))
    const dist = Math.max(0, Math.hypot(dx, dz) - Math.min(target.size?.x ?? 2, target.size?.z ?? 2) / 2)
    for (const rig of this.rigs(robot.id)) {
      for (const { id, phase } of aiCommands(rig.weaponId, rig.channels, { dist, reach: rig.reach, facing, hit: rig.touching === target.id, t, skill })) this.do(robot.id, rig.slot, id, phase)
    }
  }

  pose(robot) { for (const rig of this.rigs(robot.id)) rig.pose() }

  /** How well a weapon's moving parts still work, 0..1. */
  _power(robotId, rig) {
    const live = rig.moving.filter(p => !p.gone), actor = this._host.getActor(robotId)
    if (!live.length || !actor || actor.powerDown || actor.state === 'destroyed') return 0
    const h = live.map(p => (p.rider ? 1 : this._host.partHealth(robotId, p.mesh)))
    return (h.reduce((a, b) => a + b, 0) / h.length) * (live.length / rig.moving.length)
  }

  /** Once a frame, before the physics steps. */
  beginFrame() {
    let loud = 0
    for (const robot of this._host?.getRobots() || []) {
      for (const rig of this.rigs(robot.id)) {
        rig.power = this._power(robot.id, rig)
        if (rig.channels.spin) loud = Math.max(loud, spinFrac(rig.channels.spin))
      }
    }
    arenaAudio.whirr?.(this.away ? 0 : loud)
  }

  pre(dt) { for (const list of this._rigs.values()) for (const rig of list) rig.unit.pre(dt, rig.power ?? 1) }

  /** After each physics step. `live` false = joints only (countdown, after the bell). */
  post(now, live = true) {
    const robots = this._host?.getRobots() || []
    if (live) for (const r of robots) r.gripped = false
    for (const robot of robots) {
      for (const rig of this.rigs(robot.id)) {
        if (!live) { rig.unit.read(); continue }
        const targets = robots.filter(t => t !== robot && this._host.getActor(t.id)?.state !== 'destroyed')
        rig.unit.post(robot, targets, now, rig.power, this._unitHost)
      }
    }
  }

  get _unitHost() {
    return this._uh ||= {
      apply: (evt) => damageManager.apply(evt),
      locate: (id, p, dir) => {
        const at = this._host.resolveShot(id, new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(dir.x, dir.y, dir.z))
        return at && Math.hypot(at.point.x - p.x, at.point.y - p.y, at.point.z - p.z) < 2.5 ? at : null
      },
      shield: (id, partId) => this._host.shieldFor(id, partId),
      wear: (robot, unit, amount) => {
        const rig = this.rigs(robot.id).find(r => r.unit === unit)
        const live = rig?.moving.filter(p => !p.gone && !p.rider) || []
        for (const p of live) this._host.wearPart?.(robot.id, p.mesh, amount / live.length)
      },
      onHit: (robot, unit, t, impact) => {
        if (unit.def.kind === 'jaw' || unit.def.kind === 'grabber') arenaAudio.play('clank', { minGap: 0.2 })
        ;(this.hitLog ||= []).push({ weapon: unit.weaponId, target: t.id, impact })
        if (this.hitLog.length > 60) this.hitLog.shift()
      },
    }
  }

  /** The robot was moved by hand: its arms must go with it. */
  snap(robotId) { for (const rig of this.rigs(robotId)) rig.unit.phys?.snap() }

  /** A part came off. Losing every moving piece, or the mount, costs the weapon. */
  dropMesh(robotId, mesh) {
    for (const rig of this.rigs(robotId)) {
      const p = rig.parts.find(x => x.mesh === mesh)
      if (!p) continue
      p.gone = true
      const mountGone = !rig.parts.some(x => !x.gone && (rig.def.fixed.includes(x.role) || !x.csg))
      if ((rig.def.fixed.includes(p.role) || !p.csg) && (mountGone || !rig.def.fixed.length)) for (const x of rig.moving) x.gone = true
      rig.unit.grip = null
      // Detached: it stops working at once, and nothing of it stays on the robot.
      if (!rig.alive) { rig.unit.quiet?.(); mountGone ? rig.unit.phys?.dropAll() : rig.unit.phys?.dropMoving(); rig.detached = mountGone }
      return true
    }
    return false
  }

  /** Nobody drives the weapons any more (the match is over): the blades run down, by the usual rule. */
  coast(dt) { for (const list of this._rigs.values()) for (const r of list) if (r.channels.spin) { r.channels.spin.on = false; stepChannel(r.channels.spin, dt, r.netHealth === 0 ? 0 : 1) } }

  quietAll() { for (const list of this._rigs.values()) for (const r of list) r.unit.quiet(); arenaAudio.whirr?.(0) }

  /** A weapon's durability 0..1: the average integrity of its moving parts (online: the server's). */
  _health(robotId, rig) {
    if (rig.detached || !rig.alive) return 0
    if (rig.netHealth != null) return rig.netHealth
    const live = rig.moving.filter(p => !p.gone && !p.rider)
    if (!live.length || !this._host?.integrity) return rig.power ?? 1
    return live.reduce((n, p) => n + this._host.integrity(robotId, p.mesh), 0) / live.length
  }

  /** What the HUD shows. */
  status(robotId) {
    return this.rigs(robotId).map(r => ({ slot: r.slot, id: r.weaponId, name: r.name, ok: r.alive && (r.power ?? 1) > 0, detached: !!r.detached, health: this._health(robotId, r), holding: !!r.grip, lines: r.unit.words() }))
  }

  clear() {
    for (const list of this._rigs.values()) for (const r of list) { r.unit.phys?.dispose(); r.restore() }
    this._rigs.clear(); this._host = null; this.hitLog = []; this.away = false
    arenaAudio.whirr?.(0)
  }
}

export const contactWeapons = new ContactWeaponManager()

// ── Editor preview (Test Weapon) ────────────────────────────────────────────
// Runs one weapon's motion on the bench, with no arena, code or wiring. The
// design itself is never written: stop() puts every part back.
class WeaponTest {
  constructor() { this.rig = null; this._last = 0 }
  start(rootId) {
    this.stop()
    const rig = new WeaponRig(rootId, useSceneStore.getState().objects)
    if (!rig.valid) return null
    this.rig = rig; this._last = performance.now()
    return rig
  }
  do(actionId, phase = 'press') { return this.rig?.unit.do(actionId, phase) || false }
  status() { return this.rig ? this.rig.unit.words() : [] }
  step() {
    if (!this.rig) return false
    const now = performance.now(), dt = Math.min(0.05, (now - this._last) / 1000)
    this._last = now
    this.rig.unit.pre(dt)
    this.rig.poseFromBase()
    return true
  }
  stop() {
    const rig = this.rig
    if (!rig) return
    this.rig = null
    for (const p of rig.moving) { p.mesh.position.copy(p.base.pos); p.mesh.quaternion.copy(p.base.quat) }
    rig.restore()
  }
}
export const weaponTest = new WeaponTest()
