import { describe, it, expect, beforeAll } from 'vitest'
import R from '@dimforge/rapier3d-compat'
import { MODES, verdict, modeOf, isMode, isCage } from '../../src/combat/battleModes.js'
import { planArena } from '../../src/combat/arenaPlan.js'
import { solidFloor, floorSlabs, catchSlab, isRingOut, cageBlocks } from '../../src/combat/arenaLayout.js'
import { chassisDesc, GROUPS, GRAVITY, SUBSTEP } from '../../src/combat/robotDynamics.js'

beforeAll(() => R.init())
const bot = (id, o = {}) => ({ id, out: false, ko: false, unable: false, ...o })

describe('who wins, by mode', () => {
  it('Pit Elimination: only a fall wins; a wreck is not a win', () => {
    const m = MODES.PIT_ELIMINATION
    expect(verdict(m, [bot('a', { ko: true, unable: true }), bot('b')])).toEqual({ over: false })
    expect(verdict(m, [bot('a', { out: true }), bot('b')])).toMatchObject({ over: true, winner: 'b', method: 'pit' })
    expect(verdict(m, [bot('a', { unable: true }), bot('b', { unable: true })])).toMatchObject({ over: true, winner: null, method: 'stalemate' })
    expect(verdict(m, [bot('a'), bot('b')], { timeUp: true })).toMatchObject({ over: true, winner: null, method: 'time' })
  })
  it('Knockout Only: falls do not count, knockouts do', () => {
    const m = MODES.KNOCKOUT_ONLY
    expect(m.pits).toBe(false)
    expect(verdict(m, [bot('a', { out: true }), bot('b')])).toEqual({ over: false })
    expect(verdict(m, [bot('a', { ko: true }), bot('b')])).toMatchObject({ winner: 'b', method: 'knockout' })
    expect(verdict(m, [bot('a'), bot('b')], { timeUp: true })).toMatchObject({ method: 'judges' })
  })
  it('Ultimate Battle: either way wins; both at once is a draw', () => {
    const m = MODES.COMBINED
    expect(verdict(m, [bot('a', { out: true }), bot('b')])).toMatchObject({ winner: 'b', method: 'pit' })
    expect(verdict(m, [bot('a'), bot('b', { ko: true })])).toMatchObject({ winner: 'a', method: 'knockout' })
    expect(verdict(m, [bot('a', { out: true }), bot('b', { out: true })])).toMatchObject({ over: true, winner: null })
    expect(verdict(m, [bot('a', { ko: true }), bot('b', { ko: true })])).toMatchObject({ over: true, winner: null })
  })
  it('knows its own names, and nothing else', () => {
    expect(isMode('NUKES')).toBe(false)
    expect(modeOf('NUKES').id).toBe('COMBINED')
    for (const m of Object.values(MODES)) expect(m.name && m.short && m.objective).toBeTruthy()
  })
})

describe('Knockout Only has no pits at all', () => {
  it('the floor is whole, and every corner holds a robot up', () => {
    const r = { w: 9, l: 12, h: 4 }, plan = planArena([r, r], { pits: false })
    expect(plan.pits).toBe(false)
    const w = new R.World({ x: 0, y: -GRAVITY, z: 0 }); w.timestep = SUBSTEP
    const f = solidFloor(plan.half)
    w.createCollider(R.ColliderDesc.cuboid(f.half.x, f.half.y, f.half.z).setTranslation(f.center.x, f.center.y, f.center.z).setCollisionGroups(GROUPS.floor))
    const c = plan.half - 6
    for (const [x, z] of [[c, c], [-c, c], [c, -c], [-c, -c]]) {
      const b = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, 3, z).setCanSleep(false))
      w.createCollider(chassisDesc(R, { x: 4.5, y: 2, z: 6 }).setCollisionGroups(GROUPS.chassis), b)
      for (let i = 0; i < 300; i++) w.step()
      expect(b.translation().y).toBeGreaterThan(1)
      expect(isRingOut(b.translation(), plan)).toBe(false)
    }
  })
  it('the pit modes still get real holes', () => {
    const plan = planArena([{ w: 9, l: 12, h: 4 }, { w: 9, l: 12, h: 4 }], { pits: MODES.PIT_ELIMINATION.pits })
    expect(plan.pits).toBe(true)
    expect(floorSlabs(plan.half, plan.pitInner)).toHaveLength(3)
    expect(catchSlab(plan.half, plan.catchY).center.y).toBeLessThan(-20)
  })
})

describe('The Cage', () => {
  const r = { w: 9, l: 12, h: 4 }
  it('is the knockout arena, the same plan wherever it is worked out, and it can travel', () => {
    expect(isCage('KNOCKOUT_ONLY')).toBe(true)
    expect(isCage('COMBINED')).toBe(false)
    const p = planArena([r, r], { pits: false, cage: true })
    expect(JSON.parse(JSON.stringify(p))).toEqual(p)
    expect(p.id).not.toBe(planArena([r, r], { pits: false }).id)
    expect(cageBlocks(planArena([r, r], { pits: false }))).toEqual([])
  })
  it('keeps its screws inside the walls and clear of both start places, for any size of robot', () => {
    for (const [a, b] of [[{ w: 3, l: 4, h: 2 }, { w: 3, l: 4, h: 2 }], [r, r], [{ w: 38, l: 7, h: 4 }, r], [{ w: 46, l: 46, h: 20 }, { w: 3, l: 4, h: 2 }]]) {
      const p = planArena([a, b], { pits: false, cage: true }), blocks = cageBlocks(p)
      expect(blocks).toHaveLength(12)
      for (const f of blocks) {
        for (const k of ['x', 'y', 'z']) expect(f.half[k]).toBeGreaterThan(0.2)
        expect(Math.abs(f.center.x) + f.half.x).toBeLessThanOrEqual(p.half)
        expect(Math.abs(f.center.z) + f.half.z).toBeLessThanOrEqual(p.half + 1e-6)
        p.spawns.forEach((s, i) => {
          const q = [a, b][i], gapX = Math.abs(f.center.x - s.x) - f.half.x - q.l / 2, gapZ = Math.abs(f.center.z - s.z) - f.half.z - q.w / 2
          expect(Math.max(gapX, gapZ)).toBeGreaterThan(0.5)
        })
      }
    }
  })
})
