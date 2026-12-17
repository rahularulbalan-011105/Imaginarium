import { describe, it, expect } from 'vitest'
import { rateRobot, ratingHeadline, RATING_ORDER } from '../../src/combat/robotRating.js'
import { battleReadiness, FIX_TARGET } from '../../src/combat/battleReady.js'

// A minimal `assessRobot`-shaped object.
const robot = (over = {}) => ({
  id: 'r1', name: 'Test', level: 'ready', issues: [], parts: 6, weapons: [],
  drive: { wheels: 4 },
  stats: { mass: 20, maxSpeed: 12, armorMax: 700, coreMax: 500 },
  ...over,
})
const armour = (sides) => ({ sides })
const bare = () => armour({
  front: { plates: 0, coverage: 0 }, rear: { plates: 0, coverage: 0 },
  left: { plates: 0, coverage: 0 }, right: { plates: 0, coverage: 0 }, top: { plates: 0, coverage: 0 },
})

describe('robot ratings', () => {
  it('gives all three, always inside 1–5', () => {
    for (const r of [robot(), robot({ stats: { mass: 0.1, maxSpeed: 99, armorMax: 0, coreMax: 0 } }),
                     robot({ stats: { mass: 9e9, maxSpeed: 0, armorMax: 9e9, coreMax: 9e9 } })]) {
      const out = rateRobot(r, bare())
      for (const k of RATING_ORDER) {
        expect(out[k].value, k).toBeGreaterThanOrEqual(1)
        expect(out[k].value, k).toBeLessThanOrEqual(5)
        expect(typeof out[k].why).toBe('string')
      }
    }
  })

  // Spec §26: bounded, EXPLAINABLE normalisation — not random statistics.
  it('explains every rating in words', () => {
    const out = rateRobot(robot(), bare())
    for (const k of RATING_ORDER) expect(out[k].why.length).toBeGreaterThan(8)
  })

  it('rates a light robot faster than a heavy one with the same motors', () => {
    const light = rateRobot(robot({ stats: { mass: 5, maxSpeed: 17, armorMax: 400, coreMax: 300 } }), bare())
    const heavy = rateRobot(robot({ stats: { mass: 40, maxSpeed: 7, armorMax: 400, coreMax: 300 } }), bare())
    expect(light.speed.value).toBeGreaterThan(heavy.speed.value)
  })

  it('rates an armed robot stronger than an unarmed one', () => {
    const armed = rateRobot(robot({ weapons: [{ type: 'weapon_autocannon' }, { type: 'weapon_rocket' }] }), bare())
    const unarmed = rateRobot(robot({ weapons: [] }), bare())
    expect(armed.strength.value).toBeGreaterThan(unarmed.strength.value)
    expect(unarmed.strength.why).toMatch(/no weapon/i)
  })

  it('rates a plated robot better defended than a bare one', () => {
    const plated = rateRobot(robot(), armour({
      front: { plates: 2, coverage: 1 }, rear: { plates: 1, coverage: 0.8 },
      left: { plates: 1, coverage: 0.7 }, right: { plates: 1, coverage: 0.7 }, top: { plates: 1, coverage: 0.5 },
    }))
    const naked = rateRobot(robot(), bare())
    expect(plated.defence.value).toBeGreaterThan(naked.defence.value)
    expect(naked.defence.why).toMatch(/no armour/i)
  })

  it('says so when there is no drivetrain', () => {
    expect(rateRobot(robot({ drive: { wheels: 0 } }), bare()).speed.why).toMatch(/no wheels or motors/i)
  })

  it('survives a robot with no stats at all', () => {
    expect(() => rateRobot({ }, null)).not.toThrow()
    expect(() => rateRobot(null, null)).not.toThrow()
  })

  it('names the robot after its strongest trait, or calls it an all-rounder', () => {
    expect(ratingHeadline({ speed: { value: 5 }, strength: { value: 1 }, defence: { value: 1 } })).toBe('Fast')
    expect(ratingHeadline({ speed: { value: 1 }, strength: { value: 5 }, defence: { value: 1 } })).toBe('Hard hitting')
    expect(ratingHeadline({ speed: { value: 1 }, strength: { value: 1 }, defence: { value: 5 } })).toBe('Tough')
    expect(ratingHeadline({ speed: { value: 3 }, strength: { value: 3 }, defence: { value: 3 } })).toBe('All-rounder')
  })

  // These are a READOUT. If they ever fed the simulation, changing a display
  // curve would change how robots fight.
  it('returns only a value and an explanation — nothing the sim could consume', () => {
    const out = rateRobot(robot(), bare())
    for (const k of RATING_ORDER) expect(Object.keys(out[k]).sort()).toEqual(['value', 'why'])
  })
})

describe('child-facing readiness', () => {
  it('asks for a robot when there is none', () => {
    const r = battleReadiness(null)
    expect(r.blocking).toBe(true)
    expect(r.headline).toMatch(/pick a robot/i)
    expect(FIX_TARGET[r.fix]).toBeTruthy()
  })

  it('says the robot is ready when it is', () => {
    const r = battleReadiness(robot({ weapons: [{ type: 'weapon_autocannon' }] }))
    expect(r.ready).toBe(true)
    expect(r.blocking).toBe(false)
    expect(r.headline).toMatch(/ready/i)
    expect(r.fix).toBe('none')
  })

  // Spec §23's own example wording.
  it('asks for a motor in plain language, without blocking the match', () => {
    const r = battleReadiness(robot({ drive: { wheels: 0 }, weapons: [{ type: 'weapon_flame' }] }))
    expect(r.headline).toBe('Add a motor to move your robot')
    expect(r.blocking).toBe(false)
    expect(r.fix).toBe('drive')
  })

  it('suggests a weapon without demanding one', () => {
    const r = battleReadiness(robot({ weapons: [] }))
    expect(r.headline).toMatch(/weapon/i)
    expect(r.blocking).toBe(false)
  })

  it('tells a one-block robot to add parts', () => {
    expect(battleReadiness(robot({ parts: 1 })).headline).toMatch(/add some parts/i)
  })

  // A cap violation is the one place the exact numbers belong — "too big" with
  // no number is not actionable.
  it('turns a fairness cap into plain words, keeping the numbers underneath', () => {
    const r = battleReadiness(robot({
      level: 'invalid',
      fairness: { violations: [{ cap: 'massKg', msg: 'Exceeds the Middleweight mass cap: 9.2 kg / 8.0 kg.' }] },
    }))
    expect(r.headline).toBe('Your robot is too heavy')
    expect(r.detail).toMatch(/9\.2 kg/)
    expect(r.blocking).toBe(true)
  })

  it('has friendly wording for every cap it can be handed', () => {
    for (const cap of ['massKg', 'maxDimensions', 'maxWeapons', 'maxTotalParts',
                       'maxArmorPlatesPerSide', 'maxWheels', 'points', 'somethingNew']) {
      const r = battleReadiness(robot({ level: 'invalid', fairness: { violations: [{ cap, msg: 'x' }] } }))
      expect(r.headline, cap).not.toMatch(/undefined/)
      expect(r.headline.length, cap).toBeGreaterThan(5)
    }
  })

  // The readiness gate stays the authority. A mismatch would either strand a
  // legal robot or let an illegal one in.
  it('never disagrees with the readiness gate about blocking', () => {
    expect(battleReadiness(robot({ level: 'invalid', issues: [{ level: 'invalid', msg: 'nope' }] })).blocking).toBe(true)
    expect(battleReadiness(robot({ level: 'ready' })).blocking).toBe(false)
    expect(battleReadiness(robot({ level: 'warn' })).blocking).toBe(false)
  })

  it('always offers somewhere to go when something is wrong', () => {
    for (const a of [null, robot({ parts: 1 }), robot({ drive: { wheels: 0 } }), robot({ weapons: [] })]) {
      const r = battleReadiness(a)
      expect(FIX_TARGET[r.fix], JSON.stringify(r)).toBeTruthy()
    }
  })
})
