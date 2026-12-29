// ─────────────────────────────────────────────────────────────────────────────
// How a fast spinner is DRAWN. Pure logic, no physics.
//
// A screen shows only 20–60 pictures a second. A two-ended bar at full speed
// turns 30–90° between two of them and looks the same every 180°, so the eye
// cannot tell which way it went: it seems to jump from side to side, and a drum
// with six rows of teeth seems to turn backwards. Here the drawn blade always
// moves a readable part of its own pattern FORWARD each frame. At low speed it
// is exactly the simulated angle, which is when a bar is solid only where it is.
// ─────────────────────────────────────────────────────────────────────────────

const TURN = Math.PI * 2
const READABLE = 0.3          // of one repeat of the pattern: under a half, or it reads as backwards
const mod = (a, n) => ((a % n) + n) % n

/**
 * The turn to draw for a true turn of `step` rad. `fold` = how often the blade's busiest
 * clear pattern repeats in a turn: a disc with 3 teeth and 5 holes is 5, or its holes flick.
 */
export function seenStep(step, fold = 1) {
  return Math.min(step, (TURN / fold) * READABLE)
}

/**
 * The next angle to draw. `drawn` = the last one, `angle` = the simulated one,
 * `step` = how far it really turned since. Falls back in line with the simulated
 * angle (to within one repeat, which looks identical) once it is slow enough to follow.
 */
export function drawnAngle(drawn, angle, step, fold = 1) {
  const P = TURN / fold, max = P * READABLE
  if (step >= max) return mod(drawn + seenStep(step, fold), TURN)
  const behind = mod(angle - drawn, P)
  if (behind > P - 1e-3) return drawn                 // rounding: already there
  return mod(drawn + Math.min(behind, max), TURN)
}

/** 0..1: how much of the blade has become a blur, from its share of full speed. */
export const blurAmount = (frac) => Math.max(0, Math.min(1, (frac - 0.2) / 0.5))
