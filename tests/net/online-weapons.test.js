import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { Match } from '../../server/match.js'
import { PHASE, ROBOT_SCHEMA_VERSION, sanitizeAction } from '../../src/net/protocol.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import HULLS from '../../src/combat/weaponHulls.json'
import { CONTACT_WEAPONS } from '../../src/combat/contactWeapons.js'
import { tiltOf } from '../../src/combat/robotDynamics.js'

// The authoritative server's own match, stepped by hand.
const half = { x: 2.6, y: 0.9, z: 3 }
function payload(name, weapon) {
  const box = { id: 'c', name, type: 'box', position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { ...half }, physics: { material: 'plastic' } }
  const parts = [box], weapons = []
  if (weapon) {
    parts.push({ id: 'w', name: weapon, type: 'csg', position: { x: 0, y: 1, z: 4 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 0.5, y: 0.5, z: 0.5 }, weaponId: weapon })
    let rear = -Infinity
    for (const r of Object.values(HULLS[weapon])) for (const h of r) for (let i = 0; i < h.length; i += 3) rear = Math.max(rear, h[i])
    const F = new THREE.Matrix4().makeTranslation(0, -half.y + 0.12, half.z + rear * 0.5).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(0.5, 0.5, 0.5))
    weapons.push({ weaponId: weapon, frames: Object.fromEntries(Object.keys(HULLS[weapon]).map(r => [r, F.toArray()])) })
  }
  return { schema: ROBOT_SCHEMA_VERSION, rootId: 'c', name, parts, bonds: [], attachments: {}, body: { half, comY: 0, weapons } }
}

async function fight(a, b) {
  const sent = []
  const m = new Match([['A', a], ['B', b]].map(([id, p]) => { const c = sanitizeRobotPayload(p); if (!c.ok) throw new Error(c.reason); return { id, robot: c.robot } }), (e, d) => sent.push([e, d]))
  await m.build()
  m.phase = PHASE.active
  let seq = 0
  const run = (s, inA = {}, inB = {}) => { for (let i = 0; i < s * 60 && m.phase === PHASE.active; i++) { seq++; m.setInput('A', { fwd: 0, turn: 0, ...inA, seq }); m.setInput('B', { fwd: 0, turn: 0, ...inB, seq }); m.step() } }
  return { m, sent, run, A: m.robots.get('A'), B: m.robots.get('B'), hp: (id) => m.actors.get(id).armor + m.actors.get(id).core, snap: () => { m.snapshot(); return sent.filter(x => x[0] === 'snapshot').at(-1)[1] } }
}

describe('online: the flipper', () => {
  it('a miss moves the plate and touches nobody', async () => {
    const f = await fight(payload('Ann', 'flipper'), payload('Ben'))
    f.run(0.3); const hp = f.hp('B')
    expect(f.m.action('A', { slot: 0, action: 'flip', phase: 'press' })).toBe(true)
    f.run(0.3)
    expect(f.snap().robots[0].w[0].c.strike[1]).toBeLessThan(-0.9)
    f.run(2); expect(f.hp('B')).toBe(hp); expect(tiltOf(f.B.body.rotation())).toBeLessThan(0.05)
  })
  it('lifts and overturns a real opponent, and both players are told the same thing', async () => {
    const f = await fight(payload('Ann', 'flipper'), payload('Ben'))
    for (let i = 0; i < 60 && !f.A.units[0].touching; i++) f.run(0.05, { fwd: 0.6 })
    expect(f.A.units[0].touching).toBe('B')
    f.run(0.2, { fwd: 0.5 })
    const hp = f.hp('B')
    f.m.action('A', { slot: 0, action: 'flip', phase: 'press' })
    let top = 0
    for (let i = 0; i < 30; i++) { f.run(0.1); top = Math.max(top, f.B.body.translation().y) }
    expect(top).toBeGreaterThan(2)
    expect(hp - f.hp('B')).toBeGreaterThan(0); expect(hp - f.hp('B')).toBeLessThan(40)   // one small hit, not a stream
    const s = f.snap().robots.find(r => r.id === 'B'), q = f.B.body.rotation()
    expect(s.q[3]).toBeCloseTo(q.w, 3)
    expect(s.tipped).toBe(tiltOf(q) > 1.05)
  })
  it('an overturned robot stays over until its own player recovers it, unrepaired', async () => {
    const f = await fight(payload('Ann', 'flipper'), payload('Ben'))
    f.run(0.2)
    f.B.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true)
    f.m.actors.get('B').armor -= 50
    f.run(1.5); expect(tiltOf(f.B.body.rotation())).toBeGreaterThan(2)
    f.run(0.3, { recover: true }); expect(tiltOf(f.B.body.rotation())).toBeGreaterThan(2)      // Ann cannot do it for Ben
    const hp = f.hp('B')
    f.run(1.2, {}, { recover: true })
    expect(tiltOf(f.B.body.rotation())).toBeLessThan(0.2); expect(f.hp('B')).toBe(hp)
    expect(f.snap().robots.find(r => r.id === 'B').recoverIn).toBeGreaterThan(0)
  })
  it('counts out a robot that stays down', async () => {
    const f = await fight(payload('Ann', 'flipper'), payload('Ben'))
    f.run(0.2); f.B.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true); f.run(12)
    // On its back it could still press Recover: it gets 20 s, not 10.
    expect(f.m.result).toBe(null)
    f.run(9)
    expect(f.m.result).toMatchObject({ winner: 'A', method: 'knockout' })
  })
})

// Drive up to the other robot until the weapon really touches it.
const closeIn = (f) => { for (let i = 0; i < 90 && !f.A.units[0].touching; i++) f.run(0.05, { fwd: 0.6 }) }

describe('online: every weapon', () => {
  for (const [w, def] of Object.entries(CONTACT_WEAPONS)) it(w, async () => {
    const f = await fight(payload('Ann', w), payload('Ben')), u = f.A.units[0]
    const state = () => f.snap().robots[0].w[0].c
    // Every action does something, and both players would be told.
    for (const a of def.actions) {
      const before = JSON.stringify(state()[a.channel])
      f.m.action('A', { slot: 0, action: a.id, phase: 'press' }); f.run(0.35)
      if (a === def.actions[0]) expect(JSON.stringify(state()[a.channel]), a.id).not.toBe(before)
      f.m.action('A', { slot: 0, action: a.id, phase: 'release' })
    }
    f.run(2.5)
    // Nobody is hurt by a weapon used on thin air.
    expect(f.m.telemetry.get('B').taken).toBe(0)
    // Used on the opponent, it lands.
    const go = (id) => f.m.action('A', { slot: 0, action: id, phase: 'press' })
    if (def.kind === 'spinner') { go('spin'); f.run(2) }
    if (def.kind === 'saw') { if (!u.channels.spin.on) go('disc'); f.run(1.5) }
    if (def.mount === 'top') for (let i = 0; i < 70 && f.B.body.translation().x - f.A.body.translation().x > 6.4; i++) f.run(0.05, { fwd: 0.6 })
    else closeIn(f)
    if (def.kind === 'grabber') f.run(0.8, { fwd: 0.6 })
    f.run(0.2, { fwd: 0.6 })
    if (def.kind === 'saw') go('lower')
    else if (def.kind !== 'spinner') go(def.actions[0].id)
    let top = 0, grip = false
    for (let i = 0; i < 30; i++) { f.run(0.1, { fwd: 0.2 }); top = Math.max(top, f.B.body.translation().y); grip = grip || !!u.grip }
    if (def.kind === 'lifter') expect(top).toBeGreaterThan(1.2)
    else if (def.kind === 'grabber') expect(grip).toBe(true)
    else expect(f.m.telemetry.get('B').taken, 'damage').toBeGreaterThan(0)
    // It cannot be worked by anyone else, or once it is gone.
    expect(f.m.action('B', { slot: 0, action: def.actions[0].id, phase: 'press' })).toBe(false)
    u.gone = true
    expect(f.m.action('A', { slot: 0, action: def.actions[0].id, phase: 'press' })).toBe(false)
  })
  it('the hammer saw: hold Space to spin the blade down onto them, let go to stop and raise it', async () => {
    const f = await fight(payload('Ann', 'hammer-saw'), payload('Ben')), st = () => f.snap().robots[0].w[0].c, go = (id, phase = 'press') => f.m.action('A', { slot: 0, action: id, phase })
    // held: the arm comes down at once, the blade takes about 2.5 s to reach full speed
    go('disc'); f.run(1); expect(st().spin[0]).toBe('starting'); expect(st().arm[1]).toBeGreaterThan(0.6)
    f.run(2); expect(st().spin[0]).toBe('active')
    // Q and E still move the arm by hand while the blade runs
    go('raise'); f.run(1.2); expect(st().spin[0]).toBe('active'); expect(st().arm[1]).toBeLessThan(0)
    go('raise', 'release'); go('lower'); f.run(1.2); expect(st().arm[1]).toBeGreaterThan(0.6)
    go('lower', 'release')
    // let go: the blade runs down in about 1.5 s and the arm goes back up
    go('disc', 'release'); f.run(2); expect(st().spin[0]).toBe('idle'); expect(st().arm[1]).toBeLessThan(0)
    go('lower'); f.run(1.2); expect(st().spin[0]).toBe('idle'); expect(st().arm[1]).toBeGreaterThan(0.6)
  })

  it('a blade held when the connection drops spins down by itself', async () => {
    const f = await fight(payload('Ann', 'hammer-saw'), payload('Ben')), st = () => f.snap().robots[0].w[0].c
    f.m.action('A', { slot: 0, action: 'disc', phase: 'press' }); f.run(3); expect(st().spin[0]).toBe('active')
    f.m.releaseWeapons('A'); f.run(2); expect(st().spin[0]).toBe('idle'); expect(st().arm[1]).toBeLessThan(0)
  })
  it('a held blade keeps spinning through a short stall, and spins down after a long silence', async () => {
    const f = await fight(payload('Ann', 'vertical-spinner'), payload('Ben')), st = () => f.snap().robots[0].w[0].c
    f.m.action('A', { slot: 0, action: 'spin', phase: 'press', mode: 'hold' }); f.run(3)
    const silent = (s) => { for (let i = 0; i < s * 60; i++) f.m.step() }   // no packets from anyone
    silent(1); expect(st().spin[0]).toBe('active')                         // a screen hiccup: still held
    f.run(0.5); silent(2.5); expect(['stopping', 'idle']).toContain(st().spin[0])
  })
})

describe('online: parts', () => {
  const plated = (name, material) => {
    const p = payload(name)
    p.parts.push({ id: 'plate', name: 'Plate', type: 'box', position: { x: 0, y: 1, z: 3.2 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 0.5, z: 0.15 }, physics: { material } })
    p.bonds.push({ parentId: 'c', childId: 'plate' })
    p.body.parts = [{ id: 'c', c: { x: 0, y: 0, z: 0 }, h: { ...half } }, { id: 'plate', c: { x: 0, y: 0, z: 3.15 }, h: { x: 1, y: 0.5, z: 0.15 }, parent: 'c' }]
    return p
  }
  const shoot = (f, dmg) => f.m.damage.apply({ targetId: 'B', sourceId: 'A', damageType: 'kinetic', amounts: { armor: 1 }, impact: dmg, partId: 'plate', hitPoint: { ...f.B.body.translation() } })
  it('come off when their mount gives way, once, and stay off', async () => {
    const f = await fight(payload('Ann'), plated('Ben', 'plastic'))
    for (let i = 0; i < 80 && !f.B.lost.size; i++) shoot(f, 40)
    expect(f.snap().robots.find(r => r.id === 'B').lost).toEqual(['plate'])
    expect(f.sent.filter(([e, d]) => e === 'event' && d.kind === 'detach')).toHaveLength(1)
    shoot(f, 400); expect(f.sent.filter(([e, d]) => e === 'event' && d.kind === 'detach')).toHaveLength(1)
    expect(f.B.mass).toBeLessThan(f.m.measured.get('B').stats.mass)
  })
  it('hold on longer the tougher they are made', async () => {
    const hits = async (mat) => { const f = await fight(payload('Ann'), plated('Ben', mat)); let k = 0; while (!f.B.lost.size && k < 900) { shoot(f, 8); k++ } return k }
    expect(await hits('iron')).toBeGreaterThan(await hits('plastic'))
  })
  it('a match paused for a lost connection stops every clock', async () => {
    const f = await fight(payload('Ann'), payload('Ben'))
    f.run(0.5); const t = f.m.activeMs
    f.m.pause(1000); for (let i = 0; i < 200; i++) f.m.step()
    expect(f.m.activeMs).toBe(t)
    f.m.resume(); for (let i = 0; i < 125; i++) f.m.step()
    expect(f.m.phase).toBe(PHASE.active); expect(f.m.activeMs).toBeLessThan(t + 200)
  })
})

describe('online: guns', () => {
  it('a cannon hits what it points at, and nothing behind it', async () => {
    const gun = payload('Ann'); gun.parts.push({ id: 'g', name: 'Gun', type: 'weapon_autocannon', position: { x: 0, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } })
    const f = await fight(gun, payload('Ben'))
    f.run(1.5, { primary: true }); expect(f.m.telemetry.get('B').taken).toBeGreaterThan(0)
    const g = await fight(gun, payload('Ben'))
    g.A.body.setRotation({ x: 0, y: -Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, true)
    g.run(1.5, { primary: true, aim: { x: 20, y: 1, z: 0 } }); expect(g.m.telemetry.get('B').taken).toBe(0)
  })
})

describe('online: the rest', () => {
  it('forks lift and a spinner bites, on the server', async () => {
    const f = await fight(payload('Ann', 'lifter-forks'), payload('Ben'))
    for (let i = 0; i < 60 && !f.A.units[0].touching; i++) f.run(0.05, { fwd: 0.6 })
    f.run(0.3, { fwd: 0.6 }); f.m.action('A', { slot: 0, action: 'lift', phase: 'press' }); f.run(1.2)
    expect(f.B.body.translation().y).toBeGreaterThan(1.2)
    const g = await fight(payload('Ann', 'drum-spinner'), payload('Ben')), hp = g.hp('B')
    g.m.action('A', { slot: 0, action: 'spin', phase: 'press' }); g.run(1.5); g.run(5, { fwd: 0.7 })
    expect(g.hp('B')).toBeLessThan(hp)
  })
  it('ignores weapons that are not on the robot and nonsense sizes', () => {
    const p = payload('Cheat', 'flipper')
    p.body.weapons.push({ weaponId: 'hammer', frames: p.body.weapons[0].frames })
    p.body.half = { x: 0.01, y: 0.01, z: 900 }
    p.body.weapons[0].frames.plate = new THREE.Matrix4().makeScale(40, 40, 40).toArray()
    const { robot } = sanitizeRobotPayload(p)
    expect(robot.body.weapons.map(w => w.weaponId)).toEqual(['flipper'])
    expect(robot.body.weapons[0].frames.plate).toBeUndefined()
    expect(robot.body.half.x).toBeGreaterThan(1); expect(robot.body.half.z).toBeLessThanOrEqual(23)
    expect(sanitizeAction({ slot: 99, action: 'flip' })).toBeNull(); expect(sanitizeAction(null)).toBeNull()
  })
})
