import { describe, it, expect } from 'vitest'
import { orthoPath, moveSegment } from '../../src/utils/wireRoute.js'

const isOrtho = (pts) => pts.slice(1).every((p, i) => p.x === pts[i].x || p.y === pts[i].y)
const a = { x: 0, y: 0 }, b = { x: 4, y: 3 }

describe('90° wire routing', () => {
  it('squares off a direct wire', () => {
    const p = orthoPath(a, [], b)
    expect(p).toEqual([a, { x: 4, y: 0 }, b])
  })
  it('stays orthogonal through free corners', () => {
    const p = orthoPath(a, [{ x: 1, y: 5 }, { x: -2, y: 7 }], b)
    expect(isOrtho(p)).toBe(true)
    expect(p[0]).toEqual(a)
    expect(p.at(-1)).toEqual(b)
  })
  it('moving any segment keeps both pins and right angles', () => {
    const path = orthoPath(a, [], b)
    for (let i = 0; i < path.length - 1; i++) {
      const p = orthoPath(a, moveSegment(path, i, 9), b)
      expect(isOrtho(p)).toBe(true)
      expect(p[0]).toEqual(a)
      expect(p.at(-1)).toEqual(b)
      expect(p.some(q => q.x === 9 || q.y === 9)).toBe(true)
    }
  })
  it('moving a single straight wire makes a U', () => {
    const end = { x: 4, y: 0 }
    expect(orthoPath(a, moveSegment([a, end], 0, 2), end)).toEqual([a, { x: 0, y: 2 }, { x: 4, y: 2 }, end])
  })
})
