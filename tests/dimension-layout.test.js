import { describe, it, expect } from 'vitest'
import { layoutDimensions, LABEL_H } from '../src/utils/dimensionLayout.js'

const W = 1400, H = 800
const widths = { x: 66, y: 66, z: 73 }
const panels = [
  { left: 0, top: 20, right: 245, bottom: 340 },     // toolbox
  { left: 1010, top: 140, right: 1400, bottom: 430 }, // part card
]
const rects = l => Object.values(l).map(p => ({ ...p, right: p.left + p.width, bottom: p.top + LABEL_H }))
const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

function check(box) {
  const { labels } = layoutDimensions({ box, W, H, widths, obstacles: panels })
  const r = rects(labels)
  for (const [i, a] of r.entries()) {
    expect(a.left).toBeGreaterThanOrEqual(0)
    expect(a.top).toBeGreaterThanOrEqual(0)
    expect(a.right).toBeLessThanOrEqual(W)
    expect(a.bottom).toBeLessThanOrEqual(H)
    for (const p of panels) expect(hit(a, p)).toBe(false)
    for (const b of r.slice(i + 1)) expect(hit(a, b)).toBe(false)
  }
}

describe('dimension label layout', () => {
  it('keeps labels in their usual spots for a small object', () => {
    const { labels } = layoutDimensions({ box: { x0: 600, x1: 800, y0: 300, y1: 500 }, W, H, widths })
    expect(labels.x).toEqual({ left: 667, top: 243, width: 66 })
    expect(labels.y).toEqual({ left: 839, top: 390, width: 66 })
    expect(labels.z).toEqual({ left: 663.5, top: 537, width: 73 })
  })
  it('stays visible when the object is larger than the view', () => check({ x0: -900, x1: 2600, y0: -700, y1: 1900 }))
  it('moves off a panel covering the height label', () => check({ x0: 490, x1: 1000, y0: 340, y1: 750 }))
  it('stays visible when the object hangs off a corner', () => check({ x0: -200, x1: 120, y0: -150, y1: 90 }))
})
