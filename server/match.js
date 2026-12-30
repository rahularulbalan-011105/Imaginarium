// ─────────────────────────────────────────────────────────────────────────────
// Authoritative battle — one instance per match.
//
// This is the simulation of record. Clients send inputs; everything else is
// decided here and broadcast. Nothing a client says about its own health,
// position, damage or result is believed.
//
// WHAT IS SHARED WITH PRACTICE, NOT REBUILT
//   CombatStats · DamageManager · weaponRegistry · buildMaterials · fairnessRules
//   robotDynamics   chassis, drive, tipping, recovery, ram damage
//   weaponPhysics   contact weapons as solid, jointed bodies
//   weaponUnit      what those weapons do when they touch something
//   partRules       when a part stops working, and when it comes off
//   judge           who wins on time
//   arenaPlan       how big an arena these two robots need
//   arenaLayout     the floor, walls and pits
//
// TIME is the match's own clock (`this.clock`, ms), advanced one tick at a time.
// A disconnect pause simply stops ticking, and no cooldown runs on meanwhile.
//
// HOW THE REGISTRIES ARE FED
// They read the editor's Zustand scene store, so each robot is hydrated into
// that store, measured, and the RESULT CAPTURED — synchronously, one robot at a
// time. The store is shared by every room in this process, so this must never
// happen inside a tick. `measure()` is the only place that touches it.
// ─────────────────────────────────────────────────────────────────────────────

import RAPIER from '@dimforge/rapier3d-compat'
import { Matrix4, Quaternion } from 'three'
import { PHASE, EVENT, LIMITS, RATES, NEUTRAL_INPUT } from '../src/net/protocol.js'
import { DamageManager } from '../src/combat/DamageManager.js'
import { computeRobotStats } from '../src/combat/CombatStats.js'
import { assessFairnessJSON } from '../src/combat/fairnessRules.js'
import { armorProfile, sideOfHit } from '../src/combat/armorSides.js'
import { getWeapon, weaponForType, isWeaponType } from '../src/combat/weaponRegistry.js'
import { stabilitySystem } from '../src/combat/StabilitySystem.js'
import { heatSystem } from '../src/combat/HeatSystem.js'
import { stepImpacts } from '../src/combat/impactDamage.js'
import { motorStutter, lagInput } from '../src/combat/partFaults.js'
import { registerParts } from '../src/parts/registry.js'
import catalogue from '../src/parts/catalog/index.js'
import { statusEffectSystem } from '../src/combat/StatusEffectSystem.js'
import { judgeScore, makeTelemetry } from '../src/combat/judge.js'
import { floorSlabs, catchSlab, solidFloor, isRingOut, cageBlocks } from '../src/combat/arenaLayout.js'
import { envelopeOf, planArena, planOverPit } from '../src/combat/arenaPlan.js'
import { ArenaHazards, hazardDamage } from '../src/combat/arenaHazards.js'
import { modeOf, verdict, isCage } from '../src/combat/battleModes.js'
import { koSecondsFor } from '../src/combat/battleBalance.js'
import { stanceRatio } from '../src/combat/massProperties.js'
import { GRAVITY, GROUPS, SUBSTEP, TIP_ANGLE, beginRecover, returnToArena, chassisDesc, drive, ramDamage, stepRecover, tiltOf, traction, upright, reshapeChassis } from '../src/combat/robotDynamics.js'
import { WeaponUnit } from '../src/combat/weaponUnit.js'
import { WeaponPhysics } from '../src/combat/weaponPhysics.js'
import { PartModel } from '../src/combat/partModel.js'
import { unpack } from '../src/net/robotPayload.js'
import { structureLinks, weaponGroupOf, remainingBox } from '../src/combat/structure.js'
import { useSceneStore } from '../src/stores/sceneStore.js'
import { useRigidStore } from '../src/stores/rigidStore.js'
import { useElectronicsStore } from '../src/stores/electronicsStore.js'
import { Guns } from './guns.js'

const STEP = 1 / RATES.physicsHz, TICK_MS = 1000 / RATES.physicsHz
const UPRIGHT = { k: 26, c: 7.5, min: 0.06 }
const ACCEL_GAIN = 0.62, TURN_GAIN = 0.9
const STALE_INPUT_MS = 600       // a held key with no packets behind it lets go
const LOST_INPUT_MS = 1200       // longer than a screen that froze for a moment: they are gone, and so is the spin

let _rapierReady = null
export async function initPhysics() {
  if (!_rapierReady) _rapierReady = RAPIER.init()
  await _rapierReady
}

// The same parts catalogue the editor has, so an Arduino or a battery weighs the
// same online as in Practice.
registerParts(catalogue)

/** Measure a sanitized robot with the editor's registries. SYNCHRONOUS — see the header. */
export function measure(robot) {
  const prevScene = useSceneStore.getState().objects
  const prevBonds = useRigidStore.getState().bonds
  const prevAttach = useElectronicsStore.getState().attachments
  try {
    // With their sent shapes opened up, so a grouped or carved part weighs here what
    // it weighs in the player's editor. It keeps its own type: the part count reads that.
    const parts = robot.parts.map(p => (p.geo ? { ...unpack(p), type: p.type } : p))
    useSceneStore.setState({ objects: parts })
    useRigidStore.setState({ bonds: Object.fromEntries(robot.bonds.map((b, i) => [`b${i}`, { id: `b${i}`, ...b }])) })
    useElectronicsStore.setState({ attachments: { ...robot.attachments } })
    const stats = computeRobotStats(robot.rootId)
    let armor = null
    try { armor = armorProfile(robot.rootId) } catch { /* an unplated robot is simply bare */ }
    return {
      stats,
      // The shape of a saved project file. Without the joints the check sees only
      // loose parts, judges the biggest one and passes a robot of any weight.
      fairness: assessFairnessJSON({ objects: parts, rigid: { bonds: robot.bonds }, electronics: { attachments: robot.attachments } }),
      armor,
      extent: extentOf(robot.parts),
      body: robot.body || null,
      weapons: robot.parts.filter(p => isWeaponType(p.type)).map(p => ({ type: p.type, partId: p.id })),
    }
  } finally {
    // Always put the process-wide store back, even if measuring threw.
    useSceneStore.setState({ objects: prevScene })
    useRigidStore.setState({ bonds: prevBonds })
    useElectronicsStore.setState({ attachments: prevAttach })
  }
}

// A stand-in body for a robot that arrived without a measured one.
function extentOf(parts) {
  const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity }
  for (const p of parts) for (const k of ['x', 'y', 'z']) { lo[k] = Math.min(lo[k], p.position[k] - Math.abs(p.scale[k])); hi[k] = Math.max(hi[k], p.position[k] + Math.abs(p.scale[k])) }
  const h = (k, min, max) => Math.max(min, Math.min(max, (hi[k] - lo[k]) / 2))
  return { x: h('x', 0.5, 12), y: h('y', 0.3, 6), z: h('z', 0.5, 12) }
}

/** A measured robot's whole outline, weapons and their swing included. */
export const outline = (m) => envelopeOf({ half: m.body?.half || m.extent, weapons: m.body?.weapons || [] })

/** A contact weapon's moving parts, by scene id. */
const movingIds = (u) => [...new Set(u.def.groups.flatMap(g => g.parts).map(k => u.partIds[k]).filter(Boolean))]

const r2 = (v) => Math.round(v * 100) / 100

export class Match {
  /**
   * @param players [{ id, robot }] already sanitized
   * @param emit (event, payload) => void   broadcast to the room
   */
  constructor(players, emit, { matchMs = LIMITS.matchMs, id = 'm', mode = null } = {}) {
    this.id = id
    this.mode = modeOf(mode)
    this.emit = (event, p) => emit(event, { match: id, ...p })
    this.phase = PHASE.loading
    this.clock = 0
    this.tick = 0
    this.seq = 0                 // reliable-event sequence
    this.matchMs = matchMs
    this.activeMs = 0            // how much of the round has been fought
    this.result = null
    this.stats = { ticks: 0, ms: 0, worst: 0 }
    this._timer = null
    this._snapAccum = 0
    this._ramAt = 0
    this.damage = new DamageManager()
    this.actors = new Map()
    this.inputs = new Map()
    this.heard = new Map()       // when each player was last heard from (match clock)
    this.measured = new Map()
    this.objects = new Map()
    this.telemetry = new Map()

    for (const p of players) {
      const m = measure(p.robot), s = m.stats
      this.measured.set(p.id, m)
      this.objects.set(p.id, p.robot)
      this.telemetry.set(p.id, makeTelemetry())
      this.actors.set(p.id, {
        id: p.id, name: p.robot.name, team: p.id,
        armor: s.armorMax, armorMax: s.armorMax, core: s.coreMax, coreMax: s.coreMax,
        heat: 0, heatMax: s.heatMax, stability: 0, stabilityMax: s.stabilityMax,
        staggered: false, overheated: false, powerDown: false, state: 'active', effects: [],
        attack: s.attack, defence: s.defence,
        weapons: m.weapons.map(makeWeapon),
      })
      this.inputs.set(p.id, { ...NEUTRAL_INPUT })
      this.heard.set(p.id, 0)
    }
    for (const a of this.actors.values()) assignSlots(a)
    this.plan = planArena([...this.measured.values()].map(outline), { pits: this.mode.pits, cage: isCage(this.mode.id) })
    if (!this.plan.ok) throw new Error(this.plan.reason)

    this.damage.configure({
      getActor: (id) => this.actors.get(id) || null,
      resolveDefense: (evt) => this.defence(evt),
      onApplied: (id, result, evt) => this.applied(id, result, evt),
    })
  }

  other(id) { return [...this.actors.keys()].find(k => k !== id) || null }
  tel(id) { return this.telemetry.get(id) }
  get live() { return this.phase === PHASE.active }

  /** Reliable, ordered one-off. Sequence numbers let a client drop repeats. */
  reliable(kind, data) { this.emit('event', { seq: ++this.seq, tick: this.tick, kind, ...data }) }

  async build() {
    await initPhysics()
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 })
    this.world.timestep = SUBSTEP
    // The same floor, pits and walls the editor's arena is built from.
    const block = (c, h, groups) => this.world.createCollider(RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z)
      .setTranslation(c.x, c.y, c.z).setFriction(0.8).setRestitution(0.2).setCollisionGroups(groups))
    const { half: H, pitInner, catchY, wallH, wallT } = this.plan
    for (const s of this.plan.pits ? [...floorSlabs(H, pitInner), catchSlab(H, catchY)] : [solidFloor(H)]) block(s.center, s.half, GROUPS.floor)
    for (const d of [-H, H]) {
      block({ x: 0, y: wallH / 2, z: d }, { x: H, y: wallH / 2, z: wallT / 2 }, GROUPS.wall)
      block({ x: d, y: wallH / 2, z: 0 }, { x: wallT / 2, y: wallH / 2, z: H }, GROUPS.wall)
    }
    for (const b of cageBlocks(this.plan)) block(b.center, b.half, GROUPS.wall)
    this.hazards = this.plan.cage ? new ArenaHazards(this.plan) : null
    this.robots = new Map()
    let i = 0
    for (const id of this.actors.keys()) this.robots.set(id, this._robot(id, i++))
    this.byHandle = new Map([...this.robots.values()].map(r => [r.body.handle, r.id]))
    this.events = new RAPIER.EventQueue(true)
    this.guns = new Guns(this)
  }

  _robot(id, i) {
    const m = this.measured.get(id), half = m.body?.half || m.extent
    const radius = Math.max(half.x, half.z), mass = Math.max(0.05, m.stats.mass)
    const { x } = this.plan.spawns[i]
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, half.y + 0.05, 0)
      .setRotation(yawQuat(Math.atan2(-x, 0)))          // facing the middle
      .setLinearDamping(0.6).setAngularDamping(1.6).setCanSleep(false))
    const I = { x: (mass / 3) * (half.y ** 2 + half.z ** 2), y: (mass / 3) * (half.x ** 2 + half.z ** 2), z: (mass / 3) * (half.x ** 2 + half.y ** 2) }
    const comY = (m.body?.comY || 0) * half.y
    this.world.createCollider(chassisDesc(RAPIER, half)
      .setMassProperties(mass, { x: 0, y: comY, z: 0 }, I, { x: 0, y: 0, z: 0, w: 1 })
      .setCollisionGroups(GROUPS.chassis)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), body)
    const robot = this.objects.get(id)
    const r = {
      id, body, half, mass, radius, size: { x: half.x * 2, y: half.y * 2, z: half.z * 2 }, lost: new Set(),
      inertiaY: I.y, tipInertia: Math.min(I.x, I.z), comFrac: 0.5 + comY / half.y / 2, stance: stanceRatio(half),
    }
    if (m.body?.parts?.length) {
      const byId = new Map(robot.parts.map(p => [p.id, p]))
      const links = structureLinks({ parts: m.body.parts, bonds: robot.bonds, attachments: robot.attachments, groupOf: weaponGroupOf(byId) })
      r.parts = new PartModel({ specs: m.body.parts, objects: byId, rootId: robot.rootId, structure: m.stats.structureMax, mass, links })
      r.solidIds = new Set(m.body.parts.filter(b => !weaponGroupOf(byId)(b.id)).map(b => b.id))
    }
    r.units = (m.body?.weapons || []).map((w) => {
      const u = new WeaponUnit(w.weaponId)
      const frames = Object.fromEntries(Object.entries(w.frames).map(([k, t]) => [k, new Matrix4().fromArray(t)]))
      u.phys = new WeaponPhysics({ R: RAPIER, world: this.world, body, weaponId: w.weaponId, def: u.def, frames, mass, index: i })
      u.partIds = w.ids || {}
      return u
    })
    return r
  }

  // ── Running ───────────────────────────────────────────────────────────────

  /** Both players are loaded: count down. */
  countdown(ms = LIMITS.countdownMs) {
    this.phase = PHASE.countdown
    this.countdownLeft = ms
    this.emit('countdown', { ms, at: Date.now() })
  }

  start() {
    if (this._timer) return
    this._last = performance.now()
    this._owed = 0
    this._timer = setInterval(() => {
      const t = performance.now()
      // A slow moment is caught up a little, never all at once.
      this._owed = Math.min(this._owed + t - this._last, TICK_MS * 4)
      this._last = t
      while (this._owed >= TICK_MS && this._timer) {
        this._owed -= TICK_MS
        const a = performance.now()
        this.step()
        const d = performance.now() - a
        this.stats.ticks++; this.stats.ms += d; this.stats.worst = Math.max(this.stats.worst, d)
      }
    }, TICK_MS)
  }

  stop() {
    if (this._timer) { clearInterval(this._timer); this._timer = null }
    try { this.world?.free(); this.events?.free() } catch { /* already gone */ }
    this.world = this.events = null
    this.damage.reset()
  }

  /** Someone's connection dropped: freeze the fight until they are back. */
  pause(ms) {
    if (this.phase !== PHASE.active && this.phase !== PHASE.countdown) return false
    this._resumeTo = this.phase
    this.phase = PHASE.paused
    for (const id of this.inputs.keys()) { this.clearInput(id); this.halt(id) }
    // Nothing more is sent until they are back, so the last word has to be "stopped".
    this.snapshot()
    this.emit('paused', { ms })
    return true
  }

  resume() {
    if (this.phase !== PHASE.paused) return false
    // A short count in, so nobody comes back mid-swing.
    this.countdown(this._resumeTo === PHASE.countdown ? LIMITS.countdownMs : 2000)
    return true
  }

  /** One tick. */
  step() {
    if (!this.world) return
    if (this.phase === PHASE.over) { this.stop(); return }
    if (this.phase !== PHASE.active && this.phase !== PHASE.countdown) return
    this.clock += TICK_MS
    const now = this.clock
    if (this.phase === PHASE.countdown) {
      this.countdownLeft -= TICK_MS
      this.physics(now, false)
      if (this.countdownLeft > 0) return
      this.phase = PHASE.active
      for (const id of this.heard.keys()) this.heard.set(id, now)
      this.snapshot()
      return
    }
    this.tick++
    this.activeMs += TICK_MS
    for (const [id, actor] of this.actors) {
      const r = this.robots.get(id)
      const quiet = now - this.heard.get(id)
      if (quiet > STALE_INPUT_MS) { this.clearInput(id); quiet > LOST_INPUT_MS ? this.halt(id) : this.letGo(id) }
      const input = this.inputs.get(id)
      if (actor.state === 'active' && !actor.powerDown) {
        if (input.recover) this.recover(r, now)
        if (r.recover) { stepRecover(r.body, r, now); for (const u of r.units) u.phys.snap() }
        else this.drive(id, actor, input, now)
        this.guns.fire(id, actor, input)
      }
      r.tilt = upright(r.body, r, STEP, now, UPRIGHT)
      stabilitySystem.tick(actor, this.measured.get(id).stats, STEP, now)
      heatSystem.tick(actor, STEP)
      statusEffectSystem.tick(actor, now, STEP, (t, amt) => this.damage.apply({ targetId: t, damageType: 'burn', amounts: { core: amt } }))
      if (!this.live) return
      this.score(id, r, actor)
    }
    this.physics(now, true)
    if (this.live && this.hazards) this.hazards.step(STEP, this.activeMs, [...this.robots.values()].filter(r => !r.recover && this.actors.get(r.id).state !== 'destroyed'), now, (h) => { if (this.live) this.damage.apply(hazardDamage(h)) })
    if (this.live) this.guns.step(STEP)
    if (this.live) this.pits()
    if (this.live) this.countOut()
    this.decide(this.activeMs >= this.matchMs)
    if (!this.live) return
    this._snapAccum += STEP
    if (this._snapAccum >= 1 / RATES.snapshotHz) { this._snapAccum = 0; this.snapshot() }
  }

  /** One tick of physics, in steps short enough that no arm skips through a robot. */
  physics(now, live) {
    const all = [...this.robots.values()]
    for (let n = Math.round(STEP / SUBSTEP); n > 0; n--) {
      for (const r of all) for (const u of r.units) u.pre(SUBSTEP, this.power(r, u))
      this.world.step(this.events)
      this.collisions(live, now)
      for (const r of all) r.gripped = false
      for (const r of all) {
        for (const u of r.units) {
          if (live && this.live) u.post(r, all.filter(t => t !== r && this.actors.get(t.id).state !== 'destroyed'), now, this.power(r, u), this._host)
          else u.read()
        }
      }
    }
  }

  get _host() {
    return this._h ||= {
      apply: (e) => this.damage.apply(e),
      locate: (id, p) => { const q = this.partAt(this.robots.get(id), p); return q ? { partId: q.id, point: p, normal: null } : null },
      shield: (id, partId) => this.robots.get(id).parts?.shield(partId),
      // A weapon wears its own moving parts as it hits (battleBalance.selfWear).
      wear: (robot, u, amount) => {
        const r = this.robots.get(robot.id), ids = movingIds(u).filter(i => !r.lost.has(i))
        if (!r?.parts || !ids.length) return
        for (const i of ids) r.parts.wear(i, amount / ids.length)
      },
    }
  }

  /** A weapon's durability 0..1: the integrity of its moving parts. */
  weaponHealth(r, u) {
    if (u.gone) return 0
    const ids = movingIds(u)
    if (!r.parts || !ids.length) return 1
    return ids.reduce((n, i) => n + r.parts.integrity(i), 0) / ids.length
  }

  /** How well a contact weapon still works. */
  power(r, u) {
    const a = this.actors.get(r.id)
    if (a.state !== 'active' || a.powerDown || u.gone) return 0
    const ids = movingIds(u)
    if (!r.parts || !ids.length) return 1
    return ids.reduce((n, i) => n + r.parts.health(i), 0) / ids.length
  }

  // ── What players ask for ──────────────────────────────────────────────────

  setInput(id, input) {
    const cur = this.inputs.get(id)
    // Out-of-order or duplicated packets are dropped, not applied.
    if (!cur || input.seq < cur.seq) return
    this.inputs.set(id, input)
    this.heard.set(id, this.clock)
    if (input.away) this.halt(id)
  }

  clearInput(id) { const c = this.inputs.get(id); if (c) this.inputs.set(id, { ...NEUTRAL_INPUT, seq: c.seq }) }

  /** Not heard from for a moment: their spinning weapons slow down, as if the key was let go. */
  letGo(id) { for (const u of this.robots?.get(id)?.units || []) if (u.channels.spin?.on) u.letGo() }

  /** Nobody is at this player's keys (gone, or in another window): their weapons stop spinning at once. */
  halt(id) { for (const u of this.robots?.get(id)?.units || []) if (u.channels.spin && (u.channels.spin.on || u.channels.spin.speed)) u.halt() }

  /** A weapon action. Only ever reaches the asker's own robot. */
  action(id, a) {
    const actor = this.actors.get(id), u = this.robots?.get(id)?.units[a.slot]
    // Letting go always counts, or a weapon would run on with nobody holding its key.
    if (u && a.phase === 'release') return u.do(a.action, a.phase, a.mode)
    if (!u || u.gone || !this.live || actor.state !== 'active' || actor.powerDown) return false
    if (u.channels.spin && this.inputs.get(id).away) return false
    return u.do(a.action, a.phase, a.mode)
  }

  recover(r, now) {
    return beginRecover(r.body, r, now, this.others(r), this.floor)
  }

  others(r) { return [...this.robots.values()].filter(o => o !== r).map(o => ({ ...o.body.translation(), radius: o.radius })) }
  get floor() { return { half: this.plan.half, pitInner: this.plan.pits ? this.plan.pitInner : null, inset: this.plan.cage?.depth } }

  drive(id, actor, input, now) {
    const r = this.robots.get(id), s = this.measured.get(id).stats
    const grip = traction(r.body, r, now)
    if (!grip) return
    const auth = stabilitySystem.authority(actor), ds = r.parts?.drive() || { units: 0 }
    const left = ds.left * motorStutter(ds.left, now, 0), right = ds.right * motorStutter(ds.right, now, 1)
    input = lagInput(r, input, now, r.parts?.critical().controller ?? 1)
    const mul = ds.units ? (left + right) / 2 : 1, authority = Math.min(1, 2 * mul) * grip
    drive(r.body, r, input, {
      maxSpeed: s.maxSpeed * auth.move * heatSystem.moveMult(actor) * statusEffectSystem.moveMult(actor) * mul,
      accel: (s.accelGain ?? ACCEL_GAIN) * authority, turn: s.turnRate * auth.turn * mul, turnGain: TURN_GAIN * authority,
      pull: ds.units ? (right - left) * s.turnRate * 0.45 : 0,
    })
  }

  /** Wall slams, hard landings and stalled motors (combat/impactDamage.js). */
  impacts(now) {
    for (const [id, a] of this.actors) {
      const r = this.robots.get(id)
      if (a.state === 'destroyed') continue
      const hit = stepImpacts(r.body, r, { input: this.inputs.get(id), maxSpeed: this.measured.get(id).stats.maxSpeed, arenaHalf: this.plan.half, dt: STEP, now, grip: traction(r.body, r, now) })
      if (hit.heat) a.heat = Math.min(a.heatMax, a.heat + hit.heat)
      if (hit.wall + hit.fall) this.damage.apply({ targetId: id, damageType: 'collision', amounts: { armor: hit.wall + hit.fall } })
      if (!this.live) return
    }
  }

  // ── Damage ────────────────────────────────────────────────────────────────

  /** A world point in a robot's own frame. */
  local(r, p) {
    const c = r.body.translation(), q = r.body.rotation(), x = p.x - c.x, y = p.y - c.y, z = p.z - c.z
    const tx = 2 * (-q.y * z + q.z * y), ty = 2 * (-q.z * x + q.x * z), tz = 2 * (-q.x * y + q.y * x)
    return { x: x + q.w * tx - q.y * tz + q.z * ty, y: y + q.w * ty - q.z * tx + q.x * tz, z: z + q.w * tz - q.x * ty + q.y * tx }
  }

  partAt(r, p) { return r?.parts && p ? r.parts.nearest(this.local(r, p)) : null }

  /** Plating: which side was hit, and what it stops. */
  defence(evt) {
    const r = this.robots.get(evt.targetId), armor = this.measured.get(evt.targetId)?.armor
    if (!r || !armor) return null
    const q = r.body.rotation(), side = sideOfHit(new Quaternion(q.x, q.y, q.z, q.w), evt.hitDir, evt.hitPoint, r.body.translation())
    return side ? { side, resist: armor.sides[side]?.resist ?? 1 } : null
  }

  applied(id, result, evt) {
    const dealt = (result.armorDealt || 0) + (result.coreDealt || 0)
    if (!dealt) return
    const r = this.robots.get(id), a = this.actors.get(id)
    this.tel(id).taken += dealt
    if (evt.sourceId && evt.sourceId !== id) { this.tel(evt.sourceId).dealt += dealt; this.tel(evt.sourceId).hits++ }
    this.reliable(EVENT.damage, {
      target: id, armor: round(result.armorDealt), core: round(result.coreDealt), crit: !!evt.crit,
      // NOT `kind`: that is the event's own kind ('damage'), and overwriting it hid
      // every online hit from the players' screens.
      dtype: evt.damageType || null, part: evt.partId || null, source: evt.sourceId || null, weapon: evt.weaponKey || null, at: pt(evt.hitPoint), dir: pt(evt.hitDir),
    })
    if (r.parts && evt.hitPoint && evt.damageType !== 'burn') {
      const part = evt.partId || this.partAt(r, evt.hitPoint)?.id
      const kind = evt.damageType === 'explosion' ? 'blast' : evt.damageType === 'kinetic' ? 'kinetic' : 'collision'
      for (const p of r.parts.hit(part, Math.max(evt.impact || 0, dealt), kind, this.local(r, evt.hitPoint))) this.partLost(r, p)
      const c = r.parts.critical()
      if (!a.powerDown && ((c.hasBattery && c.lostPower) || (c.hasController && c.lostController) || c.lostDrive)) a.powerDown = true
    }
    if (a.core <= 0 && this.live && a.state !== 'destroyed') {
      a.state = 'destroyed'
      this.reliable(EVENT.destroyed, { target: id })
    }
  }

  /** A part has come off for good. */
  partLost(r, p) {
    r.lost.add(p.id)
    this.reliable(EVENT.detach, { target: r.id, part: p.id })
    r.mass = Math.max(this.measured.get(r.id).stats.mass * 0.4, r.mass - p.mass)
    for (const u of r.units) {
      if (!Object.values(u.partIds).includes(p.id)) continue
      const alive = (roles) => roles.some(k => u.partIds[k] && !r.lost.has(u.partIds[k]))
      const movers = u.def.groups.flatMap(g => g.parts)
      const mountGone = u.def.fixed.length ? !alive(u.def.fixed) : !alive(movers)
      if (!alive(movers) || mountGone) { u.gone = true; u.quiet(); mountGone ? u.phys.dropAll() : u.phys.dropMoving() }
    }
    // Its solid shape becomes what is left of it.
    if (r.solidIds?.delete(p.id)) {
      const box = remainingBox(this.measured.get(r.id).body.parts, id => r.solidIds.has(id)), h0 = r.half
      if (box) {
        const h = { x: Math.max(0.3, Math.min(h0.x, box.h.x)), y: Math.max(0.3, Math.min(h0.y, box.h.y)), z: Math.max(0.3, Math.min(h0.z, box.h.z)) }
        if (r.shape || Math.max(h0.x - h.x, h0.y - h.y, h0.z - h.z) >= 0.25) r.shape = reshapeChassis(RAPIER, this.world, r.body, r.shape || r.body.collider(0), h, box.c)
      }
    }
  }

  weaponState(id, w, state, extra = {}) {
    this.reliable(EVENT.weapon, { owner: id, key: w.key, slot: w.slot, ammo: w.ammo, state, from: pt(extra.from), dir: pt(extra.dir), ends: extra.ends?.map(pt) })
  }

  collisions(live, now) {
    this.events.drainCollisionEvents((h1, h2, started) => {
      if (!started || !live || !this.live || now < this._ramAt) return
      const a = this.byHandle.get(this.world.getCollider(h1)?.parent()?.handle), b = this.byHandle.get(this.world.getCollider(h2)?.parent()?.handle)
      if (!a || !b || a === b) return      // robot↔wall is not a ram
      const A = this.robots.get(a), B = this.robots.get(b), va = A.body.linvel(), vb = B.body.linvel()
      const dmg = ramDamage(Math.hypot(va.x - vb.x, va.z - vb.z), A.mass, B.mass)
      if (dmg <= 0) return
      this._ramAt = now + 400
      const [hit, from] = Math.hypot(va.x, va.z) >= Math.hypot(vb.x, vb.z) ? [B, A] : [A, B]
      const p = hit.body.translation(), q = from.body.translation(), n = Math.hypot(p.x - q.x, p.z - q.z) || 1
      const d = { x: (p.x - q.x) / n, y: 0, z: (p.z - q.z) / n }
      const strike = (t, s, k, dir) => {
        const c = t.body.translation()
        this.damage.apply({
          targetId: t.id, sourceId: s.id, damageType: 'collision', hitDir: dir, hitPoint: { x: c.x - dir.x * t.radius, y: c.y, z: c.z - dir.z * t.radius },
          amounts: { armor: Math.round(dmg * k), stability: Math.round(dmg * (k === 1 ? 0.6 : 0.3)) },
        })
      }
      strike(hit, from, 1, d)
      if (this.live) strike(from, hit, 0.3, { x: -d.x, y: 0, z: -d.z })
    })
  }

  // ── Rules ─────────────────────────────────────────────────────────────────

  score(id, r, a) {
    const t = this.tel(id), p = r.body.translation(), v = r.body.linvel(), f = this.robots.get(this.other(id))?.body.translation()
    if (Math.hypot(p.x, p.z) < this.plan.centreR) t.centreTime += STEP
    if (Math.hypot(v.x, v.z) > 1.2) t.mobileTime += STEP
    if (!a.staggered && !a.overheated && !a.powerDown) t.stableTime += STEP
    if (planOverPit(this.plan, p.x, p.z)) t.pitRisk += STEP
    if (f) { const dx = f.x - p.x, dz = f.z - p.z; if ((v.x * dx + v.z * dz) / (Math.hypot(dx, dz) || 1) > 2) t.aggressionTime += STEP }
  }

  /** Out of the arena, or down a pit, is out of the match. */
  pits() {
    for (const [id, r] of this.robots) {
      const a = this.actors.get(id)
      // A wreck can still be pushed in; debris never counts (it is not the robot's body).
      if (a.ringedOut || !isRingOut(r.body.translation(), this.plan)) continue
      if (!this.mode.pitWin) { returnToArena(r.body, r, this.others(r), this.floor); for (const u of r.units) u.phys.snap(); continue }
      a.ringedOut = true
      a.state = 'destroyed'
      this.reliable(EVENT.destroyed, { target: id, reason: 'out' })
    }
  }

  /** Helpless too long (battleBalance.knockout), powerless or on its back: counted out. */
  countOut() {
    for (const [id, r] of this.robots) {
      const a = this.actors.get(id), v = r.body.linvel()
      const helpless = a.state !== 'destroyed' && (a.powerDown || (r.tilt > TIP_ANGLE && Math.hypot(v.x, v.z) < 1.2))
      r.koFor = helpless ? (r.koFor || 0) + STEP : 0
      if (r.koFor < koSecondsFor(a.powerDown)) continue
      a.state = 'destroyed'
      this.reliable(EVENT.destroyed, { target: id, reason: 'counted-out' })
    }
  }

  /** Over? The same question the browser asks (combat/battleModes.js). */
  decide(timeUp = false) {
    if (!this.live) return
    const v = verdict(this.mode, [...this.actors.values()].map(a => ({ id: a.id, out: !!a.ringedOut, ko: a.state === 'destroyed' && !a.ringedOut, unable: a.state === 'destroyed' || !!a.powerDown })), { timeUp })
    if (!v.over) return
    if (v.method === 'judges') this.finishOnTime()
    else this.finish(v.winner, v.method)
  }

  finishOnTime() {
    const [a, b] = [...this.actors.keys()], card = judgeScore(this.tel(a), this.tel(b), this.activeMs / 1000)
    this.card = { [a]: card.a, [b]: card.b }
    this.finish(card.winner === 'a' ? a : card.winner === 'b' ? b : null, 'decision')
  }

  finish(winnerId, method) {
    if (this.phase === PHASE.over) return
    if (method === 'left' || method === 'forfeit') for (const id of this.actors.keys()) this.halt(id)
    if (this.world && this.robots) this.snapshot()        // everyone's last look is the same one
    this.phase = PHASE.over
    const ids = [...this.actors.keys()]
    if (!this.card && ids.length === 2) { const c = judgeScore(this.tel(ids[0]), this.tel(ids[1]), Math.max(1, this.activeMs / 1000)); this.card = { [ids[0]]: c.a, [ids[1]]: c.b } }
    this.result = {
      winner: winnerId || null, method, elapsed: Math.round(this.activeMs), scores: this.card || null,
      robots: [...this.actors.values()].map(a => ({
        id: a.id, name: a.name, armor: round(a.armor), armorMax: a.armorMax, core: round(a.core), coreMax: a.coreMax, state: a.state,
        hits: this.tel(a.id).hits, dealt: Math.round(this.tel(a.id).dealt), taken: Math.round(this.tel(a.id).taken), partsLost: this.robots?.get(a.id)?.lost.size || 0,
      })),
    }
    // The world is freed on the next tick, never from inside this one: a knockout
    // is reported from the middle of a physics callback.
    this.emit('finished', this.result)
  }

  snapshot() {
    const robots = []
    for (const [id, r] of this.robots) {
      const a = this.actors.get(id), p = r.body.translation(), v = r.body.linvel(), q = r.body.rotation()
      robots.push({
        id, x: round(p.x), y: round(p.y), z: round(p.z), q: [r4(q.x), r4(q.y), r4(q.z), r4(q.w)],
        vx: round(v.x), vy: round(v.y), vz: round(v.z),
        armor: round(a.armor), core: round(a.core), max: [a.armorMax, a.coreMax], heat: round(a.heat), stability: round(a.stability),
        state: a.state, staggered: a.staggered, overheated: a.overheated, powerDown: a.powerDown,
        tipped: tiltOf(q) > TIP_ANGLE, recoverIn: Math.max(0, Math.round((r.flipReadyAt || 0) - this.clock)),
        ko: r.koFor > 0.5 ? Math.ceil(koSecondsFor(a.powerDown) - r.koFor) : null,
        ammo: a.weapons.map(w => [w.key, w.ammo, w.ammo <= 0 && w.reloading]),
        w: r.units.map(u => ({ g: !!u.grip, x: !!u.gone, h: r2(this.weaponHealth(r, u)), c: Object.fromEntries(Object.entries(u.channels).map(([k, c]) => [k, [c.state, r4(u.angle(k)), r4(u.angle(k, -1)), r4(c.speed || 0), r4(c.t || 0)]])) })),
        ...(r.lost.size ? { lost: [...r.lost] } : {}), ...(r.parts?.wrecked.length ? { wrecked: r.parts.wrecked } : {}),
        // Every part that has taken damage, by how much of it is left (0..1): the
        // whole damage picture, so a reconnect or a missed event still shows it.
        ...(r.parts ? (() => { const ph = {}; for (const q of r.parts.parts) { const k = r.parts.integrity(q.id); if (k < 0.995 && !r.lost.has(q.id)) ph[q.id] = r2(k) } return Object.keys(ph).length ? { ph } : {} })() : {}),
        th: r2(this.inputs.get(id).fwd || 0),
        seq: this.inputs.get(id).seq,
      })
    }
    this.emit('snapshot', { tick: this.tick, t: Date.now(), phase: this.phase, remaining: Math.max(0, this.matchMs - this.activeMs), fought: Math.round(this.activeMs), robots })
  }
}

function makeWeapon({ type, partId }) {
  const def = weaponForType(type)
  return { key: def?.key || 'melee', partId, slot: 'primary', ammo: def?.magSize ?? 999, reloading: false, nextAt: 0 }
}

// Longest-range weapon on the primary trigger, shortest on the secondary — the
// same rule the editor uses, so controls mean the same thing online.
export function assignSlots(actor) {
  const sorted = [...actor.weapons].sort((a, b) => (getWeapon(b.key)?.range || 0) - (getWeapon(a.key)?.range || 0))
  sorted.forEach((w, i) => { w.slot = sorted.length > 1 && i === sorted.length - 1 ? 'secondary' : 'primary' })
}

const round = (n) => Math.round((n || 0) * 100) / 100
const r4 = (n) => Math.round(n * 1e4) / 1e4
const pt = (p) => (p ? { x: round(p.x), y: round(p.y), z: round(p.z) } : null)
const yawQuat = (yaw) => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
