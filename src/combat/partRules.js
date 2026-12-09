import { isWeaponType } from './weaponRegistry.js'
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
  weaponMount: 0.42, partMountMin: 0.14, partMountMax: 0.34,
  mountAt: [0.25, 0.5, 0.78, 1],       // DAMAGED / WEAKENED / CRITICAL / FAILED (fraction of mount strength)
  mountNear: 0.25, mountReach: 0.7, mountFar: 0.3, mountRadius: 0.9,
  partCapMin: 0.45, partCapMax: 0.9,   // part integrity (share of the structure budget)
  damagedAt: 0.3, severeAt: 0.65,      // part integrity used: ≥ 1 = WRECKED (no function, still attached)
  wreckedStrain: 1.5,
  strainByKind: { kinetic: 1, pellet: 0.85, blast: 1.5, blunt: 1.4, collision: 1.1, heat: 0.3 },
  shield: { armor: 0.6, weapon: 0.5, drive: 0.4, electronics: 0, chassis: 0, part: 0 },
  electronicsToCore: 0.5,
}

const BASE = BUILD_MATERIALS[DEFAULT_BUILD_MATERIAL]
const ELECTRONICS = /^(arduino|subo|esp32|led|oled|buzzer|ldr_sensor|dht11|ultrasonic|ir_sensor|gas_sensor|color_sensor|servo)$/
const CONTROLLER = /^(arduino|subo|esp32)$/
const DRIVE = /^(motor|motor_bo|motor_dc)$/
export const CRITICAL_KINDS = ['battery', 'controller', 'motor']
export const ROLE_TOUGHNESS = { chassis: 0.85, armor: 0.8, drive: 1.0, weapon: 1.1, electronics: 1.25, part: 1.0 }
const STATE_HEALTH = [1, 0.85, 0.6, 0]
const MOUNT_HEALTH = [1, 1, 0.9, 0.7, 0]
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)

export const isWeaponObject = (o) => isWeaponType(o?.type) || (o?.type === 'csg' && !!(o.weaponAssembly || o.weaponId))

/** What a part does on a robot. `carriesWheel`: a motor with something on its shaft. */
export function roleOf(o, { isRoot = false, carriesWheel = false } = {}) {
  const type = o?.type || ''
  if (isRoot) return 'chassis'
  if (isWeaponObject(o)) return 'weapon'
  if (DRIVE.test(type) || carriesWheel) return 'drive'
  if (ELECTRONICS.test(type)) return 'electronics'
  return /wheel|tyre|tire|track/i.test(o?.name || '') ? 'drive' : 'armor'
}

/** Is losing it crippling? battery | controller | motor | null */
export function criticalOf(o, { carriesWheel = false } = {}) {
  const type = o?.type || ''
  if (CRITICAL_KINDS.includes(o?.critical)) return o.critical
  return CONTROLLER.test(type) ? 'controller' : DRIVE.test(type) || carriesWheel ? 'motor' : null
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
  let n = 0, l = 0, ln = 0, r = 0, rn = 0, sum = 0
  for (const p of parts) {
    if (p.role !== 'drive') continue
    const h = partHealthOf(p)
    n++; sum += h
    if (p.side >= 0) { l += h; ln++ }
    if (p.side <= 0) { r += h; rn++ }
  }
  if (!n) return { units: 0, left: 1, right: 1, mean: 1 }
  return { units: n, left: ln ? l / ln : sum / n, right: rn ? r / rn : sum / n, mean: sum / n }
}

/** Power and brain. A system is LOST only when every part providing it is gone. */
export function criticalStateOf(parts) {
  const out = { power: 1, controller: 1, drive: 1, hasBattery: false, hasController: false, lostPower: false, lostController: false }
  const mean = (kind) => { const l = parts.filter(p => p.critical === kind); return l.length ? l.reduce((n, p) => n + partHealthOf(p), 0) / l.length : null }
  const b = mean('battery'), c = mean('controller')
  if (b != null) { out.hasBattery = true; out.power = b; out.lostPower = b <= 0.001 }
  if (c != null) { out.hasController = true; out.controller = c; out.lostController = c <= 0.001 }
  out.drive = driveStateOf(parts).mean
  return out
}
