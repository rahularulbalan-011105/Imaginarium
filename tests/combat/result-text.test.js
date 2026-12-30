import { describe, it, expect } from 'vitest'
import { howItEnded, resultTitle } from '../../src/combat/resultText.js'

const end = (method, outcome, elapsed) => howItEnded({ method, outcome, elapsed })

describe('the result screen says who won and how', () => {
  it('names the winner', () => {
    expect(resultTitle({ outcome: 'victory' }, 'Ripper')).toBe('You win')
    expect(resultTitle({ outcome: 'defeat' }, 'Ripper')).toBe('Ripper wins')
    expect(resultTitle({ outcome: 'draw' }, 'Ripper')).toBe('Draw')
  })
  it('has one line for every ending', () => {
    expect(end('KNOCKOUT', 'defeat', 13)).toBe('Knockout at 0:13')
    expect(end('PIT ELIMINATION', 'victory', 13)).toBe('Into the pit at 0:13')
    expect(end('TIME LIMIT', 'victory', 180)).toBe('Ahead when time ran out at 3:00')
    expect(end('TIME LIMIT', 'draw', 180)).toBe('Time ran out at 3:00')
    expect(end('STALEMATE', 'draw', 80)).toBe('Neither robot could finish it, after 1:20')
    expect(end("JUDGE'S DECISION", 'victory', 180)).toBe("Judges' decision after 3:00")
    expect(end('REFEREE DECISION', 'defeat', 80)).toBe("Referee's decision after 1:20")
    expect(end('FORFEIT', 'victory', 40)).toBe('Forfeit after 0:40')
    expect(end('OPPONENT LEFT', 'victory', 40)).toBe('The other player left')
    expect(end('PIT ELIMINATION', 'draw', 13)).toBe('Both robots went into the pit at 0:13')
    expect(end('KNOCKOUT', 'draw', 13)).toBe('Both robots were knocked out at 0:13')
  })
})
