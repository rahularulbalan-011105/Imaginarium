// The Attach tool: the spot you click (face or hole) is the spot the part goes
// to, spots can be moved exactly before connecting, and parts don't overlap.
import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import { objectManager } from '../../src/managers/ObjectManager.js'
import { patchManager } from '../../src/managers/PatchManager.js'
import { connectPatches } from '../../src/managers/surfaceAttach.js'
import { beginBondResize, refitBondResize, followGizmo } from '../../src/managers/bondCarry.js'
import { keepAboveFloor } from '../../src/managers/floor.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useSurfaceStore } from '../../src/stores/surfaceStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'

const bounds = { left: 0, top: 0, width: 100, height: 100 }
const click = { clientX: 50, clientY: 50 }

let scene, camera
beforeEach(() => {
  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100)
  objectManager.scene = scene
  objectManager.objects = new Map()
  objectManager.attachedObjects = new Map()
  patchManager.init(scene, camera, objectManager)
  useSceneStore.setState({ objects: [] })
  useSurfaceStore.setState({ patches: {}, selectedIds: [] })
  useRigidStore.setState({ bonds: {} })
})

function add(id, geometry, [x, y, z] = [0, 0, 0], extra = {}) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
  mesh.userData.id = id
  mesh.position.set(x, y, z)
  scene.add(mesh)
  scene.updateMatrixWorld(true)
  objectManager.objects.set(id, mesh)
  useSceneStore.setState((s) => ({
    objects: [...s.objects, { id, name: id, type: 'box', position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, ...extra }],
  }))
  return mesh
}

/** Look straight down at (x, z) and click the middle of the view. */
function pickAt(x, z, from = [x, 20, z + 0.001]) {
  camera.position.set(...from)
  camera.lookAt(x, 0, z)
  camera.updateMatrixWorld(true)
  return patchManager.buildFacePatch(click, bounds)
}

/** A 10 × 10 plate, 1 thick (top at y = 1), with a round hole at (3, -2). */
function plate(holeRadius = 0.4) {
  const shape = new THREE.Shape([[-5, -5], [5, -5], [5, 5], [-5, 5]].map(([x, y]) => new THREE.Vector2(x, y)))
  shape.holes.push(new THREE.Path().absarc(3, 2, holeRadius, 0, Math.PI * 2, true))
  const g = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 16 })
  g.rotateX(-Math.PI / 2)
  return g
}

const at = (patch, id) => new THREE.Vector3().copy(patch.localCenter).applyMatrix4(objectManager.getMesh(id).matrixWorld)
const expectAt = (v, [x, y, z]) => { expect(v.x).toBeCloseTo(x, 2); expect(v.y).toBeCloseTo(y, 2); expect(v.z).toBeCloseTo(z, 2) }
const boxOf = (id) => new THREE.Box3().setFromObject(objectManager.getMesh(id))
const spot = (objectId, center, normal) => ({
  id: `${objectId}-spot`, objectId,
  localCenter: { x: center[0], y: center[1], z: center[2] },
  localNormal: { x: normal[0], y: normal[1], z: normal[2] },
  localTangent: normal[0] ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 },
  width: 1, height: 1,
})

describe('picking the attach spot', () => {
  it('takes the centre of a plain face', () => {
    add('base', new THREE.BoxGeometry(4, 2, 4))
    expectAt(at(pickAt(1.3, -0.7), 'base'), [0, 1, 0])
  })

  it('takes the clicked step, not the middle of every face looking up', () => {
    add('base', new THREE.BoxGeometry(4, 2, 4))
    const step = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4), new THREE.MeshBasicMaterial())
    step.position.set(3, -0.5, 0)
    objectManager.getMesh('base').add(step)
    scene.updateMatrixWorld(true)
    expectAt(at(pickAt(3.5, 1), 'base'), [3, 0, 0])
  })

  it('snaps to a hole when clicked beside it', () => {
    add('plate', plate())
    expectAt(at(pickAt(3.55, -2), 'plate'), [3, 1, -2])
  })

  it('selects the hole when the click goes into it', () => {
    add('plate', plate())
    const patch = pickAt(3.1, -2.05, [3.1, 20, 1])   // looking in at a slant: hits the wall
    expect(patch.objectId).toBe('plate')
    expectAt(at(patch, 'plate'), [3, 1, -2])
  })

  it('selects a small hole seen straight through', () => {
    add('plate', plate())
    expectAt(at(pickAt(3.1, -2), 'plate'), [3, 1, -2])
  })

  it('ignores the hole when the click is far from it', () => {
    add('plate', plate())
    expectAt(at(pickAt(-3, 3), 'plate'), [0, 1, 0])
  })

  it('uses a Hole-tool hole as a spot on its model', () => {
    add('base', new THREE.BoxGeometry(4, 2, 4))
    add('hole', new THREE.CylinderGeometry(1, 1, 2), [1, 0.2, 0.5], { isHole: true, holeFor: 'base', holeMargin: 0.2, scale: { x: 0.3, y: 1, z: 0.3 } })
    objectManager.getMesh('hole').scale.set(0.3, 1, 0.3)
    scene.updateMatrixWorld(true)
    const patch = pickAt(1, 0.5)
    expect(patch.objectId).toBe('base')
    expectAt(at(patch, 'base'), [1, 1, 0.5])
  })

  it('moves a spot to an exact offset and back', () => {
    add('base', new THREE.BoxGeometry(4, 2, 4))
    const patch = pickAt(0, 0)
    const moved = { ...patch, ...patchManager.moveTo(patch, 0.75, -0.5) }
    expect(patchManager.patchOffset(moved).u).toBeCloseTo(0.75, 6)
    expect(patchManager.patchOffset(moved).v).toBeCloseTo(-0.5, 6)
    expect(at(moved, 'base').distanceTo(at(patch, 'base'))).toBeCloseTo(Math.hypot(0.75, 0.5), 6)
    expectAt(at({ ...moved, ...patchManager.moveTo(moved, 0, 0) }, 'base'), [0, 1, 0])
  })
})

describe('connecting', () => {
  it('puts the part exactly on the chosen spot, flush', () => {
    add('base', new THREE.BoxGeometry(10, 2, 10))
    add('part', new THREE.BoxGeometry(2, 2, 2), [20, 0, 0])
    expect(connectPatches(spot('base', [3, 1, -2], [0, 1, 0]), spot('part', [0, -1, 0], [0, -1, 0]))).toBe(true)
    expectAt(objectManager.getMesh('part').position, [3, 2, -2])
    expect(useRigidStore.getState().getBonds()).toHaveLength(1)
  })

  it('backs out a part that would sink into the other one', () => {
    add('base', new THREE.BoxGeometry(10, 2, 10))
    add('part', new THREE.BoxGeometry(2, 2, 2), [20, 0, 0])
    // The spot is in the middle of the part: face to face it would be half inside.
    connectPatches(spot('base', [0, 1, 0], [0, 1, 0]), spot('part', [0, 0, 0], [0, -1, 0]))
    expect(boxOf('part').min.y).toBeCloseTo(1, 2)
    const bond = useRigidStore.getState().getBonds()[0]
    expect(bond.relativeMatrix[13]).toBeCloseTo(2, 2)   // the bond keeps it there
  })

  it('lets a pin go into a hole', () => {
    add('plate', plate())
    const g = new THREE.BoxGeometry(2, 1, 2)
    const part = add('part', g, [20, 0, 0])
    const pin = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.4), new THREE.MeshBasicMaterial())
    pin.position.y = -1
    part.add(pin)
    scene.updateMatrixWorld(true)
    connectPatches(spot('plate', [3, 1, -2], [0, 1, 0]), spot('part', [0, -0.5, 0], [0, -1, 0]))
    expectAt(part.position, [3, 1.5, -2])
  })

  it('attaching an attached part to another one lets go of nothing', () => {
    for (const [id, x] of [['a', 0], ['b', 10], ['c', 20]]) add(id, new THREE.BoxGeometry(2, 2, 2), [x, 0, 0])
    const top = (id) => spot(id, [0, 1, 0], [0, 1, 0]), bottom = (id) => spot(id, [0, -1, 0], [0, -1, 0])
    connectPatches(top('a'), bottom('b'))
    connectPatches(bottom('c'), top('b'))          // the new part picked first
    expect(useRigidStore.getState().getBonds()).toHaveLength(2)
    expectAt(objectManager.getMesh('a').position, [0, 0, 0])
    expectAt(objectManager.getMesh('b').position, [0, 2, 0])
    expectAt(objectManager.getMesh('c').position, [0, 4, 0])
  })

  it('two stacks join as whole stacks', () => {
    for (const [id, x] of [['a', 0], ['b', 10], ['c', 20], ['d', 30]]) add(id, new THREE.BoxGeometry(2, 2, 2), [x, 0, 0])
    const top = (id) => spot(id, [0, 1, 0], [0, 1, 0]), bottom = (id) => spot(id, [0, -1, 0], [0, -1, 0])
    connectPatches(top('a'), bottom('b'))
    connectPatches(top('c'), bottom('d'))          // d hangs on c …
    connectPatches(top('b'), top('d'))             // … and d's top goes on b: c comes along
    expect(useRigidStore.getState().getBonds()).toHaveLength(3)
    const gap = ['a', 'b', 'c', 'd'].map((id) => objectManager.getMesh(id).position)
    expect(gap[0].distanceTo(gap[1])).toBeCloseTo(2, 3)
    expect(gap[1].distanceTo(gap[3])).toBeCloseTo(2, 3)
    expect(gap[3].distanceTo(gap[2])).toBeCloseTo(2, 3)
  })

  it('dragging a resized part on a stack never pulls the stack apart', () => {
    for (const [id, y] of [['a', 1], ['b', 3], ['c', 5]]) add(id, new THREE.BoxGeometry(2, 2, 2), [0, y, 0])
    const top = (id) => spot(id, [0, 1, 0], [0, 1, 0]), bottom = (id) => spot(id, [0, -1, 0], [0, -1, 0])
    connectPatches(top('a'), bottom('b'))
    connectPatches(top('b'), bottom('c'))
    const c = objectManager.getMesh('c')
    const snap = beginBondResize('c')
    c.scale.set(2, 2, 2)
    refitBondResize(snap)
    for (let i = 1; i <= 3; i++) {
      c.position.x += 2
      c.updateMatrixWorld(true)
      followGizmo('c')
      expectAt(objectManager.getMesh('a').position, [2 * i, 1, 0])
      expectAt(objectManager.getMesh('b').position, [2 * i, 3, 0])
      expectAt(c.position, [2 * i, 6, 0])
    }
  })

  it('growing a part under the grid lifts its neighbour once, not on every step', () => {
    add('a', new THREE.BoxGeometry(2, 2, 2), [0, 1, 0])
    add('b', new THREE.BoxGeometry(2, 2, 2), [10, 1, 0])
    connectPatches(spot('a', [1, 0, 0], [1, 0, 0]), spot('b', [-1, 0, 0], [-1, 0, 0]))
    const b = objectManager.getMesh('b'), snap = beginBondResize('b')
    for (let i = 0; i < 4; i++) {
      b.scale.set(1, 2, 1); b.position.set(2, 0, 0); b.updateMatrixWorld(true)
      useSceneStore.getState().updateObject('b', { scale: { x: 1, y: 2, z: 1 }, position: { x: 2, y: 0, z: 0 } })
      refitBondResize(snap)
      keepAboveFloor('b')
      expectAt(objectManager.getMesh('a').position, [0, 3, 0])
      expectAt(b.position, [2, 2, 0])
    }
  })

  it('never makes a bond loop', () => {
    for (const [id, x] of [['a', 0], ['b', 10], ['c', 20]]) add(id, new THREE.BoxGeometry(2, 2, 2), [x, 0, 0])
    const top = (id) => spot(id, [0, 1, 0], [0, 1, 0]), bottom = (id) => spot(id, [0, -1, 0], [0, -1, 0])
    connectPatches(top('a'), bottom('b'))
    connectPatches(top('b'), bottom('c'))
    connectPatches(spot('c', [1, 0, 0], [1, 0, 0]), spot('a', [-1, 0, 0], [-1, 0, 0]))
    const parent = Object.fromEntries(useRigidStore.getState().getBonds().map((b) => [b.childId, b.parentId]))
    for (const id of ['a', 'b', 'c']) {
      const seen = new Set()
      for (let cur = id; cur; cur = parent[cur]) { expect(seen.has(cur)).toBe(false); seen.add(cur) }
    }
  })
})
