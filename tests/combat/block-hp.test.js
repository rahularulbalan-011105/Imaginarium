import { describe, it, expect } from 'vitest'
import { blockStrength } from '../../src/combat/CombatStats.js'

const cube = (material, s = 1) => ({ id: material + s, type: 'box', scale: { x: s, y: s, z: s }, physics: { material } })

describe('HP comes from the blocks built, and what they are made of', () => {
  it('the same block is tougher in aluminium, toughest in iron', () => {
    const [p, a, i] = ['plastic', 'aluminium', 'iron'].map((m) => blockStrength([cube(m)]))
    expect(a / p).toBeCloseTo(2.5, 5)
    expect(i / p).toBeCloseTo(4.5, 5)
  })

  it('a bigger block and more blocks add more', () => {
    const one = blockStrength([cube('plastic')])
    expect(blockStrength([cube('plastic', 2)])).toBeCloseTo(one * 8, 5)
    expect(blockStrength([cube('plastic'), cube('plastic')])).toBeCloseTo(one * 2, 5)
  })

  it('electronics, motors and weapons add none', () => {
    expect(blockStrength([{ type: 'arduino' }, { type: 'motor_bo' }, { type: 'weapon_shotgun' }])).toBe(0)
  })
})
