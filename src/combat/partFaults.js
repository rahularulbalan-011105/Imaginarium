// ─────────────────────────────────────────────────────────────────────────────
// Parts fail gradually: before a motor or the board dies, it misbehaves.
//   damaged motor / wheel → that side keeps cutting out (more often when worse)
//   damaged controller    → the robot answers the stick late, and a badly hit
//                           one drops the signal for a moment
// Health is 0..1 (partHealthOf). Practice and the battle server both use this.
// Pure: no stores, no scene.
// ─────────────────────────────────────────────────────────────────────────────

const HURT = 0.9                       // above this a part behaves normally
const faulty = (h) => h > 0 && h < HURT

/** Power multiplier for one drive side right now. */
export function motorStutter(health, now, seed = 0) {
  if (!faulty(health)) return 1
  const cut = 70 + 400 * (HURT - health)                    // ms lost out of every 750
  return (now + seed * 290) % 750 < cut ? 0.15 : 1
}

export const controlDelayMs = (health) => (faulty(health) ? Math.round((1 - health) * 600) : 0)

const IDLE = { fwd: 0, turn: 0 }

/** The drive input the board actually acts on. Keeps a short history on `r`. */
export function lagInput(r, input, now, health) {
  const delay = controlDelayMs(health)
  if (!delay) { r.lag = null; return input }
  const buf = (r.lag ||= [])
  buf.push({ t: now, fwd: input.fwd || 0, turn: input.turn || 0 })
  while (buf.length > 1 && buf[1].t <= now - delay) buf.shift()
  if (health <= 0.65 && now % 2600 < 220) return { ...input, ...IDLE }       // signal dropped
  const past = buf[0].t <= now - delay ? buf[0] : IDLE
  return { ...input, fwd: past.fwd, turn: past.turn }
}

/** What to tell the player, or ''. `drive` = driveStateOf, `controller` = 0..1. */
export function faultText(drive, controller = 1) {
  const out = []
  if (faulty(controller)) out.push('Controls lagging')
  if (drive?.units) {
    const worst = Math.min(drive.left, drive.right)
    if (worst <= 0) out.push('One side not driving')
    else if (worst < HURT) out.push('Motor stuttering')
  }
  return out.join(' · ')
}
