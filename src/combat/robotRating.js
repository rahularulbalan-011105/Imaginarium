// ─────────────────────────────────────────────────────────────────────────────
// Robot ratings — Speed, Strength, Defence as 1–5.
//
// Spec §26 asks for exactly three indicators on the Battle home screen, and
// insists they be "calculated from actual robot configuration using bounded,
// explainable normalization" rather than invented numbers.
//
// So every rating here traces to something the player built:
//
//   Speed     the top speed the combat body will actually be given, which falls
//             with mass and rises with the drivetrain (wheel size, tread, gear).
//   Strength  what it can do to the other robot: its mounted weapons' damage
//             per second, plus the momentum it carries into a ram.
//   Defence   what it takes to break it: total health, plus how much of the
//             robot is actually plated and with what.
//
// It deliberately does NOT invent a composite "power level", and nothing here
// feeds the simulation — these are a readout, never an input. Changing a curve
// changes what the player is told, never how the robot fights.
//
// `why` on each rating is the one-line explanation, so the UI can say WHY a
// robot is slow instead of just showing three pips.
// ─────────────────────────────────────────────────────────────────────────────

import { allWeapons, weaponForType, isWeaponType } from './weaponRegistry.js'

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/**
 * Map a value onto 1–5 against a reference range. Bounded at both ends, so a
 * freak build reads "5", never "11" — and never a bare number with no meaning.
 */
function rate(value, lo, hi) {
  if (!Number.isFinite(value)) return 1
  const t = clamp((value - lo) / Math.max(1e-6, hi - lo), 0, 1)
  return clamp(1 + Math.round(t * 4), 1, 5)
}

// Reference ranges, chosen from the shipped robots so a stock build lands
// mid-scale and there is headroom in both directions. Tuning knobs, not truth.
const REF = {
  speed:    { lo: 6, hi: 18 },      // su/s the body is actually given
  dps:      { lo: 0, hi: 120 },     // summed weapon damage per second
  ram:      { lo: 100, hi: 900 },   // mass × top speed (momentum into a hit)
  health:   { lo: 400, hi: 2200 },  // armour + core
  plating:  { lo: 0, hi: 1 },       // share of the robot's sides meaningfully plated
}

/** Damage per second a weapon def is worth, for the Strength rating only. */
function weaponDps(def) {
  if (!def) return 0
  const d = def.damage || {}
  const perShot = (d.armor || 0) + (d.core || 0)
  const pellets = def.pellets || 1
  const burst = def.burst || 1
  return perShot * pellets * burst * (def.fireRateHz || 1)
}

/**
 * Ratings for one robot.
 * @param assessed the object `assessRobot()` returns (stats, drive, weapons…)
 * @param objects  the robot's member scene objects, for the plating read
 */
export function rateRobot(assessed, armor = null) {
  const stats = assessed?.stats || null
  const mass = stats?.mass ?? 0

  // ── Speed ────────────────────────────────────────────────────────────────
  // The real top speed, which already folds in mass and the drivetrain.
  const top = stats?.maxSpeed ?? 0
  const noDrive = assessed?.drive && !assessed.drive.wheels
  const speed = {
    value: rate(top, REF.speed.lo, REF.speed.hi),
    why: noDrive
      ? 'No wheels or motors yet — it can be shoved around.'
      : top < REF.speed.lo + 3
        ? 'Heavy for its motors, so it takes a while to get going.'
        : top > REF.speed.hi - 3
          ? 'Light and well geared — quick off the mark.'
          : 'A steady pace.',
  }

  // ── Strength ─────────────────────────────────────────────────────────────
  const dps = (assessed?.weapons || []).reduce((n, w) => n + (w.contact ? 22 : weaponDps(weaponForType(w.type))), 0)
  const ram = mass * top
  // Weapons dominate, but a heavy robot with none is still dangerous.
  const strengthRaw = 0.65 * rate(dps, REF.dps.lo, REF.dps.hi) + 0.35 * rate(ram, REF.ram.lo, REF.ram.hi)
  const strength = {
    value: clamp(Math.round(strengthRaw), 1, 5),
    why: !dps
      ? 'No weapon mounted — it fights by ramming and with its melee strike.'
      : dps > REF.dps.hi * 0.6
        ? 'Heavily armed.'
        : 'Armed, and heavy enough to shove.',
  }

  // ── Defence ──────────────────────────────────────────────────────────────
  const health = (stats?.armorMax || 0) + (stats?.coreMax || 0)
  // How much of the robot is genuinely plated: mean coverage across the sides
  // that have any plate at all, scaled by how many sides are covered.
  let plating = 0
  if (armor?.sides) {
    const sides = Object.values(armor.sides)
    const covered = sides.filter(s => s.plates > 0)
    if (covered.length) {
      const meanCover = covered.reduce((n, s) => n + (s.coverage || 0), 0) / covered.length
      plating = meanCover * (covered.length / sides.length)
    }
  }
  const defenceRaw = 0.6 * rate(health, REF.health.lo, REF.health.hi) + 0.4 * rate(plating, REF.plating.lo, REF.plating.hi)
  const bareSides = armor?.sides
    ? Object.values(armor.sides).filter(s => !s.plates).length
    : 0
  const defence = {
    value: clamp(Math.round(defenceRaw), 1, 5),
    why: !plating
      ? 'No armour plates yet — every side takes full damage.'
      : bareSides > 2
        ? 'Well plated in places, but most sides are still bare.'
        : 'Well protected.',
  }

  // The raw numbers behind the ratings, for screens that show values rather than 1–5.
  const numbers = { topSpeed: top, damagePerSecond: dps, mass }
  return { speed, strength, defence, numbers }
}

/** The three in display order, for a simple map in the UI. */
export const RATING_ORDER = ['speed', 'strength', 'defence']
export const RATING_LABEL = { speed: 'Speed', strength: 'Strength', defence: 'Defence' }
export const RATING_ICON = { speed: '🏃', strength: '💥', defence: '🛡' }

/** The highest rating a robot has — for a one-word character description. */
export function ratingHeadline(r) {
  if (!r) return null
  const best = RATING_ORDER.reduce((a, k) => (r[k].value > r[a].value ? k : a), 'speed')
  const spread = Math.max(...RATING_ORDER.map(k => r[k].value)) - Math.min(...RATING_ORDER.map(k => r[k].value))
  if (spread <= 1) return 'All-rounder'
  return { speed: 'Fast', strength: 'Hard hitting', defence: 'Tough' }[best]
}
