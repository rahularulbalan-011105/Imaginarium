// The wheeled robot's drive body is kinematic, and Rapier never pushes a
// kinematic body back from fixed ones — so before driveKinematic() a robot drove
// straight through every wall. These drive it at walls the way DriveManager does
// (driveKinematic → step), with real Rapier.
import { describe, it, expect, beforeEach } from 'vitest'
import { PhysicsManager } from '../../src/managers/physics/PhysicsManager.js'

const DT = 1 / 60
let pm
beforeEach(async () => {
  pm = new PhysicsManager()
  await pm.init()
})

/** Run `n` frames at (vx, vz) su/s and ω rad/s; returns the body. */
function drive(vx, vz, omega, n) {
  const body = pm.getBody('robot')
  for (let i = 0; i < n; i++) { pm.driveKinematic('robot', vx * DT, vz * DT, omega * DT, DT); pm.step(DT) }
  return body
}
const yawOf = (b) => { const q = b.rotation(); return 2 * Math.atan2(q.y, q.w) }

describe('wheeled drive body vs walls', () => {
  // robot box 8 × 3 × 6 (half 4, 1.5, 3), floating just off the floor like DriveManager's
  const robot = (x = 0, z = 0) => pm.createRobotBody('robot', { x, y: 1.8, z }, { x: 4, y: 1.5, z: 3 })

  it('drives freely where there is nothing in the way', () => {
    robot()
    const b = drive(0, 6, 0, 120)                        // 2 s at 6 su/s
    expect(b.translation().z).toBeCloseTo(12, 0)
  })

  it('stops at a wall instead of driving through it', () => {
    robot()
    pm.createStaticObstacle('wall', { x: 0, y: 3.5, z: 10 }, { x: 20, y: 3.5, z: 0.8 })   // face at z = 9.2
    const b = drive(0, 6, 0, 240)                        // would reach z = 24 unblocked
    expect(b.translation().z).toBeLessThan(9.2 - 3 + 0.1) // front (centre + 3) at the face
    expect(b.translation().z).toBeGreaterThan(9.2 - 3 - 0.2)
  })

  it('slides along a wall it meets at an angle', () => {
    robot()
    pm.createStaticObstacle('wall', { x: 0, y: 3.5, z: 10 }, { x: 40, y: 3.5, z: 0.8 })
    const b = drive(4, 6, 0, 240)
    expect(b.translation().z).toBeLessThan(6.3)          // held off the wall…
    expect(b.translation().x).toBeGreaterThan(12)        // …but still moving along it
  })

  it('spins right beside a wall by being shoved off it — never into it', () => {
    robot()
    pm.createStaticObstacle('wall', { x: 0, y: 3.5, z: 3.9 }, { x: 20, y: 3.5, z: 0.8 })   // 0.1 off its front
    const b = drive(0, 0, 1.5, 60)                       // 1.5 rad asked for
    expect(Math.abs(yawOf(b))).toBeGreaterThan(1.4)      // it does turn…
    const col = b.collider(0)
    let inside = false
    pm.world.intersectionsWithShape(b.translation(), b.rotation(), col.shape, () => { inside = true; return false },
      undefined, undefined, col, b)
    expect(inside).toBe(false)                           // …without ending up in the wall
    expect(b.translation().z).toBeLessThan(0)            // it was pushed back from it
  })

  it('wedged between two walls it cannot turn at all', () => {
    pm.createRobotBody('robot', { x: 0, y: 1.8, z: 0 }, { x: 4, y: 1.5, z: 3 })
    pm.createStaticObstacle('front', { x: 0, y: 3.5, z: 3.85 }, { x: 20, y: 3.5, z: 0.8 })
    pm.createStaticObstacle('back', { x: 0, y: 3.5, z: -3.85 }, { x: 20, y: 3.5, z: 0.8 })
    expect(Math.abs(yawOf(drive(0, 0, 1.5, 60)))).toBeLessThan(0.05)
  })

  it('the floor and flat things lying on it never block it', () => {
    robot()
    pm.createStaticObstacle('mat', { x: 0, y: 0.05, z: 8 }, { x: 20, y: 0.05, z: 20 })    // a field mat
    expect(drive(0, 6, 0, 120).translation().z).toBeCloseTo(12, 0)
  })
})
