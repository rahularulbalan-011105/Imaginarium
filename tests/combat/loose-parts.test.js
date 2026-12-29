import { describe, it, expect, beforeAll } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { chassisDesc, GROUPS, GRAVITY, SUBSTEP } from '../../src/combat/robotDynamics.js'
import { physicsManager } from '../../src/managers/physics/PhysicsManager.js'
import { stepLoosePart } from '../../src/managers/physics/looseParts.js'

// The real debris body and the real chassis shape, in a real world.
const H = { x: 2, y: 1, z: 2.5 }, EDGE = 20
beforeAll(async () => { await physicsManager.init() })

function scene({ part, half = { x: 0.4, y: 0.3, z: 0.4 }, mass = 1, vel = null, robotAt = { x: 0, y: 1.02, z: 0 } }) {
  const world = physicsManager.world
  world.gravity = { x: 0, y: -GRAVITY, z: 0 }
  for (const id of ['floor', 'wall', 'p', 'r']) physicsManager.removeBody(id)
  physicsManager.setGroundEnabled(false)
  physicsManager.createStaticObstacle('floor', { x: 0, y: -1, z: 0 }, { x: EDGE, y: 1, z: EDGE }, GROUPS.floor)
  physicsManager.createStaticObstacle('wall', { x: 0, y: 3, z: EDGE + 0.5 }, { x: EDGE, y: 3, z: 0.5 }, GROUPS.wall)
  const robot = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(robotAt.x, robotAt.y, robotAt.z).setCanSleep(false))
  physicsManager._bodies.set('r', robot)
  world.createCollider(chassisDesc(physicsManager.R, H).setMass(20).setFriction(0).setCollisionGroups(GROUPS.chassis), robot)
  const body = physicsManager.createDebrisBody('p', part, half, mass), S = {}
  if (vel) body.setLinvel(vel, true)
  const log = { inside: 0, wasSolid: false }
  const run = (s, drive = 0) => {
    for (let t = 0; t < s; t += 1 / 60) {
      if (drive) robot.setLinvel({ x: 0, y: robot.linvel().y, z: drive }, true)
      physicsManager.step(SUBSTEP); physicsManager.step(SUBSTEP)
      stepLoosePart(S, body, half, [{ body: robot, half: H }], EDGE, 1 / 60)
      if (S.solid) log.wasSolid = true
      const p = body.translation(), r = robot.translation()
      const deep = Math.min(H.x - Math.abs(p.x - r.x), H.y - Math.abs(p.y - r.y), H.z - Math.abs(p.z - r.z))
      log.inside = deep > 0 && log.wasSolid ? log.inside + 1 : 0
      log.worst = Math.max(log.worst || 0, log.inside)
    }
  }
  return { robot, body, S, log, run }
}
const beside = ({ robot, body }) => { const p = body.translation(), r = robot.translation(); return Math.abs(p.x - r.x) > H.x || Math.abs(p.z - r.z) > H.z }

describe('broken-off parts and moving robots', () => {
  it('a robot driving into one shoves it along instead of swallowing it', () => {
    const s = scene({ part: { x: 0, y: 0.35, z: 6 } })
    s.run(0.2); expect(s.S.solid).toBe(true)
    s.run(1, 12)
    expect(s.log.worst).toBe(0)
    expect(beside(s)).toBe(true)
    expect(s.body.translation().z).toBeGreaterThan(8)
  })
  it('even a heavy one never slows, lifts or tips the robot', () => {
    // The same coasting run, with the part in the way and with it far off to the side.
    const coast = (x) => {
      const s = scene({ part: { x, y: 0.65, z: 3.4 }, half: { x: 0.6, y: 0.6, z: 0.6 }, mass: 60 })
      s.run(0.2)
      s.robot.setLinvel({ x: 0, y: 0, z: 20 }, true)
      let top = 0, tip = 0
      for (let i = 0; i < 40; i++) { s.run(1 / 60); const q = s.robot.rotation(); top = Math.max(top, s.robot.translation().y); tip = Math.max(tip, Math.hypot(q.x, q.z)) }
      return { z: s.robot.translation().z, top, tip, part: s.body.translation().z }
    }
    const hit = coast(0.8), free = coast(12)
    expect(hit.part).toBeGreaterThan(4)
    expect(hit.z).toBeCloseTo(free.z, 1); expect(hit.top).toBeCloseTo(free.top, 1); expect(hit.tip).toBeCloseTo(free.tip, 1)
  })
  it('one that breaks off inside the robot gets out, then turns solid', () => {
    const s = scene({ part: { x: 1.2, y: 1.6, z: 0.3 }, vel: { x: -8, y: 25, z: 0 } })
    s.run(1)
    expect(s.S.solid).toBe(true); expect(beside(s)).toBe(true)
  })
  it('gets out of a robot that is driving away with it', () => {
    const s = scene({ part: { x: 0.2, y: 1, z: -1 }, robotAt: { x: 0, y: 1.02, z: -15 } })
    s.body.setTranslation({ x: 0.2, y: 1, z: -15 }, true)
    s.run(1, 14)
    expect(s.S.solid).toBe(true); expect(beside(s)).toBe(true)
  })
  it('does not ride on a roof', () => {
    const s = scene({ part: { x: 5, y: 3, z: 0 } })
    s.run(0.05); expect(s.S.solid).toBe(true)
    s.body.setTranslation({ x: 0, y: 3.5, z: 0 }, true); s.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    s.run(1.5)
    expect(beside(s)).toBe(true); expect(s.body.translation().y).toBeLessThan(1)
  })
  it('is not trapped in a robot that pins it to a wall, nor pushed out of the arena', () => {
    const s = scene({ part: { x: 0.3, y: 0.35, z: EDGE - 0.5 }, robotAt: { x: 0, y: 1.02, z: EDGE - 7 } })
    s.run(0.2); expect(s.S.solid).toBe(true)
    s.run(2, 8)
    expect(s.log.inside).toBe(0)
    expect(s.body.translation().z).toBeLessThan(EDGE)
    expect(s.body.translation().y).toBeGreaterThan(0)
  })
})
