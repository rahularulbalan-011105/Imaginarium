import { describe, it, expect } from 'vitest'
import { foeFraming } from '../../src/managers/arena/ArenaCameraRig.js'

const body = (x, z) => ({ translation: () => ({ x, y: 0, z }) })
const P = { x: 0, y: 0, z: 0 }, mode = { fov: 62 }, cam = { aspect: 16 / 9 }

describe('chase camera keeps the opponent in view', () => {
  it('does not swing while the opponent is ahead, inside the frame', () => {
    const f = foeFraming(body(1, 10), P, 0, mode, cam)
    expect(f.swing).toBe(0)
  })
  it('swings more the further the opponent is out of the frame, never past 0.7', () => {
    const side = foeFraming(body(10, 0), P, 0, mode, cam).swing
    const behind = foeFraming(body(0, -10), P, 0, mode, cam).swing
    expect(side).toBeGreaterThan(0)
    expect(behind).toBeGreaterThan(side)
    expect(behind).toBeLessThanOrEqual(0.7)
  })
  it('leans toward a close opponent, lets a far one go', () => {
    expect(foeFraming(body(0, 8), P, 0, mode, cam).weight).toBe(1)
    expect(foeFraming(body(0, 45), P, 0, mode, cam).weight).toBe(0)
  })
  it('nothing to frame without an opponent or when touching', () => {
    expect(foeFraming(null, P, 0, mode, cam)).toBeNull()
    expect(foeFraming(body(0.2, 0.3), P, 0, mode, cam)).toBeNull()
  })
  it('pulls back a bounded amount', () => {
    expect(foeFraming(body(0, -60), P, 0, mode, cam).pullBack).toBeLessThanOrEqual(6)
  })
})

import * as THREE from 'three'
import { spatialPan } from '../../src/managers/arena/ArenaAudio.js'
describe('positioned combat sounds', () => {
  const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500)
  cam.position.set(0, 5, 20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert()
  it('a hit on the right of the view pans right, on the left pans left', () => {
    expect(spatialPan({ x: 8, y: 0, z: 0 }, cam).pan).toBeGreaterThan(0.1)
    expect(spatialPan({ x: -8, y: 0, z: 0 }, cam).pan).toBeLessThan(-0.1)
    expect(Math.abs(spatialPan({ x: 0, y: 0, z: 0 }, cam).pan)).toBeLessThan(0.05)
  })
  it('a far hit is quieter but never inaudible; panning stays within ±0.75', () => {
    const near = spatialPan({ x: 0, y: 0, z: 10 }, cam).gain, far = spatialPan({ x: 0, y: 0, z: -60 }, cam).gain
    expect(far).toBeLessThan(near)
    expect(far).toBeGreaterThanOrEqual(0.45)
    expect(Math.abs(spatialPan({ x: 500, y: 0, z: 0 }, cam).pan)).toBeLessThanOrEqual(0.75)
  })
})
