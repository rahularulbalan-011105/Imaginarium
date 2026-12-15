import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { arenaShadow, QUALITY_PRESETS } from '../../src/utils/devicePerformance.js'

// The shadow camera exactly as three.js builds it for a directional light aimed at the origin.
const cam = (A) => { const c = new THREE.OrthographicCamera(A.left, A.right, A.top, A.bottom, A.near, A.far); c.position.copy(A.position); c.lookAt(0, 0, 0); c.updateMatrixWorld(); c.updateProjectionMatrix(); return c }

describe('arena shadows', () => {
  for (const half of [19.7, 26, 64.6, 120]) for (const cap of [1024, 2048, 4096]) it(`cover the whole arena, pits and thrown robots: half ${half}, map ${cap}`, () => {
    const h = 6, A = arenaShadow(half, h, { cap }), c = cam(A)
    for (const x of [-half, 0, half]) for (const z of [-half, 0, half]) for (const y of [-20, 0, h, h * 3]) {
      const p = new THREE.Vector3(x, y, z).project(c)
      if (y >= 0) expect(Math.max(Math.abs(p.x), Math.abs(p.y)), `${x},${y},${z}`).toBeLessThanOrEqual(1)
      expect(Math.abs(p.z)).toBeLessThanOrEqual(1)
    }
    expect(A.size).toBeLessThanOrEqual(cap)
    // Bias follows the texel: enough to stop acne, too little to lift a shadow off its robot.
    expect(A.normalBias).toBeGreaterThan(A.texel); expect(A.normalBias + -A.bias * A.far).toBeLessThan(A.texel * 2)
  })
  it('is the same every time: nothing in it depends on the camera or the frame', () => expect(arenaShadow(40, 5)).toEqual(arenaShadow(40, 5)))
  it('never asks for more than the GPU has, and every profile keeps shadows in a fight', () => {
    expect(arenaShadow(120, 5, { cap: 4096, maxTexture: 2048 }).size).toBe(2048)
    for (const q of Object.values(QUALITY_PRESETS)) expect(q.arenaShadowMap).toBeGreaterThanOrEqual(1024)
  })
})
