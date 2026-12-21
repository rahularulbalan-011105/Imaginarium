import { describe, it, expect } from 'vitest'
import { motorStutter, lagInput, controlDelayMs, faultText } from '../../src/combat/partFaults.js'

describe('parts fail gradually', () => {
  const cuts = (h) => { let n = 0; for (let t = 0; t < 7500; t += 10) if (motorStutter(h, t) < 1) n++; return n }

  it('a healthy or dead motor does not stutter; a worse one cuts out more', () => {
    expect(cuts(1)).toBe(0)
    expect(cuts(0)).toBe(0)
    expect(cuts(0.85)).toBeGreaterThan(0)
    expect(cuts(0.6)).toBeGreaterThan(cuts(0.85))
  })

  it('a damaged board answers late', () => {
    const r = {}, go = { fwd: 1, turn: 0 }
    expect(lagInput(r, go, 1000, 1)).toBe(go)
    const delay = controlDelayMs(0.85)
    expect(lagInput(r, go, 1000, 0.85).fwd).toBe(0)
    expect(lagInput(r, go, 1000 + delay, 0.85).fwd).toBe(1)
  })

  it('tells the player what is wrong', () => {
    expect(faultText({ units: 4, left: 1, right: 1 }, 1)).toBe('')
    expect(faultText({ units: 4, left: 0.6, right: 1 }, 0.85)).toBe('Controls lagging · Motor stuttering')
  })
})
