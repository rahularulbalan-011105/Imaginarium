import { assessFairness, capsFor, pointsForPart, RULESETS } from './fairnessRules.js'

// ─────────────────────────────────────────────────────────────────────────────
// Build budget — the two headline fairness numbers (weight and firepower).
//
// This file used to own the rules. It no longer does: `fairnessRules.js` holds
// the full rulesets and every cap, so there is exactly one place that decides
// whether a build is legal. What stays here is the shape the rest of the app
// already reads — `assessBudget(rootId)` → { cap, mass, points, over, … } — so
// CombatStats' stats card and arenaReadiness did not have to change.
//
// Mass is the physical limit, points are the loadout limit. See fairnessRules
// for the other five caps (weapons, parts, armour layers, wheels, dimensions)
// and for the measured note on why the default ruleset has no weight cap.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The two headline numbers, for tests and for display. Standard does not cap
 * weight, so `massKg` here is only the full-scale mark of the weight bar.
 */
export const DEFAULT_BUDGET = {
  massKg: 60,
  points: RULESETS.standard.caps.points,
}

export { pointsForPart }

/** The mass / points caps in force for one robot. */
export function budgetFor(rootId) {
  const c = capsFor(rootId)
  return {
    massKg: c.massKg ?? Infinity,
    points: c.points ?? Infinity,
    custom: !!c.custom,
    ruleset: c.ruleset,
    rulesetLabel: c.rulesetLabel,
  }
}

/**
 * What this robot spends against what it is allowed.
 *
 * `over` lists the caps actually exceeded — arenaReadiness blocks on it, the
 * Stats Card colours its bars from it. The full violation list (with the exact
 * message for each) rides along as `violations`.
 */
export function assessBudget(rootId) {
  const f = assessFairness(rootId)
  return {
    cap: {
      massKg: f.caps.massKg ?? Infinity,
      points: f.caps.points ?? Infinity,
      custom: !!f.caps.custom,
      ruleset: f.caps.ruleset,
      rulesetLabel: f.caps.rulesetLabel,
    },
    mass: f.mass, points: f.points, parts: f.parts, weapons: f.weapons,
    massFrac: f.massFrac, pointsFrac: f.pointsFrac,
    over: f.over, legal: f.legal,
    violations: f.violations,
    fairness: f,
  }
}
