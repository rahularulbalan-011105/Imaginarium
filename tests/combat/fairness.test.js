import { describe, it, expect, beforeEach } from 'vitest'
import {
  RULESETS, RULESET_KEYS, DEFAULT_RULESET, rulesetFor,
  setActiveRuleset, currentRulesetKey,
  measureBuild, dimsFromObjects, checkCaps, pointsForPart,
  assessFairnessJSON, capacityMeters,
} from '../../src/combat/fairnessRules.js'

// A plain scene object, the way a project file stores one.
const obj = (id, extra = {}) => ({
  id, name: id, type: 'box',
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
  ...extra,
})

const caps = (over = {}) => ({ ...RULESETS.standard.caps, rulesetLabel: 'Standard', ...over })

beforeEach(() => setActiveRuleset(DEFAULT_RULESET))

describe('rulesets', () => {
  it('ships the classes the rules name, plus an unlimited one', () => {
    for (const k of ['open', 'standard', 'featherweight', 'middleweight', 'heavyweight']) {
      expect(RULESET_KEYS).toContain(k)
      expect(RULESETS[k].label).toBeTruthy()
      expect(RULESETS[k].hint).toBeTruthy()
    }
  })

  it('Open caps nothing at all', () => {
    const c = RULESETS.open.caps
    for (const k in c) expect(c[k]).toBe(null)
  })

  // The headline reason `standard` and not `middleweight` is the default: a cap
  // below what an ordinary build weighs would block every robot out of the box.
  it('defaults to a ruleset roomy enough for an ordinary build', () => {
    expect(DEFAULT_RULESET).toBe('standard')
    expect(RULESETS.standard.caps.massKg).toBe(null)
    expect(checkCaps({ mass: 500, points: 1, parts: 1, weapons: 0, weaponKinds: {}, wheels: 0, motors: 0 }, RULESETS.standard.caps).legal).toBe(true)
  })

  it('the weight classes get progressively heavier', () => {
    const m = (k) => RULESETS[k].caps.massKg
    expect(m('featherweight')).toBeLessThan(m('middleweight'))
    expect(m('middleweight')).toBeLessThan(m('heavyweight'))
  })

  it('falls back to the default for a key that does not exist', () => {
    expect(rulesetFor('no-such-class').key).toBe(DEFAULT_RULESET)
    expect(setActiveRuleset('nonsense')).toBe(DEFAULT_RULESET)
    expect(currentRulesetKey()).toBe(DEFAULT_RULESET)
  })
})

describe('measuring a build', () => {
  it('counts parts, weapons, wheels and motors', () => {
    const objects = [
      obj('chassis'),
      obj('gun', { type: 'weapon_autocannon' }),
      obj('gun2', { type: 'weapon_rocket' }),
      obj('m1', { type: 'motor' }),
      obj('w1', { name: 'Front wheel' }),
    ]
    const m = measureBuild(objects, objects.map(o => o.id))
    expect(m.parts).toBe(5)
    expect(m.weapons).toBe(2)
    expect(m.weaponKinds).toEqual({ autocannon: 1, rocket: 1 })
    expect(m.motors).toBe(1)
    expect(m.wheels).toBeGreaterThanOrEqual(1)   // the named wheel, plus the motor if it counts as drive
  })

  it('ignores ids that are not in the project', () => {
    const m = measureBuild([obj('a')], ['a', 'ghost'])
    expect(m.parts).toBe(1)
  })

  // A motor is a drive part too, so counting it under both headings doubled
  // every powered wheel and put a 4-wheel robot on an 8-wheel cap.
  it('counts a motor as a motor, not also as a wheel', () => {
    const objects = [
      obj('m1', { type: 'motor' }), obj('m2', { type: 'motor_dc' }),
      obj('w1', { name: 'Front wheel' }), obj('w2', { name: 'Rear tyre' }),
    ]
    const m = measureBuild(objects, objects.map(o => o.id))
    expect(m.motors).toBe(2)
    expect(m.wheels).toBe(2)
  })

  it('a weapon costs far more points than a plate', () => {
    const plate = pointsForPart({ type: 'box' })
    expect(pointsForPart({ type: 'weapon_rocket' })).toBeGreaterThan(plate * 10)
  })

  it('does not invent a plate count when it cannot see the meshes', () => {
    // Deriving which SIDE a plate sits on needs live meshes. Guessing here and
    // blocking a legal robot would be much worse than not measuring it.
    expect(measureBuild([obj('a')], ['a']).platesPerSide).toBe(null)
  })

  it('bounds a robot from its saved transforms', () => {
    const objects = [
      obj('a', { position: { x: -3, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }),
      obj('b', { position: { x: 3, y: 0, z: 0 }, scale: { x: 1, y: 2, z: 1 } }),
    ]
    const d = dimsFromObjects(objects, ['a', 'b'])
    expect(d.x).toBeCloseTo(8, 5)     // -4 … +4
    expect(d.y).toBeCloseTo(4, 5)     // -2 … +2
  })

  it('returns no dimensions rather than NaN for an empty robot', () => {
    expect(dimsFromObjects([], [])).toBe(null)
    expect(dimsFromObjects([obj('a', { position: { x: NaN, y: 0, z: 0 } })], ['a'])).toBe(null)
  })
})

describe('the caps', () => {
  const base = { mass: 1, points: 1, parts: 1, weapons: 0, weaponKinds: {}, wheels: 0, motors: 0, platesPerSide: null, dims: null }

  it('passes a build that fits', () => {
    const v = checkCaps(base, caps())
    expect(v.legal).toBe(true)
    expect(v.violations).toEqual([])
  })

  // The whole point of the message is that it is actionable, so the numbers
  // have to be in it.
  it('names the exact numbers it failed on', () => {
    const v = checkCaps({ ...base, mass: 9.2 }, caps({ massKg: 8 }))
    expect(v.legal).toBe(false)
    expect(v.over).toContain('mass')
    expect(v.violations[0].msg).toMatch(/9\.2 kg \/ 8\.0 kg/)
    expect(v.violations[0].msg).toMatch(/Standard/)
  })

  it('blocks too many weapons, with the count', () => {
    const v = checkCaps({ ...base, weapons: 3 }, caps({ maxWeapons: 2 }))
    expect(v.violations[0].msg).toMatch(/Too many weapons mounted: 3 \/ 2/)
  })

  it('blocks stacking one kind of weapon even inside the weapon count', () => {
    const v = checkCaps({ ...base, weapons: 3, weaponKinds: { rocket: 3 } }, caps({ maxWeapons: 4, maxDuplicateWeapon: 2 }))
    expect(v.over).toContain('duplicateWeapon')
    expect(v.violations[0].msg).toMatch(/3 x rocket \/ 2/)
  })

  it('blocks a lag-box', () => {
    const v = checkCaps({ ...base, parts: 300 }, caps({ maxTotalParts: 24 }))
    expect(v.violations[0].msg).toMatch(/300 \/ 24/)
  })

  it('blocks armour stacked on one side, and names the side', () => {
    const plates = { front: 1, left: 5, right: 0, rear: 0, top: 0 }
    const v = checkCaps({ ...base, platesPerSide: plates }, caps({ maxArmorPlatesPerSide: 2 }))
    expect(v.violations[0].msg).toMatch(/left/)
    expect(v.violations[0].msg).toMatch(/5 plates \/ 2/)
  })

  it('does not block armour when the plate count was never measured', () => {
    expect(checkCaps({ ...base, platesPerSide: null }, caps({ maxArmorPlatesPerSide: 1 })).legal).toBe(true)
  })

  it('blocks a robot past the size limit, and says by how much', () => {
    const v = checkCaps({ ...base, dims: { x: 40, y: 2, z: 2 } }, caps({ maxDimensions: { x: 14, y: 10, z: 14 } }))
    expect(v.violations[0].msg).toMatch(/40\.0 units across, and 14\.0/)
  })

  it('blocks too many wheels and too many motors', () => {
    expect(checkCaps({ ...base, wheels: 20 }, caps({ maxWheels: 8 })).over).toContain('wheels')
    expect(checkCaps({ ...base, motors: 20 }, caps({ maxMotors: 8 })).over).toContain('motors')
  })

  it('reports every violation at once, not just the first', () => {
    const v = checkCaps({ ...base, mass: 99, weapons: 9, parts: 99 }, caps({ massKg: 60 }))
    expect(v.violations.length).toBeGreaterThanOrEqual(3)
  })

  // ── Regression: the app's own starter robot must be able to fight ─────────
  // These are the REAL measurements of the shipped 4-Wheel Chassis preset,
  // taken in a browser: 9 parts, 34.7 kg, 18.1 su across, 4 wheels on 4
  // motors. The first version of this file capped X at 14 su and wheels at 8
  // while counting a motor as a wheel, and refused it on both counts. A cap
  // that blocks the starter robot makes the whole feature worse than nothing.
  it('Standard admits the shipped 4-Wheel Chassis preset', () => {
    const preset = {
      mass: 34.7, points: 9, parts: 9,
      weapons: 0, weaponKinds: {}, wheels: 4, motors: 4,
      platesPerSide: { front: 0, left: 0, right: 0, rear: 0, top: 0 },
      dims: { x: 18.1, y: 3.4, z: 9.2 },
    }
    const v = checkCaps(preset, caps())
    expect(v.violations.map(x => x.msg)).toEqual([])
    expect(v.legal).toBe(true)
  })

  it('still stops a robot that would block the arena', () => {
    // The arena is 52 su wide; half of it on one axis is the line.
    const wall = { mass: 1, points: 1, parts: 2, weapons: 0, weaponKinds: {}, wheels: 0, motors: 0, platesPerSide: null, dims: { x: 48, y: 4, z: 2 } }
    expect(checkCaps(wall, caps()).over).toContain('dimensions')
  })

  it('an uncapped ruleset never blocks anything', () => {
    const huge = { ...base, mass: 1e6, points: 1e6, parts: 1e4, weapons: 50, weaponKinds: { rocket: 50 }, wheels: 99, motors: 99, dims: { x: 500, y: 500, z: 500 }, platesPerSide: { front: 50, left: 0, right: 0, rear: 0, top: 0 } }
    expect(checkCaps(huge, { ...RULESETS.open.caps, rulesetLabel: 'Open' }).legal).toBe(true)
  })
})

describe('an imported opponent', () => {
  // The same rules apply to a robot that arrives as a file as to one in the
  // scene — which is the reason the measurement is pure.
  const file = (objects, bonds = {}) => ({ objects, rigid: { bonds }, electronics: { attachments: {} } })

  it('judges a JSON bot without loading it', () => {
    const f = assessFairnessJSON(file([obj('a'), obj('b', { type: 'weapon_rocket' })], { b1: { parentId: 'a', childId: 'b' } }))
    expect(f.parts).toBe(2)
    expect(f.weapons).toBe(1)
    expect(f.rulesetLabel).toBe('Standard')
    expect(f.legal).toBe(true)
  })

  it('blocks an over-capacity file against the active ruleset', () => {
    const objects = Array.from({ length: 40 }, (_, i) => obj(`p${i}`))
    const bonds = {}
    objects.slice(1).forEach((o, i) => { bonds[`b${i}`] = { parentId: 'p0', childId: o.id } })
    const f = assessFairnessJSON(file(objects, bonds))
    expect(f.legal).toBe(false)
    expect(f.over).toContain('parts')
  })

  it('only judges the robot in the file, not every loose object', () => {
    // Two separate assemblies: a 3-part robot and a 1-part stray. The robot is
    // what would fight, so that is what is measured.
    const objects = [obj('r'), obj('r2'), obj('r3'), obj('stray')]
    const bonds = { b1: { parentId: 'r', childId: 'r2' }, b2: { parentId: 'r', childId: 'r3' } }
    expect(assessFairnessJSON(file(objects, bonds)).parts).toBe(3)
  })

  it('survives a file with nothing in it', () => {
    const f = assessFairnessJSON({})
    expect(f.parts).toBe(0)
    expect(f.legal).toBe(true)
  })

  it('follows the ruleset that is actually active', () => {
    const data = file([obj('a', { physics: { mass: 5 } })])
    expect(assessFairnessJSON(data, 'featherweight').legal).toBe(false)   // 5 kg > 2 kg
    expect(assessFairnessJSON(data, 'heavyweight').legal).toBe(true)
  })
})

describe('capacity meters', () => {
  const verdict = (over = {}) => ({
    caps: caps(over), mass: 30, points: 40, parts: 10, weapons: 1, wheels: 4,
  })

  it('shows one meter per cap the ruleset actually sets', () => {
    const m = capacityMeters(verdict({ massKg: 60 }))
    expect(m.map(x => x.key)).toEqual(['mass', 'points', 'weapons', 'parts', 'wheels'])
    expect(m.find(x => x.key === 'mass').text).toBe('30 kg / 60 kg')
  })

  it('hides a meter with no cap behind it', () => {
    expect(capacityMeters(verdict({ maxWheels: null })).map(x => x.key)).not.toContain('wheels')
    expect(capacityMeters({ caps: RULESETS.open.caps, mass: 1, points: 1, parts: 1, weapons: 0, wheels: 0 })).toEqual([])
  })

  it('marks a meter over its cap and never fills past full', () => {
    const m = capacityMeters({ ...verdict({ massKg: 60 }), mass: 200 }).find(x => x.key === 'mass')
    expect(m.over).toBe(true)
    expect(m.frac).toBe(1)
  })

  it('returns nothing rather than throwing with no verdict', () => {
    expect(capacityMeters(null)).toEqual([])
  })
})
