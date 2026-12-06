// The Hole tool: place, adjust, apply, undo/redo, export — against the real
// ObjectManager, stores, history and CSG engine.
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import * as THREE from 'three'
import { loadCSG } from '../../src/utils/csgLib.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useUiStore } from '../../src/stores/uiStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { objectManager, storeImportedGeometry } from '../../src/managers/ObjectManager.js'
import { resetBaseline, undo, redo, recordSnapshot } from '../../src/managers/history/editorDispatch.js'
import { toggleHoleTool, holeClick, applyHoles, setHoleSettings, pendingHoles } from '../../src/managers/holeTool.js'
import { deleteSelection, ungroupSelection } from '../../src/managers/editActions.js'
import { exportSTL } from '../../src/utils/printExport.js'
import { watertightOf } from '../../src/utils/sealSeams.js'
import { volumeOf } from '../../src/utils/holeCut.js'
import { HOLE_SHAPES } from '../../src/utils/holeShapes.js'

const S = () => useSceneStore.getState()
const U = () => useUiStore.getState()
const get = (id) => S().objects.find((o) => o.id === id)
const holes = () => S().objects.filter((o) => o.isHole)
const solid = () => S().objects.find((o) => !o.isHole)

function sync() {
  const ids = new Set(S().objects.map((o) => o.id))
  for (const id of [...objectManager.objects.keys()]) if (!ids.has(id)) objectManager.removeMesh(id)
  for (const o of S().objects) {
    if (objectManager.getMesh(o.id)) objectManager.updateMesh(o.id, o)
    else objectManager.createMesh(o)
  }
}
useSceneStore.subscribe(sync)

/** Click straight down (or along `dir`) at a point. */
function click(x, y, z, dir = [0, -1, 0]) {
  objectManager.scene.updateMatrixWorld(true)
  const d = new THREE.Vector3(...dir).normalize()
  return holeClick(new THREE.Raycaster(new THREE.Vector3(x, y, z).addScaledVector(d, -30), d))
}
/** How many surfaces a vertical line through (x, z) meets. */
function surfaces(id, x, z) {
  const m = objectManager.getMesh(id)
  m.updateMatrixWorld(true)
  const side = m.material.side
  m.material.side = THREE.DoubleSide
  const n = new THREE.Raycaster(new THREE.Vector3(x, 30, z), new THREE.Vector3(0, -1, 0)).intersectObject(m).length
  m.material.side = side
  return n
}
const volume = (id) => volumeOf(objectManager.getMesh(id).geometry)

/** A 6 × 2 × 6 plate (volume 72), selected, with the tool open. */
function plate() {
  const id = S().addObject('box', { x: 0, y: 1, z: 0 }, { scale: { x: 3, y: 1, z: 3 } }).id
  S().selectObject(id)
  resetBaseline()
  expect(toggleHoleTool()).toBe(true)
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

describe('hole tool', () => {
  it('needs a model: nothing selected or an electronics part is refused', () => {
    expect(toggleHoleTool()).toBe(false)
    S().selectObject(S().addObject('servo').id)
    expect(toggleHoleTool()).toBe(false)
    expect(U().holeToolActive).toBe(false)
  })

  for (const shape of HOLE_SHAPES) {
    it(`cuts a real ${shape.label.toLowerCase()} opening right through`, async () => {
      plate()
      setHoleSettings({ holeShape: shape.id })
      expect(click(0, 2, 0)).toBe(true)
      expect(holes()).toHaveLength(1)
      const res = await applyHoles()
      expect(res.ok).toBe(true)
      expect(holes()).toHaveLength(0)
      const cut = solid()
      expect(surfaces(cut.id, 0.013, 0.021)).toBe(0)       // see straight through
      expect(surfaces(cut.id, 2.7, 2.3)).toBe(2)           // solid elsewhere
      expect(volume(cut.id)).toBeGreaterThan(0)
      expect(volume(cut.id)).toBeLessThan(72)
      expect(watertightOf(objectManager.getMesh(cut.id).geometry).boundaryEdges).toBe(0)   // printable
    })
  }

  it('makes a blind hole of the given depth, with a floor', async () => {
    plate()
    setHoleSettings({ holeShape: 'square', holeDepth: 0.5 })
    click(0, 2, 0)
    await applyHoles()
    expect(volume(solid().id)).toBeCloseTo(72 - 0.5, 3)
    expect(surfaces(solid().id, 0.013, 0.021)).toBe(2)     // hole floor + underside
  })

  it('drills into a side face along its normal', async () => {
    plate()
    setHoleSettings({ holeShape: 'square', holeWidth: 0.5 })
    click(3, 1, 0, [-1, 0, 0])
    await applyHoles()
    expect(volume(solid().id)).toBeCloseTo(72 - 0.25 * 6, 3)
  })

  it('applies several holes at once, and more afterwards', async () => {
    plate()
    setHoleSettings({ holeShape: 'square' })
    click(-1.5, 2, -1.5); click(1.5, 2, 1.5)
    expect(pendingHoles(U().holeTargetId)).toHaveLength(2)
    await applyHoles()
    expect(volume(solid().id)).toBeCloseTo(72 - 4, 3)
    click(1.5, 2, -1.5)
    await applyHoles()
    expect(volume(solid().id)).toBeCloseTo(72 - 6, 3)
    expect(watertightOf(objectManager.getMesh(solid().id).geometry).boundaryEdges).toBe(0)
  })

  it('changes the selected hole: width, shape and depth', async () => {
    plate()
    click(0, 2, 0)
    setHoleSettings({ holeShape: 'square' })
    setHoleSettings({ holeWidth: 2 })
    setHoleSettings({ holeDepth: 1 })
    expect(holes()[0].type).toBe('box')
    await applyHoles()
    expect(volume(solid().id)).toBeCloseTo(72 - 4, 3)
  })

  it('uses the hole where it was moved, turned and resized', async () => {
    plate()
    setHoleSettings({ holeShape: 'square' })
    click(0, 2, 0)
    const h = holes()[0]
    S().updateObject(h.id, { position: { ...h.position, x: 1.5 }, rotation: { x: 0, y: Math.PI / 4, z: 0 }, scale: { ...h.scale, x: 0.25, z: 0.25 } })
    await applyHoles()
    expect(volume(solid().id)).toBeCloseTo(72 - 0.5, 3)
    expect(surfaces(solid().id, 1.513, 0.021)).toBe(0)
    expect(surfaces(solid().id, 0.013, 0.021)).toBe(2)
  })

  it('holes follow the model when it moves and turns', async () => {
    const id = plate()
    setHoleSettings({ holeShape: 'square' })
    click(1.5, 2, 0)
    S().updateObject(id, { position: { x: 10, y: 1, z: 0 }, rotation: { x: 0, y: Math.PI / 2, z: 0 } })
    expect(holes()[0].position.x).toBeCloseTo(10, 5)
    expect(holes()[0].position.z).toBeCloseTo(-1.5, 5)
    await applyHoles()
    expect(volume(solid().id)).toBeCloseTo(70, 3)
  })

  it('undo and redo step through placing and applying', async () => {
    plate()
    click(0, 2, 0)
    await applyHoles()
    const cutVolume = volume(solid().id)
    undo()
    expect(solid().type).toBe('box')
    expect(holes()).toHaveLength(1)
    undo()
    expect(S().objects).toHaveLength(1)
    redo(); redo()
    expect(S().objects).toHaveLength(1)
    expect(volume(solid().id)).toBeCloseTo(cutVolume, 6)
  })

  it('ungroup brings back the model with its holes, still linked', async () => {
    plate()
    click(0, 2, 0)
    await applyHoles()
    await ungroupSelection()
    expect(holes()[0].holeFor).toBe(solid().id)
    expect(solid().type).toBe('box')
  })

  it('leaves everything alone when no hole reaches the model, or nothing would remain', async () => {
    plate()
    click(0, 2, 0)
    S().updateObject(holes()[0].id, { position: { x: 20, y: 1, z: 0 } })
    expect((await applyHoles()).ok).toBe(false)
    S().updateObject(holes()[0].id, { position: { x: 0, y: 1, z: 0 }, scale: { x: 9, y: 9, z: 9 } })
    expect((await applyHoles()).ok).toBe(false)
    expect(S().objects).toHaveLength(2)
    expect(solid().type).toBe('box')
  })

  it('deleting the model removes its unapplied holes', () => {
    const id = plate()
    click(0, 2, 0)
    S().selectObject(id)
    deleteSelection()
    expect(S().objects).toHaveLength(0)
  })

  it('cuts an imported multi-piece model, keeps bonds and survives a reload', async () => {
    const group = new THREE.Group()
    group.add(new THREE.Mesh(new THREE.BoxGeometry(4, 1, 4), new THREE.MeshStandardMaterial()))
    const post = new THREE.BoxGeometry(2, 2, 2)           // overlaps the base
    post.translate(0, 1, 0)
    group.add(new THREE.Mesh(post, new THREE.MeshStandardMaterial()))
    storeImportedGeometry('imp', group)
    S().insertObject({ id: 'imp', name: 'part', type: 'model', color: '#a8c8e8', material: 'standard', visible: true,
      position: { x: 0, y: 0.5, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, metadata: {} })
    const child = S().addObject('box', { x: 6, y: 1, z: 0 }).id
    useRigidStore.getState().addBond('imp', child, new THREE.Matrix4().makeTranslation(6, 0.5, 0).toArray())
    S().selectObject('imp')
    toggleHoleTool()
    click(0, 3, 0)
    const res = await applyHoles()
    expect(res.ok).toBe(true)
    expect(res.message).not.toMatch(/open surfaces/)
    const cut = S().objects.find((o) => o.name === 'part')
    expect(surfaces(cut.id, 0.013, 0.021)).toBe(0)
    const [bond] = useRigidStore.getState().getBonds()
    expect(bond.parentId).toBe(cut.id)
    // reload: only the saved definition is left
    const saved = JSON.parse(JSON.stringify(cut))
    S().clearScene(); S().setObjects([saved])
    expect(surfaces(cut.id, 0.013, 0.021)).toBe(0)
  })

  for (const type of ['sphere', 'cylinder', 'cone', 'torus', 'hexagon']) {
    it(`leaves a cut ${type} closed (printable)`, async () => {
      const id = S().addObject(type, { x: 0, y: 1.5, z: 0 }, { scale: { x: 3, y: 1.5, z: 3 } }).id
      S().selectObject(id)
      toggleHoleTool()
      const x = type === 'torus' ? 3 : 0.4
      expect(click(x, 8, 0.3)).toBe(true)
      expect((await applyHoles()).ok).toBe(true)
      expect(watertightOf(objectManager.getMesh(solid().id).geometry).boundaryEdges).toBe(0)
    })
  }

  it('exports STL with the opening, both applied and pending', async () => {
    const stlVolume = async () => {
      let blob = null
      vi.stubGlobal('document', { createElement: () => ({ click() {} }) })
      vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b; return 'blob:x' })
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
      await exportSTL(S().objects)
      vi.unstubAllGlobals(); vi.restoreAllMocks()
      const view = new DataView(await blob.arrayBuffer()), pos = []
      for (let t = 0; t < view.getUint32(80, true); t++) for (let i = 0; i < 9; i++) pos.push(view.getFloat32(96 + t * 50 + i * 4, true))
      return volumeOf(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)))
    }
    plate()
    setHoleSettings({ holeShape: 'square' })
    click(0, 2, 0)
    // a second solid overlapping the pending hole must not be cut by it
    S().addObject('box', { x: 0, y: 4, z: 0 }, { scale: { x: 1, y: 1, z: 1 } })
    S().updateObject(holes()[0].id, { scale: { x: 0.5, y: 5, z: 0.5 } })
    expect(await stlVolume()).toBeCloseTo(70 + 8, 2)
    await applyHoles(U().holeTargetId)
    expect(await stlVolume()).toBeCloseTo(70 + 8, 2)
    recordSnapshot()
  })
})
