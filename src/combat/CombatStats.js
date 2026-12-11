import { combatTotalMass as totalMass } from '../managers/physics/MassCalculator.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { drivetrainOf } from './wheelSpec.js'
import { armorProfile, SIDES, BARE_RESIST } from './armorSides.js'
import { assessBudget, DEFAULT_BUDGET } from './buildBudget.js'
import { isWeaponType, weaponForType } from './weaponRegistry.js'

// ─────────────────────────────────────────────────────────────────────────────
// CombatStats — derive a robot's combat stat block from its REAL mass.
//
// One place that turns "an assembly" into { class, mass, hp layers, mobility,
// resistances }, so weapons/AI/HUD all read the same numbers. Mass comes from
// the existing MassCalculator (volume × material density + fixed electronics
// mass), so a big metal robot is genuinely a heavy, and a small plastic one is a
// light. Stats scale continuously with mass; the class label is just a bucket.
// ─────────────────────────────────────────────────────────────────────────────

export const ROBOT_CLASSES = ['light', 'medium', 'heavy']

// Match pacing — ONE knob, the same for every robot and every AI difficulty.
// The robot-level armor/core layers are the mass-derived base × HP_SCALE. With
// the base layers alone, one autocannon (8 Hz) took a 300 HP robot apart in
// ~4.5 s of accurate fire: the robot was gone before any component could wear,
// sag or break off. The COMPONENT structure (mounts, part integrity —
// RobotDamageView) is sized from the unscaled base (`structureMax`), so parts
// still fail after a few seconds of focused fire while the robot fights on.
// Difficulty never touches this (see ArenaAIController TIERS).
export const HP_SCALE = 2.6

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

export function classForMass(kg) {
  if (kg < 2)  return 'light'
  if (kg < 8)  return 'medium'
  return 'heavy'
}

// Compute the stat block for the assembly rooted at `rootId`.
// Floor friction per 60 Hz step, per kg: robotDynamics DRIVE_MU (0.85) × GRAVITY
// (196.2) / 60. A literal, not an import — importing robotDynamics here closes
// an import cycle on the server. tests/combat/heavy-drive.test.js keeps them equal.
export const DRIVE_FRICTION_STEP = 0.85 * 196.2 / 60
const accelFor = (mass, drive) => clamp((0.66 - mass * 0.01) * drive.accel, 0.3, 0.95)

/**
 * Top speed, as the robot really drives it. The drive now cancels floor
 * friction (robotDynamics.drive), so whatever this returns is reached. Light
 * and mid robots keep the speed they used to settle at once friction had taken
 * its share (the old target minus friction ÷ accel); heavy ones, which friction
 * used to stop completely, get a slow floor that keeps falling gently with mass
 * — 4.5 su/s at 15 kg, ~3.9 at 35 kg, 3 at 70 kg and up. Never stuck.
 */
export function topSpeed(mass, drive = { speed: 1, accel: 1 }) {
  const loss = DRIVE_FRICTION_STEP
  const old  = clamp((20 - mass * 0.7) * drive.speed, 6, 26) - loss / accelFor(mass, drive)
  const slow = clamp(5 - mass * 0.03, 3, 5) * drive.speed
  return Math.min(26, Math.max(old, slow))
}

export function computeRobotStats(rootId) {
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const objs = assemblyMembers(rootId).map(id => byId.get(id)).filter(Boolean)
  const mass = Math.max(0.3, totalMass(objs))          // kg
  const cls  = classForMass(mass)
  const drive = drivetrainOf(rootId)
  const armorBase = Math.round(clamp(40 + mass * 12, 40, 400))
  const coreBase  = Math.round(clamp(60 + mass * 8,  60, 300))

  return {
    class: cls,
    mass,                                               // fed to the Rapier body
    // Health layers: heavier robots carry more armor + core (× match pacing).
    armorMax:     Math.round(armorBase * HP_SCALE),
    coreMax:      Math.round(coreBase * HP_SCALE),
    // Component structure budget (unscaled): what mounts / part integrity are
    // sized from, so breaking parts off doesn't stretch with HP_SCALE.
    structureMax: armorBase + coreBase,
    heatMax:      100,
    stabilityMax: 100,
    // Mobility: heavier robots are slower and turn lazier — but all robots turn
    // noticeably faster than before (responsive steering while keeping weight).
    // The drivetrain then scales all three: wheel size, tread grip and gearing
    // (wheelSpec.js). An unconfigured robot gets 1.0 and is unchanged.
    maxSpeed:  topSpeed(mass, drive),                               // su/s — the speed it really reaches
    accelGain: accelFor(mass, drive),
    turnRate:  clamp((5.4 - mass * 0.09) * drive.turn, 2.2, 7.2),  // rad/s target yaw rate
    drive,                                              // { wheels, configured, speed, accel, turn, grip }
    // Resistances (0..1): heavier robots resist knockback + explosions (Stage 4+).
    recoilResist:    clamp(mass / 20, 0.05, 0.9),
    explosionResist: clamp(mass / 25, 0.05, 0.85),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Builder stats card — the five numbers the editor shows while you build.
//
// Deliberately 0..1 bars rather than raw units: a child comparing two designs
// needs "more armour, less speed", not 418 HP. The raw value rides alongside
// each bar for anyone who wants it.
//
//   weight     mass against the budget cap
//   speed      top speed, including gearing
//   armor      robot armour layer + how well the five sides are plated
//   power      firepower: what the mounted weapons can put out per second
//   stability  how hard this robot is to shove, stagger or tip
// ─────────────────────────────────────────────────────────────────────────────

const norm = (v, lo, hi) => clamp((v - lo) / (hi - lo), 0, 1)

/** Damage-per-second a mounted weapon puts out, for the Power bar. */
function weaponDps(def) {
  if (!def) return 0
  const d = def.damage || {}
  const perShot = (d.armor || 0) + (d.core || 0)
  const shots = (def.pellets || 1) * (def.fireRateHz || 1)
  // Reload steals time from sustained output.
  const cycle = def.magSize > 0 ? def.magSize / Math.max(0.01, def.fireRateHz) : Infinity
  const duty = Number.isFinite(cycle) ? cycle / (cycle + (def.reloadMs || 0) / 1000) : 1
  return perShot * shots * duty
}

/**
 * The five builder stats for an assembly. Safe to call while the user is
 * dragging: everything it reads is already in the stores.
 */
export function builderStats(rootId) {
  const stats = computeRobotStats(rootId)
  const budget = assessBudget(rootId)
  const armor = armorProfile(rootId)

  // Armour: the robot layer, plus a bonus for actually plating your sides.
  // A side left bare pulls the average down, which is the point.
  const plated = SIDES.reduce((n, s) => n + (BARE_RESIST - armor.sides[s].resist), 0) / SIDES.length
  const armorScore = clamp(norm(stats.armorMax, 100, 900) * 0.65 + norm(plated, 0, 0.45) * 0.35, 0, 1)

  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  let dps = 0
  for (const id of assemblyMembers(rootId)) {
    const o = byId.get(id)
    if (o && isWeaponType(o.type)) dps += weaponDps(weaponForType(o.type))
  }

  // Stability: mass resists being shoved, grip keeps you planted, and a low,
  // wide robot is harder to tip than a tall one.
  const grip = stats.drive?.grip ?? 1
  const stability = clamp(norm(stats.mass, 0.5, 14) * 0.55 + norm(grip, 0.7, 1.3) * 0.2 + norm(stats.stabilityMax, 50, 100) * 0.25, 0, 1)

  return {
    stats, budget, armor,
    bars: {
      // With an uncapped ruleset (Open) there is no mass cap to measure
      // against, so the bar falls back to the Standard cap as a reference —
      // otherwise the weight bar would read empty however heavy the robot is.
      weight:    { value: stats.mass,     frac: clamp(budget.massFrac || stats.mass / DEFAULT_BUDGET.massKg, 0, 1), unit: 'kg', over: budget.over.includes('mass') },
      speed:     { value: stats.maxSpeed, frac: norm(stats.maxSpeed, 3, 22),  unit: 'su/s' },
      armor:     { value: stats.armorMax, frac: armorScore,                   unit: 'HP' },
      power:     { value: dps,            frac: norm(dps, 0, 90),             unit: 'dps', over: budget.over.includes('points') },
      stability: { value: Math.round(stability * 100), frac: stability,       unit: '%' },
    },
    dps,
  }
}
