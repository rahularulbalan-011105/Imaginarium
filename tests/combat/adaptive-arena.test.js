import { describe, it, expect, beforeAll } from 'vitest'
import R from '@dimforge/rapier3d-compat'
import { envelopeOf, planArena, planOverPit, pitFor, steerClear, PLAN } from '../../src/combat/arenaPlan.js'
import { floorSlabs, catchSlab, isRingOut } from '../../src/combat/arenaLayout.js'
import { chassisDesc, GROUPS, GRAVITY, SUBSTEP, safeSpot, beginRecover } from '../../src/combat/robotDynamics.js'
import { CONTACT_WEAPONS } from '../../src/combat/contactWeapons.js'
import HULLS from '../../src/combat/weaponHulls.json'

beforeAll(() => R.init())

const ROBOTS = {
  small: { w: 3, l: 4, h: 2 }, medium: { w: 9, l: 12, h: 4 }, large: { w: 18, l: 22, h: 8 },
  long: { w: 8, l: 40, h: 5 }, wide: { w: 38, l: 7, h: 4 }, reaper: { w: 13, l: 35.8, h: 7 }, biggest: { w: 46, l: 46, h: 20 },
}
const pairs = [['small', 'small'], ['medium', 'medium'], ['large', 'large'], ['small', 'large'], ['reaper', 'medium'], ['long', 'wide'], ['biggest', 'small']]

function world(plan) {
  const w = new R.World({ x: 0, y: -GRAVITY, z: 0 }); w.timestep = SUBSTEP
  const block = (c, h, g) => w.createCollider(R.ColliderDesc.cuboid(h.x, h.y, h.z).setTranslation(c.x, c.y, c.z).setFriction(0.8).setRestitution(0.2).setCollisionGroups(g))
  for (const s of [...floorSlabs(plan.half, plan.pitInner), catchSlab(plan.half, plan.catchY)]) block(s.center, s.half, GROUPS.floor)
  for (const d of [-plan.half, plan.half]) {
    block({ x: 0, y: plan.wallH / 2, z: d }, { x: plan.half, y: plan.wallH / 2, z: 0.3 }, GROUPS.wall)
    block({ x: d, y: plan.wallH / 2, z: 0 }, { x: 0.3, y: plan.wallH / 2, z: plan.half }, GROUPS.wall)
  }
  return w
}
function robot(w, r, x, z, yaw, y = r.h / 2 + 0.2) {
  const half = { x: r.w / 2, y: r.h / 2, z: r.l / 2 }
  const b = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }).setLinearDamping(0.6).setAngularDamping(1.6).setCanSleep(false))
  w.createCollider(chassisDesc(R, half).setDensity(0.02).setCollisionGroups(GROUPS.chassis), b)
  return b
}

describe('the arena fits the robots', () => {
  for (const [a, b] of pairs) {
    it(`${a} v ${b}`, () => {
      const p = planArena([ROBOTS[a], ROBOTS[b]])
      expect(p.ok).toBe(true)
      for (const r of [ROBOTS[a], ROBOTS[b]]) {
        expect(p.pitSize).toBeGreaterThanOrEqual(Math.hypot(r.w, r.l))
      }
      // Pits never meet, and both robots start on solid floor, clear of walls, pits and each other.
      expect(p.pitInner).toBeGreaterThanOrEqual(PLAN.minInner - 0.1)
      const rs = [ROBOTS[a], ROBOTS[b]]
      p.spawns.forEach((s, i) => {
        expect(Math.abs(s.x) + rs[i].l / 2).toBeLessThan(p.half)
        expect(rs[i].w / 2).toBeLessThan(p.pitInner)
      })
      expect(p.spawns[0].x).toBe(-p.spawns[1].x)
      expect(p.spawns[1].x - p.spawns[0].x).toBeGreaterThan((rs[0].l + rs[1].l) / 2 + PLAN.gap.min - 1)
      expect(-p.catchY).toBeGreaterThan(Math.max(...rs.map(r => Math.max(r.w, r.l))))
      expect(p.half).toBeLessThanOrEqual(PLAN.maxHalf)
      expect(JSON.parse(JSON.stringify(p))).toEqual(p)                 // it has to travel
    })
  }
  it('grows with the bigger robot, and is the same whichever comes first', () => {
    const h = (a, b) => planArena([ROBOTS[a], ROBOTS[b]])
    expect(h('small', 'small').half).toBeLessThan(h('medium', 'medium').half)
    expect(h('medium', 'medium').half).toBeLessThan(h('large', 'large').half)
    expect(h('small', 'large').half).toBe(h('large', 'small').half)
    expect(h('small', 'small').id).not.toBe(h('small', 'medium').id)   // a rematch with a changed robot
    expect(h('small', 'small')).toEqual(h('small', 'small'))
  })
  it('says so when a robot is too big for any arena', () => {
    const p = planArena([ROBOTS.small, { w: 10, l: 60, h: 4 }])
    expect(p).toMatchObject({ ok: false, robot: 1 })
    expect(p.reason).toMatch(/too big/)
    expect(planArena([ROBOTS.small, { w: NaN, l: 4, h: 2 }]).ok).toBe(false)
  })
  it('counts every weapon through its whole swing, and its size', () => {
    const half = { x: 2, y: 1, z: 3 }
    for (const id of Object.keys(CONTACT_WEAPONS)) {
      const at = (z, s) => ({ weaponId: id, frames: Object.fromEntries(Object.keys(HULLS[id]).map(k => [k, [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, z, 1]])) })
      const e = envelopeOf({ half, weapons: [at(3, 1)] })
      expect(e.l, id).toBeGreaterThan(6)
      expect(envelopeOf({ half, weapons: [at(3, 1.6)] }).l, id).toBeGreaterThan(e.l)
      expect(envelopeOf({ half, weapons: [at(3, 1), at(-3, 1)] }).l, id).toBeGreaterThanOrEqual(e.l)
      for (const n of [e.w, e.l, e.h]) expect(Number.isFinite(n)).toBe(true)
    }
    expect(envelopeOf({ half })).toEqual({ w: 4, l: 6, h: 2 })
    expect(envelopeOf({ half, scale: 2 })).toEqual({ w: 8, l: 12, h: 4 })
  })
})

describe('a robot really goes down the pit', () => {
  for (const name of Object.keys(ROBOTS)) {
    it(`${name}: every corner, every way round`, () => {
      const r = ROBOTS[name], p = planArena([r, r]), c = p.half - p.pitSize / 2
      for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        for (let k = 0; k < 4; k++) {
          const w = world(p), b = robot(w, r, sx * c, sz * c, (k * Math.PI) / 4)
          for (let i = 0; i < 360; i++) w.step()
          expect(isRingOut(b.translation(), p), `yaw ${k * 45}, corner ${sx},${sz}`).toBe(true)
          w.free()
        }
      }
    })
    it(`${name}: shoved over the rim, however it is turned, it goes in and never hangs there`, () => {
      const r = ROBOTS[name], p = planArena([r, ROBOTS.small])
      for (let k = 0; k < 4; k++) {
        const w = world(p), at = p.pitInner - 1, b = robot(w, r, at, at, (k * Math.PI) / 4)
        for (let i = 0; i < 900 && !isRingOut(b.translation(), p); i++) {
          const v = b.linvel(); b.setLinvel({ x: 10, y: v.y, z: 10 }, true); w.step()
        }
        expect(isRingOut(b.translation(), p), `yaw ${k * 45}`).toBe(true)
        w.free()
      }
    })
  }
  it('a wheel over the edge is not out', () => {
    for (const name of ['small', 'medium', 'large', 'reaper']) {
      const r = ROBOTS[name], p = planArena([r, r]), w = world(p)
      // Centre on the floor, nose hanging over.
      const b = robot(w, r, p.pitInner + p.pitSize / 2, p.pitInner - r.l * 0.2, 0)
      for (let i = 0; i < 360; i++) { w.step(); expect(isRingOut(b.translation(), p)).toBe(false) }
      expect(b.translation().y).toBeGreaterThan(0)
      w.free()
    }
  })
  it('the floor holds everywhere else', () => {
    const r = ROBOTS.medium, p = planArena([r, r])
    for (const [x, z] of [[0, 0], [p.spawns[0].x, 0], [p.spawns[1].x, 0], [0, p.half - 8], [p.half - 8, 0]]) {
      const w = world(p), b = robot(w, r, x, z, 0.4)
      for (let i = 0; i < 240; i++) w.step()
      expect(b.translation().y).toBeGreaterThan(1); w.free()
    }
  })
})

describe('recovery and the AI know the same pits', () => {
  it('only ever sets a robot down on solid floor', () => {
    for (const name of Object.keys(ROBOTS)) {
      const r = ROBOTS[name], p = planArena([r, r]), me = { radius: Math.max(r.w, r.l) / 2, half: { y: r.h / 2 } }
      const s = safeSpot(me, { x: p.pitInner - 1, y: 1, z: p.pitInner - 1 }, [], p)
      if (s) expect(planOverPit(p, s.x, s.z)).toBe(false)
    }
  })
  it('refuses over a pit, down one, or outside', () => {
    const r = ROBOTS.medium, p = planArena([r, r])
    const over = { x: 0, y: 0, z: 1, w: 0 }
    const go = (x, y, z) => beginRecover({ rotation: () => over, translation: () => ({ x, y, z }) }, { radius: 6, half: { x: 4.5, y: 2, z: 6 } }, 1e6, [], p)
    expect(go(p.pitInner + 2, 1, p.pitInner + 2)).toBe(false)
    expect(go(0, -0.5, 0)).toBe(false)
    expect(go(p.half + 1, 1, 0)).toBe(false)
    expect(go(0, 2, 0)).toBe(true)
  })
  it('the AI turns back from a pit and is left alone elsewhere', () => {
    const r = ROBOTS.medium, p = planArena([r, r]), inp = { fwd: 1, turn: 0.3, primary: true }
    expect(steerClear(p, { x: 0, z: 0 }, 0, { x: 0, z: 0 }, inp, r)).toBe(inp)
    const near = steerClear(p, { x: p.pitInner - 2, z: p.pitInner - 2 }, Math.PI / 4, { x: 8, z: 8 }, inp, r)
    expect(near.fwd).toBeLessThan(0)
    expect(near.primary).toBe(true)
    expect(steerClear({ ...p, pits: false }, { x: p.pitInner, z: p.pitInner }, Math.PI / 4, { x: 8, z: 8 }, inp, r)).toBe(inp)
    expect(pitFor(ROBOTS.reaper)).toBeGreaterThan(38)
  })
})
