import { describe, it, expect } from 'vitest'
import { planArena, seatView } from '../../src/combat/arenaPlan.js'

// Online, the server starts seat i on plan.spawns[i]; every screen lists its own
// robot first. seatView reorders the plan so spawns[0] is always this screen's
// own start, without moving anything.
describe('seatView: the server plan read from one seat', () => {
  const plan = planArena([{ w: 9, l: 12, h: 4 }, { w: 18, l: 22, h: 8 }], { pits: true })

  it('seat 0 is the plan as sent', () => {
    expect(seatView(plan, 0)).toBe(plan)
  })

  it('seat 1 starts on the server\'s second spawn, with its own size', () => {
    const v = seatView(plan, 1)
    expect(v.spawns[0]).toEqual(plan.spawns[1])
    expect(v.spawns[1]).toEqual(plan.spawns[0])
    expect(v.robots[0]).toEqual(plan.robots[1])
    expect(v.robots[1]).toEqual(plan.robots[0])
  })

  it('changes nothing but the order: same arena, same id, same positions', () => {
    const v = seatView(plan, 1)
    for (const k of ['id', 'half', 'pitSize', 'pitInner', 'pits', 'wallH', 'catchY', 'fallY', 'centreR']) expect(v[k]).toEqual(plan[k])
    expect(new Set(v.spawns.map(s => s.x))).toEqual(new Set(plan.spawns.map(s => s.x)))
    expect(plan.spawns[0].x).toBeLessThan(0)   // the original is untouched
  })

  it('both screens agree on where each robot really starts', () => {
    // Seat 0's screen: me = spawns[0]; seat 1's screen: me = spawns[0] of its view.
    const a = seatView(plan, 0), b = seatView(plan, 1)
    expect(a.spawns[0]).toEqual(b.spawns[1])   // seat 0's start, seen from both sides
    expect(a.spawns[1]).toEqual(b.spawns[0])   // seat 1's start, seen from both sides
  })

  it('ignores a seat that does not exist and a plan that failed', () => {
    expect(seatView(plan, 5)).toBe(plan)
    expect(seatView(plan, -1)).toBe(plan)
    const bad = { ok: false, reason: 'too big' }
    expect(seatView(bad, 1)).toBe(bad)
  })
})
