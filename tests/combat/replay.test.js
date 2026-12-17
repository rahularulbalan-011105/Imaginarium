import { describe, it, expect, vi } from 'vitest'
import { ReplayPlayer, isReplayBundle, replayFileName, REPLAY_VERSION, REPLAY_HZ } from '../../src/combat/replay.js'
import { mulberry32, seedFrom, combatRandom } from '../../src/combat/rng.js'

// A bundle shaped exactly like ReplayRecorder.finish() produces.
const frame = (t, a, b) => ({ t, r: [
  { id: 'A', p: a.p, q: a.q, i: a.i ?? [1, 0, 0, 0, 0] },
  { id: 'B', p: b.p, q: b.q, i: b.i ?? [0, 0, 0, 0, 0] },
] })

const bundle = (frames, duration) => ({
  version: REPLAY_VERSION, id: 'r1', recordedAt: '2026-11-30T10:00:00.000Z',
  seed: 123, hz: REPLAY_HZ, duration, robots: [{ id: 'A', name: 'Alpha' }, { id: 'B', name: 'Beta' }],
  meta: {}, result: null, design: {}, frames,
})

const FLAT = [0, 0, 0, 1]
const simple = bundle([
  frame(0, { p: [0, 1, 0], q: FLAT }, { p: [10, 1, 0], q: FLAT }),
  frame(1, { p: [10, 1, 0], q: FLAT }, { p: [0, 1, 0], q: FLAT }),
], 1)

describe('seeded randomness', () => {
  it('the same seed gives the same sequence', () => {
    const a = mulberry32(42), b = mulberry32(42)
    for (let i = 0; i < 50; i++) expect(a()).toBe(b())
  })

  it('different seeds diverge', () => {
    const a = mulberry32(1), b = mulberry32(2)
    expect(Array.from({ length: 8 }, a)).not.toEqual(Array.from({ length: 8 }, b))
  })

  it('a string seed is stable', () => {
    expect(seedFrom('room-ABCD')).toBe(seedFrom('room-ABCD'))
    expect(seedFrom('a')).not.toBe(seedFrom('b'))
  })

  // Separate streams are the point: adding a draw in one system must not shift
  // the numbers every other system sees, or old replays stop matching.
  it('one stream is unaffected by draws on another', () => {
    combatRandom.reset(7)
    const before = [combatRandom.next('damage'), combatRandom.next('damage')]
    combatRandom.reset(7)
    combatRandom.next('weapon'); combatRandom.next('weapon'); combatRandom.next('weapon')
    const after = [combatRandom.next('damage'), combatRandom.next('damage')]
    expect(after).toEqual(before)
  })

  it('reseeding replays the same match randomness', () => {
    combatRandom.reset(99)
    const a = [combatRandom.next('weapon'), combatRandom.spread('weapon', 1)]
    combatRandom.reset(99)
    expect([combatRandom.next('weapon'), combatRandom.spread('weapon', 1)]).toEqual(a)
  })

  it('stays inside its documented ranges', () => {
    combatRandom.reset(5)
    for (let i = 0; i < 200; i++) {
      const v = combatRandom.next('x')
      expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1)
      expect(Math.abs(combatRandom.spread('y', 2))).toBeLessThanOrEqual(2)
    }
  })
})

describe('replay playback', () => {
  it('recognises a real bundle and rejects anything else', () => {
    expect(isReplayBundle(simple)).toBe(true)
    expect(isReplayBundle(null)).toBe(false)
    expect(isReplayBundle({ version: 999, frames: [], robots: [] })).toBe(false)
    expect(isReplayBundle({ version: REPLAY_VERSION })).toBe(false)
  })

  it('gives the first pose at t=0 and the last at the end', () => {
    const p = new ReplayPlayer(simple)
    expect(p.sample().A.p.x).toBeCloseTo(0, 5)
    p.seek(1)
    expect(p.sample().A.p.x).toBeCloseTo(10, 5)
  })

  // Playback must not be tied to the rate it was recorded at.
  it('interpolates between recorded frames', () => {
    const p = new ReplayPlayer(simple)
    p.seek(0.5)
    const s = p.sample()
    expect(s.A.p.x).toBeCloseTo(5, 3)
    expect(s.B.p.x).toBeCloseTo(5, 3)
  })

  it('advances with dt and honours speed', () => {
    const p = new ReplayPlayer(simple)
    p.speed = 2
    p.advance(0.25)
    expect(p.t).toBeCloseTo(0.5, 5)
  })

  it('stops at the end rather than running past it', () => {
    const p = new ReplayPlayer(simple)
    p.advance(99)
    expect(p.t).toBe(simple.duration)
    expect(p.playing).toBe(false)
  })

  it('pausing freezes time', () => {
    const p = new ReplayPlayer(simple)
    p.playing = false
    p.advance(0.5)
    expect(p.t).toBe(0)
  })

  // Scrubbing backwards is the case a forward-walking cursor gets wrong.
  it('scrubs backwards correctly', () => {
    const p = new ReplayPlayer(simple)
    p.seek(0.9); p.sample()
    p.seek(0.1)
    expect(p.sample().A.p.x).toBeCloseTo(1, 3)
  })

  it('clamps a seek outside the match', () => {
    const p = new ReplayPlayer(simple)
    p.seek(-5); expect(p.t).toBe(0)
    p.seek(500); expect(p.t).toBe(simple.duration)
  })

  it('carries the inputs that were recorded', () => {
    const s = new ReplayPlayer(simple).sample()
    expect(s.A.i).toEqual([1, 0, 0, 0, 0])
  })

  it('survives an empty or single-frame bundle', () => {
    expect(new ReplayPlayer(bundle([], 0)).sample()).toBe(null)
    const one = bundle([frame(0, { p: [1, 1, 1], q: FLAT }, { p: [2, 2, 2], q: FLAT })], 0)
    expect(new ReplayPlayer(one).sample().A.p.x).toBe(1)
  })

  it('keeps quaternions normalised through interpolation', () => {
    const turn = bundle([
      frame(0, { p: [0, 0, 0], q: [0, 0, 0, 1] }, { p: [0, 0, 0], q: FLAT }),
      frame(1, { p: [0, 0, 0], q: [0, 0.707, 0, 0.707] }, { p: [0, 0, 0], q: FLAT }),
    ], 1)
    const p = new ReplayPlayer(turn)
    p.seek(0.5)
    const q = p.sample().A.q
    expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 5)
  })

  it('names the file after the fighters', () => {
    expect(replayFileName(simple)).toMatch(/Alpha vs Beta/)
    expect(replayFileName(simple)).toMatch(/\.json$/)
  })
})
