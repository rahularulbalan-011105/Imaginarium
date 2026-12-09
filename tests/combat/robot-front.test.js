import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { FRONTS, levelAxis } from '../../src/combat/robotFront.js'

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
})
