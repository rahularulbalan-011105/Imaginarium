import { describe, it, expect } from 'vitest'
import { SPRITE_PINS, applySpritePins } from '../../src/components/wiring/spritePins.jsx'
import { shapeOf } from '../../src/components/WiringWorkbench.jsx'
import { PIN_DEFS } from '../../src/utils/wiring.js'

describe('3D-model sprite terminal tables', () => {
  for (const type of Object.keys(SPRITE_PINS)) {
    it(`${type}: every PIN_DEFS pin is still present exactly once, and sits inside the card`, () => {
      const s = shapeOf(type, undefined, true)
      expect(s.pins.map(p => p.pin).sort()).toEqual([...PIN_DEFS[type]].sort())
      for (const p of s.pins) { expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(s.w); expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y).toBeLessThanOrEqual(s.h) }
    })
    it(`${type}: the sprite layout keeps the model's true aspect`, () => {
      const s = shapeOf(type, undefined, true)
      expect(s.w / s.h).toBeCloseTo(SPRITE_PINS[type].aspect, 1)
    })
  }
  it('every table entry names a real pin of that part (no typos)', () => {
    for (const [type, spec] of Object.entries(SPRITE_PINS)) for (const name of Object.keys(spec.pins)) expect(PIN_DEFS[type], `${type}.${name}`).toContain(name)
  })
  it('the vector Arduino is drawn at exactly the measured pin layout (no stretching either way)', () => {
    const plain = shapeOf('arduino'), laid = shapeOf('arduino', undefined, true)
    expect(plain.h).toBe(laid.h)
    for (const q of plain.pins) { const m = laid.pins.find(p => p.pin === q.pin); expect(Math.abs(m.x - q.x)).toBeLessThan(1); expect(Math.abs(m.y - q.y)).toBeLessThan(1) }
  })
})
