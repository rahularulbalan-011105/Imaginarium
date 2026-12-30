// The six spinning weapons run while their key is held (Space): up to full in 2.5 s, down in 1.5 s,
// from whatever speed they are at. Rules, a real match on the server's simulation, the bots, and
// every way a key can be lost without a key-up.
import { describe, it, expect, afterEach } from 'vitest'
import { CONTACT_WEAPONS, SPIN_DOWN, SPIN_UP, actionsOf, aiCommands, spinFrac, stateWords } from '../../src/combat/contactWeapons.js'
import { actionsForKey, modeFor, modesFor } from '../../src/combat/battleControls.js'
import { WeaponUnit } from '../../src/combat/weaponUnit.js'
import { contactWeapons } from '../../src/managers/ContactWeaponManager.js'
import { PHASE } from '../../src/net/protocol.js'
import { BATTLE_ROBOTS, duel, weaponsOf } from './weaponHits.js'

const SPINNING = Object.keys(CONTACT_WEAPONS).filter((id) => CONTACT_WEAPONS[id].channels.spin)
const CARRIER = Object.fromEntries(BATTLE_ROBOTS.flatMap((n) => weaponsOf(n).map((w) => [w, n])))
// Somebody whose own front weapon does not hold this one off, head-on.
const FOE = { 'drum-spinner': 'lifter', 'horizontal-bar-spinner': 'lifter' }
const DT = 1 / 120
const run = (u, s, seen) => { for (let i = 0; i < Math.round(s / DT); i++) { u.pre(DT); seen?.(spinFrac(u.channels.spin), u) } }
const speed = (u) => spinFrac(u.channels.spin)

it('there are six of them, each on a Battle Robot', () => {
  expect(SPINNING.sort()).toEqual(['drum-spinner', 'eggbeater', 'hammer-saw', 'horizontal-bar-spinner', 'horizontal-disc-spinner', 'vertical-spinner'])
  for (const w of SPINNING) expect(CARRIER[w], w).toBeTruthy()
})

describe.each(SPINNING)('%s', (id) => {
  const key = actionsOf(id)[0].id

  it('has one control, held on Space, and no Stop', () => {
    expect(actionsOf(id)).toHaveLength(1)
    expect(actionsOf(id)[0]).toMatchObject({ key: 'A', op: 'hold', mode: 'hold' })
    const mounted = [{ slot: 0, weaponId: id }]
    expect(actionsForKey({}, ' ', mounted, 0)).toHaveLength(1)
    expect(actionsForKey({}, 'q', mounted, 0)).toHaveLength(0)
    // somebody who once chose "Press on / off" is not left with it
    expect(modesFor(id, actionsOf(id)[0])).toEqual([])
    expect(modeFor({ weaponModes: { [id]: { [key]: 'toggle' } } }, id, actionsOf(id)[0])).toBe('hold')
  })

  it('climbs smoothly to 100% in 2.5 s and falls to 0% in 1.5 s, and the blade turns at that speed', () => {
    const u = new WeaponUnit(id), max = u.channels.spin.c.max
    let last = 0, step = 0, angle = 0, reached = null, t = 0
    const watch = (f, unit) => {
      t += DT; step = Math.max(step, Math.abs(f - last)); last = f
      if (reached == null && f >= 0.999) reached = t
      const turned = (unit.channels.spin.angle - angle + 2 * Math.PI) % (2 * Math.PI)
      expect(turned).toBeCloseTo(f * max * DT, 6); angle = unit.channels.spin.angle
    }
    u.do(key); run(u, SPIN_UP / 2, watch); expect(speed(u)).toBeCloseTo(0.5, 1)
    run(u, SPIN_UP / 2 + 0.1, watch)
    expect(reached).toBeGreaterThan(2.4); expect(reached).toBeLessThan(2.6)
    expect(speed(u)).toBe(1); expect(stateWords(id, u.channels)[0].charge).toBe(1)
    u.do(key, 'release'); run(u, SPIN_DOWN / 2, watch); expect(speed(u)).toBeCloseTo(0.5, 1)
    run(u, SPIN_DOWN / 2 - 0.1, watch); expect(speed(u)).toBeGreaterThan(0)
    run(u, 0.2, watch); expect(speed(u)).toBe(0)
    expect(step).toBeLessThan(0.01)      // no jump anywhere
  })

  it('carries on from the speed it has when the key goes down again', () => {
    const u = new WeaponUnit(id)
    u.do(key); run(u, SPIN_UP); u.do(key, 'release'); run(u, 0.6)
    const f = speed(u); expect(f).toBeCloseTo(0.6, 1)
    u.do(key); expect(speed(u)).toBe(f)
    let low = 1; run(u, SPIN_UP * (1 - f) + 0.05, (x) => { low = Math.min(low, x) })
    expect(low).toBeGreaterThanOrEqual(f); expect(speed(u)).toBe(1)
  })

  it('in a real match: spins only while held, hits, and stops when let go', async () => {
    const { m, A, hits, drive, face } = await duel(CARRIER[id], FOE[id] || 'drum')
    const slot = A.units.findIndex((x) => x.weaponId === id), u = A.units[slot], ask = (phase) => m.action('a', { slot, action: key, phase })
    face(20)
    for (let i = 0; i < 30; i++) drive()
    expect(speed(u)).toBe(0)
    ask('press'); for (let i = 0; i < 75; i++) drive()
    expect(speed(u)).toBeCloseTo(0.5, 1)
    for (let i = 0; i < 80; i++) drive()
    expect(speed(u)).toBeGreaterThan(0.99)
    for (let k = 0; k < 4; k++) { face(9); for (let i = 0; i < 90; i++) drive(0.8) }
    expect(hits.filter((h) => h.by === 'a' && h.weapon === id).length, 'hits').toBeGreaterThan(0)
    ask('release'); face(20); for (let i = 0; i < 100; i++) drive()
    expect(speed(u)).toBe(0)
    m.stop()
  }, 20000)

  it('online: stops when the player goes quiet, drops out, or lets go while nothing else is allowed', async () => {
    const { m, A, B, drive, face } = await duel(CARRIER[id], 'lifter')
    const slot = A.units.findIndex((x) => x.weaponId === id), u = A.units[slot], ask = (phase) => m.action('a', { slot, action: key, phase })
    face(30)
    const other = () => m.setInput('b', { fwd: 0, turn: 0, primary: false, secondary: false, recover: false, aim: null, seq: 1e6 })
    ask('press'); for (let i = 0; i < 60; i++) drive()
    for (let i = 0; i < 150; i++) { other(); m.step() }          // not a word from the player
    expect(u.channels.spin.on).toBe(false); expect(speed(u)).toBe(0)
    drive(); ask('press'); drive(); expect(u.channels.spin.on).toBe(true)
    m.pause(1000); expect(u.channels.spin.on).toBe(false)        // connection lost
    m.phase = PHASE.active; drive(); ask('press'); drive()
    m.actors.get('a').powerDown = true
    ask('release'); expect(u.channels.spin.on).toBe(false)       // no power: a release still counts
    expect(ask('press')).toBe(false); expect(u.channels.spin.on).toBe(false)
    expect(B.id).toBe('b'); m.stop()
  }, 20000)

  it('a bot holds the same key', () => {
    const u = new WeaponUnit(id), see = (dist, facing = 0) => aiCommands(id, u.channels, { dist, reach: 14, facing, hit: false, t: 9 })
    for (const c of see(16)) u.do(c.id, c.phase)
    expect(u.channels.spin.on).toBe(true)
    run(u, SPIN_UP + 0.1, () => { for (const c of see(16)) u.do(c.id, c.phase) })
    expect(speed(u)).toBe(1)
  })
})

describe('hammer saw', () => {
  const { min, max } = CONTACT_WEAPONS['hammer-saw'].channels.arm
  it('comes down while held, stays down, and lifts when let go', () => {
    const u = new WeaponUnit('hammer-saw'), arm = u.channels.arm
    expect(arm.angle).toBe(min)
    u.do('disc'); run(u, 0.3); expect(arm.angle).toBeGreaterThan(min); expect(arm.angle).toBeLessThan(max)
    run(u, 1); expect(arm.angle).toBeCloseTo(max); run(u, 1); expect(arm.angle).toBeCloseTo(max)
    u.do('disc', 'release'); run(u, 1); expect(arm.angle).toBeCloseTo(min)
  })
  it('a bot lifts it again when the other robot is far away', () => {
    const u = new WeaponUnit('hammer-saw')
    u.do('disc')
    expect(aiCommands('hammer-saw', u.channels, { dist: 60, reach: 14, facing: 0, hit: false, t: 9 })).toEqual([{ id: 'disc', phase: 'release' }])
  })
})

describe('leaving the window', () => {
  afterEach(() => contactWeapons.clear())
  it.each(SPINNING)('%s stops at once, the bot\'s too, and stays off until the player is back', (id) => {
    const key = actionsOf(id)[0].id
    const rig = (slot) => { const unit = new WeaponUnit(id); return { slot, unit, alive: true, weaponId: id, channels: unit.channels, restore() {} } }
    const mine = rig(0), bots = rig(0)
    contactWeapons._host = { getActor: () => ({ state: 'active' }) }
    contactWeapons._rigs.set('me', [mine]); contactWeapons._rigs.set('bot', [bots])
    contactWeapons.do('me', 0, key); contactWeapons.do('bot', 0, key)
    for (const r of [mine, bots]) { run(r.unit, 2); expect(speed(r.unit)).toBeGreaterThan(0.7) }
    contactWeapons.setAway(true)
    for (const r of [mine, bots]) { expect(speed(r.unit)).toBe(0); expect(r.channels.spin.on).toBe(false) }
    expect(contactWeapons.do('me', 0, key)).toBe(false); expect(contactWeapons.do('bot', 0, key)).toBe(false)
    for (const r of [mine, bots]) { run(r.unit, 1); expect(speed(r.unit)).toBe(0) }
    contactWeapons.setAway(false)
    expect(contactWeapons.do('bot', 0, key)).toBe(true)
  })
})
