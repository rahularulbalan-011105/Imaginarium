import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { WheelRoll } from '../../src/managers/arena/WheelRoll.js'

// A robot facing +Z with one wheel each side, radius 2.
function robot() {
  const movers = [-4, 4].map((x) => {
    const motor = new THREE.Group()
    const group = new THREE.Group()
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 4, 4)))
    motor.add(group)
    motor.position.set(x, 2, 0)
    motor.userData = { rotorGroup: group, rotorAxis: 'x' }
    return { mesh: motor }
  })
  return { id: 'a', movers }
}
const pose = (z, heading = 0, extra = {}) => ({
  id: 'a', pos: { x: 0, y: 2, z }, quat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading), ...extra,
})
const angles = (r) => r.movers.map((m) => m.mesh.userData.rotorGroup.rotation.x)
function run(frames, poseAt, command = () => null) {
  const r = robot(), w = new WheelRoll()
  for (let i = 0; i <= frames; i++) {
    r.movers.forEach((m) => m.mesh.updateMatrixWorld(true))
    w.step(1 / 60, [r], [poseAt(i)], command)
  }
  return { r, w }
}

describe('battle wheels', () => {
  it('roll the distance driven, both the same way', () => {
    const [left, right] = angles(run(120, (i) => pose(i * 0.2)).r)   // 24 su forward
    expect(left).toBeCloseTo(right, 5)
    expect(left).toBeGreaterThan(24 / 2 * 0.9)
    expect(left).toBeLessThanOrEqual(24 / 2 + 1e-6)
  })

  it('turn opposite ways when spinning on the spot', () => {
    const [left, right] = angles(run(60, (i) => pose(0, i * 0.02)).r)
    expect(left * right).toBeLessThan(0)
    expect(Math.abs(left)).toBeCloseTo(Math.abs(right), 3)
  })

  it('stand still with the robot, unless the motors are pushing', () => {
    expect(angles(run(30, () => pose(0)).r)).toEqual([0, 0])
    const [pushing] = angles(run(30, () => pose(0), () => ({ speed: 10, turn: 0 })).r)
    expect(pushing).toBeGreaterThan(0)
    const [free] = angles(run(30, () => pose(0, 0, { airborne: true }), () => ({ speed: 10, turn: 0 })).r)
    expect(free).toBeGreaterThan(pushing)
  })

  it('go back to the editor pose after the match', () => {
    const { r, w } = run(60, (i) => pose(i * 0.2))
    w.clear()
    expect(angles(r)).toEqual([0, 0])
  })
})
