// Dragging holes in the Hole tool: over the surface, cut again on release.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import * as THREE from 'three'
import { loadCSG } from '../../src/utils/csgLib.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useUiStore } from '../../src/stores/uiStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { objectManager } from '../../src/managers/ObjectManager.js'
import { resetBaseline, undo, redo } from '../../src/managers/history/editorDispatch.js'
import { toggleHoleTool, holeClick, applyHoles, setHoleSettings } from '../../src/managers/holeTool.js'
import { pickHole, startHoleDrag, moveHoleDrag, endHoleDrag } from '../../src/managers/holeDrag.js'
import { volumeOf } from '../../src/utils/holeCut.js'
import { watertightOf } from '../../src/utils/sealSeams.js'

const S = () => useSceneStore.getState()
const holes = () => S().objects.filter((o) => o.isHole)
const solid = () => S().objects.find((o) => !o.isHole && o.name !== 'child')
const mesh = () => objectManager.getMesh(solid().id)
const volume = () => volumeOf(mesh().geometry)

function sync() {
  const ids = new Set(S().objects.map((o) => o.id))
  for (const id of [...objectManager.objects.keys()]) if (!ids.has(id)) objectManager.removeMesh(id)
  for (const o of S().objects) {
    if (objectManager.getMesh(o.id)) objectManager.updateMesh(o.id, o)
    else objectManager.createMesh(o)
  }
}
useSceneStore.subscribe(sync)

// A camera looking down at a slant, as a user would.
const bounds = { left: 0, top: 0, width: 800, height: 600 }
const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 200)
camera.position.set(4, 16, 12)
camera.lookAt(0, 1, 0)
/** Screen position of a world point. */
function at(x, y, z) {
  camera.updateMatrixWorld(true)
  objectManager.scene.updateMatrixWorld(true)
  const v = new THREE.Vector3(x, y, z).project(camera)
  return { clientX: (v.x + 1) * 400, clientY: (1 - v.y) * 300 }
}
function place(x, y, z) {
  objectManager.scene.updateMatrixWorld(true)
  holeClick(new THREE.Raycaster(new THREE.Vector3(x, 30, z), new THREE.Vector3(0, -1, 0)))
}
async function dragHole(from, to) {
  const start = at(...from)
  const pick = pickHole(start, bounds, camera)
  expect(pick).toBeTruthy()
  expect(startHoleDrag(pick, start, bounds, camera)).toBe(true)
  moveHoleDrag(at(...to), bounds, camera)
  return endHoleDrag()
}
/** How many surfaces a vertical line through (x, z) meets. */
function surfaces(x, z) {
  const m = mesh()
  m.updateMatrixWorld(true)
  const side = m.material.side
  m.material.side = THREE.DoubleSide
  const n = new THREE.Raycaster(new THREE.Vector3(x, 30, z), new THREE.Vector3(0, -1, 0)).intersectObject(m).length
  m.material.side = side
  return n
}

/** A 6 × 2 × 6 plate (volume 72), selected, with the tool open. */
function plate() {
  const id = S().addObject('box', { x: 0, y: 1, z: 0 }, { scale: { x: 3, y: 1, z: 3 } }).id
  S().selectObject(id)
  resetBaseline()
  toggleHoleTool()
  setHoleSettings({ holeShape: 'square' })
  return id
}

beforeAll(async () => {
  objectManager.init(new THREE.Scene())
  await loadCSG()
})
beforeEach(() => {
  S().clearScene()
  useRigidStore.setState({ bonds: {} })
  useUiStore.setState({ holeToolActive: false, holeTargetId: null, holeShape: 'round', holeWidth: 1, holeDepth: null })
  resetBaseline()
})

describe('dragging a hole', () => {
  it('moves only the hole, and cuts it only when Apply is pressed', async () => {
    plate()
    place(-1.5, 2, 0)
    const model = JSON.stringify(solid().position)
    const start = at(-1.5, 2, 0)
    startHoleDrag(pickHole(start, bounds, camera), start, bounds, camera)
    moveHoleDrag(at(1.5, 2, 1), bounds, camera)
    // live: the hole has moved, nothing is cut yet, the model hasn't budged
    expect(holes()[0].position.x).toBeCloseTo(1.5, 1)
    expect(holes()[0].position.z).toBeCloseTo(1, 1)
    expect(volume()).toBeCloseTo(8, 3)             // the plain box mesh, scaled up
    expect(JSON.stringify(solid().position)).toBe(model)
    // let go: still not cut, the hole stays where it was dropped
    expect(await endHoleDrag()).toBe(false)
    expect(holes()).toHaveLength(1)
    expect(holes()[0].position.x).toBeCloseTo(1.5, 1)
    expect(volume()).toBeCloseTo(8, 3)
    // Apply Hole cuts it there
    expect((await applyHoles()).ok).toBe(true)
    expect(holes()).toHaveLength(0)
    expect(volume()).toBeCloseTo(70, 2)
    expect(surfaces(1.513, 1.021)).toBe(0)
    expect(surfaces(-1.487, 0.021)).toBe(2)
  })

  it('moves a hole that was already cut, again and again', async () => {
    plate()
    place(-1.5, 2, 0)
    await applyHoles()
    for (const [from, to] of [[[-1.5, 2, 0], [1.5, 2, 0]], [[1.5, 2, 0], [0, 2, -1.5]]]) {
      expect(await dragHole(from, to)).toBe(true)
      expect(S().objects).toHaveLength(1)
      expect(volume()).toBeCloseTo(70, 2)
      expect(surfaces(to[0] + 0.013, to[2] + 0.021)).toBe(0)
      expect(surfaces(from[0] + 0.013, from[2] + 0.021)).toBe(2)
      expect(watertightOf(mesh().geometry).boundaryEdges).toBe(0)
    }
  })

  it('moves one of several holes, from different cuts, and leaves the rest', async () => {
    plate()
    place(-1.5, 2, -1.5)
    await applyHoles()
    place(1.5, 2, 1.5)
    await applyHoles()
    await dragHole([-1.5, 2, -1.5], [-1.5, 2, 1.5])
    expect(volume()).toBeCloseTo(68, 2)
    expect(surfaces(-1.487, 1.521)).toBe(0)
    expect(surfaces(1.513, 1.521)).toBe(0)
    expect(surfaces(-1.487, -1.479)).toBe(2)
  })

  it('keeps width and depth of a blind hole', async () => {
    plate()
    setHoleSettings({ holeDepth: 0.5 })
    place(-1.5, 2, 0)
    await applyHoles()
    await dragHole([-1.5, 2, 0], [1.5, 2, 0])
    expect(volume()).toBeCloseTo(72 - 0.5, 2)
    expect(surfaces(1.513, 0.021)).toBe(2)
  })

  it('follows the surface onto a side face and stays through', async () => {
    plate()
    setHoleSettings({ holeWidth: 0.6 })
    place(0, 2, 0)
    await applyHoles()
    await dragHole([0, 2, 0], [0, 1, 3])
    expect(volume()).toBeCloseTo(72 - 0.36 * 6, 2)
    expect(surfaces(0.013, 0.021)).toBe(4)   // now runs front to back, under the top
  })

  it('works on a cut model that has since been moved, and keeps its bonds', async () => {
    plate()
    place(-1.5, 2, 0)
    await applyHoles()
    const child = S().addObject('box', { x: 12, y: 1, z: 0 }, { name: 'child' }).id
    S().updateObject(solid().id, { position: { ...solid().position, x: 1 } })
    useRigidStore.getState().addBond(solid().id, child, new THREE.Matrix4().makeTranslation(11, 0, 0).toArray())
    await dragHole([-0.5, 2, 0], [2.5, 2, 0])
    expect(solid().position.x).toBeCloseTo(1, 2)
    expect(surfaces(2.513, 0.021)).toBe(0)
    const [bond] = useRigidStore.getState().getBonds()
    expect(bond.parentId).toBe(solid().id)
    expect(bond.relativeMatrix[12]).toBeCloseTo(11, 2)
  })

  it('is one undo step', async () => {
    plate()
    place(-1.5, 2, 0)
    await applyHoles()
    await dragHole([-1.5, 2, 0], [1.5, 2, 0])
    undo()
    expect(S().objects).toHaveLength(1)
    expect(surfaces(-1.487, 0.021)).toBe(0)
    redo()
    expect(surfaces(1.513, 0.021)).toBe(0)
  })

  it('stays on the model when the mouse leaves it', async () => {
    plate()
    place(0, 2, 0)
    await dragHole([0, 2, 0], [20, 2, 0])
    expect(holes()).toHaveLength(1)              // never moved: nothing cut
    expect(holes()[0].position.x).toBeCloseTo(0, 5)
  })

  it('does not grab a hole from empty surface', async () => {
    plate()
    place(-1.5, 2, 0)
    await applyHoles()
    expect(pickHole(at(1.5, 2, 1), bounds, camera)).toBeNull()
  })
})
