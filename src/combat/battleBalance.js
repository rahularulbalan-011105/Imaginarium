// ─────────────────────────────────────────────────────────────────────────────
// Battle balance: every number that sets how fast a fight goes, in one place.
//
// The browser (practice) and the battle server (online) both read this file, so
// a robot hits exactly as hard in both. Tuned with the match harness in
// tests/balance (real matches on the server's simulation, measured, not guessed):
//
//   BALANCE=1 npx vitest run tests/balance
//
// Change a number, run that, compare the match lengths. Nothing here is shown to
// players.
// ─────────────────────────────────────────────────────────────────────────────

export const BALANCE = {
  version: 1,
  matchSeconds: 180,

  // Every weapon hit and every ram is multiplied by this.
  damage: 0.75,
  // Per weapon, on top of that: evens out how hard each one hits over a fight,
  // so no single weapon wins every match-up. 1 = as the weapon was designed.
  weapon: {
    'vertical-spinner': 0.75,
    'horizontal-bar-spinner': 0.7,
    'horizontal-disc-spinner': 0.85,
    'drum-spinner': 0.75,
    eggbeater: 0.85,
    hammer: 1.25,
    'pickaxe-sting': 1.3,
    'hammer-saw': 1.2,
    flipper: 1.5,
    'lifter-forks': 1,
    'crusher-jaw': 1.3,
    'grabber-claws': 1,
  },
  // Ramming (robot body into robot body).
  ram: 0.5,
  // No single hit, after all of the above, takes more than this.
  maxPerHit: 40,

  // A weapon wears itself out hitting things: this share of the damage it deals
  // goes into its own moving parts (not the robot's health). Spinners and
  // hammers slowly lose effectiveness, and can break, over a long fight.
  selfWear: 0.45,
  // Counted out: how long a robot may stay helpless. A robot on its back can
  // still press Recover, so it gets longer than one with no power left.
  knockout: { powerless: 10, overturned: 20 },

  // How well a damaged weapon still works, by its health (0..1).
  stages: [
    { at: 0.76, name: 'Ready', effect: 1 },
    { at: 0.51, name: 'Damaged', effect: 0.85 },
    { at: 0.26, name: 'Damaged', effect: 0.7 },
    { at: 0.01, name: 'Critical', effect: 0.5 },
    { at: 0, name: 'Disabled', effect: 0 },
  ],
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)

/** A weapon's hit, after balance. `amounts` = { armor, core } as the weapon designs it. */
export function balanceHit(weaponId, amounts, health = 1) {
  const k = BALANCE.damage * (BALANCE.weapon[weaponId] ?? 1) * weaponEffect(health)
  let armor = (amounts.armor || 0) * k, core = (amounts.core || 0) * k
  const total = armor + core
  if (total > BALANCE.maxPerHit) { const s = BALANCE.maxPerHit / total; armor *= s; core *= s }
  return { armor, core }
}

/** A ram, after balance. */
export const balanceRam = (dmg) => Math.min(BALANCE.maxPerHit, Math.round(dmg * BALANCE.ram))

/** The stage a weapon is at, by its health 0..1. */
export function weaponStage(health) {
  for (const s of BALANCE.stages) if (health >= s.at) return s
  return BALANCE.stages[BALANCE.stages.length - 1]
}
/** Seconds of being helpless that count a robot out. */
export const koSecondsFor = (powerDown) => (powerDown ? BALANCE.knockout.powerless : BALANCE.knockout.overturned)

export const weaponEffect = (health) => (health <= 0 ? 0 : weaponStage(clamp(health, 0, 1)).effect)
