import * as THREE from 'three'
import { HitEffects } from './HitEffects.js'
import { FloorMarks } from './FloorMarks.js'
import { RobotDamageView } from './RobotDamageView.js'
import { DamageNumbers } from './DamageNumbers.js'
import { DamageFlash } from './DamageFlash.js'
import { B } from '../../components/battle/battleTheme.js'
import { arenaAudio } from './ArenaAudio.js'
import { physicsManager } from '../physics/PhysicsManager.js'
import { getWeapon } from '../../combat/weaponRegistry.js'
import { classifyImpact, weaponFamily, titleFor } from '../../combat/cinematics.js'
import { MotionTrails } from './MotionTrails.js'
import { hasWeaponFx, weaponHit } from './weaponFx.js'

// ─────────────────────────────────────────────────────────────────────────────
// CombatEffectsManager — the single orchestration seam for arena combat feedback.
//
// CombatManager/WeaponManager emit high-level combat events here. Every damage
// event that DamageManager actually applied becomes ONE impact description:
//
//   { attackerId, targetId, weapon, kind, dealt, level, point, normal, dir, part }
//
// and that drives everything the player perceives — localized sparks / debris /
// scorch on the part that was hit, the part + chassis reaction, a bounded yaw
// twist from off-centre hits, audio, camera shake, part damage states and
// break-offs (RobotDamageView). Nothing here changes health or decides outcomes:
// the damage pipeline stays authoritative and this only presents it.
// ─────────────────────────────────────────────────────────────────────────────

// Impact signature per weapon — keyed by the weapon registry's existing `class`.
const CLASS_KIND = { sustained: 'kinetic', burst: 'pellet', area: 'blast', brawl: 'blunt', denial: 'heat' }

const UP = new THREE.Vector3(0, 1, 0)
const SHAKE_PER_FRAME = 0.32          // trauma budget so stacked hits never saturate the camera
const _v = new THREE.Vector3()
// Stands in for the particle pools when there is nothing worth showing.
const NO_FX = { sparks() {}, shower() {}, flash() {}, smoke() {}, debris() {} }
const _bias = new THREE.Vector3()

// ── What the thing you hit is made of ───────────────────────────────────────
// A round on a steel plate and a round on a plastic shell are the same number
// of damage and should not be the same event. Steel rings, throws a shower of
// hot sparks and barely marks; plastic cracks, throws big slow shards of its
// own colour and almost no sparks; aluminium is between the two.
//
// These multiply the signature the weapon already decided — they never replace
// it, so a shotgun on steel still reads as a shotgun. `null` material (bare
// structure, electronics, a wheel) keeps the unscaled behaviour, which is what
// every robot did before this existed.
const MATERIAL_FX = {
  steel:     { sparks: 1.7, sparkSpeed: 1.25, debris: 0.5, debrisSpeed: 0.8, debrisSize: 0.8, flash: 1.3, color: 0xfff0b0, chunk: 0x8fa9b8, sound: 'impact_steel',     shake: 1.15 },
  aluminium: { sparks: 1.15, sparkSpeed: 1.05, debris: 1,  debrisSpeed: 1,   debrisSize: 1,   flash: 1.1, color: 0xffe5a0, chunk: 0xaab6c2, sound: 'impact_aluminium', shake: 1 },
  plastic:   { sparks: 0.35, sparkSpeed: 0.8,  debris: 1.9, debrisSpeed: 1.3, debrisSize: 1.2, flash: 0.7, color: 0xffd9c0, chunk: 0xc7d2fe, sound: 'impact_plastic',   shake: 0.8 },
}
const NO_MATERIAL = { sparks: 1, sparkSpeed: 1, debris: 1, debrisSpeed: 1, debrisSize: 1, flash: 1, color: null, chunk: null, sound: null, shake: 1 }

// Shake from an impact, as a continuous function of how hard it landed rather
// than three steps. `frac` = impact / the robot's structure, so a glancing
// round barely moves the camera and a full-force ram throws it.
const impactTrauma = (frac) => Math.min(0.34, 0.03 + 0.62 * Math.pow(Math.max(0, frac), 0.6))

// Extra camera jolt by severity, on top of the force-scaled shake above. Light
// and normal hits add nothing: they already shake as hard as they hit.
const SEVERITY_SHAKE = { light: 0, normal: 0, heavy: 0.06, critical: 0.16, destructive: 0.2, final: 0.3 }

// Each contact weapon family's own accent on an impact, drawn on top of the
// shared collision look (which already scales with how hard it hit).
//   spinner-v  a vertical shower thrown up and forward off the rim
//   spinner-h  a flat sweep of long streaks to the side
//   striker    a heavy dent: big flash, dust thrown off the floor, a shockwave
//   saw        a narrow stream of small hot sparks — scraping, not a bang
//   flipper / lifter  sparks driven upward and dust off the floor
//   jaw / grabber     a crunch: chunks and a short tight burst
const FAMILY_SOUND = { 'spinner-v': 'impact_spinner', 'spinner-h': 'impact_spinner', striker: 'impact_heavy', saw: 'impact_saw', flipper: 'impact_lift', lifter: 'impact_lift', jaw: 'clank', grabber: 'clank' }

const weaponIdOf = (key) => (typeof key === 'string' && key.startsWith('contact:') && hasWeaponFx(key.slice(8)) ? key.slice(8) : null)

const _floorPoint = new THREE.Vector3()
const _floorUp = new THREE.Vector3(0, 1, 0)

export class CombatEffectsManager {
  constructor() {
    this._hits = new HitEffects()
    this._floor = new FloorMarks()
    this._damage = new RobotDamageView(this._hits)
    this._numbers = new DamageNumbers()
    this._flash = new DamageFlash()
    this._camera = null
    this._canvas = null
    this._shake = null          // the ArenaCameraManager's CameraShake
    this._getRobot = null
    this._getActor = null
    this._playerId = null
    this._lastDir = new Map()   // targetId → last hit direction (for the death fall)
    this._clock = 0
    this._hitAt = new Map()     // target → when it was last really hit
    this._shownAt = new Map()   // target → when a hit was last shown
    this._shakeLeft = SHAKE_PER_FRAME
    this._cue = null
    this._trails = new MotionTrails()
    this._onImpact = null       // CinematicDirector: every graded impact, for replays
    this.lastImpact = null      // dev/test: the most recent impact description
  }

  /** How much glitter (graphics profile + "Fewer effects"). Never changes a result. */
  // The white sweep behind a moving weapon is off: a real swing leaves none.
  setDetail(detail) { this._hits.setDetail(detail); this._trails.enabled = false }

  /** The moving weapon parts that get a motion trail. */
  configureTrails(scene, parts) { this._trails.configure(scene, parts) }

  /** Where graded impacts are reported (the replay director). */
  onImpact(fn) { this._onImpact = fn }

  /**
   * One family's accent at an impact. Cosmetic: called live from onHit and
   * again by a replay, so the two always look the same.
   */
  _familyFx(fam, P, N, dir, rank, scale = 1) {
    const fx = this._hits
    const s = (0.7 + rank * 0.3) * scale
    const side = _bias.crossVectors(dir, UP)
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
    side.normalize()
    switch (fam) {
      case 'spinner-v':
        fx.sparks(P, N, { count: Math.round(12 * s), speed: 24, spread: 0.45, bias: _v.set(0, 1.4, 0).addScaledVector(dir, -0.6), color: 0xfff0c0, life: 0.38, size: 0.05 })
        fx.debris(P, _v.set(0, 1, 0).addScaledVector(dir, 0.4), { count: Math.round(2 * s), speed: 9, size: 0.1, life: 1 })
        break
      case 'spinner-h':
        fx.sparks(P, N, { count: Math.round(12 * s), speed: 26, spread: 0.3, bias: side, color: 0xfff0c0, life: 0.34, size: 0.05, grav: 0.4 })
        break
      case 'striker':
        fx.flash(P, { size: 0.6 * s, color: 0xfff4dc, life: 0.09 })
        fx.smoke(_v.set(P.x, 0.2, P.z), { size: 0.5 * s, rise: 0.5, life: 0.7, color: 0x8b8378, opacity: 0.3, grow: 2.6 })
        fx.debris(P, N, { count: Math.round(3 * s), speed: 7, size: 0.13, life: 1.1 })
        break
      case 'saw':
        fx.sparks(P, N, { count: Math.round(16 * s), speed: 20, spread: 0.18, bias: _v.copy(side).add(UP).multiplyScalar(0.8), color: 0xfff6d0, life: 0.26, size: 0.03, grav: 0.6 })
        fx.smoke(P, { size: 0.2, rise: 1.2, life: 0.45, color: 0x9a9da3, opacity: 0.2 })
        break
      case 'flipper': case 'lifter':
        fx.sparks(P, UP, { count: Math.round(9 * s), speed: 14, spread: 0.6, color: 0xffd38a, life: 0.3 })
        break
      case 'jaw': case 'grabber':
        fx.sparks(P, N, { count: Math.round(6 * s), speed: 9, spread: 0.5, color: 0xffcf8a, life: 0.2 })
        fx.debris(P, N, { count: Math.round(3 * s), speed: 4, size: 0.1, life: 0.9, up: 3 })
        break
    }
  }

  /** The big-impact layer every family shares once a hit is heavy or worse. */
  _severityFx(P, N, rank, size = 2, scale = 1) {
    if (rank < 2) return
    const fx = this._hits
    fx.light(P, { intensity: 25 + rank * 18, distance: 5 + size * 2, life: 0.1 + rank * 0.03 })
    if (rank >= 3) {
      fx.flash(P, { size: (0.9 + rank * 0.2) * scale, color: 0xfff2d8, life: 0.12 })
      fx.sparks(P, N, { count: 10 + rank * 4, speed: 18, spread: 1.1, color: 0xffe0a0, life: 0.45, size: 0.05 })
      fx.debris(P, N, { count: 2 + rank, speed: 9, size: 0.14, life: 1.3 })
    }
  }

  configure({ scene, camera, canvas, shake, getRobot, getActor = null, playerId = null, robots = [], arenaHalf = Infinity, onDetach = null, onWrecked = null, cue = null, remote = false }) {
    this._damage.remote = remote
    this._onWrecked = onWrecked
    // Broadcast director cue (weight 0..1). Null outside broadcast mode, so in
    // a normal match this costs one null check per event.
    this._cue = cue
    this._hits.configure(scene)
    this._floor.configure(scene)
    this._numbers.mount()
    this._flash.mount()
    this._camera = camera
    this._canvas = canvas
    this._shake = shake
    this._getRobot = getRobot
    this._getActor = getActor
    this._playerId = playerId
    if (getActor) {
      this._hits.setScale(Math.max(2, ...robots.map((r) => r.radius || 2)))
      this._damage.bind(robots, {
      arenaHalf,
        getActor,
        onDetach: (robotId, mesh, part, piece) => onDetach?.(robotId, mesh, part, piece),
        onEvent: (name, data) => this._onViewEvent(name, data),
      })
    }
    arenaAudio.resume()
    return this
  }

  // The hit robot's own colour: its health bar's (orange = you, teal = them).
  _colorOf(targetId) { return targetId === this._playerId ? B.orange : B.teal }

  // Where a damage number sits: just above the robot that took the hit, so it
  // is never unclear whose number it is. Falls back to the hit point.
  _over(targetId, P) {
    const robot = this._getRobot?.(targetId)
    const body = robot && physicsManager.getBody(robot.bodyId)
    if (!body) return P
    const t = body.translation()
    return new THREE.Vector3(t.x, t.y + (robot.half?.y ?? robot.radius ?? 2) + 1.5, t.z)
  }

  // When YOU are hit: a red glow from the screen edges (stronger for a harder
  // or critical hit) and a marker on the edge toward whoever hit you. The big
  // "Critical hit" word is the HUD's ImpactBanner (CombatHUD.jsx).
  _screenFx(targetId, evt, sev, isPlayerTarget) {
    if (!isPlayerTarget) return
    const crit = !!evt?.crit || sev.rank === 3
    const src = evt?.sourceId != null ? physicsManager.getBody(this._getRobot?.(evt.sourceId)?.bodyId) : null
    this._flash.hurt(Math.max(crit ? 3 : 0, sev.rank), src ? src.translation() : (evt?.hitPoint ?? null), this._camera)
  }

  _addShake(amount) {
    if (!this._shake || amount <= 0) return
    const a = Math.min(amount, this._shakeLeft)
    if (a <= 0) return
    this._shakeLeft -= a
    this._shake.add(a)
  }

  _fwd(robotId, out) {
    const body = physicsManager.getBody(this._getRobot?.(robotId)?.bodyId)
    if (!body) return null
    const r = body.rotation()
    return out.set(2 * (r.x * r.z + r.w * r.y), 0, 1 - 2 * (r.x * r.x + r.y * r.y)).normalize()
  }

  // A shot was fired. `mesh` = the weapon part that fired (null for built-in melee).
  onFire(robotId, def, isPlayer, mesh = null) {
    const cls = def?.class
    if (cls === 'denial') {
      // A flamethrower is one continuous sound, not 14 sounds a second. hold()
      // opens the loop on the first tick and closes it shortly after the last,
      // so this hook can stay exactly as rapid as the weapon's fire rate.
      arenaAudio.hold('fire_flame')
    } else {
      arenaAudio.play(
        cls === 'brawl' ? 'melee_swing' : cls === 'burst' ? 'fire_shotgun' : cls === 'area' ? 'fire_rocket' : 'fire_primary',
        // The autocannon's 8 Hz cadence IS its character, so the throttle has
        // to sit under its 125 ms interval rather than thinning the shots out.
        { minGap: cls === 'burst' || cls === 'area' ? 0.08 : 0.045 })
    }
    const fwd = this._fwd(robotId, _v)
    if (fwd) {
      if (cls === 'brawl') this._damage.lunge(robotId, fwd, 0.8)
      else if (mesh && def?.recoil) this._damage.recoil(robotId, mesh, _bias.copy(fwd).negate(), Math.min(1, 0.12 + def.recoil / 9))
      if (mesh && (cls === 'burst' || cls === 'area')) {
        // Muzzle smoke (shotgun) / back-blast (rocket).
        mesh.getWorldPosition(_bias).addScaledVector(fwd, cls === 'area' ? -1.2 : 1.4)
        this._hits.smoke(_bias, { size: 0.3, rise: 0.8, life: 0.5, color: 0x8a8d93, opacity: 0.25, grow: 2 })
      }
    }
    if (isPlayer) this._addShake(def?.recoil > 6 ? 0.16 : cls === 'denial' ? 0.015 : 0.07)
  }

  // A damage event landed on `targetId`. `result` from DamageManager, `evt` raw.
  onHit(targetId, worldPos, result, evt, { armorBreak = false, isPlayerTarget = false } = {}) {
    const dealt = (result?.coreDealt || 0) + (result?.armorDealt || 0)
    // Effects are for real hits. Two robots merely touching, or a weapon
    // resting on the hull, shows nothing; a stream of tiny contact ticks shows
    // a few of them, not every one.
    const big = armorBreak || !!result?.destroyed || dealt >= 8
    const real = big || (dealt >= 1 && this._clock - (this._shownAt.get(targetId) ?? -Infinity) >= 0.3)
    if (real) this._shownAt.set(targetId, this._clock)
    if (dealt >= 1) this._hitAt.set(targetId, this._clock)
    const fx = real ? this._hits : NO_FX
    const def = evt?.weaponKey ? getWeapon(evt.weaponKey) : null
    const type = evt?.damageType
    const kind = type === 'collision' ? 'collision'
      : def ? (CLASS_KIND[def.class] || 'kinetic')
      : type === 'burn' ? 'burnTick'
      : type === 'explosion' ? 'blast' : 'kinetic'
    const robot = this._getRobot?.(targetId)
    const actor = this._getActor?.(targetId)
    // The impact itself (before any component soaked it — WeaponManager) is what
    // the struck component takes; the robot's HP took `dealt`.
    const impact = Number.isFinite(evt?.impact) ? Math.max(evt.impact, dealt) : dealt
    // Impact size judged against the robot's structure (unscaled HP), so a hit
    // reads the same however match pacing sets the HP layers.
    const maxHp = robot?.stats?.structureMax ?? ((actor?.armorMax ?? 100) + (actor?.coreMax ?? 100))
    const frac = impact / maxHp
    const level = frac < 0.02 ? 1 : frac < 0.07 ? 2 : 3
    const s = level === 1 ? 0.65 : level === 2 ? 1 : 1.45

    // Damage-over-time ticks have no impact: they just keep the damage smouldering.
    if (kind === 'burnTick') {
      if (dealt > 0) this._numbers.add(targetId, this._over(targetId, worldPos), dealt, { crit: false, kind: 'burn', color: this._colorOf(targetId) })
      return
    }

    // ── Where and from which direction ──
    const dir = new THREE.Vector3()
    let point = null
    const center = _v.copy(worldPos)
    if (evt?.hitDir) dir.set(evt.hitDir.x, evt.hitDir.y, evt.hitDir.z)
    if (evt?.hitPoint && (type === 'explosion' || !evt.hitDir)) {
      // Blast / undirected: push away from the source point, hit the facing side.
      dir.set(center.x - evt.hitPoint.x, (center.y - evt.hitPoint.y) * 0.5, center.z - evt.hitPoint.z)
      if (dir.lengthSq() < 1e-4) dir.set(0, -1, 0)
      dir.normalize()
      point = center.clone().addScaledVector(dir, -((robot?.radius || 2) + 0.5))
    } else if (evt?.hitPoint) {
      point = new THREE.Vector3(evt.hitPoint.x, evt.hitPoint.y, evt.hitPoint.z)
    }
    if (dir.lengthSq() < 1e-6) {
      const src = evt?.sourceId != null ? physicsManager.getBody(this._getRobot?.(evt.sourceId)?.bodyId) : null
      if (src) { const t = src.translation(); dir.set(center.x - t.x, 0, center.z - t.z) }
      if (dir.lengthSq() < 1e-6) dir.set(0, -1, 0)
      dir.normalize()
    }
    if (!point) point = center.clone().addScaledVector(dir, -((robot?.radius || 2) + 0.5))

    // A shot already resolved to its component BEFORE damage (WeaponManager →
    // resolveShot): use exactly that part / point / normal — never re-guess.
    const pre = evt?.partId ? this._damage.partForId(targetId, evt.partId) : null
    let loc = pre && evt.hitPoint && evt.hitNormal
      ? { part: pre, point: new THREE.Vector3(evt.hitPoint.x, evt.hitPoint.y, evt.hitPoint.z), normal: new THREE.Vector3(evt.hitNormal.x, evt.hitNormal.y, evt.hitNormal.z), surface: true }
      : this._damage.locate(targetId, point, dir)
    // Contact-type hits (a blast wave, a melee blow, a ram) strike the robot's
    // near side as a whole: if the registered line passed over the hull, find
    // where that side actually is. Bullets/pellets/flame get no such help — if
    // their ray met no visible surface, they leave no mark.
    if (loc && !loc.surface && (kind === 'blast' || kind === 'blunt' || kind === 'collision') && robot) {
      const body = physicsManager.getBody(robot.bodyId)
      if (body) {
        const c = body.translation()
        const flat = new THREE.Vector3(dir.x, 0, dir.z)
        if (flat.lengthSq() > 1e-6) {
          flat.normalize()
          const near = this._damage.locate(targetId, new THREE.Vector3(c.x, c.y, c.z).addScaledVector(flat, -((robot.radius || 2) + 0.5)), flat)
          if (near?.surface) loc = near
        }
      }
    }
    const P = loc?.point ?? point
    const N = loc?.normal ?? dir.clone().negate()
    this._lastDir.set(targetId, dir)
    // What the struck component is made of — scales the signature below.
    const M = MATERIAL_FX[loc?.part?.material] || NO_MATERIAL

    if (dealt > 0) {
      const nk = result?.armorDealt > 0 && result?.coreDealt === 0 ? 'armor' : 'core'
      this._numbers.add(targetId, this._over(targetId, P), dealt, { crit: !!evt?.crit, kind: type === 'burn' ? 'burn' : nk, color: this._colorOf(targetId) })
    }

    // ── Signature of the weapon that hit ──
    const crit = !!evt?.crit
    const hot = crit ? 0xfff2a0 : 0xffc879
    _bias.copy(dir).reflect(N)                                   // ricochet direction
    const info = { dealt: impact, kind, dir, point: P, normal: N, kick: 0, rock: 0 }
    // A grazing round glanced off: a bright streak along the surface, a scratch
    // instead of a hole (its reduced damage was already applied upstream).
    if (evt?.ricochet && (kind === 'kinetic' || kind === 'pellet')) {
      fx.sparks(P, _bias, { count: 7, speed: 18, spread: 0.25, color: 0xfff2c0, life: 0.22, bias: _bias })
      arenaAudio.play('impact_light', { minGap: 0.08, level: 1 })
    }
    let sound = null, gap = 0.04
    switch (kind) {
      case 'kinetic':
        fx.flash(P, { size: 0.24 * s * M.flash, life: 0.05 })
        fx.sparks(P, N, { count: Math.max(1, Math.round((crit ? 10 : 6) * s * M.sparks)), speed: 15 * M.sparkSpeed, spread: 0.55, color: M.color || hot, life: 0.2, bias: _bias })
        if (level >= 2 && Math.random() < 0.6 * M.debris) fx.debris(P, N, { count: 1, speed: 5 * M.debrisSpeed, size: 0.07 * M.debrisSize, color: M.chunk ?? undefined, life: 0.8, up: 2 })
        info.mark = { type: evt?.ricochet ? 'wear' : 'bullet', size: (evt?.ricochet ? 0.22 : 0.34) * s }; info.force = 0.3
        info.kick = 0.3 * s; info.rock = 0.12 * s
        sound = 'impact_light'; gap = 0.05
        break
      case 'pellet':
        fx.flash(P, { size: 0.16 * M.flash, life: 0.04 })
        fx.sparks(P, N, { count: Math.max(1, Math.round((crit ? 5 : 3) * M.sparks)), speed: 12 * M.sparkSpeed, spread: 0.8, color: M.color || hot, life: 0.17, bias: _bias })
        if (Math.random() < 0.3 * M.debris) fx.debris(P, N, { count: 1, speed: 4.5 * M.debrisSpeed, size: 0.06 * M.debrisSize, color: M.chunk ?? undefined, life: 0.7, up: 2 })
        info.mark = { type: 'bullet', size: 0.2 }; info.force = 0.35
        info.kick = 0.2; info.rock = 0.11
        sound = 'impact_pellet'; gap = 0.09
        break
      case 'blast':
        fx.sparks(P, N, { count: Math.max(2, Math.round(14 * M.sparks)), speed: 14 * M.sparkSpeed, spread: 1, color: 0xffb648, life: 0.35 })
        fx.debris(P, N, { count: Math.max(1, Math.round(4 * M.debris)), speed: 8 * M.debrisSpeed, size: 0.15 * M.debrisSize, color: M.chunk ?? undefined, life: 1.2 })
        fx.smoke(P, { size: 0.6, rise: 2, life: 1, color: 0x6e7279, opacity: 0.45 })
        info.mark = { type: 'scorch', size: 1.5 }; info.force = 1
        info.glow = { color: 0xff6a1a, amount: 0.45 }
        info.kick = 1.2; info.rock = 1.2
        break
      case 'blunt':
        fx.flash(P, { size: 0.42 * M.flash, color: 0xfff4dc, life: 0.07 })
        fx.sparks(P, N, { count: Math.max(2, Math.round(10 * M.sparks)), speed: 9 * M.sparkSpeed, spread: 1.1, color: M.color || 0xfff1cf, life: 0.22 })
        fx.debris(P, N, { count: Math.max(1, Math.round(3 * M.debris)), speed: 6 * M.debrisSpeed, size: 0.14 * M.debrisSize, color: M.chunk ?? undefined, life: 1.1 })
        fx.smoke(P, { size: 0.35, rise: 0.8, life: 0.5, color: 0x777b82, opacity: 0.2 })
        info.mark = { type: 'dent', size: 0.9 }; info.force = 1
        info.kick = 1.1; info.rock = 1.3
        sound = 'impact_heavy'; gap = 0.08
        break
      case 'heat':
        fx.sparks(P, N, { count: 2, speed: 3.5, spread: 0.9, color: 0xff7a22, life: 0.45, size: 0.06, grav: -0.1, drag: 1.2 })
        if (Math.random() < 0.2) fx.smoke(P, { size: 0.3, rise: 1.8, life: 0.7, color: 0x6e7279, opacity: 0.3 })
        info.mark = { type: 'soot', size: 0.8 }; info.soot = true; info.force = 0.15
        info.glow = { color: 0xff5a14, amount: 0.09 }
        sound = 'sizzle'; gap = 0.2
        break
      case 'collision': {
        const n = Math.min(22, Math.round((big ? 6 + dealt * 0.7 : 2 + dealt) * M.sparks))
        fx.flash(P, { size: (0.3 + 0.03 * n) * M.flash, life: 0.06 })
        // A contact weapon throws its own stream (weaponFx); a second one here would cross it.
        if (!weaponIdOf(evt?.weaponKey)) fx.sparks(P, N, { count: Math.max(2, n), speed: 11 * M.sparkSpeed, spread: 1.2, color: M.color || 0xffc46a, life: 0.28 })
        fx.smoke(P, { size: 0.4, rise: 0.7, life: 0.55, color: 0x777b82, opacity: 0.2 })
        if (level >= 2) fx.debris(P, N, { count: Math.max(1, Math.round(level * M.debris)), speed: 5 * M.debrisSpeed, size: 0.11 * M.debrisSize, color: M.chunk ?? undefined, life: 1 })
        info.mark = { type: 'dent', size: 0.7 }; info.force = 0.7
        info.kick = 0.5 * s; info.rock = 0.7 * s
        sound = level >= 3 ? 'impact_heavy' : 'armor_impact'; gap = 0.06
        break
      }
    }

    // Armor layer just gave out: plates shatter off around the hit.
    if (armorBreak) {
      fx.flash(P, { size: 0.9, color: 0xcfe8ff, life: 0.09 })
      fx.sparks(P, N, { count: 12, speed: 12, spread: 1.1, color: 0xbfe0ff, life: 0.3 })
      fx.debris(P, N, { count: 8, speed: 8, size: 0.17, color: 0x8fa9b8, life: 1.3 })
      fx.shower(P, N, { count: 26 })
      arenaAudio.play('armor_break')
    }

    // ── Part damage state + reaction ──
    // A mark is only ever left where the hit really met the robot's surface.
    info.surface = !!loc?.surface
    if (!info.surface) info.mark = null
    const res = loc ? this._damage.hit(targetId, loc.part, info) : null
    // A blast loads the robot's OTHER parts too, by distance — once per part.
    if (kind === 'blast' && evt?.hitPoint && res) {
      const radius = def?.splashRadius || 8
      res.mounts.push(...this._damage.blast(targetId, new THREE.Vector3(evt.hitPoint.x, evt.hitPoint.y, evt.hitPoint.z), radius, impact, info, loc.part))
    }
    for (const m of res?.mounts ?? []) {
      // A mount giving way is heard before it is seen to fail.
      if (!m.failed) arenaAudio.play(m.state >= 3 ? 'clank' : 'zap', { minGap: 0.1 })
    }
    if (res?.changed && !res.detached && res.state === 2) {
      fx.sparks(P, N, { count: 9, speed: 8, spread: 1.2, color: 0xa8d8ff, life: 0.22, size: 0.055 })
      arenaAudio.play('zap', { minGap: 0.15 })
    }

    // ── How big that was, and its own look ──
    const fam = weaponFamily(evt?.weaponKey, type)
    const partBroke = !!res?.detached || (res?.mounts ?? []).some(m => m.failed)
    const sev = classifyImpact({ frac, partBroke, armorBreak, destroyed: !!result?.destroyed })
    // A contact weapon draws its own look (weaponFx.js), so the shared shower
    // would only bury the difference between one weapon and another.
    const own = weaponIdOf(evt?.weaponKey)
    if (!real) { /* nothing to show */ }
    else if (own) weaponHit(own, fx, P, N, dir, sev.rank)
    else if (fam && fam !== 'gun' && fam !== 'ram') this._familyFx(fam, P, N, dir, sev.rank)
    // For those, the big-hit layer stops at the shockwave and light.
    if (real) this._severityFx(P, N, own ? Math.min(2, sev.rank) : sev.rank, robot?.radius || 2)
    // Metal on metal throws long streaks; harder hits throw more. Flame does not.
    if (!own && kind !== 'heat' && dealt > 0) fx.shower(P, N, { count: big ? Math.min(64, 10 + sev.rank * 10 + (kind === 'blunt' || kind === 'collision' ? 8 : 0)) : 4 + Math.round(dealt), bias: _bias })
    if (fam && FAMILY_SOUND[fam]) arenaAudio.play(FAMILY_SOUND[fam], { minGap: 0.09, level, frac })
    if (sev.rank >= 3) arenaAudio.play('impact_slam', { minGap: 0.4, frac })

    // ── Physical twist: an off-centre hit turns the robot (bounded) ──
    const knock = def?.knockback || 0
    if (knock > 0 && robot && actor?.state !== 'destroyed') {
      const body = physicsManager.getBody(robot.bodyId)
      if (body) {
        const c = body.translation()
        const rx = P.x - c.x, rz = P.z - c.z
        const R2 = 0.5 * (robot.radius || 2) ** 2
        const dw = THREE.MathUtils.clamp(0.18 * knock * (rz * dir.x - rx * dir.z) / R2, -0.9, 0.9)
        if (Math.abs(dw) > 0.02) physicsManager.applyTorqueImpulse(robot.bodyId, { x: 0, y: dw * (body.mass() || 1) * R2, z: 0 })
      }
    }

    // A plate has its own voice. Only the kinetic-family impacts swap — a
    // flamethrower's sizzle and a rocket's blast are the weapon's sound, not
    // the plate's, and overriding them would be wrong.
    if (sound && M.sound && (kind === 'kinetic' || kind === 'pellet' || kind === 'blunt' || kind === 'collision')) {
      sound = M.sound
    }
    if (sound && real) arenaAudio.play(sound, { minGap: gap, level, frac })
    // Shake scales with the real impact force, and with the material (steel
    // transmits a hit, plastic absorbs it). armorBreak is its own jolt.
    const trauma = impactTrauma(frac) * M.shake + SEVERITY_SHAKE[sev.level]
    if (sev.rank >= 3) this._shakeLeft = Math.max(this._shakeLeft, 0.5)
    // Tell the broadcast director how big that was, on the same 0..1 scale the
    // shake uses — so what the camera cuts to and what the camera feels agree.
    this._cue?.(armorBreak ? 0.8 : Math.min(1, frac / 0.09))
    if (isPlayerTarget) this._addShake(armorBreak ? Math.max(0.22, trauma) : trauma)
    // Scrapes and nudges don't flash the screen; a real blow (or a crit) does.
    if (real && (dealt >= 6 || evt?.crit)) this._screenFx(targetId, evt, sev, isPlayerTarget)
    else if (evt?.sourceId === this._playerId) this._addShake(trauma * 0.25)   // you feel your own hits land, faintly

    const title = titleFor({ level: sev.level, armorBreak, partBroke, family: fam })
    this._onImpact?.({
      type: 'hit', attackerId: evt?.sourceId ?? null, targetId, family: fam, level: sev.level, rank: sev.rank, frac,
      point: { x: P.x, y: P.y, z: P.z }, normal: { x: N.x, y: N.y, z: N.z }, dir: { x: dir.x, y: dir.y, z: dir.z },
      material: loc?.part?.material ?? null, partBroke, armorBreak, destroyed: !!result?.destroyed, title, weapon: own,
    })
    this.lastImpact = { attackerId: evt?.sourceId ?? null, targetId, weapon: evt?.weaponKey ?? null, family: fam, severity: sev.level, kind, dealt, level, ricochet: !!evt?.ricochet, point: P, normal: N, dir, partId: loc?.part?.id ?? null, onSurface: !!loc?.surface, state: res?.state ?? null, detached: !!res?.detached, mounts: (res?.mounts ?? []).map(m => ({ partId: m.part.id, state: m.state, failed: m.failed })) }
    if (globalThis.__ARENA_DEBUG) console.debug('[impact]', this.lastImpact)
  }

  _onViewEvent(name, data) {
    if (name === 'part_break') {
      // The mount letting go is its own sound — a snap, not another impact.
      arenaAudio.play('part_snap')
      this._cue?.(0.85)
      this._addShake(data.robotId === this._playerId ? 0.24 : 0.1)
    } else if (name === 'part_wrecked') {
      arenaAudio.play('armor_break', { minGap: 0.2 })
      this._onWrecked?.(data.robotId, data.part)
    } else if (name === 'zap') arenaAudio.play('zap', { minGap: 0.5 })
    else if (name === 'pop') arenaAudio.play('impact_heavy', { minGap: 0.1 })
    else if (name === 'clank') arenaAudio.play('clank', { minGap: 0.08 })
  }

  // Rocket/grenade blast at a point (robots in range get their own onHit).
  onExplosion(pos, isNearPlayer = false) {
    const fx = this._hits
    const g = _v.set(pos.x, Math.max(0.15, pos.y), pos.z)
    fx.flash(g, { size: 1.5, color: 0xffb45a, life: 0.13 })
    fx.ring(g, { radius: 7 })
    fx.sparks(g, UP, { count: 18, speed: 15, spread: 1, color: 0xffb648, life: 0.4 })
    fx.debris(g, UP, { count: 6, speed: 8, size: 0.17, color: 0x2b2f38, life: 1.2 })
    fx.smoke(g, { size: 1, rise: 2.4, life: 1.3, color: 0x5c6067, opacity: 0.45 })
    fx.smoke(g, { size: 0.7, rise: 1.4, life: 1, color: 0x8a8e96, opacity: 0.35 })
    arenaAudio.play('explosion')
    this._cue?.(0.7)
    this._addShake(isNearPlayer ? 0.32 : 0.14)
  }

  // A robot was destroyed (combat state) — play the mechanical destruction.
  onDestroyed(robotId) {
    this._damage.destroyed(robotId, this._lastDir.get(robotId))
    arenaAudio.play('destruction')
    this._cue?.(1)
    this._shakeLeft = 1
    this._addShake(robotId === this._playerId ? 0.7 : 0.45)
  }

  /**
   * A recorded impact, drawn again for a replay: the same family accent and
   * severity layer it had live, plus its spark burst. Nothing here reaches the
   * damage model, a health bar or the physics world.
   */
  replayImpact(e, { sound = true } = {}) {
    const P = _v.set(e.point.x, e.point.y, e.point.z).clone()
    const N = new THREE.Vector3(e.normal.x, e.normal.y, e.normal.z)
    const dir = new THREE.Vector3(e.dir?.x ?? 0, e.dir?.y ?? 0, e.dir?.z ?? -1)
    const M = MATERIAL_FX[e.material] || NO_MATERIAL
    const fx = this._hits
    if (e.type === 'land') { this.onLanding(null, P, e.speed || 30, { quiet: !sound }); return }
    fx.flash(P, { size: (0.35 + 0.12 * e.rank) * M.flash, life: 0.07 })
    fx.sparks(P, N, { count: Math.max(3, Math.round((6 + e.rank * 3) * M.sparks)), speed: 12 * M.sparkSpeed, spread: 1, color: M.color || 0xffc46a, life: 0.3 })
    if (e.weapon) weaponHit(e.weapon, fx, P, N, dir, e.rank)
    else if (e.family && e.family !== 'gun' && e.family !== 'ram') this._familyFx(e.family, P, N, dir, e.rank)
    this._severityFx(P, N, e.rank, 2)
    if (e.partBroke) fx.debris(P, dir, { count: 6, speed: 7, size: 0.14, life: 1.3 })
    if (!sound) return
    arenaAudio.play(e.rank >= 3 ? 'impact_slam' : FAMILY_SOUND[e.family] || M.sound || 'impact_heavy', { minGap: 0.05, frac: e.frac ?? 0.08, level: 3 })
  }

  /** A robot came down hard after a flip or a lift: dust, a thud, a jolt. */
  onLanding(robotId, pos, speed, { quiet = false } = {}) {
    const fx = this._hits
    const k = Math.min(1, Math.max(0, (speed - 20) / 60))
    const at = _bias.set(pos.x, 0.15, pos.z)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2
      fx.smoke(_v.set(at.x + Math.cos(a) * 0.8, 0.2, at.z + Math.sin(a) * 0.8), { size: 0.45 + k * 0.4, rise: 0.4, life: 0.8, color: 0x8b8378, opacity: 0.28, grow: 2.8, vel: new THREE.Vector3(Math.cos(a) * 2.5, 0.3, Math.sin(a) * 2.5) })
    }
    if (k > 0.25) fx.sparks(at, UP, { count: Math.round(4 + 8 * k), speed: 8, spread: 1.4, color: 0xffc46a, life: 0.25 })
    if (quiet) return
    arenaAudio.play('landing_thud', { minGap: 0.3, frac: k })
    if (robotId) this._addShake((robotId === this._playerId ? 0.12 : 0.05) + 0.2 * k)
  }

  /** A weapon just stopped working: a grinding failure where it sits. */
  onWeaponBroken(robotId, mesh) {
    const P = mesh ? mesh.getWorldPosition(new THREE.Vector3()) : null
    if (!P) return
    const fx = this._hits
    fx.flash(P, { size: 0.8, color: 0xfff0c8, life: 0.1 })
    fx.sparks(P, UP, { count: 18, speed: 11, spread: 1.1, color: 0xffd27a, life: 0.45 })
    fx.smoke(P, { size: 0.5, rise: 1.6, life: 1.4, color: 0x5c6067, opacity: 0.45 })
    fx.debris(P, UP, { count: 4, speed: 5, size: 0.1, life: 1.1 })
    arenaAudio.play('weapon_fail', { minGap: 0.5 })
    this._addShake(robotId === this._playerId ? 0.18 : 0.06)
  }

  /** Particles and trails only — a replay steps these, at its own speed. */
  stepParticles(dt) { this._hits.step(dt); this._trails.step(dt) }

  /** Put away live particles (a replay is about to draw its own). */
  hushParticles() { this._hits.hush(); this._trails.reset() }

  /** Every mesh the damage model poses for this robot (the replay records them). */
  trackedMeshes(robotId) { return this._damage.meshesOf?.(robotId) || [] }

  onOverheat() { arenaAudio.play('overheat') }

  // Heat climbing toward the cut-out. Throttled hard: this is a warning, and a
  // warning that fires every frame is noise.
  onOverheatWarn() { arenaAudio.play('overheat_warn', { minGap: 1.4 }) }

  // A weapon started a magazine change. Only the player's own guns: an AI
  // reloading across the arena is not information the player can use.
  onReload(isPlayer) { if (isPlayer) arenaAudio.play('reload', { minGap: 0.25 }) }

  // The match ended, however it ended.
  onMatchEnd() { arenaAudio.play('ko_horn') }

  /** One puff left where a skidding robot just was; `k` 0..1 how hard. */
  skidDust(robotId, pos, size, k) {
    if (this._clock - (this._hitAt.get(robotId) ?? -Infinity) > 1) return
    const half = (size.x + size.z) / 4
    this._hits.smoke(_v.set(pos.x + (Math.random() - 0.5) * half, 0.18, pos.z + (Math.random() - 0.5) * half), {
      size: (0.32 + 0.25 * k) * this._hits.size, rise: 0.3, life: 0.7, color: 0x76726b, opacity: 0.24 + 0.14 * k, grow: 2.2,
    })
  }

  // Per-frame, AFTER the robots' meshes were placed from physics.
  // Tyre skids and scratches (marks on the floor only).
  floorMarks(dt, robots, plan) {
    this._floor.step(dt, robots, plan)
  }

  step(dt) {
    this._clock += dt
    this._shakeLeft = SHAKE_PER_FRAME
    this._damage.step(dt)
    this._hits.step(dt)
    this._trails.step(dt)
    this._numbers.update(this._camera, this._canvas)
  }

  /** Online: the parts the server says are gone or dead. */
  syncRemote(robotId, lost, wrecked, health = null) { this._damage.syncRemote(robotId, lost, wrecked, health) }

  // ── Component model queries (RobotDamageView is the authority) ─────────────
  resolveShot(robotId, entry, dir) { return this._damage.resolve(robotId, entry, dir) }
  exitPoint(robotId, entry, dir) { return this._damage.exitPoint(robotId, entry, dir) }
  /** A weapon wearing itself out (battleBalance.selfWear): integrity only. */
  wearPart(robotId, mesh, amount) { this._damage.wear(robotId, mesh, amount) }
  integrityForMesh(robotId, mesh) { const p = this._damage.partForMesh(robotId, mesh); return p ? this._damage.integrity(p) : 1 }
  partHealthForMesh(robotId, mesh) { const p = this._damage.partForMesh(robotId, mesh); return p ? this._damage.partHealth(p) : 1 }
  driveState(robotId) { return this._damage.driveState(robotId) }
  criticalState(robotId) { return this._damage.criticalState(robotId) }
  shieldFor(robotId, partId) { return this._damage.shieldFor(robotId, partId) }
  // What an opponent can SEE of a robot's components (position, visible
  // condition) — the AI's target picking reads only this.
  visibleParts(robotId) { return this._damage.visibleParts(robotId) }

  // The compact per-component readout the HUD's parts diagram draws.
  partsStatus(robotId) { return this._damage.partsStatus(robotId) }

  // Dev/test introspection.
  stats() { return { ...this._hits.stats(), loose: this._damage.looseCount, trails: this._trails.count } }
  partState(robotId) { return this._damage.snapshot(robotId) }

  clear() {
    this._damage.clear()
    this._hits.clear()
    this._floor.clear()
    this._trails.clear()
    this._numbers.clear()
    this._flash.clear()
    arenaAudio.clear()
    this._lastDir.clear()
    this._hitAt.clear()
    this._shownAt.clear()
    this._getRobot = this._getActor = this._cue = this._onImpact = null
    this.lastImpact = null
  }
}
