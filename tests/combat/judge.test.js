import { describe, it, expect } from 'vitest'
import { judgeScore, makeTelemetry, JUDGE_POINTS, JUDGE_TOTAL } from '../../src/combat/judge.js'
import { isRingOut, overPit, floorSlabs, pitCenters, PIT_INNER, ARENA_HALF, PIT_FALL_Y } from '../../src/combat/arenaLayout.js'

const T = (over = {}) => ({ ...makeTelemetry(), ...over })

describe("judge's decision", () => {
  it('always splits exactly 11 points between the two robots', () => {
    const { a, b } = judgeScore(T({ dealt: 90, hits: 12, centreTime: 60 }), T({ dealt: 20, hits: 3 }), 180)
    expect(a.total + b.total).toBeCloseTo(JUDGE_TOTAL, 1)
    expect(JUDGE_TOTAL).toBe(11)
    expect(JUDGE_POINTS).toEqual({ damage: 5, aggression: 3, control: 3 })
  })

  // A category nobody contested must not hand anyone a free win.
  it('an uncontested category splits evenly', () => {
    const { a, b } = judgeScore(T(), T(), 180)
    expect(a.total).toBeCloseTo(5.5, 1)
    expect(b.total).toBeCloseTo(5.5, 1)
    expect(a.winner).toBeUndefined()
    expect(judgeScore(T(), T(), 180).winner).toBe(null)   // a genuine draw
  })

  it('the robot that did more damage wins a damage-only match', () => {
    const r = judgeScore(T({ dealt: 200 }), T({ dealt: 50 }), 180)
    expect(r.winner).toBe('a')
    expect(r.a.damage).toBeGreaterThan(r.b.damage)
  })

  // Net, not gross: taking damage back has to cost you.
  it('damage is net — taking a beating erodes the points for giving one', () => {
    const clean = judgeScore(T({ dealt: 100, taken: 0 }), T({ dealt: 60, taken: 0 }), 180)
    const messy = judgeScore(T({ dealt: 100, taken: 160 }), T({ dealt: 60, taken: 0 }), 180)
    expect(messy.a.damage).toBeLessThan(clean.a.damage)
  })

  it('damage outweighs the other two, as the rule set intends', () => {
    // A robot that only did damage beats one that only held the centre.
    const r = judgeScore(T({ dealt: 150 }), T({ centreTime: 170, mobileTime: 170, stableTime: 170 }), 180)
    expect(r.winner).toBe('a')
  })

  it('aggression counts hits, closing and weapon time', () => {
    const r = judgeScore(T({ hits: 20, aggressionTime: 120, weaponTime: 60 }), T(), 180)
    expect(r.a.aggression).toBeGreaterThan(r.b.aggression)
    expect(r.a.aggression).toBeLessThanOrEqual(JUDGE_POINTS.aggression)
  })

  // The pits have to be a positional risk, not scenery.
  it('loitering over a pit costs control points', () => {
    const safe = judgeScore(T({ centreTime: 100, mobileTime: 100 }), T({ centreTime: 100, mobileTime: 100 }), 180)
    const risky = judgeScore(T({ centreTime: 100, mobileTime: 100, pitRisk: 90 }), T({ centreTime: 100, mobileTime: 100 }), 180)
    expect(risky.a.control).toBeLessThan(safe.a.control)
  })

  it('no category can exceed its own cap, and none goes negative', () => {
    const r = judgeScore(T({ dealt: 9e9, hits: 9e4, centreTime: 1e4, aggressionTime: 1e4 }), T(), 180)
    for (const k of ['damage', 'aggression', 'control']) {
      expect(r.a[k]).toBeLessThanOrEqual(JUDGE_POINTS[k] + 0.05)
      expect(r.b[k]).toBeGreaterThanOrEqual(-0.05)
    }
  })

  it('is symmetric — swapping the robots swaps the verdict', () => {
    const ta = T({ dealt: 120, hits: 9 }), tb = T({ dealt: 40, centreTime: 90 })
    expect(judgeScore(ta, tb, 180).winner).toBe('a')
    expect(judgeScore(tb, ta, 180).winner).toBe('b')
  })

  it('survives a zero-length match without NaN', () => {
    const r = judgeScore(T({ dealt: 10 }), T(), 0)
    expect(Number.isFinite(r.a.total)).toBe(true)
    expect(Number.isFinite(r.b.total)).toBe(true)
  })
})

describe('arena layout and ring-out', () => {
  it('the floor is three slabs that leave four corners open', () => {
    const slabs = floorSlabs()
    expect(slabs).toHaveLength(3)
    // No slab covers a pit centre.
    for (const p of pitCenters()) {
      const covered = slabs.some(s =>
        Math.abs(p.x - s.center.x) <= s.half.x && Math.abs(p.z - s.center.z) <= s.half.z)
      expect(covered).toBe(false)
    }
  })

  it('the middle of the arena is solid floor', () => {
    const slabs = floorSlabs()
    for (const [x, z] of [[0, 0], [10, 0], [0, 10], [-18, 18], [18, -18]]) {
      const covered = slabs.some(s =>
        Math.abs(x - s.center.x) <= s.half.x && Math.abs(z - s.center.z) <= s.half.z)
      expect(covered).toBe(true)
    }
  })

  it('slabs all sit at the same height, so there is no lip to catch a wheel', () => {
    const tops = new Set(floorSlabs().map(s => (s.center.y + s.half.y).toFixed(4)))
    expect(tops.size).toBe(1)
    expect([...tops][0]).toBe('0.0000')
  })

  it('knows which corners are open', () => {
    expect(overPit(24, 24)).toBe(true)
    expect(overPit(-24, 24)).toBe(true)
    expect(overPit(0, 0)).toBe(false)
    expect(overPit(24, 0)).toBe(false)         // edge, not corner
    expect(overPit(PIT_INNER - 0.1, PIT_INNER - 0.1)).toBe(false)
  })

  // Driving across a pit rim is allowed; only actually going down counts.
  it('ring-out is falling, not hovering', () => {
    expect(isRingOut({ x: 24, y: 0.5, z: 24 })).toBe(false)     // over the pit, still up
    expect(isRingOut({ x: 24, y: PIT_FALL_Y - 1, z: 24 })).toBe(true)
    expect(isRingOut({ x: 0, y: 0.5, z: 0 })).toBe(false)
  })

  it('a robot that escapes the arena entirely is also out', () => {
    expect(isRingOut({ x: ARENA_HALF + 10, y: 0.5, z: 0 })).toBe(true)
    expect(isRingOut(null)).toBe(false)
  })
})
