import { describe, it, expect } from 'vitest'
import { headingOfParts } from '../../src/combat/robotFront.js'

// A friend's robot in the room exists only as the payload they sent. Its heading
// must come from that payload, or it is drawn turned the wrong way.
const part = (id, type, yaw = 0, extra = {}) => ({ id, type, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: yaw, z: 0 }, scale: { x: 1, y: 1, z: 1 }, ...extra })
const near = (a, b) => expect(Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))).toBeLessThan(1e-6)

describe('headingOfParts: which way a sent robot faces', () => {
  it('uses the front the sender set, turned with the root part', () => {
    near(headingOfParts({ rootId: 'r', parts: [part('r', 'box', 0, { front: '+z' })] }).yaw, 0)
    near(headingOfParts({ rootId: 'r', parts: [part('r', 'box', 0, { front: '+x' })] }).yaw, Math.PI / 2)
    near(headingOfParts({ rootId: 'r', parts: [part('r', 'box', Math.PI / 2, { front: '+z' })] }).yaw, Math.PI / 2)
    near(headingOfParts({ rootId: 'r', parts: [part('r', 'box', Math.PI / 2, { front: '-x' })] }).yaw, 0)
  })

  it('works the front out from the weapons when an older tab sent none', () => {
    // The autocannon's barrel is its own +X: mounted unturned it points the robot's +X.
    const h = headingOfParts({ rootId: 'r', parts: [part('r', 'box'), part('w', 'weapon_autocannon')] })
    expect(h.front).toBe('+x')
    near(h.yaw, Math.PI / 2)
  })

  it('falls back to +Z with no front and no weapon', () => {
    const h = headingOfParts({ rootId: 'r', parts: [part('r', 'box')] })
    expect(h.front).toBe('+z')
    near(h.yaw, 0)
  })

  it('never fails on an empty robot', () => {
    expect(headingOfParts({ rootId: 'x', parts: [] })).toBeNull()
  })
})
