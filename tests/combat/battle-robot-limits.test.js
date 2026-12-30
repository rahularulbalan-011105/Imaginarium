// The part and weapon limits, checked against the eight shipped Battle Robots.
// Every one of them once stood outside the rules (90 "parts" on the tracked bot,
// 3 weapons on all of them), so each is measured here exactly as a match does it.
import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { RULESETS, DEFAULT_RULESET, setActiveRuleset, assessFairnessJSON, componentIds, measureBuild } from '../../src/combat/fairnessRules.js'
import { battleReadiness } from '../../src/combat/battleReady.js'
import { PartModel } from '../../src/combat/partModel.js'
import { driveStateOf, criticalStateOf, roleOf } from '../../src/combat/partRules.js'
import { combatMass } from '../../src/managers/physics/MassCalculator.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { measure } from '../../server/match.js'

const ROBOTS = ['wedge', 'vertical-spinner', 'horizontal-spinner', 'lifter', 'flipper', 'drum', 'tracked', 'four-wheel']
const read = (...p) => JSON.parse(readFileSync(resolve(__dirname, '../..', ...p), 'utf8'))
const PRESET = Object.fromEntries(ROBOTS.map(n => [n, read('public/presets', `battle-robot-${n}.json`)]))
const SENT = Object.fromEntries(ROBOTS.map(n => [n, read('tests/net/fixtures/battle-robots', `${n}.json`)]))
const preset = (n) => structuredClone(PRESET[n])
const sent = (n) => structuredClone(SENT[n])
/** How many weapons each robot carries: one or two, never the same pair twice. */
const WEAPONS = { wedge: 1, 'vertical-spinner': 1, 'horizontal-spinner': 1, lifter: 2, flipper: 2, drum: 2, tracked: 2, 'four-wheel': 2 }

const part = (id, type = 'box', size = 1, extra = {}) => ({
  id, name: id, type, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: size, y: size, z: size }, ...extra,
})
/** One robot: everything bolted to the first part unless told otherwise. */
const robot = (objects, bonds = null) => ({
  objects, electronics: { attachments: {} },
  rigid: { bonds: Object.fromEntries((bonds || objects.slice(1).map(o => [objects[0].id, o.id])).map(([parentId, childId], i) => [`b${i}`, { parentId, childId }])) },
})
const HAMMER = ['base', 'head', 'handle', 'pivot']
const hammer = (id) => HAMMER.map((role, i) => part(i ? `${id}-${role}` : id, 'csg', 1, { weaponPart: role, ...(i ? { weaponAssembly: id } : { weaponId: 'hammer' }) }))
const boxes = (n, size = 1) => Array.from({ length: n }, (_, i) => part(`p${size}-${i}`, 'box', size))

beforeEach(() => setActiveRuleset(DEFAULT_RULESET))

describe('the Standard limits', () => {
  it('are 2 weapons, 50 components and 100 pieces', () => {
    expect(RULESETS.standard.caps).toMatchObject({ maxWeapons: 2, maxTotalParts: 50, maxObjects: 100 })
  })
})

describe.each(ROBOTS)('%s', (name) => {
  it('fits the rules with nothing to warn about', () => {
    const f = assessFairnessJSON(preset(name))
    expect(f.violations).toEqual([])
    expect(f.weapons).toBe(WEAPONS[name])
    expect(f.parts).toBeLessThanOrEqual(23)                 // the starters stay well inside the 50 a player may use
    expect(f.objects).toBe(PRESET[name].objects.length)     // no piece goes unmeasured
    expect(f.objects).toBeLessThanOrEqual(23)               // fewer than 24: every mesh, weapon pieces and trim included
    expect(sent(name).parts.length).toBe(f.objects)         // and that is what is really sent to a match
  })

  it('counts every wheel, motor, board and weapon', () => {
    const d = preset(name), byId = new Map(d.objects.map(o => [o.id, o]))
    const ids = new Set(componentIds(byId, [...byId.keys()], { bonds: Object.values(d.rigid.bonds), attachments: d.electronics.attachments }))
    const real = d.objects.filter(o => ['wheel', 'motor_bo', 'esp32', 'l298n'].includes(o.type) || o.weaponId)
    expect(real.filter(o => !ids.has(o.id)).map(o => o.name)).toEqual([])
    expect(d.objects.filter(o => ids.has(o.id) && (/screw|hub cap|cleat|light$/i.test(o.name) || o.weaponAssembly)).map(o => o.name)).toEqual([])
    const f = assessFairnessJSON(d), of = (t) => d.objects.filter(o => o.type === t).length
    expect([f.wheels, f.motors]).toEqual([of('wheel'), of('motor_bo')])
  })

  it('is judged the same by the battle server', () => {
    const local = assessFairnessJSON(preset(name)), clean = sanitizeRobotPayload(sent(name))
    expect(clean.ok).toBe(true)
    const f = measure(clean.robot).fairness
    expect(f.legal).toBe(true)
    expect([f.parts, f.objects, f.weapons, f.wheels, f.motors]).toEqual([local.parts, local.objects, local.weapons, local.wheels, local.motors])
  })

  it('is stopped with a third weapon, and let in again when it comes off', () => {
    const d = preset(name), n = d.objects.length, before = assessFairnessJSON(d).parts, extra = 3 - WEAPONS[name]
    for (let h = 0; h < extra; h++) {
      const id = `extra${h}`
      hammer(id).forEach((o, i) => { d.objects.push(o); d.rigid.bonds[`x${h}-${i}`] = { parentId: i ? id : d.objects[0].id, childId: o.id } })
    }
    const f = assessFairnessJSON(d)
    expect(f.violations.map(v => v.msg)).toEqual(['Too many weapons mounted: 3 / 2.'])
    expect(f.parts).toBe(before + extra)                     // four pieces each, one weapon each
    d.objects.length = n
    for (const k of Object.keys(d.rigid.bonds)) if (/^x\d/.test(k)) delete d.rigid.bonds[k]
    expect(assessFairnessJSON(d).legal).toBe(true)
  })
})

describe('parts joined into one solid', () => {
  const joined = () => preset('tracked').objects.filter(o => o.groupMembers)

  it.each(ROBOTS)('%s weighs the same on the server as in its project file', (name) => {
    const here = assessFairnessJSON(preset(name)), there = measure(sanitizeRobotPayload(sent(name)).robot).fairness
    expect([there.parts, there.weapons]).toEqual([here.parts, here.weapons])
    expect(there.mass).toBeCloseTo(here.mass, 1)
  })

  it('weighs its real shape, not a plain block', () => {
    const [hull] = joined(), { geometryJSON, ...noShape } = hull
    // the pieces are made of what the joined solid is made of
    const pieces = hull.groupMembers.reduce((n, o) => n + combatMass({ ...o, physics: hull.physics }), 0)
    expect(combatMass(hull)).toBeCloseTo(pieces, 2)
    expect(combatMass({ ...hull, scale: { x: 2, y: 1, z: 1 } })).toBeCloseTo(2 * pieces, 2)
    expect(combatMass(noShape)).not.toBeCloseTo(pieces, 0)
  })

  it('keeps the tracked bot whole: joined, attached and able to be ungrouped', () => {
    const d = preset('tracked'), ids = d.objects.map(o => o.id)
    expect(joined().map(o => o.groupMembers.length).sort((a, b) => a - b)).toEqual([2, 4, 4, 9])
    expect(new Set(ids).size).toBe(ids.length)
    for (const b of Object.values(d.rigid.bonds)) expect([ids.includes(b.parentId), ids.includes(b.childId)]).toEqual([true, true])
    // the welded hull IS the root (floor and hull armour as one solid); every other solid hangs off one bond
    expect(joined()[0].id).toBe(d.objects[0].id)
    for (const o of joined().slice(1)) expect(Object.values(d.rigid.bonds).filter(b => b.childId === o.id)).toHaveLength(1)
  })

  it('still loses drive when a track is hit, without the track counting as a wheel', () => {
    const tracks = joined().filter(o => /track/i.test(o.name))
    expect(tracks).toHaveLength(2)
    expect(tracks.map(o => roleOf(o))).toEqual(['drive', 'drive'])
    expect(assessFairnessJSON(preset('tracked')).wheels).toBe(4)
  })
})

describe('what counts as a part', () => {
  it('blocks the 51st component, not the 50th', () => {
    expect(assessFairnessJSON(robot(boxes(50))).legal).toBe(true)
    expect(assessFairnessJSON(robot(boxes(51))).violations[0].msg).toMatch(/Too many parts: 51 \/ 50/)
  })

  it('leaves small trim out, but still stops a robot buried in it', () => {
    const trimmed = (n) => assessFairnessJSON(robot([part('chassis', 'box', 3), ...boxes(n, 0.2)]))
    expect(trimmed(60)).toMatchObject({ parts: 1, objects: 61, legal: true })
    expect(trimmed(100).over).toEqual(['objects'])
  })

  it('counts a small part that carries something', () => {
    const r = robot([part('chassis', 'box', 3), part('mount', 'box', 0.2), part('bumper')], [['chassis', 'mount'], ['mount', 'bumper']])
    expect(assessFairnessJSON(r).parts).toBe(3)
  })

  it('counts small wheels, motors and boards', () => {
    const r = robot([part('chassis', 'box', 3), part('w', 'wheel', 0.2), part('m', 'motor_bo', 0.2), part('a', 'arduino', 0.2), part('Front wheel', 'cylinder', 0.2)])
    expect(assessFairnessJSON(r)).toMatchObject({ parts: 5, wheels: 2, motors: 1 })
  })

  it('does not let armour hide inside a weapon', () => {
    const w = hammer('h')
    const armour = [part('a1', 'box', 1, { weaponAssembly: 'h' }), part('a2', 'csg', 1, { weaponAssembly: 'h', weaponPart: 'plate' }), part('a3', 'csg', 1, { weaponAssembly: 'h', weaponPart: 'head' })]
    expect(assessFairnessJSON(robot([part('chassis', 'box', 3), ...w, ...armour])).parts).toBe(5)
  })

  it('does not let one weapon hide inside another', () => {
    const [a, b, c] = ['h1', 'h2', 'h3'].map(hammer)
    b[0].weaponAssembly = c[0].weaponAssembly = 'h1'
    expect(assessFairnessJSON(robot([part('chassis', 'box', 3), ...a, ...b, ...c])).weapons).toBe(3)
  })

  it('ignores doubled, loose and arena objects', () => {
    const r = robot([part('chassis', 'box', 3), part('plate')])
    r.objects.push(part('plate'), part('loose'), part('rival', 'box', 1, { transient: 'arena' }))
    r.rigid.bonds.arena = { parentId: 'chassis', childId: 'rival' }
    expect(assessFairnessJSON(r)).toMatchObject({ parts: 2, objects: 2 })
    expect(measureBuild(r.objects, ['chassis', 'plate', 'plate']).objects).toBe(2)
  })
})

describe('two players', () => {
  it('are each judged on their own robot', () => {
    const over = sent('lifter')
    hammer('extra').forEach((o, i) => { over.parts.push(o); over.bonds.push({ parentId: i ? 'extra' : over.rootId, childId: o.id }) })
    const judge = (p) => measure(sanitizeRobotPayload(p).robot).fairness
    const alone = judge(sent('tracked'))
    expect(judge(over).over).toEqual(['weapons'])
    expect(judge(sent('tracked'))).toEqual(alone)            // nothing left behind by the other robot
    expect(alone.legal).toBe(true)
  })
})

describe('the lobby says what is wrong', () => {
  it.each([['weapons', 'Too many weapons'], ['parts', 'Too many parts'], ['objects', 'Too many parts'], ['mass', 'Your robot is too heavy'], ['wheels', 'Too many wheels or motors']])('%s', (cap, headline) => {
    expect(battleReadiness({ id: 'r', level: 'invalid', fairness: { violations: [{ cap, msg: 'x' }] } })).toMatchObject({ blocking: true, headline, detail: 'x' })
  })
})

describe('part state kept between hits', () => {
  it('is always what the parts really say', () => {
    const { robot: r } = sanitizeRobotPayload(sent('tracked'))
    const m = new PartModel({ specs: r.body.parts, objects: new Map(r.parts.map(p => [p.id, p])), rootId: r.rootId, structure: 400, mass: 40 })
    expect(m.drive()).toBe(m.drive())
    for (const p of [...m.parts]) {
      m.wear(p.id, 5); expect(m.drive()).toEqual(driveStateOf(m.parts))
      m.hit(p.id, 60, 'collision'); expect(m.drive()).toEqual(driveStateOf(m.parts)); expect(m.critical()).toEqual(criticalStateOf(m.parts))
    }
    expect(m.lost.length).toBeGreaterThan(0)
  })
})
