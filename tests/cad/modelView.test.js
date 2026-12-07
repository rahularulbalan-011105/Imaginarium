// Imported models stay wholly visible: above the grid, complete, and clear of
// the properties card.
import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import { fitIntoRect, screenRect } from '../../src/managers/viewFit.js'
import { importPose, modelBox } from '../../src/managers/importPose.js'
import { flattenToGeometry } from '../../src/utils/modelLoader.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'

const W = 1000, H = 800
const FREE = { left: 24, top: 132, right: 700, bottom: 752 }   // card on the right

function view() {
  const camera = new THREE.PerspectiveCamera(60, W / H, 0.1, 10000)
  camera.position.set(12, 10, 12)
  const target = new THREE.Vector3()
  camera.lookAt(target)
  camera.updateMatrixWorld(true)
  return { camera, target }
}
const boxAt = (x, y, z, size) => new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(x, y, z), new THREE.Vector3(size, size, size))
const inside = (r) => r.left >= FREE.left - 1 && r.right <= FREE.right + 1 && r.top >= FREE.top - 1 && r.bottom <= FREE.bottom + 1

describe('keeping a model in view', () => {
  for (const [name, box] of [
    ['under the card', boxAt(8, 1, -6, 3)],
    ['too big for the view', boxAt(0, 20, 0, 40)],
    ['off screen', boxAt(60, 1, 0, 4)],
    ['behind the camera', boxAt(30, 20, 30, 4)],
  ]) {
    it(`brings a model that is ${name} into the clear area`, () => {
      const { camera, target } = view()
      const dir = camera.getWorldDirection(new THREE.Vector3())
      expect(fitIntoRect(camera, target, box, FREE, W, H)).toBe(true)
      camera.lookAt(target); camera.updateMatrixWorld(true)
      expect(inside(screenRect(camera, box, W, H))).toBe(true)
      expect(camera.getWorldDirection(new THREE.Vector3()).dot(dir)).toBeCloseTo(1, 6)   // same viewing angle
    })
  }

  it('leaves the camera alone when the model is already clear', () => {
    const { camera, target } = view()
    const before = camera.position.clone()
    expect(fitIntoRect(camera, target, boxAt(0, 0, 0, 3), FREE, W, H)).toBe(false)
    expect(camera.position.equals(before)).toBe(true)
  })
})

describe('placing an imported model', () => {
  beforeEach(() => useSceneStore.getState().clearScene())
  const model = () => new THREE.BoxGeometry(10, 8, 6)   // centred on its origin, like imports

  it('rests on the grid where it was dropped', () => {
    const p = importPose(model(), { x: 3, z: -2 })
    expect(p).toEqual({ x: 3, y: 4, z: -2 })
    expect(modelBox(model()).min.y + p.y).toBeCloseTo(0, 6)
  })

  it('keeps every piece when saving a model with mixed geometry', () => {
    const group = new THREE.Group()
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)))
    const loose = new THREE.BoxGeometry(1, 1, 1).toNonIndexed()
    loose.translate(5, 0, 0)
    group.add(new THREE.Mesh(loose))
    const flat = flattenToGeometry(group)
    flat.computeBoundingBox()
    expect(flat.boundingBox.max.x).toBeCloseTo(5.5, 5)
  })
})
