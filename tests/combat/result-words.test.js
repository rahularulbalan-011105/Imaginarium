import { describe, it, expect } from 'vitest'
import { outcomeTitle, howItEnded, knockoutCause, fightNumbers, onlineTip } from '../../src/combat/resultWords.js'
import { nextStep, BattleAnalytics } from '../../src/combat/BattleAnalytics.js'

const base = { playerId: 'me', enemyId: 'bot', elapsed: 13, stats: { me: { dealt: 120.4, hits: 7, partsLost: 1 }, bot: { dealt: 340, hits: 12, partsLost: 0 } } }

describe('result title', () => {
  it('says who won in plain words', () => {
    expect(outcomeTitle({ ...base, outcome: 'victory' }, 'Ripper')).toBe('You win')
    expect(outcomeTitle({ ...base, outcome: 'defeat' }, 'Ripper_2')).toBe('Ripper wins')
    expect(outcomeTitle({ ...base, outcome: 'draw' }, 'Ripper')).toBe('Draw')
  })
})

describe('how it ended', () => {
  const at = (method, outcome = 'victory', elapsed = 13) => howItEnded({ method, outcome, elapsed })
  it('one short line for every ending', () => {
    expect(at('KNOCKOUT')).toBe('Knockout at 0:13')
    expect(at('PIT ELIMINATION')).toBe('Into the pit at 0:13')
    expect(at('TIME LIMIT', 'victory', 180)).toBe('Ahead when time ran out at 3:00')
    expect(at('TIME LIMIT', 'draw', 180)).toBe('Time ran out at 3:00')
    expect(at('STALEMATE', 'draw', 80)).toBe('Neither robot could finish it, after 1:20')
    expect(at("JUDGE'S DECISION", 'defeat', 180)).toBe("Judges' decision after 3:00")
    expect(at('REFEREE DECISION', 'victory', 80)).toBe("Referee's decision after 1:20")
    expect(at('FORFEIT', 'victory', 40)).toBe('Forfeit after 0:40')
    expect(at('OPPONENT LEFT')).toBe('The other player left')
  })
})

describe('knockout cause', () => {
  const ko = (outcome, loser, disabledBy) => ({ ...base, method: 'KNOCKOUT', outcome, report: { [loser]: { telemetry: { disabledBy } } } })
  it('names the part that took the robot out, even with health left', () => {
    expect(knockoutCause(ko('defeat', 'me', 'drive'), 'Ripper')).toBe('Your drive motor broke')
    expect(knockoutCause(ko('defeat', 'me', 'power'), 'Ripper')).toBe('Your battery was destroyed')
    expect(knockoutCause(ko('victory', 'bot', 'controller'), 'Ripper')).toBe("Ripper's controller was destroyed")
  })
  it('otherwise it ran out of health', () => {
    expect(knockoutCause(ko('defeat', 'me', undefined), 'Ripper')).toBe('Your robot ran out of health')
    expect(knockoutCause(ko('victory', 'bot', undefined), 'Ripper')).toBe('Ripper ran out of health')
  })
  it('says nothing it does not know', () => {
    expect(knockoutCause({ ...base, method: 'KNOCKOUT', outcome: 'defeat' }, 'Ripper')).toBe(null)   // online: no report
    expect(knockoutCause({ ...ko('defeat', 'me', 'drive'), method: 'PIT ELIMINATION' }, 'Ripper')).toBe(null)
  })
  it('the analytics remember what disabled a robot', () => {
    const a = new BattleAnalytics(['me']); a.onDisabled('me', 'drive', 13)
    expect(a.finish(13).me.disabledBy).toBe('drive')
  })
})

describe('the fight in numbers', () => {
  it('reads both robots from result.stats', () => {
    expect(fightNumbers(base)).toEqual([
      { label: 'Damage dealt', you: 120, them: 340 },
      { label: 'Hits landed', you: 7, them: 12 },
      { label: 'Parts lost', you: 1, them: 0 },
    ])
  })
})

describe('tips', () => {
  it('never says "Try a harder opponent" after beating the hardest one', () => {
    expect(nextStep([], { armed: true, won: true, hardest: true })).not.toMatch(/harder opponent/)
    expect(nextStep([], { armed: true, won: true, hardest: false })).toMatch(/harder opponent/)
  })
  it('never says "Nothing broke" when parts were lost', () => {
    for (const won of [true, false]) expect(nextStep([], { armed: true, won, partsLost: 2 })).toMatch(/lost 2 parts/)
    expect(nextStep([{ level: 'ok', key: 'ok', fix: 'Nothing broke. Try a harder opponent.' }], { armed: true, won: true, partsLost: 1 })).not.toMatch(/Nothing broke/)
  })
  it('a friend battle shows a tip only when the numbers prove it', () => {
    expect(onlineTip(base)).toMatch(/lost 1 part/)
    expect(onlineTip({ ...base, stats: { me: { partsLost: 0 } } })).toBe(null)
  })
})
