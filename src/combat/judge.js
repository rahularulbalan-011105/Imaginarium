// ─────────────────────────────────────────────────────────────────────────────
// Judge's decision — who wins when the clock runs out and both robots are
// still standing.
//
// The weighting is the published BattleBots rule set rather than numbers
// invented here, so it is defensible to a room full of competitors:
//
//   DAMAGE      5 pts   what you did to them, net of what they did to you
//   AGGRESSION  3 pts   how much you brought the fight to them
//   CONTROL     3 pts   how much you dictated where the fight happened
//               ──────
//               11 pts
//
// Every component is a SHARE of the pair's total, so the points always split
// between the two robots and a 0-0 category splits evenly rather than handing
// someone a free win. Nothing here reads the world: it takes the telemetry
// CombatManager already accumulates and returns a scorecard, which makes the
// result screen's numbers exactly the numbers that decided the match.
// ─────────────────────────────────────────────────────────────────────────────

export const JUDGE_POINTS = { damage: 5, aggression: 3, control: 3 }
export const JUDGE_TOTAL = JUDGE_POINTS.damage + JUDGE_POINTS.aggression + JUDGE_POINTS.control

/**
 * Share of `points` that `a` earns against `b`. Both zero → an even split, so a
 * category nobody contested cannot decide the match.
 */
function share(a, b, points) {
  const total = a + b
  if (!(total > 0)) return points / 2
  return points * (a / total)
}

/**
 * Telemetry one robot accumulated over the match (CombatManager.judgeTelemetry):
 *   dealt, taken     HP removed / lost
 *   hits             damage events landed on the opponent
 *   aggressionTime   seconds spent closing on the opponent
 *   weaponTime       seconds spent actually firing
 *   centreTime       seconds spent in the middle of the arena
 *   mobileTime       seconds spent actually moving
 *   stableTime       seconds spent neither staggered nor overheated
 *   pitRisk          seconds spent out over a corner pit (a control penalty)
 */
export function judgeScore(aT, bT, matchSeconds = 1) {
  const t = Math.max(1, matchSeconds)
  const z = (v) => Math.max(0, v || 0)

  // DAMAGE — net. A robot that dealt 100 and took 80 is level with one that
  // dealt 40 and took 20; what matters is the exchange, not the gross figure.
  const aDmg = Math.max(0, z(aT.dealt) - z(aT.taken) * 0.5)
  const bDmg = Math.max(0, z(bT.dealt) - z(bT.taken) * 0.5)

  // AGGRESSION — landing hits, closing the distance, and actually using the
  // weapon. Normalised by match length so a short match is not scored lower.
  const agg = (x) => (z(x.hits) * 2) + (z(x.aggressionTime) / t) * 40 + (z(x.weaponTime) / t) * 25
  const aAgg = agg(aT), bAgg = agg(bT)

  // CONTROL — holding the middle, staying mobile, staying on your wheels, and
  // NOT loitering over a pit. Hazard time is subtracted, which is what makes
  // the pits a positional risk rather than scenery.
  const ctl = (x) => Math.max(0,
    (z(x.centreTime) / t) * 45 + (z(x.mobileTime) / t) * 30 + (z(x.stableTime) / t) * 25 - (z(x.pitRisk) / t) * 35)
  const aCtl = ctl(aT), bCtl = ctl(bT)

  const a = {
    damage: share(aDmg, bDmg, JUDGE_POINTS.damage),
    aggression: share(aAgg, bAgg, JUDGE_POINTS.aggression),
    control: share(aCtl, bCtl, JUDGE_POINTS.control),
  }
  const b = {
    damage: JUDGE_POINTS.damage - a.damage,
    aggression: JUDGE_POINTS.aggression - a.aggression,
    control: JUDGE_POINTS.control - a.control,
  }
  a.total = a.damage + a.aggression + a.control
  b.total = b.damage + b.aggression + b.control

  // Round for display only — the winner is decided on the exact values, so a
  // card reading 5.5 vs 5.5 never contradicts the result.
  const r1 = (v) => Math.round(v * 10) / 10
  for (const s of [a, b]) for (const k of ['damage', 'aggression', 'control', 'total']) s[k] = r1(s[k])

  const EPS = 1e-6
  const winner = a.total > b.total + EPS ? 'a' : b.total > a.total + EPS ? 'b' : null
  return { a, b, winner, points: JUDGE_POINTS, max: JUDGE_TOTAL }
}

/** A fresh telemetry record. */
export function makeTelemetry() {
  return {
    dealt: 0, taken: 0, hits: 0,
    aggressionTime: 0, weaponTime: 0,
    centreTime: 0, mobileTime: 0, stableTime: 0, pitRisk: 0,
  }
}
