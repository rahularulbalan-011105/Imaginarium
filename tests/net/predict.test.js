import { describe, it, expect } from 'vitest'
import { predict } from '../../src/net/predict.js'
const st = { maxSpeed: 12, turnRate: 4 }
const s = (o = {}) => ({ x: 0, z: 0, q: [0, 0, 0, 1], vx: 0, vz: 0, seq: 5, tipped: false, ...o })
const keys = (fwd, n = 6, from = 6, at = 1000, turn = 0) => Array.from({ length: n }, (_, i) => ({ seq: from + i, at: at + i * 33, fwd, turn }))
describe('drawing your own robot ahead of the server', () => {
  it('moves with keys the server has not answered yet', () => {
    const p = predict(s(), keys(1), 1200, st)
    expect(p.z).toBeGreaterThan(1); expect(p.z).toBeLessThan(3)
  })
  it('agrees with the server once everything is answered', () => { expect(predict(s({ seq: 99, x: 4 }), keys(1), 1200, st)).toMatchObject({ x: 4, z: 0 }) })
  it('never guesses on its back, or close to the other robot', () => {
    expect(predict(s({ tipped: true }), keys(1), 1200, st).z).toBe(0)
    expect(predict(s({ q: [0, 0, 1, 0] }), keys(1), 1200, st).z).toBe(0)
    expect(predict(s(), keys(1), 1200, st, 0.5).z).toBe(0)
  })
  it('does not push on into a wall', () => {
    const held = [...keys(1, 8, 1, 700), ...keys(1, 4, 9, 1000)]
    expect(predict(s({ seq: 8, vz: 0 }), held, 1130, st).z).toBe(0)
    expect(predict(s({ seq: 8, vz: 11 }), held, 1130, st).z).toBeGreaterThan(0.5)
  })
  it('turns the way the keys say, and is bounded', () => {
    expect(predict(s(), keys(0, 6, 6, 1000, 1), 1200, st).yaw).toBeLessThan(-0.3)
    expect(Math.abs(predict(s(), keys(1, 1), 90000, st).z)).toBeLessThan(8)
  })
})
