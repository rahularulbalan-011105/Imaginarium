// Duplicate and copy / paste bring everything that is attached along.
import { describe, it, expect, beforeEach } from 'vitest'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useElectronicsStore } from '../../src/stores/electronicsStore.js'
import { duplicateSelection, copySelection, paste } from '../../src/managers/editActions.js'
import { slotsOn } from '../../src/managers/attach.js'

const scene = () => useSceneStore.getState(), el = () => useElectronicsStore.getState()
const at = { position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }
const part = (id, type, extra = {}) => ({ id, type, name: id, ...structuredClone(at), metadata: {}, ...extra })

beforeEach(() => {
  scene().setObjects([part('base', 'box'), part('motor', 'motor_bo'), part('wheel', 'wheel'), part('board', 'arduino'),
    part('hole', 'cylinder', { isHole: true, holeFor: 'base' }), part('other', 'box')])
  useRigidStore.getState().setBonds({ b1: { id: 'b1', parentId: 'base', childId: 'motor' }, b2: { id: 'b2', parentId: 'base', childId: 'board' } })
  el().setAttachments({ wheel: 'motor' })
  el().setConnections({ w1: { fromPinId: 'board:D3', toPinId: 'motor:TERM_A' }, w2: { fromPinId: 'board:D4', toPinId: 'other:X' } })
})
const added = () => scene().objects.slice(6)
const copyOf = (name) => added().find((o) => o.name === name + '_copy')

describe('duplicate', () => {
  for (const id of ['wheel', 'motor', 'base']) it(`copies the whole set when the ${id} is selected`, () => {
    scene().selectObject(id)
    duplicateSelection()
    expect(added().map((o) => o.name).sort()).toEqual(['base_copy', 'board_copy', 'hole_copy', 'motor_copy', 'wheel_copy'])
    expect(el().attachments[copyOf('wheel').id]).toBe(copyOf('motor').id)
    expect(copyOf('hole').holeFor).toBe(copyOf('base').id)
    const bonds = useRigidStore.getState().getBonds().slice(2)
    expect(bonds.map((b) => [b.parentId, b.childId])).toEqual([[copyOf('base').id, copyOf('motor').id], [copyOf('base').id, copyOf('board').id]])
    // The wire inside the set is copied; the one to a part outside it isn't.
    expect(Object.values(el().connections).slice(2)).toEqual([{ fromPinId: `${copyOf('board').id}:D3`, toPinId: `${copyOf('motor').id}:TERM_A` }])
  })
  it('a part on its own is copied on its own', () => {
    scene().selectObject('other')
    duplicateSelection()
    expect(added().map((o) => o.name)).toEqual(['other_copy'])
  })
  it('moving the copy and duplicating again repeats the step', () => {
    scene().selectObject('other')
    duplicateSelection()
    scene().updateObject(added()[0].id, { position: { x: 5, y: 1, z: 0 } })
    duplicateSelection()
    expect(added()[1].position).toEqual({ x: 10, y: 1, z: 0 })
  })
})

it('copy and paste works on electronics, even after the original is deleted', () => {
  scene().selectObject('wheel')
  expect(copySelection()).toBe(5)
  scene().setObjects([])
  paste(); paste()
  expect(scene().objects).toHaveLength(10)
})

it('a one-shaft motor takes one wheel, the two-shaft one takes two', () => {
  expect(slotsOn({ type: 'motor_bo' })).toBe(2)
  expect(slotsOn({ type: 'motor_bo', variant: 'bo_single' })).toBe(1)
})
