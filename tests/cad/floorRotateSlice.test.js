// The workplane floor, continuous rotation readouts and the Slice target rule.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import * as THREE from 'three'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useUiStore } from '../../src/stores/uiStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useElectronicsStore } from '../../src/stores/electronicsStore.js'
import { objectManager } from '../../src/managers/ObjectManager.js'
import { keepAboveFloor, lowestPoint, bondGroup } from '../../src/managers/floor.js'
import { closestEuler } from '../../src/managers/rotateRing.js'
import { sliceTargetProblem } from '../../src/managers/sliceTarget.js'

const S = () => useSceneStore.getState()
const byId = (id) => S().objects.find((o) => o.id === id)

function sync() {
  const ids = new Set(S().objects.map((o) => o.id))
  for (const id of [...objectManager.objects.keys()]) if (!ids.has(id)) objectManager.removeMesh(id)
  for (const o of S().objects) {
    if (objectManager.getMesh(o.id)) objectManager.updateMesh(o.id, o)
    else objectManager.createMesh(o)
  }
}
useSceneStore.subscribe(sync)

function box(pos) {
  S().addObject('box', pos)
  return S().objects.at(-1).id
}

beforeAll(() => objectManager.init(new THREE.Scene()))
beforeEach(() => {
  S().clearScene()
  useRigidStore.setState({ bonds: {} })
  useUiStore.setState({ simActive: false })
})

describe('the grid is the floor', () => {
  it('raises a part pushed under the grid back onto it', () => {
    const id = box({ x: 0, y: 1, z: 0 })
    S().updateObject(id, { position: { x: 0, y: -0.7, z: 0 } })
    expect(keepAboveFloor(id)).toBeCloseTo(1.7, 4)
    expect(byId(id).position.y).toBeCloseTo(1, 4)
    expect(lowestPoint([id])).toBeCloseTo(0, 4)
  })

  it('leaves a part that is clear of the grid alone', () => {
    const id = box({ x: 0, y: 3, z: 0 })
    expect(keepAboveFloor(id)).toBe(0)
    expect(byId(id).position.y).toBe(3)
  })

  it('measures a turned part by its lowest corner', () => {
    const id = box({ x: 0, y: 1, z: 0 })
    S().updateObject(id, { rotation: { x: 0, y: 0, z: Math.PI / 4 } })
    keepAboveFloor(id)
    expect(byId(id).position.y).toBeCloseTo(Math.SQRT2, 3)
  })

  it('lifts welded parts together, so the weld holds', () => {
    const a = box({ x: 0, y: 1, z: 0 })
    const b = box({ x: 3, y: 1, z: 0 })
    useRigidStore.getState().addBond(a, b, objectManager.computeChildRelativeMatrix(a, { x: 3, y: 1, z: 0 }, { x: 0, y: 0, z: 0 }))
    expect(bondGroup(b).sort()).toEqual([a, b].sort())
    S().updateObject(b, { position: { x: 3, y: 0.5, z: 0 } })
    keepAboveFloor(b)
    expect(byId(b).position.y).toBeCloseTo(1, 4)
    expect(byId(a).position.y).toBeCloseTo(1.5, 4)
  })

  it('never moves holes, parts on a shaft, or anything while simulating', () => {
    const hole = box({ x: 0, y: -0.5, z: 0 })
    S().updateObject(hole, { isHole: true })
    expect(keepAboveFloor(hole)).toBe(0)

    const shaft = box({ x: 2, y: -0.5, z: 0 })
    useElectronicsStore.setState((s) => ({ attachments: { ...s.attachments, [shaft]: { motorId: 'm' } } }))
    expect(keepAboveFloor(shaft)).toBe(0)
    useElectronicsStore.setState((s) => { const a = { ...s.attachments }; delete a[shaft]; return { attachments: a } })

    const live = box({ x: 4, y: -0.5, z: 0 })
    useUiStore.setState({ simActive: true })
    expect(keepAboveFloor(live)).toBe(0)
  })
})

describe('rotation readouts stay continuous', () => {
  const deg = (r) => [r.x, r.y, r.z].map((v) => Math.round(THREE.MathUtils.radToDeg(v)))
  it('turning about Y past 90° keeps counting instead of flipping to 180/80/180', () => {
    let prev = { x: 0, y: 0, z: 0 }
    const seen = []
    for (let d = 15; d <= 360; d += 15) {
      const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(d)))
      prev = closestEuler(prev, e)
      seen.push(deg(prev))
      // the same orientation either way
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(prev.x, prev.y, prev.z))
      expect(Math.abs(q.dot(new THREE.Quaternion().setFromEuler(e)))).toBeCloseTo(1, 6)
    }
    expect(seen.find(([, y]) => y === 105)).toEqual([0, 105, 0])
    expect(seen.find(([, y]) => y === 180 || y === -180)).toBeTruthy()
    expect(seen.every(([x, , z]) => x === 0 && z === 0)).toBe(true)
  })

  it('with nothing to follow, keeps three\'s own spelling', () => {
    const e = new THREE.Euler(0.1, 0.2, 0.3)
    expect(closestEuler(null, e)).toEqual({ x: 0.1, y: 0.2, z: 0.3 })
  })
})

describe('Slice needs one selected, editable model', () => {
  it('accepts a selected shape and refuses everything else', () => {
    expect(sliceTargetProblem(null)).toMatch(/Select a model/)
    const id = box({ x: 0, y: 1, z: 0 })
    S().selectObject(id)
    expect(sliceTargetProblem(byId(id))).toBeNull()
    S().updateObject(id, { locked: true })
    expect(sliceTargetProblem(byId(id))).toMatch(/locked/)
    S().updateObject(id, { locked: false })
    S().addObject('arduino')
    const board = S().objects.at(-1)
    S().selectObject(board.id)
    expect(sliceTargetProblem(board)).toMatch(/not/)
  })
})
