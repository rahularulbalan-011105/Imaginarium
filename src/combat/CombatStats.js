import { combatTotalMass as totalMass, isSolidPart, plasticKg } from '../managers/physics/MassCalculator.js'
import { effectiveBuildMaterial } from './buildMaterials.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { drivetrainOf } from './wheelSpec.js'
import { profileOf } from './battleProfiles.js'
import { armorProfile, SIDES, BARE_RESIST } from './armorSides.js'
import { assessBudget, DEFAULT_BUDGET } from './buildBudget.js'
import { isWeaponType, weaponForType } from './weaponRegistry.js'
import { battleSpeed, motorSpeedOf, weightFactor } from './battleSpec.js'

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
export const HP_SCALE = 2.2

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// Thirds of the 60 kg battle limit, in battle weight (combatMass).
export function classForMass(kg) {
  if (kg < 20) return 'light'
  if (kg < 40) return 'medium'
  return 'heavy'
}

// Health comes from what the player BUILT: every CAD block adds HP by its size
// and its material (plastic ×1, aluminium ×2.5, iron ×4.5 — buildMaterials
// durability). Electronics, motors and weapons add none. CORE_HP is the robot
// inside, the same for everyone.
export const CORE_HP = 120, FRAME_HP = 40, HP_PER_BLOCK_KG = 10, MAX_ARMOR_HP = 900
export const blockStrength = (objects) =>
  objects.filter(isSolidPart).reduce((n, o) => n + plasticKg(o) * effectiveBuildMaterial(o).durability, 0)

// Compute the stat block for the assembly rooted at `rootId`.
export function computeRobotStats(rootId) {
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const objs = assemblyMembers(rootId).map(id => byId.get(id)).filter(Boolean)
  const mass = Math.max(0.3, totalMass(objs))          // kg
  const cls  = classForMass(mass)
  const drive = drivetrainOf(rootId)
  const motorSpeed = motorSpeedOf(objs)
  const slow = weightFactor(mass)
  const profile = profileOf(objs)
  const armorBase = Math.round(clamp(FRAME_HP + blockStrength(objs) * HP_PER_BLOCK_KG, FRAME_HP, MAX_ARMOR_HP) * profile.hp)
  const coreBase  = Math.round(CORE_HP * profile.hp)

  return {
    class: cls,
    mass,                                               // fed to the Rapier body
    // Health layers: armour from the blocks, a fixed core (× match pacing).
    armorMax:     Math.round(armorBase * HP_SCALE),
    coreMax:      Math.round(coreBase * HP_SCALE),
    // Component structure budget (unscaled): what mounts / part integrity are
    // sized from, so breaking parts off doesn't stretch with HP_SCALE.
    structureMax: armorBase + coreBase,
    heatMax:      100,
    stabilityMax: 100,
    // Mobility comes from the two things the player chooses: the motor sets the
    // speed, and every extra kg slows speed, acceleration and turning
    // (battleSpec.js). Wheel size, tread and gear do not change it.
    motorSpeed,
    maxSpeed:  battleSpeed(mass, motorSpeed) * profile.speed, // su/s
    attack:    profile.attack,                          // damage dealt ×
    defence:   profile.defence,                         // damage taken ÷
    accelGain: clamp(0.66 * slow, 0.2, 0.95),
    turnRate:  clamp(5.4 * slow, 2.2, 7.2),              // rad/s target yaw rate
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
      // With no mass cap (Open, Standard) there is nothing to measure
      // against, so the bar falls back to a reference weight —
      // otherwise the weight bar would read empty however heavy the robot is.
      weight:    { value: stats.mass,     frac: clamp(budget.massFrac || stats.mass / DEFAULT_BUDGET.massKg, 0, 1), unit: 'kg', over: budget.over.includes('mass') },
      speed:     { value: stats.maxSpeed, frac: norm(stats.maxSpeed, 0, 45),  unit: 'su/s' },
      armor:     { value: stats.armorMax, frac: armorScore,                   unit: 'HP' },
      power:     { value: dps,            frac: norm(dps, 0, 90),             unit: 'dps', over: budget.over.includes('points') },
      stability: { value: Math.round(stability * 100), frac: stability,       unit: '%' },
    },
    dps,
  }
}
