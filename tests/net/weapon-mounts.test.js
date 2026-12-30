// Every Battle Robot's weapons stay on the part that carries them in a real match (the battle
// server's own code), and every one of them reaches the other robot in a head-on attack
// (BATTLE-ROBOTS.md, correction 2). A weapon that never touches the other robot fails.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { Match } from '../../server/match.js'
import { PHASE } from '../../src/net/protocol.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { structureLinks, Structure, weaponGroupOf } from '../../src/combat/structure.js'
import { CONTACT_WEAPONS } from '../../src/combat/contactWeapons.js'

const ROBOTS = ['wedge', 'vertical-spinner', 'horizontal-spinner', 'lifter', 'flipper', 'drum', 'tracked', 'four-wheel']
const load = (n) => sanitizeRobotPayload(JSON.parse(readFileSync(resolve(__dirname, 'fixtures/battle-robots', `${n}.json`), 'utf8'))).robot
// Three different opponents: tall and tracked, low and wide, small and light.
const OPPONENTS = ['tracked', 'horizontal-spinner', 'four-wheel']

/** The button a player presses to attack with a weapon, and the one that gets it ready again. */
const attackOf = (id) => {
  const kind = CONTACT_WEAPONS[id].kind
  if (kind === 'spinner') return { attack: 'spin', hold: true }
  if (kind === 'saw') return { attack: 'disc', hold: true }     // holding it spins the blade and lowers the arm
  if (kind === 'lifter') return { attack: 'lift', hold: true, reset: 'lower' }
  return { attack: CONTACT_WEAPONS[id].actions[0].id, reset: CONTACT_WEAPONS[id].actions[1].id }
}

const world = (body, p) => { const t = body.translation(), q = body.rotation(); return p.clone().applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).add(new THREE.Vector3(t.x, t.y, t.z)) }

/** Head-on attacks against one opponent: which weapons touched it, and how far any hinge was pulled. */
async function attack(name, foe, rounds = 4) {
  const m = new Match([{ id: 'a', robot: load(name) }, { id: 'b', robot: load(foe) }], () => {}, { mode: 'KNOCKOUT_ONLY' })
  await m.build(); m.countdown(20)
  const a = m.robots.get('a'), b = m.robots.get('b')
  let seq = 0, worst = 0
  const off = (u) => Math.max(0, ...u.phys.arms.map((arm) => world(a.body, arm.pivot).distanceTo(world(arm.body, arm.pivot))))
  const touched = new Set()
  const run = (ticks, input) => {
    for (let i = 0; i < ticks && m.phase !== PHASE.over; i++) {
      m.setInput('a', { fwd: 0, turn: 0, primary: false, secondary: false, recover: true, aim: null, seq: ++seq, ...input })
      m.setInput('b', { fwd: 0, turn: 0, primary: false, secondary: false, recover: true, aim: null, seq })
      m.step()
      for (const u of a.units) {
        if (u.touching === 'b') touched.add(u.weaponId)
        worst = Math.max(worst, off(u))
      }
    }
  }
  const act = (slot, action, phase = 'press') => m.action('a', { slot, action, phase })
  const plan = a.units.map((u) => attackOf(u.weaponId))
  run(5)
  // a spinning blade needs its 2.5 s to wind up
  plan.forEach((p, slot) => { if (p.attack === 'spin') act(slot, 'spin') })
  run(160)
  for (let k = 0; k < rounds && m.phase !== PHASE.over; k++) {
    // nose to nose with the other robot, a short run up, then drive in and attack
    const p = a.body.translation(), q = a.body.rotation(), n = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)), d = a.half.z + b.half.z + 3
    b.body.setTranslation({ x: p.x + n.x * d, y: b.body.translation().y, z: p.z + n.z * d }, true)
    b.body.setLinvel({ x: 0, y: 0, z: 0 }, true); b.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    // turned to face us: the other robot's front is toward ours
    b.body.setRotation(new THREE.Quaternion(q.x, q.y, q.z, q.w).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)), true)
    b.units.forEach((u) => u.phys.snap())
    run(30, { fwd: 1 })
    plan.forEach((p, slot) => { if (p.attack !== 'spin') act(slot, p.attack) })
    run(50, { fwd: 1 })
    plan.forEach((p, slot) => { if (p.attack !== 'spin' && p.attack !== 'disc') act(slot, p.attack) })   // and again, once it is close
    run(50, { fwd: 0.6 })
    plan.forEach((p, slot) => { if (p.hold && p.attack !== 'spin') act(slot, p.attack, 'release'); if (p.reset) act(slot, p.reset) })
    run(40, { fwd: -1 })
    plan.forEach((p, slot) => { if (p.reset && p.hold) act(slot, p.reset, 'release') })
  }
  run(40)
  // a knock-out ends the match early (the world is gone with it)
  const back = m.phase === PHASE.over ? 0 : Math.max(0, ...a.units.map(off))
  const gone = a.units.filter((u) => u.gone).map((u) => u.weaponId)
  m.stop?.()
  return { touched, worst, back, gone, weapons: a.units.map((u) => u.weaponId) }
}

describe.each(ROBOTS)('%s weapons', (name) => {
  it('are held by the part they stand on and leave with it', () => {
    const robot = load(name)
    const byId = new Map(robot.parts.map((p) => [p.id, p]))
    const links = structureLinks({ parts: robot.body.parts, bonds: robot.bonds, attachments: robot.attachments, groupOf: weaponGroupOf(byId) })
    const hubs = robot.parts.filter((p) => p.weaponId)
    expect(hubs.length).toBeGreaterThanOrEqual(1)
    for (const hub of hubs) {
      const on = robot.bonds.find((b) => b.childId === hub.id)?.parentId
      expect(on, hub.weaponId).toBeTruthy()
      expect(byId.get(on).weaponAssembly || byId.get(on).weaponId, `${hub.weaponId} stands on the body`).toBeFalsy()
      const s = new Structure(robot.body.parts.map((p) => p.id), robot.rootId, links)
      expect(s.attached().size).toBe(robot.body.parts.length)
      expect(links.filter((l) => l.includes(hub.id) && l.includes(on)), hub.weaponId).toHaveLength(1)
    }
  })

  it('stay on their pins and every one of them touches the other robot in a head-on attack', async () => {
    const touched = new Set()
    for (const foe of OPPONENTS) {
      const r = await attack(name, foe)
      r.touched.forEach((w) => touched.add(w))
      expect(r.gone, `${name} v ${foe}: no weapon breaks off in a few rams`).toEqual([])
      expect(r.back, `${name} v ${foe}: back on its hinges`).toBeLessThan(0.3)
      expect(r.worst, `${name} v ${foe}: the hinge gives a little under a full-speed ram`).toBeLessThan(1.5)
      if (process.env.MOUNTS_REPORT) console.log(`${name} v ${foe}: ${r.weapons.map((w) => `${w} ${r.touched.has(w) ? 'hit' : 'MISSED'}`).join(', ')}  worst ${r.worst.toFixed(2)}`)
    }
    const weapons = load(name).parts.filter((p) => p.weaponId).map((p) => p.weaponId)
    expect(weapons.filter((w) => !touched.has(w)), `${name}: weapons that never touched`).toEqual([])
  }, 120000)
})
