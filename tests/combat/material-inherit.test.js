import { describe, it, expect } from 'vitest'
import { inheritedMaterial } from '../../src/combat/buildMaterials.js'

describe('parts made from other parts keep their material', () => {
  const iron = { physics: { material: 'iron' } }
  const alu = { physics: { material: 'aluminium', mass: 3 } }
  const plainHole = { isHole: true }
  it('takes the first solid source with a material', () => {
    expect(inheritedMaterial(iron, alu)).toEqual({ physics: { material: 'iron' } })
    expect(inheritedMaterial([undefined, alu])).toEqual({ physics: { material: 'aluminium' } })
  })
  it('a subtract keeps the solid, not the hole', () => {
    expect(inheritedMaterial({ isHole: true, physics: { material: 'plastic' } }, iron)).toEqual({ physics: { material: 'iron' } })
  })
  it('carries only the material, never a mass override', () => {
    expect(inheritedMaterial(alu).physics.mass).toBeUndefined()
  })
  it('legacy keys resolve; nothing set stays unset', () => {
    expect(inheritedMaterial({ physics: { material: 'steel' } })).toEqual({ physics: { material: 'iron' } })
    expect(inheritedMaterial(plainHole, {})).toEqual({})
    expect(inheritedMaterial()).toEqual({})
  })
})
