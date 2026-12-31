import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { Dents } from '../../src/managers/arena/Dents.js'

// A thin plate made the way a player makes one: a cube squashed flat.
const plate = () => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  m.scale.set(10, 0.4, 8)
  m.position.set(0, 3, 0)
  m.updateMatrixWorld(true)
  return m
}
const blow = (d, m) => d.hit([m], new THREE.Vector3(1, 3.2, 1), new THREE.Vector3(0, -1, 0), { radius: 3, depth: 0.6, limit: 1 })
const lowestAt = (m) => {
  const p = m.geometry.attributes.position
  const v = new THREE.Vector3()
  let top = -Infinity, low = Infinity
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld)
    low = Math.min(low, v.y); top = Math.max(top, v.y)
  }
  return { low, top }
}

describe('dents', () => {
  it('bends a squashed plate by the full depth, in world units', () => {
    const d = new Dents(), m = plate()
    expect(blow(d, m)).toBe(1)
    const { low } = lowestAt(m)
    expect(2.8 - low).toBeGreaterThan(0.3)      // underside was 2.8
    expect(2.8 - low).toBeLessThanOrEqual(1.001)
  })

  it('never cracks the surface open', () => {
    const d = new Dents(), m = plate()
    blow(d, m); blow(d, m)
    // Every edge of the closed box must still be shared by exactly two triangles.
    const p = m.geometry.attributes.position, edges = new Map()
    const key = (i) => [p.getX(i), p.getY(i), p.getZ(i)].map((n) => n.toFixed(4)).join(',')
    for (let t = 0; t < p.count; t += 3) {
      for (let e = 0; e < 3; e++) {
        const k = [key(t + e), key(t + (e + 1) % 3)].sort().join('|')
        edges.set(k, (edges.get(k) || 0) + 1)
      }
    }
    expect([...edges.values()].filter((n) => n !== 2)).toEqual([])
  })

  it('puts the original shape back, and leaves a distant part alone', () => {
    const d = new Dents(), m = plate(), original = m.geometry
    const far = plate(); far.position.x = 100; far.updateMatrixWorld(true)
    const farGeo = far.geometry
    blow(d, m); blow(d, far)
    expect(m.geometry).not.toBe(original)
    expect(far.geometry).toBe(farGeo)
    d.clear()
    expect(m.geometry).toBe(original)
    expect(d.count).toBe(0)
  })
})
