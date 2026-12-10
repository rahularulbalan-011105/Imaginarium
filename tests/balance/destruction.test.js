import { describe, it, expect } from 'vitest'
import { play, robot } from './harness.js'
import { BALANCE, balanceHit, weaponStage, weaponEffect } from '../../src/combat/battleBalance.js'
import { ramDamage } from '../../src/combat/robotDynamics.js'
import { EVENT } from '../../src/net/protocol.js'

describe('battle balance', () => {
  it('one place sets how hard everything hits, and no hit is enormous', () => {
    const big = balanceHit('hammer', { armor: 500, core: 500 })
    expect(big.armor + big.core).toBeCloseTo(BALANCE.maxPerHit, 5)
    expect(balanceHit('drum-spinner', { armor: 10, core: 0 }).armor).toBeCloseTo(10 * BALANCE.damage * BALANCE.weapon['drum-spinner'], 5)
    expect(ramDamage(40, 20, 20)).toBeLessThanOrEqual(BALANCE.maxPerHit)
    expect(BALANCE.matchSeconds).toBe(180)
  })
  it('a worn weapon hits softer, and a broken one not at all', () => {
    expect(weaponStage(1).name).toBe('Ready')
    expect(weaponStage(0.6).name).toBe('Damaged')
    expect(weaponStage(0.1).name).toBe('Critical')
    expect(weaponEffect(0.6)).toBeLessThan(1)
    expect(weaponEffect(0)).toBe(0)
    expect(balanceHit('hammer', { armor: 10, core: 0 }, 0).armor).toBe(0)
  })
})

describe('online destruction, as both players see it', () => {
  it('every hit reaches the players as a damage event, with the part it hit', async () => {
    const r = await play(robot({ name: 'A', weapon: 'vertical-spinner', plates: 2 }), robot({ name: 'B', weapon: 'hammer', plates: 2 }), { mode: 'KNOCKOUT_ONLY', maxSeconds: 25 })
    const dmg = r.events.filter(e => e.kind === EVENT.damage)
    expect(dmg.length).toBeGreaterThan(3)
    // The damage type rides in its own field; it must never replace the event's kind.
    expect(r.events.some(e => e.kind === 'collision')).toBe(false)
    expect(dmg.some(e => e.part)).toBe(true)
  }, 120000)

  it('weapons wear out as they fight, and the snapshot says how much', async () => {
    const r = await play(robot({ name: 'A', weapon: 'drum-spinner', plates: 2 }), robot({ name: 'B', weapon: 'hammer', plates: 2 }), { mode: 'KNOCKOUT_ONLY', maxSeconds: 60 })
    const m = r.m
    const health = [...m.robots.values()].map(rb => m.weaponHealth(rb, rb.units[0]))
    expect(Math.min(...health)).toBeLessThan(1)
    const hurt = [...m.robots.values()].some(rb => rb.parts.parts.some(p => rb.parts.integrity(p.id) < 0.995))
    expect(hurt).toBe(true)
    // …and the snapshot both players get carries it (also what a reconnect restores).
    const snap = r.snapshots.at(-1)
    expect(snap.robots.some(rb => rb.ph && Object.keys(rb.ph).length)).toBe(true)
    expect(snap.robots.every(rb => rb.w.every(w => typeof w.h === 'number'))).toBe(true)
  }, 180000)

  it('a disabled weapon cannot be used', async () => {
    const r = await play(robot({ name: 'A', weapon: 'hammer' }), robot({ name: 'B' }), { mode: 'KNOCKOUT_ONLY', maxSeconds: 2 })
    const m = r.m, A = m.robots.get('A'), u = A.units[0]
    m.phase = 'active'
    for (const id of new Set(Object.values(u.partIds))) A.parts.wear(id, 1e6)
    expect(m.weaponHealth(A, u)).toBe(0)
    expect(m.power(A, u)).toBe(0)
  }, 60000)
})
