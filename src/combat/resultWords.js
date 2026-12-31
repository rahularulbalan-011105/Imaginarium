// ─────────────────────────────────────────────────────────────────────────────
// The words on the result scoreboard: who won, how it ended, what caused a
// knockout, and the fight in numbers. Pure: reads the `result` CombatManager
// leaves in combatStore (and the battle server's result, mapped the same way).
// ─────────────────────────────────────────────────────────────────────────────

import { fmtT } from './BattleAnalytics.js'

/** A robot's name without the editor's "_3" suffix. */
export const plainName = (n) => String(n || '').replace(/_\d+$/, '').replace(/_/g, ' ').trim()

/** "You win", "Ripper wins" or "Draw". */
export function outcomeTitle(result, opponentName) {
  if (!result || result.outcome === 'draw') return 'Draw'
  if (result.outcome === 'victory') return 'You win'
  return `${plainName(opponentName) || 'Your opponent'} wins`
}

/** One short line: how the fight ended, and when. */
export function howItEnded(result) {
  const m = String(result?.method || '').toUpperCase()
  const t = fmtT(result?.elapsed || 0)
  const won = result?.outcome !== 'draw'
  if (/LEFT/.test(m)) return 'The other player left'
  if (/PIT|RING/.test(m)) return `Into the pit at ${t}`
  if (/STALEMATE/.test(m)) return `Neither robot could finish it, after ${t}`
  if (/JUDGE/.test(m)) return `Judges' decision after ${t}`
  if (/REFEREE/.test(m)) return `Referee's decision after ${t}`
  if (/FORFEIT/.test(m)) return `Forfeit after ${t}`
  if (/TIME/.test(m)) return won ? `Ahead when time ran out at ${t}` : `Time ran out at ${t}`
  return `Knockout at ${t}`
}

// What a disabled robot lost, as BattleAnalytics.onDisabled records it.
const LOST = {
  drive: ['drive motor broke', 'drive motor broke'],
  power: ['battery was destroyed', 'battery was destroyed'],
  controller: ['controller was destroyed', 'controller was destroyed'],
  'power and controller': ['battery and controller were destroyed', 'battery and controller were destroyed'],
}

/**
 * Why the knocked-out robot went out, e.g. "Your drive motor broke" or
 * "Ripper ran out of health". null when the fight did not end in a knockout or
 * the game does not know (an online fight sends no report).
 */
export function knockoutCause(result, opponentName) {
  if (!result || result.outcome === 'draw' || !/KNOCKOUT|^$/.test(String(result.method || '').toUpperCase())) return null
  const mine = result.outcome === 'defeat'
  const loserId = mine ? result.playerId : result.enemyId
  const tel = result.report?.[loserId]?.telemetry
  if (!tel) return null
  const opp = plainName(opponentName) || 'Your opponent'
  const lost = LOST[tel.disabledBy]
  if (lost) return mine ? `Your ${lost[0]}` : `${opp}'s ${lost[1]}`
  return mine ? 'Your robot ran out of health' : `${opp} ran out of health`
}

/** The table under "The fight in numbers": [{ label, you, them }]. */
export function fightNumbers(result) {
  const you = result?.stats?.[result?.playerId] || {}
  const them = result?.stats?.[result?.enemyId] || {}
  const n = (v) => Math.max(0, Math.round(Number(v) || 0))
  return [
    { label: 'Damage dealt', you: n(you.dealt), them: n(them.dealt) },
    { label: 'Hits landed', you: n(you.hits), them: n(them.hits) },
    { label: 'Parts lost', you: n(you.partsLost), them: n(them.partsLost) },
  ]
}

/**
 * The one tip for a friend battle. The battle server sends numbers, not a
 * report, so say only what those numbers prove; otherwise say nothing.
 */
export function onlineTip(result) {
  const lost = Math.round(Number(result?.stats?.[result?.playerId]?.partsLost) || 0)
  if (lost > 0) return `Your robot lost ${lost} ${lost === 1 ? 'part' : 'parts'}. Fix ${lost === 1 ? 'it' : 'them'} on more firmly, or put a plate in front.`
  return null
}
