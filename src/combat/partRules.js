import { isWeaponType } from './weaponRegistry.js'
import { isSolidPart } from '../managers/physics/MassCalculator.js'
import { BUILD_MATERIALS, DEFAULT_BUILD_MATERIAL, buildMaterial } from './buildMaterials.js'

// ─────────────────────────────────────────────────────────────────────────────
// What happens to the PARTS of a robot: how much each can take, when it stops
// working, and when its mount lets go. Numbers and arithmetic only — the arena's
// RobotDamageView draws the consequences and the battle server's PartModel
// decides them online, from these same rules.
// ─────────────────────────────────────────────────────────────────────────────

export const PART_STATE = { HEALTHY: 0, DAMAGED: 1, SEVERE: 2, DETACHED: 3 }
export const MOUNT_STATE = { HEALTHY: 0, DAMAGED: 1, WEAKENED: 2, CRITICAL: 3, FAILED: 4 }

export const PART_TUNE = {
  weaponMount: 0.24, partMountMin: 0.06, partMountMax: 0.13,
  mountAt: [0.25, 0.5, 0.78, 1],       // DAMAGED / WEAKENED / CRITICAL / FAILED (fraction of mount strength)
  mountNear: 0.35, mountReach: 1.2, mountFar: 0.5, mountRadius: 0.9,
  partCapMin: 0.45, partCapMax: 0.9,   // part integrity (share of the structure budget)
  damagedAt: 0.3, severeAt: 0.65,      // part integrity used: ≥ 1 = WRECKED (no function, still attached)
  wreckedStrain: 1.5,
  strainByKind: { kinetic: 1, pellet: 0.85, blast: 1.5, blunt: 1.4, collision: 1.1, heat: 0.3 },
  shield: { armor: 0.6, weapon: 0.5, drive: 0.4, electronics: 0, chassis: 0, part: 0 },
  electronicsToCore: 0.5,
}

const BASE = BUILD_MATERIALS[DEFAULT_BUILD_MATERIAL]
// What each real part is to the robot. The board is the brain, the battery the
// power, the driver feeds the motors, motors and wheels move it. Everything
// electronic is a weak point: no shielding, and it breaks sooner than a block.
const CONTROLLER = /^(arduino|subo|esp32|microbit|attiny85)$/
const BATTERY = /^battery/
const DRIVER = /^(l298n|motor_driver_l293d)$/
const MOTOR = /^(motor|motor_bo|motor_dc|dc_motor|motor_enc|servo_cr)$/
const CASTER = /^(caster|free_wheels)$/
export const isTyre = (o) => !!o && !CASTER.test(o.type) && !MOTOR.test(o.type) && (o.type === 'wheel' || /wheel|tyre|tire|track/i.test(o.name || ''))
export const CRITICAL_KINDS = ['battery', 'controller', 'driver', 'motor']
export const ROLE_TOUGHNESS = { chassis: 0.85, armor: 0.8, drive: 1.0, weapon: 1.1, electronics: 1.35, part: 1.0 }
/** How fast a part wears: a motor is a weak point, its rubber wheel is not. */
export const toughnessOf = (o, role) => (MOTOR.test(o?.type) ? 1.3 : ROLE_TOUGHNESS[role] ?? 1)
const STATE_HEALTH = [1, 0.85, 0.6, 0]
const MOUNT_HEALTH = [1, 1, 0.9, 0.7, 0]
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)

export const isWeaponObject = (o) => isWeaponType(o?.type) || (o?.type === 'csg' && !!(o.weaponAssembly || o.weaponId))

/** What a part does on a robot. `carriesWheel`: a motor with something on its shaft. */
export function roleOf(o, { isRoot = false, carriesWheel = false } = {}) {
  const type = o?.type || ''
  if (isRoot) return 'chassis'
  if (isWeaponObject(o)) return 'weapon'
  if (MOTOR.test(type) || carriesWheel || isTyre(o)) return 'drive'
  if (CASTER.test(type)) return 'part'
  if (CONTROLLER.test(type) || BATTERY.test(type) || DRIVER.test(type)) return 'electronics'
  return type && !isSolidPart(o) ? 'electronics' : 'armor'
}

/** Is losing it crippling? battery | controller | driver | motor | null */
export function criticalOf(o, { carriesWheel = false } = {}) {
  const type = o?.type || ''
  if (CRITICAL_KINDS.includes(o?.critical)) return o.critical
  if (CONTROLLER.test(type)) return 'controller'
  if (BATTERY.test(type)) return 'battery'
  if (DRIVER.test(type)) return 'driver'
  return MOTOR.test(type) || carriesWheel ? 'motor' : null
}

/**
 * How much a part and its mount can take. Size sets the share of the robot's
 * structure; what it is made of scales that, relative to the default material.
 */
export function partCaps({ structure, share, isRoot, isWeapon, material }) {
  const m = buildMaterial(material) || BASE, t = PART_TUNE
  return {
    cap: structure * (m.durability / BASE.durability) * (isRoot ? 0.6 : clamp(t.partCapMin + 0.5 * share, t.partCapMin, t.partCapMax)),
    mountCap: structure * (m.attachStrength / BASE.attachStrength) * (isWeapon ? t.weaponMount : clamp(t.partMountMin + 0.4 * share, t.partMountMin, t.partMountMax)),
  }
}

/** Share of a hit on a part that reaches its mount, by distance to the mount. */
export function mountTransfer(distance) {
  const t = PART_TUNE
  return 1 - (1 - t.mountFar) * clamp((distance - t.mountNear) / (t.mountReach - t.mountNear), 0, 1)
}

export function mountStateAt(f) {
  const a = PART_TUNE.mountAt
  return f >= a[3] ? 4 : f >= a[2] ? 3 : f >= a[1] ? 2 : f >= a[0] ? 1 : 0
}

/** 0..1: how well a part still does its job. */
export function partHealthOf(p) {
  if (!p || p.state === PART_STATE.DETACHED || p.wrecked) return 0
  return STATE_HEALTH[p.state] * (p.mount ? MOUNT_HEALTH[p.mount.state] : 1)
}

/** How much of a hit gets past a part to the robot, and how much goes to its core. */
export function shieldOf(p) {
  if (!p || p.state === PART_STATE.DETACHED) return { mul: 1, toCore: 0 }
  const integrity = p.wrecked ? 0 : 1 - clamp(p.damage / p.cap, 0, 1)
  return { mul: 1 - (PART_TUNE.shield[p.role] ?? 0) * integrity, toCore: p.role === 'electronics' ? PART_TUNE.electronicsToCore : 0 }
}

/** The drivetrain, from its units: { units, left, right, mean }. */
export function driveStateOf(parts) {
  let n = 0, sum = 0
  for (const p of parts) {
    if (p.role !== 'drive') continue
    const h = partHealthOf(p)
    n++; sum += h
  }
  if (!n) return { units: 0, left: 1, right: 1, mean: 1 }
  // A side pushes through its motors AND its wheels: a motor whose wheel is gone
  // pushes nothing, however healthy it is.
  const avg = (list) => (list.length ? list.reduce((t, p) => t + partHealthOf(p), 0) / list.length : null)
  const side = (keep) => {
    const on = parts.filter(p => p.role === 'drive' && keep(p.side))
    if (!on.length) return sum / n
    const motors = avg(on.filter(p => !p.tyre)), tyres = avg(on.filter(p => p.tyre))
    return (motors ?? 1) * (tyres ?? 1)
  }
  const left = side((x) => x >= 0), right = side((x) => x <= 0)
  return { units: n, left, right, mean: (left + right) / 2 }
}

/** Power and brain. A system is LOST only when every part providing it is gone. */
export function criticalStateOf(parts) {
  const out = { power: 1, controller: 1, drive: 1, hasBattery: false, hasController: false, lostPower: false, lostController: false, lostDrive: false }
  const mean = (kind) => { const l = parts.filter(p => p.critical === kind); return l.length ? l.reduce((n, p) => n + partHealthOf(p), 0) / l.length : null }
  const b = mean('battery'), c = mean('controller')
  if (b != null) { out.hasBattery = true; out.power = b; out.lostPower = b <= 0.001 }
  if (c != null) { out.hasController = true; out.controller = c; out.lostController = c <= 0.001 }
  const d = driveStateOf(parts)
  out.drive = d.mean
  out.lostDrive = d.units > 0 && d.mean <= 0.001   // neither side can push
  const drivers = mean('driver')                  // no driver left: the motors get nothing
  if (drivers != null && drivers <= 0.001) out.lostDrive = true
  return out
}
