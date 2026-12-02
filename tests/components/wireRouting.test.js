import { describe, it, expect } from 'vitest'
import { orthoRoute, dragCorner, dragSegment } from '../../src/utils/wireRouting.js'
import { pinCheck } from '../../src/utils/wiring.js'

const ortho = (pts) => pts.every((p, i) => i === 0 || p.x === pts[i - 1].x || p.y === pts[i - 1].y)

describe('orthoRoute', () => {
  it('is always right-angled, for any pin sides and stored corners', () => {
    const sides = ['top', 'bottom', 'left', 'right']
    for (const sa of sides) for (const sb of sides) {
      const r = orthoRoute({ x: 10, y: 20, side: sa }, [{ x: 70, y: 33 }, { x: 40, y: 91 }], { x: 300, y: 170, side: sb })
      expect(ortho(r)).toBe(true)
      expect(r[0]).toMatchObject({ x: 10, y: 20 })
      expect(r.at(-1)).toMatchObject({ x: 300, y: 170 })
    }
  })
  it('leaves a left/right pin horizontally and a top/bottom pin vertically', () => {
    const h = orthoRoute({ x: 0, y: 0, side: 'right' }, [], { x: 100, y: 50 })
    expect(h[1].y).toBe(0)
    const v = orthoRoute({ x: 0, y: 0, side: 'bottom' }, [], { x: 100, y: 50 })
    expect(v[1].x).toBe(0)
  })
  it('is idempotent: re-routing a stored route changes nothing', () => {
    const a = { x: 0, y: 0, side: 'right' }, b = { x: 200, y: 120, side: 'left' }
    const once = orthoRoute(a, [], b)
    const twice = orthoRoute(a, once.slice(1, -1), b)
    expect(twice).toEqual(once)
  })
  it('stays right-angled after a pin moves', () => {
    const a = { x: 0, y: 0, side: 'right' }, b = { x: 200, y: 120, side: 'left' }
    const stored = orthoRoute(a, [], b).slice(1, -1)
    expect(ortho(orthoRoute(a, stored, { x: 260, y: 40, side: 'left' }))).toBe(true)
  })
})

describe('editing', () => {
  const full = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 80 }, { x: 120, y: 80 }, { x: 120, y: 30 }, { x: 200, y: 30 }]
  it('dragging a middle segment keeps every segment right-angled', () => {
    expect(ortho(dragSegment(full, 2, { x: 90, y: 80 }))).toBe(true)
    const n = dragSegment(full, 1, { x: 70, y: 0 })        // vertical segment slides in x
    expect(n[1].x).toBe(70); expect(n[2].x).toBe(70); expect(ortho(n)).toBe(true)
  })
  it('dragging a corner drags its neighbours’ shared coordinate', () => {
    const n = dragCorner(full, 3, { x: 130, y: 100 })
    expect(ortho(n)).toBe(true)
    expect(n[0]).toEqual(full[0]); expect(n.at(-1)).toEqual(full.at(-1))
  })
})

describe('pinCheck', () => {
  const conns = { w1: { fromPinId: 'a:D3', toPinId: 'm:TERM_A' } }
  it('accepts a normal signal wire', () => expect(pinCheck({}, 'a:D3', 'm:TERM_A').ok).toBe(true))
  it('refuses the same pin, the same part, duplicates and power→ground shorts', () => {
    expect(pinCheck({}, 'a:D3', 'a:D3').ok).toBe(false)
    expect(pinCheck({}, 'a:D3', 'a:D4').ok).toBe(false)
    expect(pinCheck(conns, 'm:TERM_A', 'a:D3').ok).toBe(false)
    expect(pinCheck({}, 'a:5V', 'm:GND').ok).toBe(false)
  })
  it('lets a wire being moved ignore itself', () => expect(pinCheck(conns, 'a:D3', 'm:TERM_A', 'w1').ok).toBe(true))
})
