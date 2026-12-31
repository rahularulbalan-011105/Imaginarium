import { describe, it, expect, beforeAll } from 'vitest'
import R from '@dimforge/rapier3d-compat'
import { floorSlabs, catchSlab, pitCenters, isRingOut, PIT_FALL_Y, CATCH_Y } from '../../src/combat/arenaLayout.js'

// Real Rapier, real mass properties. This is the test that proves the centre of
// mass actually reaches the solver: the maths in massProperties.js is unit
// tested elsewhere, but if `setMassProperties` were wired up wrongly every robot
// would silently behave like a uniform box again and nothing else would notice.

const GRAVITY = -196          // scene units/s² — what the arena runs
const DT = 1 / 120

beforeAll(async () => { await R.init() })

function world() {
  const w = new R.World({ x: 0, y: GRAVITY, z: 0 })
  const gb = w.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, -1, 0))
  w.createCollider(R.ColliderDesc.cuboid(200, 1, 200), gb)
  return w
}

/**
 * A combat body built the way PhysicsManager.createCombatBody builds one:
 * rotations free, box collider, explicit mass properties with a CoM offset.
 */
function robot(w, { half, mass, comY, inertia }) {
  const body = w.createRigidBody(
    R.RigidBodyDesc.dynamic()
      .setTranslation(0, half.y + 0.05, 0)
      .setLinearDamping(0.6)
      .setAngularDamping(1.6)
      .setCanSleep(false)
      .enabledRotations(true, true, true),
  )
  const col = R.ColliderDesc.cuboid(half.x, half.y, half.z).setFriction(0.9).setRestitution(0.25)
  col.setMassProperties(mass, { x: 0, y: comY, z: 0 }, inertia, { x: 0, y: 0, z: 0, w: 1 })
  w.createCollider(col, body)
  return body
}

/** Tilt from upright, in radians. */
function tilt(body) {
  const r = body.rotation()
  // up = q * (0,1,0) * q⁻¹, y component
  const { x, y, z, w } = r
  const uy = 1 - 2 * (x * x + z * z)
  return Math.acos(Math.max(-1, Math.min(1, uy)))
}

function shove(w, body, impulse, steps = 240) {
  body.applyImpulse({ x: impulse, y: 0, z: 0 }, true)
  // Applied high on the body, which is what a ram against a tall robot does.
  body.applyTorqueImpulse({ x: 0, y: 0, z: -impulse * 0.9 }, true)
  for (let i = 0; i < steps; i++) w.step()
  return tilt(body)
}

describe('centre of mass reaches Rapier', () => {
  it('a body given a CoM offset reports it back', () => {
    const w = world()
    const b = robot(w, { half: { x: 2, y: 2, z: 3 }, mass: 10, comY: 1.4, inertia: { x: 20, y: 20, z: 20 } })
    const com = b.localCom()
    expect(com.y).toBeCloseTo(1.4, 3)
    expect(b.mass()).toBeCloseTo(10, 3)
  })

  it('mass properties do not change the collision shape', () => {
    const w = world()
    const b = robot(w, { half: { x: 2, y: 1, z: 3 }, mass: 10, comY: 0.8, inertia: { x: 20, y: 20, z: 20 } })
    // It still rests on the floor at its own half-height, not at its CoM.
    for (let i = 0; i < 240; i++) w.step()
    expect(b.translation().y).toBeGreaterThan(0.5)
    expect(b.translation().y).toBeLessThan(1.6)
  })
})

describe('tipping follows where the weight is', () => {
  const HALF = { x: 2, y: 2, z: 3 }
  const INERTIA = { x: 25, y: 25, z: 25 }

  it('an identical shove tips a top-heavy robot further than a low one', () => {
    const lowW = world()
    const low = robot(lowW, { half: HALF, mass: 10, comY: -1.5, inertia: INERTIA })
    const lowTilt = shove(lowW, low, 150)

    const highW = world()
    const high = robot(highW, { half: HALF, mass: 10, comY: 1.5, inertia: INERTIA })
    const highTilt = shove(highW, high, 150)

    expect(highTilt).toBeGreaterThan(lowTilt)
  })

  it('a bottom-heavy robot rights itself under gravity alone', () => {
    const w = world()
    const b = robot(w, { half: HALF, mass: 10, comY: -1.7, inertia: INERTIA })
    shove(w, b, 120, 60)              // knock it
    const mid = tilt(b)
    for (let i = 0; i < 600; i++) w.step()
    expect(tilt(b)).toBeLessThan(Math.max(0.25, mid))
  })

  it('a resting robot stays upright — nothing tips by itself', () => {
    const w = world()
    const b = robot(w, { half: HALF, mass: 10, comY: 0, inertia: INERTIA })
    for (let i = 0; i < 600; i++) w.step()
    expect(tilt(b)).toBeLessThan(0.05)
  })
})

describe('self-flip impulse can right an overturned robot', () => {
  it('a robot on its roof ends up closer to upright after the flip impulse', () => {
    const w = world()
    const half = { x: 2, y: 1.2, z: 3 }
    const b = w.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(0, half.y + 0.05, 0)
        .setLinearDamping(0.6).setAngularDamping(1.6).setCanSleep(false)
        .enabledRotations(true, true, true)
        // Upside down: 180° about Z.
        .setRotation({ x: 0, y: 0, z: 1, w: 0 }),
    )
    const col = R.ColliderDesc.cuboid(half.x, half.y, half.z).setFriction(0.9).setRestitution(0.25)
    col.setMassProperties(8, { x: 0, y: 0, z: 0 }, { x: 14, y: 14, z: 14 }, { x: 0, y: 0, z: 0, w: 1 })
    w.createCollider(col, b)
    for (let i = 0; i < 60; i++) w.step()
    const before = tilt(b)
    expect(before).toBeGreaterThan(2.5)          // genuinely on its roof

    // CombatManager._selfFlip: roll impulse about the forward axis + a hop.
    const I = 14, mass = 8
    b.applyTorqueImpulse({ x: 0, y: 0, z: 42 * I }, true)
    b.applyImpulse({ x: 0, y: 26 * mass, z: 0 }, true)
    for (let i = 0; i < 400; i++) w.step()

    expect(tilt(b)).toBeLessThan(before)
  })
})

// ── Corner pits ──────────────────────────────────────────────────────────────
// The arena floor is three butted slabs with the four corners left open
// (combat/arenaLayout.js). These assert the thing a ring-out depends on: the
// middle holds you up and the corners genuinely do not.
describe('arena floor with corner pits', () => {
  // NB: no global ground. The app's shared 200x200 floor is switched OFF for the
  // length of a match (PhysicsManager.setGroundEnabled) precisely because it
  // would otherwise floor the pits — building that ground here would make this
  // test pass while the pits were solid.
  function arena() {
    const w = new R.World({ x: 0, y: GRAVITY, z: 0 })
    for (const s of floorSlabs()) {
      const body = w.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(s.center.x, s.center.y, s.center.z))
      w.createCollider(R.ColliderDesc.cuboid(s.half.x, s.half.y, s.half.z).setFriction(0.9), body)
    }
    const c = catchSlab()
    const cb = w.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(c.center.x, c.center.y, c.center.z))
    w.createCollider(R.ColliderDesc.cuboid(c.half.x, c.half.y, c.half.z), cb)
    return w
  }

  const drop = (w, x, z, steps = 400) => {
    const b = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, 3, z).setCanSleep(false))
    w.createCollider(R.ColliderDesc.cuboid(1, 1, 1).setFriction(0.9), b)
    for (let i = 0; i < steps; i++) w.step()
    return b.translation()
  }

  it('holds a robot up everywhere the floor is solid', () => {
    const w = arena()
    for (const [x, z] of [[0, 0], [15, 0], [0, 15], [-18, 18], [24, 0], [0, -24]]) {
      const p = drop(w, x, z)
      expect(isRingOut(p)).toBe(false)
      expect(p.y).toBeGreaterThan(0.5)        // resting on the slab, not through it
    }
  })

  it('drops a robot that goes over a corner — all four of them', () => {
    for (const p0 of pitCenters()) {
      const w = arena()
      const p = drop(w, p0.x, p0.z, 600)
      expect(isRingOut(p)).toBe(true)
      expect(p.y).toBeLessThan(PIT_FALL_Y)
    }
  })

  it('catches what falls, so nothing drops forever', () => {
    const w = arena()
    const p0 = pitCenters()[0]
    const p = drop(w, p0.x, p0.z, 3000)
    expect(p.y).toBeGreaterThan(CATCH_Y - 4)   // landed on the catch floor
  })

  // A lip at a seam would stop a robot dead mid-arena, which is worse than a pit.
  it('a robot slides across the slab seams without snagging', () => {
    const w = arena()
    const b = w.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0, 1.2, -22).setCanSleep(false))
    w.createCollider(R.ColliderDesc.cuboid(1, 1, 1).setFriction(0.3), b)
    // ~2.2 s at 18 su/s carries it from the near band, across the seam, over the
    // middle band and up to z ~ +17 — still inside the arena, so what this
    // measures is the seams and nothing else.
    for (let i = 0; i < 130; i++) { b.setLinvel({ x: 0, y: b.linvel().y, z: 18 }, true); w.step() }
    const p = b.translation()
    expect(p.z).toBeGreaterThan(10)           // crossed both seams
    expect(p.z).toBeLessThan(19)              // and is still on the floor, not off the edge
    expect(p.y).toBeGreaterThan(0.5)          // never dropped through one
    expect(isRingOut(p)).toBe(false)
  })
})
