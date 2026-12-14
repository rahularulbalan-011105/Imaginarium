import { describe, it, expect } from 'vitest'
import { Match } from '../../server/match.js'
import { PHASE } from '../../src/net/protocol.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { robot } from '../balance/harness.js'

// What the battle server tells the players' effects (src/combat/contactFx.js):
// real matches on the real physics.

async function match(a, b = robot({ name: 'B' })) {
  const sent = []
  const players = [['A', a], ['B', b]].map(([id, p]) => { const c = sanitizeRobotPayload(p); if (!c.ok) throw new Error(c.reason); return { id, robot: c.robot } })
  const m = new Match(players, (e, d) => sent.push([e, d]), { mode: 'KNOCKOUT_ONLY', matchMs: 60000 })
  await m.build()
  m.phase = PHASE.active
  let seq = 0
  const run = (ticks, A = {}, each = null) => {
    const from = sent.length
    for (let i = 0; i < ticks; i++) { m.setInput('A', { fwd: 0, turn: 0, ...A, seq: ++seq }); each?.(i); m.step() }
    const got = sent.slice(from)
    return {
      sc: got.filter(([e]) => e === 'snapshot').map(([, d]) => d.robots.find(r => r.id === 'A').sc || []),
      events: got.filter(([e]) => e === 'event').map(([, d]) => d),
    }
  }
  return { m, A: m.robots.get('A'), run }
}
const count = (o) => o.sc.filter(s => s.length).length

/** The same robot with its weapon mounted lower or higher (su), in a given material. */
function mounted(weapon, dy, material = 'iron') {
  const r = robot({ name: 'A', weapon })
  for (const w of r.body.weapons) for (const k of Object.keys(w.frames)) w.frames[k][13] += dy
  for (const p of r.parts) if (p.weaponPart) p.physics = { material }
  return r
}
const spin = (m) => () => { const u = m.robots.get('A').units[0]; u.channels.spin.speed = u.channels.spin.c.max; u.channels.spin.state = 'running' }

describe('floor scrape', () => {
  it('a spinner turning clear of the floor makes none', async () => {
    const { m, run } = await match(mounted('vertical-spinner', 0.6))
    run(30)
    const out = run(120, {}, spin(m))
    expect(Math.abs(m.robots.get('A').units[0].channels.spin.speed)).toBeGreaterThan(10)
    expect(count(out)).toBe(0)
  })

  it('a spinner cutting the floor sparks, and stops when it stops', async () => {
    const { m, A, run } = await match(mounted('vertical-spinner', -0.35))
    run(60)
    const out = run(90, {}, spin(m))
    expect(count(out)).toBeGreaterThan(20)
    const s = out.sc.find(x => x.length)[0]
    expect(s[0]).toBe('w0')
    expect(Math.hypot(s[4], s[5])).toBeCloseTo(1, 1)
    expect(s[6]).toBeGreaterThan(0.2)
    // Blade stopped, robot standing: touching the floor is not scraping it.
    const u = A.units[0]
    const still = run(120, {}, () => { u.channels.spin.speed = 0; u.channels.spin.state = 'off' })
    expect(count({ sc: still.sc.slice(-20) })).toBe(0)
  })

  it('plastic and rubber never spark; aluminium sparks less than iron', async () => {
    const k = {}
    for (const mat of ['iron', 'aluminium', 'plastic']) {
      const { m, run } = await match(mounted('vertical-spinner', -0.35, mat))
      run(60)
      const all = run(90, {}, spin(m)).sc.flat().map(s => s[6])
      k[mat] = all.length ? Math.max(...all) : 0
    }
    expect(k.plastic).toBe(0)
    expect(k.aluminium).toBeGreaterThan(0)
    expect(k.aluminium).toBeLessThan(k.iron)
  })

  it('a metal wedge dragged along throws sparks behind it; lifted or standing still it does not', async () => {
    const r = robot({ name: 'A', material: 'plastic' })   // light enough to get up to speed
    r.parts.push({ id: 'wg', name: 'Wedge', type: 'wedge', position: { x: 0, y: 0.4, z: 3.5 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 2, y: 0.4, z: 0.6 }, physics: { material: 'iron' } })
    r.body.parts.push({ id: 'wg', c: { x: 0, y: -0.5, z: 2.6 }, h: { x: 2, y: 0.4, z: 0.5 }, parent: 'c' })
    r.bonds.push({ parentId: 'c', childId: 'wg' })
    const { A, run } = await match(r)
    expect(count({ sc: run(60).sc.slice(-10) })).toBe(0)
    const go = run(80, { fwd: 1 })
    expect(count(go)).toBeGreaterThan(5)
    const v = A.body.linvel(), s = go.sc.filter(x => x.length).at(-1)[0]
    expect((s[4] * v.x + s[5] * v.z) / Math.hypot(v.x, v.z)).toBeLessThan(-0.8)
    // In the air: nothing to scrape.
    const up = run(8, {}, () => { const t = A.body.translation(); A.body.setTranslation({ x: 0, y: 6, z: t.z }, true); A.body.setLinvel({ x: 20, y: 0, z: 0 }, true) })
    expect(count(up)).toBe(0)
  })
})

describe('hard arrivals', () => {
  it('a wall hit is reported once, with the real point; leaning on the wall is silent', async () => {
    const { m, A, run } = await match(robot({ name: 'A' }))
    run(30)
    const H = m.plan.half
    A.body.setTranslation({ x: H - 5, y: A.half.y + 0.05, z: 8 }, true)
    const hit = run(60, {}, (i) => { if (i < 9) A.body.setLinvel({ x: 30, y: 0, z: 0 }, true) }).events.filter(e => e.kind === 'bump')
    expect(hit).toHaveLength(1)
    expect(hit[0]).toMatchObject({ target: 'A' })
    expect(Math.abs(hit[0].at.x - H)).toBeLessThan(1.2)
    expect(hit[0].dir.x).toBeLessThan(-0.9)
    expect(hit[0].speed).toBeCloseTo(14.4, 0)         // how fast it arrived, not what the solver left of it
    const lean = run(90, {}, () => A.body.applyImpulse({ x: A.mass * 2, y: 0, z: 0 }, true))
    expect(lean.events.filter(e => e.kind === 'bump')).toHaveLength(0)
  })

  it('a robot held against a wall bobs on it without raising dust again and again', async () => {
    const { m, A, run } = await match(robot({ name: 'A' }))
    run(30)
    A.body.setTranslation({ x: m.plan.half - 5, y: A.half.y + 0.05, z: 8 }, true)
    // Thrown back at the wall every 40 ticks, at 10 su/s.
    const out = run(400, {}, (i) => A.body.setLinvel({ x: i % 40 < 34 ? 10 : -4, y: 0, z: 0 }, true))
    expect(out.events.filter(e => e.kind === 'bump').length).toBeLessThanOrEqual(2)
  })

  it('a slow touch is not a hit', async () => {
    const { m, A, run } = await match(robot({ name: 'A' }))
    run(30)
    A.body.setTranslation({ x: m.plan.half - 4, y: A.half.y + 0.05, z: 8 }, true)
    const out = run(90, {}, () => A.body.setLinvel({ x: 3, y: 0, z: 0 }, true))
    expect(out.events.filter(e => e.kind === 'bump')).toHaveLength(0)
  })
})

it('reading contacts does not change the fight', async () => {
  const end = []
  for (const on of [true, false]) {
    const { m, A, run } = await match(mounted('hammer', 0))
    if (!on) { m.sense.wallHits = () => []; m.sense.scrapes = () => [] }
    run(150, { fwd: 1 }, (i) => { if (i % 40 === 0) m.action('A', { slot: 0, action: A.units[0].def.actions[0].id, phase: 'press' }) })
    const t = A.body.translation()
    end.push([t.x, t.y, t.z, m.actors.get('B').core, m.actors.get('B').armor])
  }
  expect(end[0]).toEqual(end[1])
})
