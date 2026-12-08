// Core shape editing: dragging, stacking, selection and hole cutting — run
// against the real ObjectManager, scene store and CSG engine (no WebGL needed).
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import * as THREE from 'three'
import { loadCSG } from '../../src/utils/csgLib.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useUiStore } from '../../src/stores/uiStore.js'
import { objectManager, storeImportedGeometry } from '../../src/managers/ObjectManager.js'
import { sceneManager } from '../../src/managers/SceneManager.js'
import { groupSelection, ungroupSelection } from '../../src/managers/editActions.js'
import { otherBoxes, restOnSurface, stickAfterDrop, surfaceUnder, visibleBox } from '../../src/managers/attach.js'
import { slidePlane, slideDelta } from '../../src/managers/directManipulation.js'
import { sliceByScreenPolyline } from '../../src/utils/sliceTool.js'
import { exportSTL, printableObjects } from '../../src/utils/printExport.js'

const S = () => useSceneStore.getState()
const get = (id) => S().objects.find((o) => o.id === id)

/** What the Viewport does on every store change. */
function sync() {
  const ids = new Set(S().objects.map((o) => o.id))
  for (const id of [...objectManager.objects.keys()]) if (!ids.has(id)) objectManager.removeMesh(id)
  for (const o of S().objects) {
    if (objectManager.getMesh(o.id)) objectManager.updateMesh(o.id, o)
    else objectManager.createMesh(o)
  }
}
useSceneStore.subscribe(sync)

function add(type, position, extra = {}) {
  const o = S().addObject(type, position, extra)
  return o.id
}

/** Signed volume of a closed mesh (negative = inside-out). */
function volume(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  const p = g.attributes.position
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  let v = 0
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2)
    v += a.dot(b.cross(c)) / 6
  }
  return v
}
const volumeOf = (id) => volume(objectManager.getMesh(id).geometry)
const only = () => { expect(S().objects).toHaveLength(1); return S().objects[0] }

beforeAll(async () => {
  objectManager.init(new THREE.Scene())
  await loadCSG()
})
beforeEach(() => {
  S().clearScene()
  useRigidStore.setState({ bonds: {} })
})

// A 2×2×2 cube (volume 8) and a 1×4×1 bar through it (removes 2).
const cube = (extra) => add('box', { x: 0, y: 1, z: 0 }, extra)
const bar = (extra = {}, x = 0) => add('box', { x, y: 1, z: 0 }, { scale: { x: 0.5, y: 2, z: 0.5 }, ...extra })

describe('hole + solid', () => {
  for (const holeFirst of [false, true]) {
    it(`cuts the hole out (${holeFirst ? 'hole' : 'solid'} picked first)`, async () => {
      const solid = cube(), hole = bar({ isHole: true })
      S().setSelectionList(holeFirst ? [hole, solid] : [solid, hole])
      expect(await groupSelection()).toBe(true)
      const g = only()
      expect(g.isHole).toBe(false)
      expect(volumeOf(g.id)).toBeCloseTo(6, 3)
    })
  }

  it('cuts every selected solid, even one picked after the hole', async () => {
    const a = cube(), hole = bar({ isHole: true, scale: { x: 6, y: 2, z: 0.5 } })
    const b = add('box', { x: 3, y: 1, z: 0 })
    S().setSelectionList([a, hole, b])
    await groupSelection()
    // two separate cubes, each losing a 2 × 2 × 1 slot
    expect(volumeOf(only().id)).toBeCloseTo(8, 3)
  })

  it('works for a mirrored hole', async () => {
    S().setSelectionList([cube(), bar({ isHole: true, scale: { x: -0.5, y: 2, z: 0.5 } })])
    await groupSelection()
    expect(volumeOf(only().id)).toBeCloseTo(6, 3)
  })

  it('works when the hole is a multi-part shape (bolt)', async () => {
    S().setSelectionList([cube(), add('bolt', { x: 0, y: 1, z: 0 }, { isHole: true })])
    expect(await groupSelection()).toBe(true)
    const v = volumeOf(only().id)
    expect(v).toBeGreaterThan(0)
    expect(v).toBeLessThan(8)
  })

  it('can cut an earlier cut result again', async () => {
    const solid = add('box', { x: 0, y: 1, z: 0 }, { scale: { x: 2, y: 1, z: 1 } })
    S().setSelectionList([solid, bar({ isHole: true }, -1)])
    await groupSelection()
    S().setSelectionList([only().id, bar({ isHole: true }, 1)])
    await groupSelection()
    expect(volumeOf(only().id)).toBeCloseTo(12, 3)
  })

  it('keeps both parts when the hole would leave nothing', async () => {
    const solid = cube(), hole = bar({ isHole: true, scale: { x: 2, y: 2, z: 2 } })
    S().setSelectionList([solid, hole])
    expect(await groupSelection()).toBe(false)
    expect(S().objects.map((o) => o.id)).toEqual([solid, hole])
  })

  it('keeps both parts when the hole misses the solid', async () => {
    S().setSelectionList([cube(), bar({ isHole: true }, 6)])
    expect(await groupSelection()).toBe(false)
    expect(S().objects).toHaveLength(2)
  })

  it('ungroup brings the solid and the hole back', async () => {
    S().setSelectionList([cube(), bar({ isHole: true })])
    await groupSelection()
    await ungroupSelection()
    expect(S().objects.map((o) => !!o.isHole).sort()).toEqual([false, true])
  })

  it('can slice a cut shape, and a sliced shape keeps positive volume', async () => {
    S().setSelectionList([cube(), bar({ isHole: true })])
    await groupSelection()
    const g = only()
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100)
    camera.position.set(0, 1, 10)
    camera.lookAt(0, 1, 0)
    camera.updateMatrixWorld(true)
    const rect = { left: 0, top: 0, width: 800, height: 800 }
    const res = sliceByScreenPolyline(g.id, [{ x: 0, y: 400 }, { x: 800, y: 400 }], camera, rect)
    expect(res).not.toBeNull()
    const parts = [res.pieceA, res.pieceB].map((p) => volume(new THREE.BufferGeometryLoader().parse(p.geometryJSON)))
    expect(parts[0] + parts[1]).toBeCloseTo(6, 2)
    for (const v of parts) expect(v).toBeGreaterThan(0)
  })

  it('STL export cuts ungrouped holes instead of printing them', async () => {
    cube(); bar({ isHole: true })
    expect(printableObjects(S().objects)).toHaveLength(1)
    let blob = null
    vi.stubGlobal('document', { createElement: () => ({ click() {} }) })
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blob = b; return 'blob:x' })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    expect(await exportSTL(S().objects)).toBe(true)
    const buf = new DataView(await blob.arrayBuffer())
    const pos = []
    for (let t = 0; t < buf.getUint32(80, true); t++) {
      for (let i = 0; i < 9; i++) pos.push(buf.getFloat32(84 + t * 50 + 12 + i * 4, true))
    }
    const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    expect(volume(geo)).toBeCloseTo(6, 3)
    vi.unstubAllGlobals(); vi.restoreAllMocks()
  })
})

describe('stacking', () => {
  it('new shapes never appear inside an existing one', () => {
    for (const type of ['box', 'sphere', 'cylinder', 'cone', 'box']) add(type)
    const boxes = S().objects.map((o) => visibleBox([o.id]))
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const overlap = Math.min(boxes[i].max.x, boxes[j].max.x) - Math.max(boxes[i].min.x, boxes[j].min.x)
        expect(overlap).toBeLessThan(1)
      }
    }
  })

  it('a part dropped on another rests on top; both stay', () => {
    const bottom = cube(), top = add('box', { x: 0.2, y: 1, z: 0 })
    restOnSurface([top], otherBoxes(new Set([top])))
    expect(get(top).position.y).toBeCloseTo(3, 4)
    expect(get(bottom).position.y).toBe(1)
    expect(objectManager.getMesh(bottom).visible).toBe(true)
    expect(S().objects).toHaveLength(2)
  })

  it('a big part dragged over a small one lands on it instead of swallowing it', () => {
    const small = new THREE.Box3(new THREE.Vector3(1.5, 0, -0.5), new THREE.Vector3(2.5, 1, 0.5))
    const big = new THREE.Box3(new THREE.Vector3(-3, 0, -3), new THREE.Vector3(3, 2, 3))
    expect(surfaceUnder(big, [{ id: 's', box: small }]).top).toBe(1)
  })

  it('a hole keeps its height and never sticks, so it can sink into a solid', () => {
    cube()
    const hole = bar({ isHole: true })
    expect(restOnSurface([hole], otherBoxes(new Set([hole])))).toBe(0)
    expect(stickAfterDrop(hole)).toBeNull()
    expect(get(hole).position.y).toBe(1)
    expect(useRigidStore.getState().getBonds()).toHaveLength(0)
  })

  it('turning a stuck part into a hole frees it', () => {
    const bottom = cube(), top = add('box', { x: 0, y: 3, z: 0 })
    useUiStore.setState({ autoStick: true })   // off by default
    stickAfterDrop(top, { quiet: true })
    useUiStore.setState({ autoStick: false })
    expect(useRigidStore.getState().getBonds()).toHaveLength(1)
    S().toggleHole(top)
    expect(useRigidStore.getState().getBonds()).toHaveLength(0)
    expect(get(bottom)).toBeTruthy()
  })
})

describe('dragging', () => {
  const camera = (x, y, z) => {
    const c = new THREE.PerspectiveCamera(60, 1, 0.1, 1000)
    c.position.set(x, y, z); c.lookAt(0, 1, 0); c.updateMatrixWorld(true)
    return c
  }
  const hit = (cam, plane, ndcX, ndcY) => {
    const r = new THREE.Raycaster()
    r.setFromCamera(new THREE.Vector2(ndcX, ndcY), cam)
    return r.ray.intersectPlane(plane, new THREE.Vector3())
  }
  const grab = new THREE.Vector3(0, 1, 0)

  it('slides on the ground plane in a normal view', () => {
    const cam = camera(12, 10, 12)
    const { plane, along } = slidePlane(cam, grab)
    expect(along).toBeNull()
    const d = slideDelta(hit(cam, plane, 0, 0), hit(cam, plane, 0.1, 0), along, cam)
    expect(d.y).toBe(0)
    expect(d.length()).toBeGreaterThan(0.1)
    expect(d.length()).toBeLessThan(5)
  })

  it('stays under control in a level front view', () => {
    const cam = camera(0, 1.2, 15)
    const { plane, along } = slidePlane(cam, grab)
    const d = slideDelta(hit(cam, plane, 0, 0), hit(cam, plane, 0.2, 0.5), along, cam)
    expect(d.z).toBeCloseTo(0, 6)
    expect(d.x).toBeGreaterThan(0)
    expect(d.x).toBeLessThan(5)
  })

  it('does not fling the part away when the cursor reaches the horizon', () => {
    const cam = camera(0, 6, 15)
    const { plane, along } = slidePlane(cam, grab)
    const from = hit(cam, plane, 0, 0)
    // just below the horizon: a hit thousands of units away
    const horizon = Math.tan(Math.atan2(5, 15)) / Math.tan(THREE.MathUtils.degToRad(30))
    const far = hit(cam, plane, 0, horizon - 0.01)
    expect(far).not.toBeNull()
    expect(slideDelta(from, far, along, cam)).toBeNull()
  })
})

describe('selecting a model', () => {
  function importedModel() {
    const group = new THREE.Group()
    for (let i = 0; i < 40; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: '#ff0000', emissive: '#002200', transparent: i === 0, opacity: i === 0 ? 0.5 : 1 })
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), mat)
      m.position.x = i * 0.25
      group.add(m)
    }
    const id = `model-${Math.random()}`
    storeImportedGeometry(id, group)
    S().insertObject({
      id, name: 'm', type: 'model', color: '#a8c8e8', material: 'standard', visible: true,
      position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, metadata: {},
    })
    return id
  }
  const look = (id) => objectManager.getMesh(id).children.map((c) =>
    [c.visible, c.material.color.getHexString(), c.material.emissive.getHexString(), c.material.opacity, c.material.transparent])

  it('only highlights: colours, transparency and visibility survive', () => {
    const id = importedModel()
    const before = look(id)
    S().selectObject(id)
    objectManager.setSelectionHighlights(id, null)
    objectManager.updateMesh(id, get(id))
    expect(objectManager.getMesh(id).visible).toBe(true)
    expect(look(id).map((l) => l[1])).toEqual(before.map((l) => l[1]))
    objectManager.setSelectionHighlights(null, null)
    expect(look(id)).toEqual(before)
  })

  it('outlines a many-part model with one box, not a blanket of lines', () => {
    const id = importedModel()
    objectManager.setSelectionHighlights(id, null)
    expect(objectManager.getMesh(id).userData._outlines).toHaveLength(1)
    objectManager.setSelectionHighlights(null, null)
  })

  it('still recolours on request, and going back restores its own colours', () => {
    const id = importedModel()
    S().updateObject(id, { color: '#00ff00' })
    expect(look(id)[1][1]).toBe('00ff00')
    S().updateObject(id, { color: '#a8c8e8' })
    expect(look(id)[1][1]).toBe('ff0000')
  })

  it('comes back as the same model after delete + undo', () => {
    const id = importedModel()
    const def = get(id)
    S().removeObject(id)
    S().setObjects([def])
    expect(objectManager.getMesh(id).children).toHaveLength(40)
  })

  it('a hidden part does not block picking the one behind it', () => {
    const front = add('box', { x: 0, y: 0, z: 4 }), back = add('box', { x: 0, y: 0, z: 0 })
    S().updateObject(front, { visible: false })
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 100)
    cam.position.set(0, 0, 12); cam.updateMatrixWorld(true)
    objectManager.scene.updateMatrixWorld(true)
    sceneManager.camera = cam
    const picked = sceneManager.pickObject({ clientX: 50, clientY: 50 }, { left: 0, top: 0, width: 100, height: 100 })
    expect(picked.userData.id).toBe(back)
  })
})
