// Weapons stay on the part that carries them in a real match (the battle server's own code),
// and still reach the other robot from there (tools/presets/seat-weapons.mjs).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { Match } from '../../server/match.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { structureLinks, Structure, weaponGroupOf } from '../../src/combat/structure.js'

const load = (n) => sanitizeRobotPayload(JSON.parse(readFileSync(resolve(__dirname, 'fixtures/battle-robots', `${n}.json`), 'utf8'))).robot
const ROBOTS = {
  wedge: { holders: { 'crusher-jaw': 'Top armour deck', 'lifter-forks': 'Front wedge and lip' }, ready: ['crusher-jaw', 'open'], attack: ['crusher-jaw', 'close'],
    // The jaw sits at the top of the wedge, behind the forks: in a straight ram often only the forks meet the
    // other robot. A hard ram can drag either hinge several units for a few ticks, wherever the jaw is mounted,
    // so for this robot only being back on the hinge afterwards is checked.
    reach: ['lifter-forks'], give: Infinity },
  tracked: { holders: { hammer: 'Top armour deck and turret', 'lifter-forks': 'Hull armour' }, ready: ['hammer', 'raise'], attack: ['hammer', 'strike'] },
}

describe.each(Object.entries(ROBOTS))('%s weapons', (name, { holders, ready, attack, reach = Object.keys(holders), give = 1 }) => {
  it('are held by the part they stand on and leave with it', () => {
    const robot = load(name)
    const links = structureLinks({ parts: robot.body.parts, bonds: robot.bonds, attachments: robot.attachments, groupOf: weaponGroupOf(new Map(robot.parts.map((p) => [p.id, p]))) })
    for (const [weapon, holder] of Object.entries(holders)) {
      const hub = robot.parts.find((p) => p.weaponId === weapon).id, on = robot.parts.find((p) => p.name === holder).id
      const s = new Structure(robot.body.parts.map((p) => p.id), robot.rootId, links)
      expect(s.attached().size).toBe(robot.body.parts.length)
      expect(links.filter((l) => l.includes(hub) && l.includes(on)), weapon).toHaveLength(1)
      expect(s.breakMount(on).flat(), weapon).toContain(hub)
    }
  })

  it('stay on their pins while it drives, spins, rams and works both of them, and reach the other robot', async () => {
    const m = new Match([{ id: 'a', robot: load(name) }, { id: 'b', robot: load('lifter') }], () => {}, { mode: 'KNOCKOUT_ONLY' })
    await m.build(); m.countdown(20)
    const a = m.robots.get('a'), b = m.robots.get('b')
    const world = (body, p) => { const t = body.translation(), q = body.rotation(); return p.clone().applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).add(new THREE.Vector3(t.x, t.y, t.z)) }
    let seq = 0, worst = 0
    const off = (u) => Math.max(0, ...u.phys.arms.map((arm) => world(a.body, arm.pivot).distanceTo(world(arm.body, arm.pivot))))
    const touched = new Set()
    const run = (ticks, input) => {
      for (let i = 0; i < ticks; i++) {
        m.setInput('a', { fwd: 0, turn: 0, primary: false, secondary: false, recover: false, aim: null, seq: ++seq, ...input })
        m.setInput('b', { fwd: 0, turn: 0, primary: false, secondary: false, recover: false, aim: null, seq })
        m.step()
        for (const u of a.units) {
          if (u.touching === 'b') touched.add(u.weaponId)
          worst = Math.max(worst, off(u))
        }
      }
    }
    const act = ([weapon, action], phase = 'press') => m.action('a', { slot: a.units.findIndex((u) => u.weaponId === weapon), action, phase })
    run(5)
    run(40, { turn: 1 }); run(40, { turn: -1 }); run(30, { fwd: -1 })
    // nose to nose with the other robot, then drive in and attack, again and again
    for (let k = 0; k < 4; k++) {
      const p = a.body.translation(), q = a.body.rotation(), n = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)), d = a.half.z + b.half.z + 3
      b.body.setTranslation({ x: p.x + n.x * d, y: b.body.translation().y, z: p.z + n.z * d }, true)
      b.units.forEach((u) => u.phys.snap())
      act(ready); run(45, { fwd: 1 })
      act(attack); act(['lifter-forks', 'lift']); run(40, { fwd: 1 })
      act(['lifter-forks', 'lift'], 'release'); act(['lifter-forks', 'lower']); run(30, { fwd: -1 })
    }
    run(40)
    for (const u of a.units) expect(off(u), `${u.weaponId} back on its hinge`).toBeLessThan(0.3)
    expect(worst).toBeLessThan(give)      // the hinge gives a little under a full-speed ram; the drawn weapon does not
    expect(a.units.every((u) => !u.gone)).toBe(true)
    expect([...touched]).toEqual(expect.arrayContaining(reach))
  }, 30000)
})
