import { describe, it, expect } from 'vitest'
import { makeMatch, Watch, seenGap, contactsOf } from './stability-harness.js'
import { robot, play, WEAPONS } from '../balance/harness.js'
import { PHASE } from '../../src/net/protocol.js'
import { chassisPieces, lowestY, tiltOf, GRAVITY, GROUPS } from '../../src/combat/robotDynamics.js'
import ROBOTS from '../fixtures/starter-robots.json'
import { FallWatch, airborneReport } from '../../src/combat/airborne.js'

// The shape that used to hang: a long flat plate with the tall parts in the middle,
// so a box round it is mostly empty (Battle Bot's real proportions).
function frame(name = 'Frame', weapon = null) {
  const p = robot({ name, weapon }), mat = { physics: { material: 'aluminium' } }
  const half = { x: 7.2, y: 2.4, z: 7.5 }
  const spec = [['c', 0, -1.3, 0, 6, 0.3, 7.5], ['l', -4.4, -0.2, 0, 2.8, 2.2, 4.1], ['r', 4.4, -0.2, 0, 2.8, 2.2, 4.1], ['t', 0, 1.9, 0.9, 3.4, 0.5, 2.4]]
  const w = p.parts.filter(x => x.weaponPart), wb = p.body.parts.filter(b => b.id.startsWith('w_'))
  p.parts = [...spec.map(([id, x, y, z, a, b, c]) => ({ id, name: id, type: 'box', position: { x, y: y + 2.4, z }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: a, y: b, z: c }, ...mat })), ...w]
  p.bonds = [...['l', 'r', 't'].map(childId => ({ parentId: 'c', childId })), ...p.bonds.filter(b => b.childId.startsWith('w_'))]
  p.body.half = half
  p.body.parts = [...spec.map(([id, x, y, z, a, b, c]) => ({ id, c: { x, y, z }, h: { x: a, y: b, z: c }, parent: id === 'c' ? null : 'c' })), ...wb]
  return p
}

async function ring(a = frame('A'), b = frame('B'), opts = { mode: 'KNOCKOUT_ONLY' }) {
  const x = await makeMatch(a, b, opts), w = new Watch(x.m); let seq = 0
  const run = (s, inA = {}, inB = {}) => { for (let i = 0; i < Math.round(s * 60); i++) { seq++; x.m.setInput('A', { fwd: 0, turn: 0, ...inA, seq }); x.m.setInput('B', { fwd: 0, turn: 0, ...inB, seq }); x.m.step(); if (x.m.world) w.step() } }
  run(0.5)
  const put = (r, p, q) => { r.body.setTranslation(p, true); if (q) r.body.setRotation(q, true); r.body.setLinvel({ x: 0, y: 0, z: 0 }, true); r.body.setAngvel({ x: 0, y: 0, z: 0 }, true); for (const u of r.units) u.phys.snap() }
  return { ...x, w, run, put, y: (r) => r.body.translation().y, low: (r) => lowestY(r.body, r) }
}
const ROOF = { x: 0, y: 0, z: 1, w: 0 }

describe('the solid shape is the robot you can see', () => {
  it('no corner of empty space is solid above the base', async () => {
    const f = await ring(), top = chassisPieces({ x: 7.2, y: 2.4, z: 7.5 }, f.A.parts.parts.map(p => p.spec || p))
    expect(top.parts.length).toBeGreaterThan(1)
    for (const q of top.parts) expect(q.c.z + q.h.z > 5 && q.c.y + q.h.y > 0).toBe(false)     // nothing tall over the front plate
  })
  it('many parts become a few pieces that still cover every part', () => {
    const boxes = Array.from({ length: 120 }, (_, i) => ({ c: { x: (i % 10) - 4.5, y: 0.5 + (i % 3), z: Math.floor(i / 10) - 5.5 }, h: { x: 0.3, y: 0.3, z: 0.3 } }))
    const { parts } = chassisPieces({ x: 5, y: 3, z: 6 }, boxes)
    expect(parts.length).toBeLessThanOrEqual(10)
    for (const b of boxes) expect(parts.some(q => ['x', 'y', 'z'].every(k => Math.abs(b.c[k] - q.c[k]) < q.h[k] + 0.11))).toBe(true)
  })
  it('a plain box robot keeps exactly one hull', () => expect(chassisPieces({ x: 2, y: 1, z: 3 }, [{ c: { x: 0, y: 0, z: 0 }, h: { x: 2, y: 1, z: 3 } }]).parts).toEqual([]))
  it('weighs the same as before, whatever it is made of', async () => { const f = await ring(); expect(f.A.body.mass()).toBeCloseTo(f.A.mass, 3) })
})

it('the outline shots aim at is never solid, not even to another outline', () => {
  const meet = (a, b) => ((a >>> 16) & b & 0xFFFF) !== 0 && ((b >>> 16) & a & 0xFFFF) !== 0
  for (const g of [GROUPS.outline, GROUPS.chassis, GROUPS.floor, GROUPS.wall, GROUPS.arm(0), GROUPS.mount(1)]) expect(meet(GROUPS.outline, g)).toBe(false)
  expect(meet(GROUPS.outline, GROUPS.query)).toBe(true)
})

describe('gravity never lets go', () => {
  it('dropped from a height it falls at gravity and lands', async () => {
    const f = await ring(); f.put(f.A, { x: 0, y: 30, z: 0 })
    f.run(0.2); const v = f.A.body.linvel().y
    expect(v).toBeLessThan(-0.8 * GRAVITY * 0.2)
    f.run(1.5); expect(f.low(f.A)).toBeLessThan(0.15); expect(Math.abs(f.A.body.linvel().y)).toBeLessThan(1); expect(f.w.hang).toEqual([])
  })
  it('thrown by a blow, spinning, it comes down', async () => {
    const f = await ring()
    for (let i = 0; i < 12; i++) {
      f.A.body.setLinvel({ x: Math.sin(i) * 12, y: 25 + i * 2, z: Math.cos(i) * 12 }, true); f.A.body.setAngvel({ x: Math.sin(i * 3) * 9, y: i, z: Math.cos(i * 2) * 9 }, true)
      f.run(1.6)
      const on = contactsOf(f.m, f.A)
      expect(on.length, `throw ${i}`).toBeGreaterThan(0)
    }
    expect(f.w.hang).toEqual([])
  })
  it('asking to recover in the air does not catch it: it lands first', async () => {
    const f = await ring()
    f.A.body.setLinvel({ x: 0, y: 45, z: 0 }, true); f.A.body.setAngvel({ x: 6, y: 0, z: 0 }, true)
    let landed = false
    for (let i = 0; i < 40; i++) { f.run(1 / 60, { recover: true }); landed ||= i > 5 && contactsOf(f.m, f.A).length > 0; if (!landed) expect(f.A.recover || null).toBe(null) }
    expect(landed).toBe(true)
    expect(f.w.hang.filter(h => !h.recover)).toEqual([])
  })
  it('on its roof it rests on its own parts and stays there; the recovery button still works', async () => {
    const f = await ring(); f.put(f.A, { x: 0, y: 8, z: 0 }, ROOF)
    f.run(2)
    expect(tiltOf(f.A.body.rotation())).toBeGreaterThan(2)
    for (const c of contactsOf(f.m, f.A)) expect(seenGap(f.A, c.p)).toBeLessThan(0.3)
    f.run(0.8, { recover: true }); f.run(0.5)
    expect(tiltOf(f.A.body.rotation())).toBeLessThan(0.2)
  })
  it('lying on another robot it touches what you see, and falls when that drives away', async () => {
    const f = await ring(), b = f.B.body.translation()
    f.put(f.A, { x: b.x, y: 14, z: b.z + 9 }); f.run(1.5)
    expect(f.w.ghost).toEqual([])
    f.put(f.B, { x: b.x, y: 2.5, z: b.z - 25 }); f.run(1.5)
    expect(f.low(f.A)).toBeLessThan(0.2); expect(f.w.hang).toEqual([])
  })
  it('at the bell, whatever is in the air still comes down for both players', async () => {
    const f = await ring()
    f.A.body.setLinvel({ x: 0, y: 40, z: 0 }, true); f.run(0.15)
    expect(f.low(f.A)).toBeGreaterThan(3)
    const n = f.sent.filter(e => e[0] === 'snapshot').length
    f.m.finish('B', 'knockout'); f.run(1.5)
    const after = f.sent.filter(e => e[0] === 'snapshot').slice(n).map(e => e[1].robots.find(r => r.id === 'A').y)
    expect(after.length).toBeGreaterThan(15); expect(after.at(-1)).toBeLessThan(3)
    expect(f.sent.filter(e => e[0] === 'finished').length).toBe(1)
    f.run(3); expect(f.m.world).toBe(null)                     // and then it is all let go
  })
  it('a pause (or a replay) holds it and gives the same fall back', async () => {
    const fall = async (hold) => { const f = await ring(); f.put(f.A, { x: 0, y: 30, z: 0 }); f.run(0.2); if (hold) { const v = f.A.body.linvel().y; f.m.phase = PHASE.paused; f.run(2); expect(f.A.body.linvel().y).toBe(v); f.m.phase = PHASE.active } f.run(0.2); return f.y(f.A) }
    expect(await fall(true)).toBeCloseTo(await fall(false), 4)
  })
  it('pits swallow it; with no pits the floor holds', async () => {
    const p = await ring(frame('A'), frame('B'), { mode: 'PIT_ELIMINATION' }), c = p.m.plan.half - p.m.plan.pitSize / 2
    p.put(p.A, { x: c, y: 3, z: c }); p.run(0.6); expect(p.m.result?.method).toBe('pit'); p.run(1); expect(p.y(p.A)).toBeLessThan(-10)
    const k = await ring(), d = k.m.plan.half - 9
    k.put(k.A, { x: d, y: 10, z: d }); k.run(1.5); expect(k.low(k.A)).toBeGreaterThan(-0.3)
  })
})

describe('losing parts', () => {
  it('a lost part stops being solid at once', async () => {
    const f = await ring(), n = f.A.solid.length
    f.m.partLost(f.A, f.A.parts.parts.find(p => p.id === 't')); f.run(0.1)
    expect(f.A.solid.length).toBeLessThan(n); expect(f.A.hulls.some(h => h.c.y + h.h.y > 2.1)).toBe(false)
    f.put(f.A, { x: 0, y: 10, z: 0 }, ROOF); f.run(1.5); expect(f.w.ghost).toEqual([])
  })
  it('parts coming off over and over leaves no colliders behind', async () => {
    const f = await ring(); const n0 = f.A.body.numColliders()
    for (const id of ['t', 'l', 'r']) { f.m.partLost(f.A, f.A.parts.parts.find(p => p.id === id)); f.run(0.1) }
    expect(f.A.body.numColliders()).toBeLessThan(n0); expect(f.A.body.numColliders()).toBe(1 + f.A.solid.length)
    f.put(f.A, { x: 0, y: 12, z: 0 }); f.run(1.5); expect(f.low(f.A)).toBeLessThan(0.3); expect(f.w.hang).toEqual([])
  })
})

describe('the watch itself', () => {
  it('finds a body gravity has let go of, and gives it back to gravity without moving it', async () => {
    const f = await ring(), W = new FallWatch()
    f.put(f.A, { x: 0, y: 20, z: 0 }); f.A.body.setGravityScale(0, true)
    let hit = null; for (let i = 0; i < 12 && !hit; i++) { f.m.world.step(); f.m.world.step(); hit = W.step(f.m.world, f.A, 1 / 60) }
    expect(hit.fixed).toContain('gravity-off'); expect(f.y(f.A)).toBeCloseTo(20, 1); expect(f.A.body.gravityScale()).toBe(1)
    expect(airborneReport(f.m.world, f.A)).toMatchObject({ touched: false, sleeping: false, recovering: false })
    f.run(1.5); expect(f.low(f.A)).toBeLessThan(0.2)
  })
})

// Whole fights, every weapon, open-framed robots: nobody ever hangs.
describe('real matches', () => {
  for (const w of WEAPONS) it(w, async () => {
    let watch = null
    const r = await play(frame('A', w), frame('B', w), { mode: 'KNOCKOUT_ONLY', maxSeconds: 25, onStep: (m) => { (watch ||= new Watch(m)).step() } })
    expect(watch.hang, JSON.stringify(watch.hang.slice(0, 2))).toEqual([])
    expect(r.m.stats.hung || 0).toBe(0)
    expect(r.m.phase === PHASE.over || r.seconds > 20).toBe(true)
  }, 60000)
})

// The app's own starter robots, thrown at each other from every side.
describe('starter robots', () => {
  const all = Array.isArray(ROBOTS) ? ROBOTS : Object.values(ROBOTS)
  for (let i = 0; i < all.length; i++) it(all[i].name, async () => {
    const f = await ring(all[i], all[(i + 1) % all.length])
    for (let k = 0; k < 16; k++) {
      const b = f.B.body.translation(), s = Math.sin(k * 1.7), c = Math.cos(k * 2.3), n = Math.hypot(s, c, 1)
      f.put(f.A, { x: b.x + s * 4, y: 16, z: b.z + c * 4 }, { x: s / n, y: 0, z: c / n, w: 1 / n })
      f.run(1.4)
      if (!f.m.world || f.m.result) break
    }
    expect(f.w.hang).toEqual([]); expect(f.w.ghost).toEqual([])
  }, 30000)
})
