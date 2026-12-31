import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { FRONTS, levelAxis, frontFromWheels } from '../../src/combat/robotFront.js'

describe('robot front', () => {
  // A root part lying on its side used to leave two of the four choices doing nothing.
  it('gives four different ways however the root part is lying', () => {
    const H = Math.PI / 2
    for (const e of [[0, 0, 0], [0, 0.7, 0], [H, 0, 0], [-H, 0.4, 0], [0, 0, H], [0, 1, -H], [Math.PI, 0, 0]]) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...e, 'YXZ'))
      const ways = FRONTS.map(f => levelAxis(f, q).applyQuaternion(q))
      for (const w of ways) expect(Math.abs(w.y)).toBeLessThan(0.1)
      expect(new Set(ways.map(w => `${Math.round(w.x * 10)},${Math.round(w.z * 10)}`.replace(/-0/g, '0'))).size).toBe(4)
    }
  })

  describe('found from the wheels', () => {
    const I = new THREE.Quaternion()
    // two drive motors on a side-to-side (X) axle at x = ±3
    const axles = [{ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }]
    const motors = [{ x: -3, z: 0 }, { x: 3, z: 0 }]

    it('drives at right angles to the axle, toward the distance sensor', () => {
      expect(frontFromWheels(axles, motors, [{ x: 0, z: 4 }], I)).toBe('+z')
      expect(frontFromWheels(axles, motors, [{ x: 0, z: -4 }], I)).toBe('-z')
    })
    it('a robot whose axle runs front-to-back faces along X', () => {
      const ax = [{ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }], ms = [{ x: 0, z: -3 }, { x: 0, z: 3 }]
      expect(frontFromWheels(ax, ms, [{ x: -5, z: 0 }], I)).toBe('-x')
      expect(['+x', '-x']).toContain(frontFromWheels(ax, ms, [], I))   // no eye: the axis is still right
    })
    it('without a sensor keeps the end nearest the default', () => {
      expect(frontFromWheels(axles, motors, [], I)).toBe('+z')
    })
    it('reads the answer in the root part’s own frame', () => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)   // root turned 90°: its +Z is world +X
      expect(frontFromWheels(axles, motors, [{ x: 0, z: 4 }], q)).toBe('-x')                     // its -X is world +Z
    })
    it('gives no answer without drive wheels', () => {
      expect(frontFromWheels([], [], [{ x: 0, z: 4 }], I)).toBe(null)
    })
  })
})
