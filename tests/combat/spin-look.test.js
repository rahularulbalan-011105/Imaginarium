import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { seenStep, drawnAngle, blurAmount } from '../../src/combat/spinLook.js'
import { makeSpinBlur, sweepProfile } from '../../src/managers/arena/SpinBlur.js'
import { CONTACT_WEAPONS } from '../../src/combat/contactWeapons.js'

const TURN = Math.PI * 2
const mod = (a, n) => ((a % n) + n) % n
// Every pattern the eye can follow on each blade, measured from the supplied models.
const PATTERNS = {
  'vertical-spinner': [3, 5], 'horizontal-bar-spinner': [2], 'horizontal-disc-spinner': [2, 6],
  'drum-spinner': [6], eggbeater: [2, 8], 'hammer-saw': [4],
}
const spinners = Object.entries(CONTACT_WEAPONS).flatMap(([id, d]) => d.groups.filter(g => d.channels[g.channel].type === 'spin').map(g => [id, g, d.channels[g.channel].max]))

describe('a fast blade is seen to turn, not to flick from side to side', () => {
  for (const [id, g, max] of spinners) {
    it(`${id} reads as going forward at any frame rate`, () => {
      expect(g.fold).toBeGreaterThan(0)
      for (const n of PATTERNS[id]) for (const fps of [20, 24, 30, 45, 60, 120, 144]) {
        const P = TURN / n, s = mod(seenStep(max / fps, g.fold), P)
        expect(s).toBeGreaterThan(0)
        expect(s).toBeLessThan(P * 0.4)
      }
    })
  }
  it('is the simulated angle again once it is slow, and rests where the solid bar is', () => {
    const P = Math.PI
    let angle = 0, drawn = 0, speed = 30
    for (let i = 0; i < 400; i++) {
      speed = Math.max(0, speed - 0.2); angle = (angle + speed / 24) % TURN
      drawn = drawnAngle(drawn, angle, speed / 24, 2)
      if (speed < 8) expect(Math.min(mod(drawn - angle, P), P - mod(drawn - angle, P))).toBeLessThan(0.01)
    }
    const rest = drawn
    for (let i = 0; i < 20; i++) drawn = drawnAngle(drawn, angle, 0, 2)
    expect(drawn).toBe(rest)
  })
  it('blurs only when fast', () => { expect(blurAmount(0)).toBe(0); expect(blurAmount(0.15)).toBe(0); expect(blurAmount(1)).toBe(1) })
})

describe('the blur itself', () => {
  const mat = new THREE.MeshStandardMaterial()
  it('a bar is dense at the hub and thin at the tips; it stays inside the bar', () => {
    const bar = new THREE.BoxGeometry(2, 1, 16).translate(3, 1, 0), rings = sweepProfile(bar, 'y', [3, 1, 0])
    expect(rings[0].cover).toBeGreaterThan(0.9)
    expect(rings.at(-1).cover).toBeLessThan(0.3)
    const mesh = new THREE.Mesh(bar, mat), blur = makeSpinBlur(mesh, 'y', [3, 1, 0])
    const box = new THREE.Box3().setFromObject(mesh.children[0])
    expect(box.getCenter(new THREE.Vector3()).distanceTo(new THREE.Vector3(3, 1, 0))).toBeLessThan(0.05)
    expect(box.max.y).toBeLessThan(1.5); expect(box.max.x - 3).toBeGreaterThan(7)
    blur.dispose(); expect(mesh.children).toHaveLength(0)
  })
  it('a round disc needs none', () => {
    expect(makeSpinBlur(new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 0.6, 64), mat), 'y', [0, 0, 0])).toBeNull()
  })
})
