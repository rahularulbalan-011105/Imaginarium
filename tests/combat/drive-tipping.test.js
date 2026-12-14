import { describe, it, expect, beforeAll } from 'vitest'
import RAPIER from '@dimforge/rapier3d-compat'
import { GRAVITY, SUBSTEP, chassisDesc, drive, upright, tiltOf } from '../../src/combat/robotDynamics.js'
import { topSpeed } from '../../src/combat/CombatStats.js'

// A robot must not roll itself over by DRIVING on a flat floor. The body slides
// on its hull, so floor friction acts at the floor while the drive pushes at the
// centre: without a correction, any turn put full sliding friction under the
// robot and rolled a cube onto its side in half a second. Real wheels only take
// the sideways force the turn needs, so a robot still rolls when a turn really is
// too sharp for its height, or when it is hit, and never from steering alone.
const UP = { k: 26, c: 7.5, min: 0.06 }
function run(half, { mass = 5, fwd = 1, turn = 1, seconds = 4, hitAt = null, comFrac = 0.5, stance = 0.6, maxSpeed = null, turnRate = 5 } = {}) {
  const w = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 }); w.timestep = SUBSTEP
  w.createCollider(RAPIER.ColliderDesc.cuboid(300, 1, 300).setTranslation(0, -1, 0).setFriction(0.8))
  const body = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, half.y + 0.05, 0)
    .setLinearDamping(0.6).setAngularDamping(1.6).setCanSleep(false))
  w.createCollider(chassisDesc(RAPIER, half).setMass(mass), body)
  const m = body.mass()
  const r = { mass: m, half, comFrac, stance, inertiaY: m * (half.x ** 2 + half.z ** 2) / 3, tipInertia: m * (half.y ** 2 + Math.min(half.x, half.z) ** 2) / 3 }
  const opts = { maxSpeed: maxSpeed ?? topSpeed(mass), accel: 0.6, turn: turnRate, turnGain: 0.9, dt: 1 / 60 }
  let maxTilt = 0
  for (let i = 0; i < 20; i++) w.step()
  for (let i = 0; i < seconds * 60; i++) {
    const now = i * 1000 / 60
    if (hitAt != null && i === hitAt) { r.slipUntil = now + 600; const p = body.translation(); body.applyImpulseAtPoint({ x: m * 45, y: 0, z: 0 }, { x: p.x, y: p.y + half.y, z: p.z }, true) }
    drive(body, r, { fwd, turn }, opts)
    upright(body, r, 1 / 60, now, UP)
    w.step(); w.step()
    maxTilt = Math.max(maxTilt, tiltOf(body.rotation()))
  }
  return { maxTilt, final: tiltOf(body.rotation()) }
}

describe('driving never rolls a robot over by itself', () => {
  beforeAll(() => RAPIER.init())
  it('a cube robot driving in a tight circle stays on its wheels', () => {
    const r = run({ x: 1, y: 1, z: 1 })
    expect(r.final).toBeLessThan(0.35)
    expect(r.maxTilt).toBeLessThan(0.6)
  })
  it('an ordinary low robot turning hard stays level', () => {
    expect(run({ x: 2.6, y: 0.9, z: 3 }).maxTilt).toBeLessThan(0.2)
  })
  it('spinning on the spot and reversing in a turn stay level too', () => {
    expect(run({ x: 1, y: 1, z: 1 }, { fwd: 0, turn: 1 }).maxTilt).toBeLessThan(0.35)
    expect(run({ x: 1, y: 1, z: 1 }, { fwd: -1, turn: -1 }).final).toBeLessThan(0.35)
  })
  it('a tall narrow tower taking a fast turn can still go over', () => {
    const r = run({ x: 0.5, y: 3, z: 0.5 }, { comFrac: 0.9, stance: 0.1, maxSpeed: 16, turnRate: 6 })
    expect(r.maxTilt).toBeGreaterThan(1.05)
  })
  it('a hard sideways hit can still knock a robot over', () => {
    const r = run({ x: 1, y: 1, z: 1 }, { fwd: 0, turn: 0, hitAt: 30 })
    expect(r.maxTilt).toBeGreaterThan(0.6)
  })
})
