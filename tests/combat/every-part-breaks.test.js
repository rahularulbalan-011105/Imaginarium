import { describe, it, expect } from 'vitest'
import { PartModel } from '../../src/combat/partModel.js'

// The main body is the robot itself; everything bolted to it must be able to come off.
const PARTS = [
  ['board', 'arduino'], ['driver', 'l298n'], ['cell', 'battery_9v'], ['motor', 'motor_bo'], ['wheel', 'wheel', 'motor'],
  ['caster', 'caster'], ['plate', 'box'], ['ball', 'sphere'], ['rod', 'cylinder'], ['sensor', 'ultrasonic'], ['cut', 'csg'],
]

const robot = () => {
  const specs = [{ id: 'body', c: { x: 0, y: 1, z: 0 }, h: { x: 1, y: 0.3, z: 1.2 }, parent: null }]
  const objects = new Map([['body', { id: 'body', type: 'box' }]])
  PARTS.forEach(([id, type, parent = 'body'], i) => {
    specs.push({ id, c: { x: (i % 2 ? -1 : 1) * 1.2, y: 1, z: (i - 5) * 0.3 }, h: { x: 0.3, y: 0.2, z: 0.3 }, parent, wheel: type === 'motor_bo' })
    objects.set(id, { id, type })
  })
  return new PartModel({ specs, objects, rootId: 'body', structure: 500, mass: 10 })
}

describe('every part can be broken off', () => {
  it.each(PARTS)('%s (%s)', (id) => {
    const m = robot(), at = m.get(id).c
    let gone = false
    for (let i = 0; i < 400 && !gone; i++) gone = m.hit(id, 10, 'blunt', at).flat().includes(id) || m.lost.includes(id)
    expect(gone).toBe(true)
  })
})
