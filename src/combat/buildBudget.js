import { useSceneStore } from '../stores/sceneStore.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { effectiveMass } from '../managers/physics/MassCalculator.js'
import { isWeaponType, weaponForType } from './weaponRegistry.js'

// ─────────────────────────────────────────────────────────────────────────────
// Build budget — the fairness rules a competition robot has to fit inside.
//
// Two caps, because weight alone does not make a fight fair: a feather-light
// robot carrying three rocket pods is not a fair match for a heavy with a
// hammer. Mass is the physical limit; points are the loadout limit.
//
// The editor only WARNS when you exceed a cap — building is a sandbox, and the
// same editor is used for robots that never fight. arenaReadiness turns an
// over-budget robot into a blocking issue, so an illegal build cannot enter a
// match. That keeps the enforcement in exactly one place.
//
// A robot may carry its own caps (`root.budget = { massKg, points }`) — for a
// class or an event with different rules. Otherwise DEFAULT_BUDGET applies.
// ─────────────────────────────────────────────────────────────────────────────

// PROVISIONAL — set this to your event's real rules before running a competition.
//
// Calibrated against the shipped presets as the app actually weighs them (real
// mesh volume, which is what combat uses): the 9-part 4-Wheel Chassis comes out
// at ~35 kg. A cap has to let an ordinary robot through, or pre-flight blocks
// every build out of the box and the feature is worse than useless. 60 kg
// leaves room to armour that robot in steel and still fight.
//
// Note the mass scale is larger than the class thresholds in CombatStats
// suggest (light < 2 kg, medium < 8 kg), so nearly every real build lands in
// `heavy`. That mismatch predates this file and is worth a look before anyone
// relies on the class label for matchmaking.
export const DEFAULT_BUDGET = { massKg: 60, points: 100 }

// What a part costs against the points cap. Weapons dominate; everything else
// is near-free, so points measure firepower rather than part count.
const WEAPON_POINTS = { autocannon: 30, shotgun: 24, rocket: 36, flame: 26 }
const PART_POINTS = 1

export function budgetFor(rootId) {
  const root = useSceneStore.getState().objects.find(o => o.id === rootId)
  const b = root?.budget
  return {
    massKg: Number.isFinite(b?.massKg) && b.massKg > 0 ? b.massKg : DEFAULT_BUDGET.massKg,
    points: Number.isFinite(b?.points) && b.points > 0 ? b.points : DEFAULT_BUDGET.points,
    custom: !!(b && (b.massKg || b.points)),
  }
}

export function pointsForPart(obj) {
  if (!obj) return 0
  if (isWeaponType(obj.type)) {
    const def = weaponForType(obj.type)
    return WEAPON_POINTS[def?.key] ?? 25
  }
  return PART_POINTS
}

/**
 * What this robot spends, against what it is allowed.
 *
 * `over` lists the caps actually exceeded — arenaReadiness blocks on it, the
 * Stats Card colours its bars from it.
 */
export function assessBudget(rootId) {
  const cap = budgetFor(rootId)
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  let mass = 0, points = 0, parts = 0, weapons = 0
  for (const id of assemblyMembers(rootId)) {
    const o = byId.get(id)
    if (!o) continue
    parts++
    mass += effectiveMass(o)
    points += pointsForPart(o)
    if (isWeaponType(o.type)) weapons++
  }
  const over = []
  if (mass > cap.massKg) over.push('mass')
  if (points > cap.points) over.push('points')
  return {
    cap, mass, points, parts, weapons, over,
    massFrac: cap.massKg > 0 ? mass / cap.massKg : 0,
    pointsFrac: cap.points > 0 ? points / cap.points : 0,
    legal: over.length === 0,
  }
}
