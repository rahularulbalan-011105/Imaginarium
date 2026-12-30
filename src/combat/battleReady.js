// ─────────────────────────────────────────────────────────────────────────────
// Battle readiness, in words a child can act on.
//
// Spec §23: show only actionable, child-friendly messages, and "do not display
// engineering diagnostics by default". `arenaReadiness.assessRobot` stays the
// authority on whether a robot may fight — this module does not re-decide that.
// It answers a different question: of everything that is wrong, what is the ONE
// thing to tell the player, and which button fixes it?
//
// It is built from assessRobot's STRUCTURED fields (parts, weapons, drive,
// fairness) rather than by pattern-matching its messages, so rewording a
// diagnostic cannot silently break the friendly copy.
//
// `blocking` here mirrors assessRobot's own verdict. Nothing in this file can
// let a robot into the arena that the readiness gate refused, or keep out one
// it allowed — a mismatch would be the worst kind of bug, so the flag is
// copied, never recomputed.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param assessed the object assessRobot() returns
 * @returns { ready, blocking, headline, detail, fix } — `fix` is a hint for the
 *          UI about which action resolves it ('pick' | 'build' | 'drive' |
 *          'weapon' | 'size' | 'none').
 */
export function battleReadiness(assessed) {
  const blocking = assessed?.level === 'invalid'

  // No robot at all. The only case where the fix is outside the robot.
  if (!assessed?.id) {
    return {
      ready: false, blocking: true, fix: 'pick',
      headline: 'Pick a robot to battle with',
      detail: 'Build one in the editor, then choose it here.',
    }
  }

  // A fairness cap is a hard stop and already carries an exact message; it is
  // the one place we surface the technical text, because "too big" without a
  // number is not actionable.
  const violation = assessed.fairness?.violations?.[0]
  if (violation) {
    return {
      ready: false, blocking: true, fix: 'size',
      headline: friendlyCap(violation.cap),
      detail: violation.msg,
    }
  }

  // Any other hard failure: show the first, as given.
  if (blocking) {
    const first = (assessed.issues || []).find(i => i.level === 'invalid')
    return {
      ready: false, blocking: true, fix: 'build',
      headline: 'This robot cannot battle yet',
      detail: first?.msg || 'Something about this robot is not valid.',
    }
  }

  // ── Not blocking, but worth saying ───────────────────────────────────────
  // A single part is a brick: legal, but it will lose and the player will not
  // know why.
  if ((assessed.parts || 0) < 2) {
    return {
      ready: true, blocking: false, fix: 'build',
      headline: 'Add some parts to your robot',
      detail: 'One block can fight, but a robot with wheels, armour and a weapon does much better.',
    }
  }

  if (assessed.drive && !assessed.drive.wheels) {
    return {
      ready: true, blocking: false, fix: 'drive',
      headline: 'Add a motor to move your robot',
      detail: 'Without wheels or motors it can still be pushed around, but it cannot drive itself.',
    }
  }

  if (!(assessed.weapons || []).length) {
    return {
      ready: true, blocking: false, fix: 'weapon',
      headline: 'Add a weapon to fight back',
      detail: 'You can still ram, but a weapon does far more.',
    }
  }

  return {
    ready: true, blocking: false, fix: 'none',
    headline: 'Your robot is ready!',
    detail: null,
  }
}

// A cap name (as checkCaps reports it, or the ruleset's own key for it), as something a child would say. The exact numbers stay in the
// detail line underneath.
function friendlyCap(cap) {
  switch (cap) {
    case 'mass':
    case 'massKg':                 return 'Your robot is too heavy'
    case 'dimensions':
    case 'maxDimensions':           return 'Your robot is too large'
    case 'weapons':
    case 'maxWeapons':
    case 'duplicateWeapon':      return 'Too many weapons'
    case 'parts':
    case 'maxTotalParts':
    case 'objects':              return 'Too many parts'
    case 'armorPlates':
    case 'maxArmorPlatesPerSide':          return 'Too much armour on one side'
    case 'wheels':
    case 'maxWheels':
    case 'motors':               return 'Too many wheels or motors'
    case 'points':               return 'Your robot is too powerful for these rules'
    default:                     return 'Your robot does not fit the rules'
  }
}

/** Where the "fix it" button should send the player. */
export const FIX_TARGET = {
  pick:   { label: 'Build a robot', panel: 'library' },
  build:  { label: 'Edit robot',    panel: 'library' },
  drive:  { label: 'Add a motor',   panel: 'electronics' },
  weapon: { label: 'Add a weapon',  panel: 'library' },
  size:   { label: 'Edit robot',    panel: 'properties' },
  none:   null,
}
