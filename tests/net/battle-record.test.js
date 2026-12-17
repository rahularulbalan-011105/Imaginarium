import { describe, it, expect, beforeEach } from 'vitest'
import { recordResult, roomScore, totalRecord } from '../../src/managers/net/battleRecord.js'

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) } }
const where = { me: 'a', them: 'b', code: 'ABC' }

describe('friend battle record', () => {
  beforeEach(() => { globalThis.localStorage = memory(); globalThis.sessionStorage = memory() })

  it('counts wins, losses and draws', () => {
    recordResult({ match: '1', winner: 'a' }, where)
    recordResult({ match: '2', winner: 'b' }, where)
    recordResult({ match: '3', winner: null }, where)
    expect(roomScore('ABC', 'b')).toEqual({ wins: 1, losses: 1, draws: 1 })
    expect(totalRecord()).toEqual({ wins: 1, losses: 1, draws: 1 })
  })

  it('counts a repeated result once', () => {
    recordResult({ match: '1', winner: 'a' }, where)
    recordResult({ match: '1', winner: 'a' }, where)
    expect(totalRecord().wins).toBe(1)
  })

  it('starts a new room score for a new friend and keeps the total', () => {
    recordResult({ match: '1', winner: 'a' }, where)
    expect(roomScore('ABC', 'c')).toEqual({ wins: 0, losses: 0, draws: 0 })
    expect(totalRecord().wins).toBe(1)
  })
})
