// The Vertical Spinner Bot's spinner, let into its nose, works in a real match (the battle server's own code).
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { Match } from '../../server/match.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'

const load = (n) => sanitizeRobotPayload(JSON.parse(readFileSync(resolve(__dirname, 'fixtures/battle-robots', `${n}.json`), 'utf8'))).robot

describe('Vertical Spinner Bot', () => {
  it('spins its disc into the other robot, and keeps both weapons', async () => {
    const m = new Match([{ id: 'a', robot: load('vertical-spinner') }, { id: 'b', robot: load('lifter') }], () => {}, { mode: 'KNOCKOUT_ONLY' })
    await m.build(); m.countdown(20)
    const a = m.robots.get('a'), b = m.robots.get('b')
    const slot = (id) => a.units.findIndex((u) => u.weaponId === id)
    const touched = new Set()
    let seq = 0
    const run = (ticks, fwd = 0) => {
      for (let i = 0; i < ticks; i++) {
        for (const id of ['a', 'b']) m.setInput(id, { fwd: id === 'a' ? fwd : 0, turn: 0, primary: false, secondary: false, recover: false, aim: null, seq: ++seq })
        m.step()
        for (const u of a.units) if (u.touching === 'b') touched.add(u.weaponId)
      }
    }
    run(5)      // the match has to be live before it takes an action
    m.action('a', { slot: slot('vertical-spinner'), action: 'spin', phase: 'press' })
    m.action('a', { slot: slot('hammer-saw'), action: 'disc', phase: 'press' })
    run(60)
    expect(a.units[slot('vertical-spinner')].channels.spin.speed).toBeGreaterThan(10)
    for (let k = 0; k < 4; k++) {
      const p = a.body.translation(), q = a.body.rotation(), n = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)), d = a.half.z + b.half.z + 3
      b.body.setTranslation({ x: p.x + n.x * d, y: b.body.translation().y, z: p.z + n.z * d }, true)
      b.units.forEach((u) => u.phys.snap())
      m.action('a', { slot: slot('hammer-saw'), action: 'disc', phase: 'press' }); run(45, 1)
      m.action('a', { slot: slot('hammer-saw'), action: 'disc', phase: 'release' }); run(30, -1)
    }
    expect(a.units.every((u) => !u.gone)).toBe(true)
    expect([...touched]).toContain('vertical-spinner')
  }, 30000)
})
