// The weapons of all 8 Battle Robots, on the battle server's own simulation: they stay on the part
// that carries them, and every one of them really hits (tools/presets/build-battle-robots.mjs).
import { describe, it, expect, beforeAll } from 'vitest'
import * as THREE from 'three'
import { structureLinks, Structure, weaponGroupOf } from '../../src/combat/structure.js'
import { aiCommands } from '../../src/combat/contactWeapons.js'
import { TOP_SPEED } from '../../src/combat/robotDynamics.js'
import { BATTLE_ROBOTS, duel, fixture, hammerOnForks, loadRobot, recordHits, solo, weaponsOf } from './weaponHits.js'
import { play } from '../balance/harness.js'

const HOLDERS = {
  wedge: { 'grabber-claws': 'Front wedge', 'pickaxe-sting': 'Top armour deck' },
  'vertical-spinner': { 'vertical-spinner': 'Hull armour', 'hammer-saw': 'Top armour deck' },
  'horizontal-spinner': { 'horizontal-bar-spinner': 'Top armour deck', 'horizontal-disc-spinner': 'Nose boom' },
  lifter: { 'lifter-forks': 'Fork carriage', hammer: 'Top armour deck' },
  flipper: { flipper: 'Hull armour', 'pickaxe-sting': 'Top armour deck' },
  drum: { 'drum-spinner': 'Hull armour', hammer: 'Top armour deck' },
  tracked: { 'crusher-jaw': 'Hull armour', 'hammer-saw': 'Top armour deck and turret' },
  'four-wheel': { eggbeater: 'Hull armour', hammer: 'Bonnet and deck' },
}
const EVERY_WEAPON = BATTLE_ROBOTS.flatMap((n) => weaponsOf(n).map((w) => [n, w]))

it('covers all 8 robots and all 16 weapons', () => {
  expect(EVERY_WEAPON).toHaveLength(16)
  for (const n of BATTLE_ROBOTS) expect(weaponsOf(n).sort()).toEqual(Object.keys(HOLDERS[n]).sort())
})

describe.each(BATTLE_ROBOTS)('%s weapons', (name) => {
  it('are held by the part they stand on and leave with it', () => {
    const robot = loadRobot(name)
    const links = structureLinks({ parts: robot.body.parts, bonds: robot.bonds, attachments: robot.attachments, groupOf: weaponGroupOf(new Map(robot.parts.map((p) => [p.id, p]))) })
    for (const [weapon, holder] of Object.entries(HOLDERS[name])) {
      const hub = robot.parts.find((p) => p.weaponId === weapon).id, on = robot.parts.find((p) => p.name === holder).id
      const s = new Structure(robot.body.parts.map((p) => p.id), robot.rootId, links)
      expect(s.attached().size).toBe(robot.body.parts.length)
      expect(links.filter((l) => l.includes(hub) && l.includes(on)), weapon).toHaveLength(1)
      expect(s.breakMount(on).flat(), weapon).toContain(hub)
    }
  })

  it('stay on their pins while it drives, spins, rams and works both of them', async () => {
    const { m, A, B, drive, face } = await duel(name, name === 'lifter' ? 'drum' : 'lifter')
    const world = (body, p) => { const t = body.translation(), q = body.rotation(); return p.clone().applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).add(new THREE.Vector3(t.x, t.y, t.z)) }
    const off = (u) => Math.max(0, ...u.phys.arms.map((arm) => world(A.body, arm.pivot).distanceTo(world(arm.body, arm.pivot))))
    let worst = 0, fastest = 0, t = 2
    const run = (ticks, fwd, turn = 0, fight = false) => {
      for (let i = 0; i < ticks; i++, t += 1 / 60) {
        if (fight && i % 6 === 0) A.units.forEach((u, slot) => { for (const { id: action, phase } of aiCommands(u.weaponId, u.channels, { dist: 1, reach: 10, facing: 0, hit: u.touching === 'b', t })) m.action('a', { slot, action, phase }) })
        drive(fwd, turn)
        for (const u of A.units) worst = Math.max(worst, off(u))
        for (const r of [A, B]) { const v = r.body.linvel(); fastest = Math.max(fastest, Math.hypot(v.x, v.z)) }
      }
    }
    run(5, 0); run(40, 0, 1); run(40, 0, -1); run(30, -1)
    for (let k = 0; k < 4; k++) { face(9); run(100, 1, 0, true); run(30, -1) }
    run(40, 0)
    for (const u of A.units) expect(off(u), `${u.weaponId} back on its hinge`).toBeLessThan(0.3)
    expect(worst).toBeLessThan(1)      // the hinge gives a little under a full-speed ram; the drawn weapon does not
    expect(A.units.every((u) => !u.gone)).toBe(true)
    expect(fastest).toBeLessThan(TOP_SPEED.side * 1.5)      // nobody is fired across the arena
  }, 30000)
})

// A weapon that never hits is a failure. Used alone against each of the 7 other robots, head-on; only a
// hit the damage system was handed counts. Head-on, the other robot's own front weapon (or this one's
// second, idle one) can hold a weapon off, so not every pairing must land, but several must.
describe('every weapon hits an opponent', () => {
  it.each(EVERY_WEAPON)('%s: %s', async (name, weapon) => {
    const landed = {}
    for (const foe of BATTLE_ROBOTS.filter((b) => b !== name)) landed[foe] = (await solo(name, foe, weapon)).hits
    const total = Object.values(landed).reduce((a, b) => a + b, 0), foes = Object.values(landed).filter(Boolean).length
    console.log(`[weapon hits] ${name} / ${weapon}: ${total} hits, ${foes} of 7 opponents`)
    expect(total, `${weapon} never hit anybody`).toBeGreaterThan(0)
    expect(foes, JSON.stringify(landed)).toBeGreaterThanOrEqual(3)
  }, 60000)
})

describe('lifter: the hammer reaches a robot sitting on the forks', () => {
  it.each(BATTLE_ROBOTS.filter((b) => b !== 'lifter'))('%s', async (foe) => {
    const down = await hammerOnForks(foe, { lift: false }), up = await hammerOnForks(foe)
    console.log(`[on the forks] ${foe}: forks down ${down}/4, forks raised ${up}/4`)
    expect(down, 'forks lowered').toBeGreaterThan(0)
    expect(up, 'forks raised').toBeGreaterThan(0)
  }, 30000)
})

describe('in real battles, both robots driven by the AI', () => {
  const hits = {}
  beforeAll(async () => {
    // everybody meets three different opponents
    for (const gap of [1, 2, 4]) for (let i = 0; i < 8; i++) {
      if (gap === 4 && i > 3) break      // 4 apart is the same pair from both ends
      const names = { A: BATTLE_ROBOTS[i], B: BATTLE_ROBOTS[(i + gap) % 8] }
      let seen
      await play(fixture(names.A), fixture(names.B), { mode: 'KNOCKOUT_ONLY', maxSeconds: 60, onMatch: (m) => { seen = recordHits(m) } })
      for (const h of seen) { const k = `${names[h.by]} ${h.weapon}`; hits[k] = (hits[k] || 0) + 1 }
    }
  }, 240000)
  it.each(EVERY_WEAPON)('%s: %s lands', (name, weapon) => {
    console.log(`[battles] ${name} / ${weapon}: ${hits[`${name} ${weapon}`] || 0} hits`)
    expect(hits[`${name} ${weapon}`] || 0).toBeGreaterThan(0)
  })
})
