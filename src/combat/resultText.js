// The words on the result screen. Pure: `result` is what CombatManager._finish makes.

const clock = (s) => `${Math.floor((s || 0) / 60)}:${String(Math.floor(s || 0) % 60).padStart(2, '0')}`

export function resultTitle(result, opponentName) {
  if (result.outcome === 'victory') return 'You win'
  return result.outcome === 'defeat' ? `${opponentName} wins` : 'Draw'
}

/** One short line: how the fight ended, and when. */
export function howItEnded({ method = '', outcome, elapsed }) {
  const at = clock(elapsed), draw = outcome === 'draw'
  if (/LEFT/.test(method)) return 'The other player left'
  if (/FORFEIT/.test(method)) return `Forfeit after ${at}`
  if (/JUDGE/.test(method)) return `Judges' decision after ${at}`
  if (/REFEREE/.test(method)) return `Referee's decision after ${at}`
  if (/STALEMATE/.test(method)) return `Neither robot could finish it, after ${at}`
  if (/PIT|RING/.test(method)) return draw ? `Both robots went into the pit at ${at}` : `Into the pit at ${at}`
  if (/TIME/.test(method)) return draw ? `Time ran out at ${at}` : `Ahead when time ran out at ${at}`
  return draw ? `Both robots were knocked out at ${at}` : `Knockout at ${at}`
}
