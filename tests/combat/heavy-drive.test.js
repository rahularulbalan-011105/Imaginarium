import { describe, it, expect, beforeAll } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { GRAVITY, SUBSTEP, chassisDesc, drive } from '../../src/combat/robotDynamics.js'
import { topSpeed, DRIVE_FRICTION_STEP } from '../../src/combat/CombatStats.js'
import { DRIVE_MU } from '../../src/combat/robotDynamics.js'

// Real Rapier, the real chassis and floor friction, the real drive: how fast
// does a robot of this mass actually go after 3 s of full throttle?
const accelFor = (m) => Math.max(0.3, Math.min(0.95, 0.66 - m * 0.01))
function run(mass) {
  const w = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 }); w.timestep = SUBSTEP
  w.createCollider(RAPIER.ColliderDesc.cuboid(200, 1, 200).setTranslation(0, -1, 0).setFriction(0.8))
  const half = { x: 4, y: 2, z: 5 }
  const body = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, half.y + 0.05, 0)
    .setLinearDamping(0.6).setCanSleep(false).enabledRotations(false, true, false))
  w.createCollider(chassisDesc(RAPIER, half).setMass(mass), body)
  const r = { mass: body.mass(), inertiaY: body.mass() * 164 / 12 }
  const opts = { maxSpeed: topSpeed(mass), accel: accelFor(mass), turn: 3, turnGain: 0.9, dt: 1 / 60 }
  for (let i = 0; i < 30; i++) w.step()
  for (let i = 0; i < 180; i++) { drive(body, r, { fwd: 1, turn: 0 }, opts); w.step(); w.step() }
  const v = body.linvel()
  return { speed: Math.hypot(v.x, v.z), stated: opts.maxSpeed }
}

describe('heavy robots are slow, never stuck', () => {
  beforeAll(() => RAPIER.init())
  it('every weight moves, and heavier is slower', () => {
    let last = Infinity
    for (const m of [2, 10, 20, 35, 60, 100]) {
      const { speed } = run(m)
      expect(speed, `${m} kg`).toBeGreaterThan(2.5)
      expect(speed, `${m} kg`).toBeLessThanOrEqual(last + 0.05)
      last = speed
    }
  })
  it('the speed on the card is the speed it really reaches', () => {
    for (const m of [2, 15, 35]) {
      const { speed, stated } = run(m)
      expect(Math.abs(speed - stated) / stated, `${m} kg`).toBeLessThan(0.06)
    }
  })
  it('the stats and the drive agree on floor friction', () => {
    expect(DRIVE_FRICTION_STEP).toBeCloseTo(DRIVE_MU * GRAVITY / 60, 9)
  })
  it('light robots keep the speed they had before the fix', () => {
    expect(run(2).speed).toBeGreaterThan(13.5)
    expect(run(2).speed).toBeLessThan(14.6)
  })
})
