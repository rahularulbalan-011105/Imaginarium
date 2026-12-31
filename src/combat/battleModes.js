// ─────────────────────────────────────────────────────────────────────────────
// The three ways to play a battle. One simulation, one set of weapons, one
// damage model: a mode only decides whether the arena has pits and which ways
// of winning count. The browser (practice) and the battle server (online) both
// read this file, and both end a match through verdict() below.
// ─────────────────────────────────────────────────────────────────────────────

export const MODES = {
  PIT_ELIMINATION: {
    id: 'PIT_ELIMINATION', name: 'Pit Elimination',
    short: 'Push your opponent into a pit to win.',
    objective: 'Push your opponent into a pit!',
    pits: true, pitWin: true, koWin: false,
    // Nobody fell in: nobody won. A wreck is still a robot to be pushed in.
    timeout: 'draw', stalemate: 'draw',
  },
  KNOCKOUT_ONLY: {
    id: 'KNOCKOUT_ONLY', name: 'Knockout Only',
    short: 'Disable your opponent. No pits.',
    objective: 'Disable your opponent to win!',
    pits: false, pitWin: false, koWin: true,
    timeout: 'judges', stalemate: 'draw',
  },
  COMBINED: {
    id: 'COMBINED', name: 'Ultimate Battle',
    short: 'Win by knockout or pit elimination.',
    objective: 'Knock out your opponent or send them into a pit!',
    pits: true, pitWin: true, koWin: true,
    timeout: 'judges', stalemate: 'draw',
  },
}
// The arenas on offer. Each comes with its own way to win, so picking one picks
// the mode, and online both players agree on an arena by agreeing on its mode.
export const ARENAS = [
  { id: 'studio', name: 'Pit Arena', mode: 'COMBINED', hint: 'White studio with four pits. Win by knockout or pit.' },
  { id: 'cage', name: 'The Cage', mode: 'KNOCKOUT_ONLY', hint: 'Dark steel box with floor screws and no pits. Win by knockout.' },
]
export const arenaForMode = (mode) => ARENAS.find(a => a.mode === mode) || null
export const isCage = (mode) => arenaForMode(mode)?.id === 'cage'

export const MODE_IDS = Object.keys(MODES)
export const DEFAULT_MODE = 'COMBINED'
export const isMode = (id) => MODE_IDS.includes(id)
export const modeOf = (id) => MODES[id] || MODES[DEFAULT_MODE]

/** How a match ended, as words a child reads on the result screen. */
export const METHOD = {
  pit: 'Pit Elimination', knockout: 'Knockout', time: 'Time Limit', judges: "Judges' Decision",
  stalemate: 'Stalemate', referee: 'Referee', forfeit: 'Forfeit',
}

/**
 * Is it over? Called once per step, after the step's falls and knockouts are
 * known, so two things that happen in the same step are judged together.
 *
 * @param mode    a MODES entry (or its id)
 * @param robots  [{ id, out, ko, unable }]
 *                  out    — gone down a pit / out of the arena (the robot itself, never its debris)
 *                  ko     — knocked out (no core left, or counted out)
 *                  unable — cannot fight back any more (knocked out or powerless)
 * @param timeUp  the clock has run out
 * @returns { over: false } | { over: true, winner: id|null, method }
 *          method 'judges' means: let the judges' scorecard pick the winner.
 */
export function verdict(mode, robots, { timeUp = false } = {}) {
  const m = typeof mode === 'string' ? modeOf(mode) : mode || MODES[DEFAULT_MODE]
  const other = (r) => robots.find(x => x !== r)?.id ?? null
  if (m.pitWin) {
    const out = robots.filter(r => r.out)
    if (out.length >= 2) return { over: true, winner: null, method: 'pit' }        // both in the same step: a draw
    if (out.length === 1) return { over: true, winner: other(out[0]), method: 'pit' }
  }
  if (m.koWin) {
    const ko = robots.filter(r => r.ko && !r.out)
    if (ko.length >= 2) return { over: true, winner: null, method: 'knockout' }
    if (ko.length === 1) return { over: true, winner: other(ko[0]), method: 'knockout' }
  } else if (robots.length >= 2 && robots.every(r => r.unable)) {
    return { over: true, winner: null, method: 'stalemate' }
  }
  if (timeUp) return m.timeout === 'draw' ? { over: true, winner: null, method: 'time' } : { over: true, winner: null, method: 'judges' }
  return { over: false }
}
