// Every Battle Robot, driven through the battle server's own Match: whichever
// robot is picked, on either side, it answers its player for the whole fight.
// The fixtures are what the browser really sends for the eight starters.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Match } from '../../server/match.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { propped, tiltOf, traction, upright } from '../../src/combat/robotDynamics.js'
import { contactWeapon } from '../../src/combat/contactWeapons.js'

const NAMES = ['wedge', 'vertical-spinner', 'horizontal-spinner', 'lifter', 'flipper', 'drum', 'tracked', 'four-wheel']
const load = (n) => sanitizeRobotPayload(JSON.parse(readFileSync(resolve(__dirname, 'fixtures/battle-robots', `${n}.json`), 'utf8'))).robot
const yaw = (q) => Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x ** 2 + q.y ** 2))
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

async function fight(a, b, mode = 'KNOCKOUT_ONLY') {
  const m = new Match([{ id: 'a', robot: load(a) }, { id: 'b', robot: load(b) }], () => {}, { mode })
  await m.build()
  m.countdown(20)
  let seq = 0
  const run = (ticks, inputs = {}) => {
    for (let i = 0; i < ticks; i++) {
      for (const id of ['a', 'b']) m.setInput(id, { fwd: 0, turn: 0, primary: false, secondary: false, recover: false, aim: null, seq: ++seq, ...inputs[id] })
      m.step()
    }
  }
  run(5)
  expect(m.phase).toBe('active')
  // The whole robot, weapon and all, or the weapon's joint drags it back.
  const throwOut = (id) => {
    const r = m.robots.get(id)
    r.body.setTranslation({ x: m.plan.half + 12, y: 9, z: 3 }, true)
    r.body.setLinvel({ x: 200, y: 60, z: 0 }, true)
    for (const u of r.units) u.phys.snap()
  }
  return { m, run, throwOut, body: (id) => m.robots.get(id).body }
}

describe('all eight battle robots answer their players online', () => {
  NAMES.forEach((name, i) => {
    const foe = NAMES[(i + 1) % 8]
    it.each([['Pit Arena', 'COMBINED'], ['The Cage', 'KNOCKOUT_ONLY']])(`${name} (v ${foe}) drives, turns and works its weapons in %s`, async (_arena, mode) => {
      const { m, run, body } = await fight(name, foe, mode)
      const p0 = { a: { ...body('a').translation() }, b: { ...body('b').translation() } }
      run(25, { a: { fwd: 1 }, b: { fwd: -1 } })            // opposite keys: neither moves the other's robot
      for (const [id, dir] of [['a', 1], ['b', -1]]) {
        const p = body(id).translation(), h = yaw(body(id).rotation())
        const along = ((p.x - p0[id].x) * Math.sin(h) + (p.z - p0[id].z) * Math.cos(h)) * dir
        expect(along, `${id} moved its own way`).toBeGreaterThan(1)
      }
      run(20)
      const y0 = { a: yaw(body('a').rotation()), b: yaw(body('b').rotation()) }
      run(12, { a: { turn: 1 }, b: { turn: -1 } })
      expect(wrap(yaw(body('a').rotation()) - y0.a)).toBeLessThan(-0.1)
      expect(wrap(yaw(body('b').rotation()) - y0.b)).toBeGreaterThan(0.1)
      const units = m.robots.get('a').units
      expect(units.length).toBeGreaterThan(0)
      units.forEach((u, slot) => {
        const before = JSON.stringify(Object.values(u.channels).map((c) => [c.speed, c.state, c.target]))
        expect(m.action('a', { slot, action: contactWeapon(u.weaponId).actions[0].id, phase: 'press', mode: null }), u.weaponId).toBe(true)
        run(6)
        expect(JSON.stringify(Object.values(u.channels).map((c) => [c.speed, c.state, c.target])), u.weaponId).not.toBe(before)
      })
      m.stop()
    }, 30000)

    it(`${name} is put back on the floor when thrown over the wall of a pitless arena`, async () => {
      const { m, run, body, throwOut } = await fight(name, foe)
      throwOut('a')
      run(60)
      const p = { ...body('a').translation() }
      expect(Math.max(Math.abs(p.x), Math.abs(p.z))).toBeLessThan(m.plan.half)
      expect(p.y).toBeGreaterThan(0)
      expect(tiltOf(body('a').rotation())).toBeLessThan(0.3)
      run(25, { a: { fwd: p.x * Math.sin(yaw(body('a').rotation())) > 0 ? -1 : 1 } })
      const q = body('a').translation()
      expect(Math.hypot(q.x - p.x, q.z - p.z)).toBeGreaterThan(1)
      expect(m.phase).toBe('active')
      m.stop()
    }, 30000)
  })

  it('still loses a robot that leaves an arena where that is the way to lose', async () => {
    const { m, run, throwOut } = await fight('wedge', 'drum', 'COMBINED')
    throwOut('a')
    run(3)
    expect(m.phase).toBe('over')
    expect(m.result.winner).toBe('b')
  }, 30000)
})

describe('held up is not flying', () => {
  const half = { x: 5, y: 2, z: 6 }
  const at = (y, vy) => ({ rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }), translation: () => ({ x: 0, y, z: 0 }), linvel: () => ({ x: 0, y: vy, z: 0 }), angvel: () => ({ x: 0, y: 0, z: 0 }), applyTorqueImpulse() { this.levelled = true } })
  const hold = { k: 26, c: 7.5, min: 0.06 }

  it('gives a propped robot enough grip and balance to work itself loose', () => {
    const r = { half, mass: 10, comFrac: 0.4, stance: 1 }, b = at(4, 0)
    expect(traction(b, r, 1000)).toBe(0)
    expect(traction(b, r, 1500)).toBeGreaterThan(0)
    upright(b, r, 1 / 60, 1500, hold)
    expect(b.levelled).toBe(true)
  })

  it('gives a flying robot none, at any point of the throw', () => {
    const r = { half, mass: 10, comFrac: 0.4, stance: 1 }
    for (let t = 0; t < 600; t += 16) expect(traction(at(20, 48 - 196.2 * (t / 1000)), r, 1000 + t)).toBe(0)
  })

  it('leaves a robot that a weapon is carrying to the weapon', () => {
    const r = { half, carriedUntil: 9000 }, b = at(4, 0)
    propped(b, r, 1000)
    expect(propped(b, r, 2000)).toBe(false)
    expect(traction(b, r, 2000)).toBe(0)
  })
})
