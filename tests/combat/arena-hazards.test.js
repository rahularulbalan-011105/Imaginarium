import { describe, it, expect, beforeAll } from 'vitest'
import R from '@dimforge/rapier3d-compat'
import { planArena } from '../../src/combat/arenaPlan.js'
import { cageBlocks, solidFloor } from '../../src/combat/arenaLayout.js'
import { chassisDesc, GROUPS, GRAVITY, SUBSTEP } from '../../src/combat/robotDynamics.js'
import { ArenaHazards, HAZARD, cageSlots } from '../../src/combat/arenaHazards.js'

beforeAll(() => R.init())
const r = { w: 9, l: 12, h: 4 }
const plan = () => planArena([r, r], { pits: false, cage: true })

/** One robot left standing at x, z for `seconds`, from `from` ms into the round. */
function stand(p, x, z, seconds, from) {
  const w = new R.World({ x: 0, y: -GRAVITY, z: 0 }); w.timestep = SUBSTEP
  const block = (c, h, g) => w.createCollider(R.ColliderDesc.cuboid(h.x, h.y, h.z).setTranslation(c.x, c.y, c.z).setFriction(0.8).setCollisionGroups(g))
  const f = solidFloor(p.half); block(f.center, f.half, GROUPS.floor)
  for (const b of cageBlocks(p)) block(b.center, b.half, GROUPS.wall)
  const half = { x: r.w / 2, y: r.h / 2, z: r.l / 2 }
  const body = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, half.y + 0.05, z).setLinearDamping(0.6).setAngularDamping(1.6))
  w.createCollider(chassisDesc(R, half).setDensity(0.02).setCollisionGroups(GROUPS.chassis), body)
  const hz = new ArenaHazards(p), hits = [], bot = { id: 'A', body, half, mass: body.mass() }
  let top = 0
  for (let i = 0; i < seconds * 60; i++) {
    const t = from + (i * 1000) / 60
    w.step(); w.step()
    hz.step(1 / 60, t, [bot], t, h => hits.push(h))
    top = Math.max(top, body.translation().y)
  }
  return { hits, at: { ...body.translation() }, top, slip: bot.slipUntil }
}

describe("The Cage's hazards", () => {
  it('raise one mirrored group at a time, with a warning first, and never before the fight has begun', () => {
    const hz = new ArenaHazards(plan())
    expect(hz.slots.length).toBeGreaterThanOrEqual(8)
    for (const s of hz.slots) expect(hz.slots.some(o => Math.abs(o.x + s.x) < 1e-6 && Math.abs(o.z + s.z) < 1e-6 && o.group === s.group)).toBe(true)
    const seen = new Set()
    for (let t = 0; t < 40000; t += 50) {
      const up = hz.slots.filter(s => hz.state(t, s).up > 0)
      if (t < HAZARD.firstAt) expect(up).toHaveLength(0)
      expect(new Set(up.map(s => s.group)).size).toBeLessThanOrEqual(1)
      for (const s of up) seen.add(s.group)
    }
    expect([...seen].sort()).toEqual([...hz.groups].sort())       // every saw gets its turn
    const first = hz.slots.find(s => hz.state(HAZARD.firstAt + 500, s).up === 1)
    expect(hz.state(HAZARD.firstAt - 300, first)).toEqual({ up: 0, warn: true })
  })
  it('a raised saw bites and throws the robot off; the same spot is safe when it is down', () => {
    const p = plan(), hz = new ArenaHazards(p), s = hz.slots.find(o => hz.state(HAZARD.firstAt + 500, o).up === 1)
    const on = stand(p, s.x, s.z, 2, HAZARD.firstAt)
    expect(on.hits.length).toBeGreaterThan(0)
    expect(on.hits.every(h => h.kind === 'saw')).toBe(true)
    expect(Math.abs(on.at.x - s.x)).toBeGreaterThan(1)
    expect(on.top).toBeGreaterThan(2.3)
    expect(stand(p, s.x, s.z, 2, 0).hits).toHaveLength(0)
  })
  it('a screw drags a robot along the wall and wears it down; the open floor does neither', () => {
    const p = plan(), b = cageBlocks(p).find(x => x.kind === 'screw' && x.sx > 0 && x.sz > 0)
    const z = b.center.z - b.half.z * 0.5
    const on = stand(p, b.center.x - b.half.x - r.w / 2 - 0.1, z, 1, 0)
    expect(on.hits.length).toBeGreaterThanOrEqual(2)
    expect(on.at.z).toBeGreaterThan(z + 1)
    // It lets go: held for a moment, then thrown clear and left alone.
    const long = stand(p, b.center.x - b.half.x - r.w / 2 - 0.1, z, 3, 0)
    expect(long.hits.length).toBeLessThanOrEqual(6)
    expect(long.at.x).toBeLessThan(b.center.x - b.half.x - r.w / 2 - 2)
    expect(stand(p, 0, 0, 1, 0).hits).toHaveLength(0)
  })
  it('exist only in The Cage, and never under a start square', () => {
    expect(cageSlots(planArena([r, r], { pits: true }))).toEqual([])
    const p = plan()
    p.spawns.forEach((s, i) => expect(stand(p, s.x, s.z, 2, HAZARD.firstAt + i * HAZARD.cycle).hits).toHaveLength(0))
  })
})
