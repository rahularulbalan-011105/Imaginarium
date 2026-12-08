import { describe, it, expect, beforeAll, vi } from 'vitest'
import * as THREE from 'three'

const meshes = {}
vi.mock('../../src/managers/ObjectManager.js', () => ({ objectManager: { getMesh: (id) => meshes[id] } }))

import { sliceByScreenPolyline } from '../../src/utils/sliceTool.js'
import { loadCSG } from '../../src/utils/csgLib.js'
import { measureSolid } from '../../src/utils/solidCheck.js'
import { samplePath, svgPath, bendTo, bendHandle, crossesItself } from '../../src/utils/slicePath.js'

const rect = { left: 0, top: 0, width: 800, height: 800 }
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000)
camera.position.set(6, 5, 12)
camera.lookAt(0, 0, 0)
camera.updateMatrixWorld(true)

const volumeOf = (json) => measureSolid(new THREE.BufferGeometryLoader().parse(json))

/** A line across the middle of the view, its one segment curved by `bend` px. */
const line = (bend) => {
  const a = { x: 100, y: 400 }, b = { x: 700, y: 400 }
  return [{ ...a, bend }, b]
}

beforeAll(async () => {
  await loadCSG()
  meshes.box = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3))
  meshes.cylinder = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 3, 32))
  meshes.sphere = new THREE.Mesh(new THREE.SphereGeometry(1.8, 32, 16))
})

describe('slice path', () => {
  it('keeps straight segments as they are', () => {
    expect(samplePath(line(undefined))).toEqual([{ x: 100, y: 400 }, { x: 700, y: 400 }])
    expect(svgPath(line(undefined))).toBe('M 100 400 L 700 400')
  })

  it('passes the curve through its handle', () => {
    const pts = line({ x: 0, y: -80 })
    const handle = bendHandle(pts[0], pts[1])
    expect(handle).toEqual({ x: 400, y: 320 })
    const near = Math.min(...samplePath(pts).map(p => Math.hypot(p.x - handle.x, p.y - handle.y)))
    expect(near).toBeLessThan(8)
    expect(svgPath(pts)).toContain('Q')
  })

  it('snaps a handle left near the line back to straight', () => {
    const [a, b] = line(undefined)
    expect(bendTo(a, b, { x: 401, y: 402 })).toBeUndefined()
    expect(bendTo(a, b, { x: 400, y: 300 })).toEqual({ x: 0, y: -100 })
  })

  it('detects a self-crossing line', () => {
    const p = (x, y) => ({ x, y })
    expect(crossesItself([p(0, 0), p(10, 10), p(10, 0), p(0, 10)])).toBe(true)
    expect(crossesItself([p(0, 0), p(10, 0), p(10, 10), p(0, 10)])).toBe(false)
  })
})

describe('curved slice', () => {
  const lines = {
    'arc up': line({ x: 0, y: -60 }),
    'arc down': line({ x: 30, y: 60 }),
    's-curve': [{ x: 100, y: 400, bend: { x: 0, y: -50 } }, { x: 400, y: 400, bend: { x: 0, y: 50 } }, { x: 700, y: 400 }],
  }

  for (const shape of ['box', 'cylinder', 'sphere']) {
    for (const [name, pts] of Object.entries(lines)) {
      it(`cuts a ${shape} with an ${name} into two solid pieces`, () => {
        const res = sliceByScreenPolyline(shape, samplePath(pts), camera, rect)
        expect(res?.pieceA && res?.pieceB).toBeTruthy()
        const a = volumeOf(res.pieceA.geometryJSON), b = volumeOf(res.pieceB.geometryJSON)
        expect(a.closed && b.closed).toBe(true)
        const whole = measureSolid(meshes[shape].geometry).volume
        expect(Math.abs(a.volume + b.volume - whole) / whole).toBeLessThan(0.01)
      })
    }
  }

  it('refuses a line that crosses itself', () => {
    const pts = [{ x: 100, y: 300 }, { x: 600, y: 500 }, { x: 600, y: 300 }, { x: 100, y: 500 }]
    expect(sliceByScreenPolyline('box', pts, camera, rect)).toEqual({ error: 'crosses' })
  })
})
