import { describe, it, expect } from 'vitest'
import { comHeightFraction, stanceRatio } from '../../src/combat/massProperties.js'

// Ram damage, exactly as CombatManager._resolveImpact computes it.
const IMPACT_MIN = 3, IMPACT_K = 1.1, MU_REF = 12, MU_MIN = 0.35, MU_MAX = 2.5
const ramDamage = (ma, mb, closing) => {
  if (closing < IMPACT_MIN) return 0
  const mu = (ma * mb) / Math.max(1e-3, ma + mb)
  const muK = Math.max(MU_MIN, Math.min(MU_MAX, mu / MU_REF))
  return Math.round(IMPACT_K * (closing - IMPACT_MIN) * muK)
}

// Upright assist, as CombatManager._upright scales it.
const UPRIGHT_MIN = 0.06
const assistFor = (comFrac, stance) =>
  Math.max(UPRIGHT_MIN, (1 - comFrac) * Math.min(1, 0.55 + 0.45 * stance))

describe('ram damage scales with impact force, not just speed', () => {
  it('below the speed floor nothing happens', () => {
    expect(ramDamage(8, 8, 2.9)).toBe(0)
  })

  // The headline requirement: a heavy robot hits harder than a light one.
  it('a heavier aggressor deals more damage at the same closing speed', () => {
    const light = ramDamage(2, 8, 16)
    const heavy = ramDamage(30, 8, 16)
    expect(heavy).toBeGreaterThan(light)
  })

  it('damage still rises with closing speed', () => {
    expect(ramDamage(8, 8, 20)).toBeGreaterThan(ramDamage(8, 8, 10))
  })

  // Reduced mass is dominated by the lighter body, so a heavyweight cannot
  // deal unbounded damage just by being enormous.
  it('is bounded — a 500 kg robot does not one-shot through sheer mass', () => {
    const huge = ramDamage(500, 8, 20)
    const big = ramDamage(40, 8, 20)
    expect(huge / Math.max(1, big)).toBeLessThan(2.2)
  })

  it('two featherweights still bump for something', () => {
    expect(ramDamage(0.8, 0.8, 18)).toBeGreaterThan(0)
  })

  // The normalisation target: a mid-weight pair should land near the old
  // speed-only number, so existing fights feel the same.
  it('a mid-weight pair stays close to the pre-change damage', () => {
    const old = Math.round(IMPACT_K * (18 - IMPACT_MIN))
    const now = ramDamage(24, 24, 18)   // mid-weight under the 60 kg limit
    expect(Math.abs(now - old)).toBeLessThanOrEqual(Math.max(2, old * 0.25))
  })

  it('is symmetric — who is called aggressor does not change the force', () => {
    expect(ramDamage(30, 3, 15)).toBe(ramDamage(3, 30, 15))
  })
})

describe('centre of mass decides how willingly a robot tips', () => {
  it('reads 0 on the floor, 1 at the roof, 0.5 in the middle', () => {
    expect(comHeightFraction({ y: -1 }, 1)).toBeCloseTo(0, 6)
    expect(comHeightFraction({ y: 1 }, 1)).toBeCloseTo(1, 6)
    expect(comHeightFraction({ y: 0 }, 1)).toBeCloseTo(0.5, 6)
  })

  it('clamps rather than going out of range on odd geometry', () => {
    expect(comHeightFraction({ y: -99 }, 1)).toBe(0)
    expect(comHeightFraction({ y: 99 }, 1)).toBe(1)
    expect(comHeightFraction(null, 0)).toBe(0.5)      // unmeasurable → neutral
  })

  it('a wide stance scores higher than a narrow one', () => {
    expect(stanceRatio({ x: 3, y: 1, z: 3 })).toBeGreaterThan(stanceRatio({ x: 0.5, y: 3, z: 0.5 }))
  })

  it('stance is bounded, so a pancake or a needle cannot break the assist', () => {
    expect(stanceRatio({ x: 500, y: 0.01, z: 500 })).toBeLessThanOrEqual(4)
    expect(stanceRatio({ x: 0.001, y: 99, z: 0.001 })).toBeGreaterThanOrEqual(0.1)
  })
})

describe('upright assist', () => {
  // This is what keeps the arena playable: an ordinary robot must not tip from
  // normal driving, while a badly balanced one must be able to go over.
  it('a low, wide robot is strongly held upright', () => {
    expect(assistFor(0.15, 2.5)).toBeGreaterThan(0.8)
  })

  it('a top-heavy robot gets almost no help', () => {
    expect(assistFor(0.95, 1)).toBeLessThan(0.12)
  })

  it('is ordered: the higher the mass, the easier it tips', () => {
    const low = assistFor(0.2, 1.5), mid = assistFor(0.5, 1.5), high = assistFor(0.85, 1.5)
    expect(low).toBeGreaterThan(mid)
    expect(mid).toBeGreaterThan(high)
  })

  it('never reaches zero while upright, so nothing is permanently floppy', () => {
    expect(assistFor(1, 0.1)).toBeGreaterThanOrEqual(UPRIGHT_MIN)
  })

  // A robot with unmeasurable mass properties falls back to comFrac 0.5 — it
  // must still be comfortably stable, or models loading late would tip robots.
  it('the fallback (unmeasured) robot is stable', () => {
    expect(assistFor(0.5, 1)).toBeGreaterThan(0.45)
  })
})
