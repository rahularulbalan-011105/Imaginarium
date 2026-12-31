// Electronics are real parts: nothing in the editor offers to resize them.
import { describe, it, expect } from 'vitest'
import { loadParts, partTypes } from '../../src/parts/registry.js'
import { LEGACY_ELEC_TYPES } from '../../src/utils/elecTypes.js'
import { isRealSize, noResize } from '../../src/managers/HandlesManager.js'

describe('electronics keep their real size', () => {
  it('covers every electronic part', async () => {
    await loadParts()
    expect(partTypes().length).toBeGreaterThan(20)
    expect([...LEGACY_ELEC_TYPES, ...partTypes()].filter((type) => !isRealSize({ type }) || !noResize({ type }))).toEqual([])
  })
  it('shapes can still be resized', () => {
    for (const type of ['box', 'sphere', 'csg', 'text', 'model']) expect(noResize({ type })).toBe(false)
  })
})
