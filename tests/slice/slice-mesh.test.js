import { describe, it, expect, beforeAll, vi } from 'vitest'
import * as THREE from 'three'

const meshes = {}
vi.mock('../../src/managers/ObjectManager.js', () => ({ objectManager: { getMesh: (id) => meshes[id] } }))

import { sliceByScreenPolyline } from '../../src/utils/sliceTool.js'
import { runBoolean } from '../../src/utils/csg.js'
import { loadCSG } from '../../src/utils/csgLib.js'
import { cutHoles } from '../../src/utils/holeCut.js'
import { watertightOf, repairResult } from '../../src/utils/sealSeams.js'
import { measureSolid } from '../../src/utils/solidCheck.js'

const rect = { left: 0, top: 0, width: 800, height: 800 }
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000)
camera.position.set(60, 70, 90)
camera.lookAt(0, 0, 0)
camera.updateMatrixWorld(true)

const parse = (r) => new THREE.BufferGeometryLoader().parse(r.geometryJSON)
const plate = () => new THREE.Mesh(new THREE.BoxGeometry(20, 4, 90))
const drill = () => new THREE.CylinderGeometry(7, 7, 10, 48).toNonIndexed()

// Closed (every edge shared by two faces), with every face pointing outward.
function expectCleanSolid(g) {
  expect(watertightOf(g)).toEqual({ watertight: true, boundaryEdges: 0 })
  const p = g.attributes.position, n = g.attributes.normal, index = g.index
  const at = (i) => (index ? index.getX(i) : i)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), m = new THREE.Vector3()
  for (let i = 0; i < (index ? index.count : p.count); i += 3) {
    a.fromBufferAttribute(p, at(i)); b.fromBufferAttribute(p, at(i + 1)).sub(a); c.fromBufferAttribute(p, at(i + 2)).sub(a)
    b.cross(c); m.fromBufferAttribute(n, at(i))
    expect(b.dot(m) / b.length()).toBeGreaterThan(-1e-3)   // not folded back
  }
}

beforeAll(async () => {
  await loadCSG()
  meshes.box = plate()
  meshes.holed = new THREE.Mesh(cutHoles(plate(), [drill()]).geometry)
  meshes.drill = new THREE.Mesh(drill())
})

describe('slice mesh quality', () => {
  for (const id of ['box', 'holed']) {
    for (const y of [340, 400, 430]) {
      it(`cuts the ${id} plate at ${y}px into two watertight pieces`, () => {
        const res = sliceByScreenPolyline(id, [{ x: 50, y }, { x: 750, y: y + 40 }], camera, rect)
        const a = parse(res.pieceA), b = parse(res.pieceB)
        expectCleanSolid(a)
        expectCleanSolid(b)
        const whole = measureSolid(meshes[id].geometry).volume
        expect(Math.abs(measureSolid(a).volume + measureSolid(b).volume - whole) / whole).toBeLessThan(0.001)
      })
    }
  }

  it('cuts one shape out of another with no open seams', () => {
    expectCleanSolid(parse(runBoolean('box', 'drill', 'subtract')))
  })

  it('does not patch the openings of a model that was never closed', () => {
    const open = new THREE.BoxGeometry(2, 2, 2).toNonIndexed()
    open.setDrawRange(0, Infinity)
    const missingFace = new THREE.BufferGeometry()
    for (const name of ['position', 'normal']) {
      missingFace.setAttribute(name, new THREE.BufferAttribute(open.attributes[name].array.slice(18), 3))
    }
    expect(watertightOf(repairResult(missingFace, false)).watertight).toBe(false)
  })
})
