import { describe, it, expect } from 'vitest'
import { spreadParts } from '../../src/utils/spreadParts.js'

const rect = (id, x, z, w = 2, d = 2) => ({ id, minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 })
const overlapping = (rects, shift) => {
  const at = rects.map(r => {
    const o = shift.get(r.id) ?? { x: 0, z: 0 }
    return { minX: r.minX + o.x, maxX: r.maxX + o.x, minZ: r.minZ + o.z, maxZ: r.maxZ + o.z }
  })
  return at.some((a, i) => at.slice(i + 1).some(b => a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ))
}

describe('wiring view part spreading', () => {
  it('leaves parts that do not overlap where they are', () => {
    expect(spreadParts([rect('a', 0, 0), rect('b', 10, 0)]).size).toBe(0)
  })
  it('separates a pile of stacked parts', () => {
    const rects = [rect('board', 0, 0, 7, 5), ...Array.from({ length: 12 }, (_, i) => rect(`s${i}`, (i % 3) - 1, 0, 3, 3))]
    expect(overlapping(rects, spreadParts(rects))).toBe(false)
  })
})
