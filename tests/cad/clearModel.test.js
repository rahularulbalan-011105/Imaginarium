// Clear: the whole model goes in one click, and one undo brings it back.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import * as THREE from 'three'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useUiStore } from '../../src/stores/uiStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useElectronicsStore } from '../../src/stores/electronicsStore.js'
import { objectManager } from '../../src/managers/ObjectManager.js'
import { resetBaseline, undo, redo } from '../../src/managers/history/editorDispatch.js'
import { clearModel } from '../../src/managers/editActions.js'

const S = () => useSceneStore.getState()
const bonds = () => useRigidStore.getState().getBonds()

beforeAll(() => objectManager.init(new THREE.Scene()))
beforeEach(() => {
  S().clearScene()
  useRigidStore.setState({ bonds: {} })
  useElectronicsStore.setState({ connections: {}, attachments: {} })
  resetBaseline()
})

describe('clear model', () => {
  it('removes every part, locked and hidden ones too, with bonds and wiring', () => {
    const a = S().addObject('box').id
    const b = S().addObject('sphere').id
    S().updateObject(a, { locked: true })
    S().updateObject(b, { visible: false })
    useRigidStore.getState().addBond(a, b, new THREE.Matrix4().toArray())
    useElectronicsStore.getState().setConnections({ w: { id: 'w' } })
    useElectronicsStore.getState().setCode('// mine')
    useUiStore.getState().setHoleTool(true, a)
    resetBaseline()

    expect(clearModel()).toBe(true)
    expect(S().objects).toHaveLength(0)
    expect(S().selectedId).toBeNull()
    expect(bonds()).toHaveLength(0)
    expect(useElectronicsStore.getState().connections).toEqual({})
    expect(useElectronicsStore.getState().code).toBe('// mine')
    expect(useUiStore.getState().holeToolActive).toBe(false)

    undo()
    expect(S().objects).toHaveLength(2)
    expect(bonds()).toHaveLength(1)
    expect(Object.keys(useElectronicsStore.getState().connections)).toEqual(['w'])
    redo()
    expect(S().objects).toHaveLength(0)
  })

  it('does nothing on an empty workspace', () => {
    expect(clearModel()).toBe(false)
  })
})
