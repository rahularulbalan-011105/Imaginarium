// Attached parts: one part slides / turns on its joint, or everything together
// moves, spins and resizes. Either way they stay attached.
import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import { objectManager } from '../../src/managers/ObjectManager.js'
import {
  useAttachAdjust, startAttachAdjust, jointOf, jointFrame, wholeOf,
  beginJointDrag, applyJointDrag, beginWholeDrag, applyWholeDrag, about,
} from '../../src/managers/attachAdjust.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useElectronicsStore } from '../../src/stores/electronicsStore.js'

let scene
const mesh = (id) => objectManager.getMesh(id)
const pos = (id) => mesh(id).position.toArray().map((v) => Math.round(v * 1000) / 1000)
const move = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z)
/** What the frame loop does: put children where their bonds say. */
const settle = () => { scene.updateMatrixWorld(true); objectManager.propagateAllBonds(useRigidStore.getState().getBonds()) }

function add(id, y) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial())
  m.userData.id = id
  m.position.set(0, y, 0)
  scene.add(m)
  scene.updateMatrixWorld(true)
  objectManager.objects.set(id, m)
  useSceneStore.setState((s) => ({ objects: [...s.objects, { id, name: id, type: 'box', position: { x: 0, y, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }] }))
}
const bond = (parentId, childId) => useRigidStore.getState().addBond(parentId, childId,
  objectManager.computeChildRelativeMatrix(parentId, mesh(childId).position, mesh(childId).rotation),
  { x: 0, y: 1, z: 0 }, { x: 0, y: 1, z: 0 })

beforeEach(() => {
  scene = new THREE.Scene()
  objectManager.scene = scene
  objectManager.objects = new Map()
  objectManager.attachedObjects = new Map()
  useSceneStore.setState({ objects: [], selectedId: null })
  useRigidStore.setState({ bonds: {} })
  useElectronicsStore.setState({ attachments: {} })
  useAttachAdjust.setState({ joint: null })
  add('a', 1); add('b', 3); add('c', 5)   // a stack: a, then b, then c on top
  bond('a', 'b'); bond('b', 'c')
})

describe('one attached part', () => {
  it('shows its arrows as soon as it is attached', () => {
    startAttachAdjust('a', 'b')
    expect(useSceneStore.getState().selectedId).toBe('b')
    expect(jointOf('b')).not.toBe(null)
    expect(jointFrame(jointOf('b')).n.toArray()).toEqual([0, 1, 0])
  })

  it('slides with what sits on it, the other part stays, and it holds', () => {
    startAttachAdjust('a', 'b')
    const d = beginJointDrag('b')
    applyJointDrag(d, move(0.5, 0, 0)); applyJointDrag(d, move(1, 0, 0))   // steps don't add up
    settle()
    expect([pos('a'), pos('b'), pos('c')]).toEqual([[0, 1, 0], [1, 3, 0], [1, 5, 0]])
    expect(useRigidStore.getState().getBonds()).toHaveLength(2)
  })

  it('the bottom part slides on its own too', () => {
    startAttachAdjust('a', 'b')
    applyJointDrag(beginJointDrag('a'), move(1, 0, 0))
    settle()
    expect([pos('a'), pos('b'), pos('c')]).toEqual([[1, 1, 0], [0, 3, 0], [0, 5, 0]])
  })

  it('turns about the joint', () => {
    startAttachAdjust('a', 'b')
    applyJointDrag(beginJointDrag('b'), about(mesh('b').position.clone(), new THREE.Matrix4().makeRotationY(Math.PI / 4)))
    settle()
    expect(mesh('b').rotation.y).toBeCloseTo(Math.PI / 4)
    expect(mesh('c').rotation.y).toBeCloseTo(Math.PI / 4)
    expect(mesh('a').rotation.y).toBe(0)
  })

  it('a locked neighbour is not dragged along', () => {
    useSceneStore.getState().updateObject('c', { locked: true })
    expect(jointOf('b')?.side ?? null).toBe(null)
    expect(wholeOf('a')).toBe(null)
  })
})

describe('everything together', () => {
  it('a part already under the grid is not lifted by a sideways drag', () => {
    for (const id of ['a', 'b', 'c']) { const p = mesh(id).position; p.y -= 0.5; useSceneStore.getState().updateObject(id, { position: { x: p.x, y: p.y, z: p.z } }) }
    applyJointDrag(beginJointDrag('c'), move(1, 0, 0))
    settle()
    expect([pos('a'), pos('c')]).toEqual([[0, 0.5, 0], [1, 4.5, 0]])
  })

  it('moves as one, and stays attached', () => {
    applyWholeDrag(beginWholeDrag('b'), move(2, -3, 1))   // the floor stops it going down
    settle()
    expect([pos('a'), pos('b'), pos('c')]).toEqual([[2, 1, 1], [2, 3, 1], [2, 5, 1]])
  })
})
