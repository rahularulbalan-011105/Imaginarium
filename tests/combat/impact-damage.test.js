import { describe, it, expect } from 'vitest'
import { IMPACT, wallDamage, fallDamage, stepImpacts } from '../../src/combat/impactDamage.js'
import { criticalStateOf } from '../../src/combat/partRules.js'
import { koSecondsFor } from '../../src/combat/battleBalance.js'
import { ramDamage } from '../../src/combat/robotDynamics.js'

const body = (p, v) => ({ translation: () => p, linvel: () => v })
const ctx = { input: { fwd: 1 }, maxSpeed: 12, arenaHalf: 30, dt: 1 / 120, now: 1000, grip: 1 }

describe('damage from physics', () => {
  it('a gentle touch or a small drop does nothing', () => {
    expect(wallDamage(IMPACT.wallSafe, 60)).toBe(0)
    expect(fallDamage(IMPACT.fallSafe, 60)).toBe(0)
  })

  it('heavier and faster hurts more, up to a cap', () => {
    expect(wallDamage(14, 40)).toBeGreaterThan(wallDamage(14, 10))
    expect(wallDamage(16, 20)).toBeGreaterThan(wallDamage(10, 20))
    expect(wallDamage(1000, 1000)).toBe(IMPACT.wallMax)
    expect(fallDamage(1000, 1000)).toBe(IMPACT.fallMax)
    expect(ramDamage(60, 60, 12)).toBeGreaterThan(ramDamage(10, 10, 12))
  })

  it('counts a wall slam once', () => {
    const r = { mass: 30, radius: 2 }
    stepImpacts(body({ x: 27, y: 1, z: 0 }, { x: 14, y: 0, z: 0 }), r, ctx)
    const hit = stepImpacts(body({ x: 28, y: 1, z: 0 }, { x: 0, y: 0, z: 0 }), r, ctx)
    expect(hit.wall).toBeGreaterThan(0)
  })

  it('stopping in open floor is not a wall', () => {
    const r = { mass: 30, radius: 2 }
    stepImpacts(body({ x: 0, y: 1, z: 0 }, { x: 14, y: 0, z: 0 }), r, ctx)
    expect(stepImpacts(body({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0 }), r, ctx).wall).toBe(0)
  })

  it('driving and going nowhere heats the motors', () => {
    const r = { mass: 30, radius: 2 }
    const still = body({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0 })
    stepImpacts(still, r, ctx)
    expect(stepImpacts(still, r, ctx).heat).toBeGreaterThan(0)
    expect(stepImpacts(still, r, { ...ctx, input: { fwd: 0 } }).heat).toBe(0)
  })
})

describe('a dead main system ends it at once', () => {
  it('no countdown without power or brain', () => expect(koSecondsFor(true)).toBe(0))

  it('the robot is out only when every drive part is gone', () => {
    const wheel = (side, wrecked) => ({ role: 'drive', side, wrecked, state: 'ok' })
    expect(criticalStateOf([wheel(1, true), wheel(-1, true)]).lostDrive).toBe(true)
    expect(criticalStateOf([]).lostDrive).toBe(false)
  })
})
