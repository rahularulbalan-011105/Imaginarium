// The lobby preview of a friend's robot must show bonded parts ON the robot,
// even when the sender's stored poses are stale (the editor's bond pass moves
// meshes, not stored poses).
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { settledPoses } from '../../src/components/battle/settledPoses.js'

const part = (id, x, y, z, ry = 0) => ({ id, type: 'box', position: { x, y, z }, rotation: { x: 0, y: ry, z: 0 }, scale: { x: 1, y: 1, z: 1 } })
const rel = (parent, child) => {
  const m = (p) => new THREE.Matrix4().compose(new THREE.Vector3(p.position.x, p.position.y, p.position.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rotation.y, 0)), new THREE.Vector3(1, 1, 1))
  return m(parent).invert().multiply(m(child)).toArray()
}

describe('settledPoses', () => {
  it('puts a stale bonded plate (and its own bonded child) back where the bonds say', () => {
    // Designed: chassis at origin, plate 1 above, sensor on the plate's +x.
    const chassis0 = part('c', 0, 0, 0), plate0 = part('p', 0, 1, 0), sensor0 = part('s', 0.5, 1.2, 0)
    const bonds = [{ parentId: 'p', childId: 's', relativeMatrix: rel(plate0, sensor0) }, { parentId: 'c', childId: 'p', relativeMatrix: rel(chassis0, plate0) }]
    // Then the chassis was moved to (10, 0, 5) and turned 90°; the plate and
    // sensor kept their OLD stored poses.
    const robot = { parts: [part('c', 10, 0, 5, Math.PI / 2), plate0, sensor0], bonds, attachments: {} }
    const pose = settledPoses(robot)
    expect(pose.get('p').position.x).toBeCloseTo(10, 5)
    expect(pose.get('p').position.y).toBeCloseTo(1, 5)
    expect(pose.get('p').position.z).toBeCloseTo(5, 5)
    // Sensor 0.5 along the chassis' +x, which now points along world -z.
    expect(pose.get('s').position.x).toBeCloseTo(10, 5)
    expect(pose.get('s').position.z).toBeCloseTo(4.5, 5)
    expect(pose.get('s').rotation.y).toBeCloseTo(Math.PI / 2, 5)
  })

  it('leaves parts riding a motor, and live poses, as sent', () => {
    const c = part('c', 0, 0, 0), w = part('w', 3, 0, 0)
    const robot = { parts: [c, w], bonds: [{ parentId: 'c', childId: 'w', relativeMatrix: new THREE.Matrix4().makeTranslation(9, 9, 9).toArray() }], attachments: { w: 'c' } }
    expect(settledPoses(robot).get('w').position).toEqual({ x: 3, y: 0, z: 0 })
    const ok = { parts: [c, part('p', 0, 1, 0)], bonds: [{ parentId: 'c', childId: 'p', relativeMatrix: rel(c, part('p', 0, 1, 0)) }] }
    expect(settledPoses(ok).get('p').position.y).toBeCloseTo(1, 6)
  })
})
