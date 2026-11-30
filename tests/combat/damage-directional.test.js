import { describe, it, expect, beforeEach } from 'vitest'
import { damageManager } from '../../src/combat/DamageManager.js'

// A fresh actor shaped like the real one (stores/combatStore.makeActor).
const actor = (over = {}) => ({
  id: 'r1', name: 'R', team: 0,
  armor: 100, armorMax: 100, core: 200, coreMax: 200,
  heat: 0, heatMax: 100, stability: 0, stabilityMax: 100,
  state: 'active', effects: [], ...over,
})

function wire(a, resolveDefense = null) {
  damageManager.reset()
  damageManager.configure({ getActor: () => a, onApplied: null, resolveDefense })
  return a
}

const SHOT = { targetId: 'r1', sourceId: 'r2', damageType: 'armor', amounts: { armor: 20, core: 10 }, hitDir: { x: 0, y: 0, z: -1 } }

describe('directional armour is additive — an unplated robot is unchanged', () => {
  beforeEach(() => damageManager.reset())

  // The whole point of the design: bolting on NO armour must leave combat
  // exactly as it was. If this drifts, every existing robot silently re-balances.
  it('with no defence resolver at all, damage is applied as before', () => {
    const a = wire(actor())
    const r = damageManager.apply(SHOT)
    expect(r.applied).toBe(true)
    expect(a.armor).toBe(80)        // 100 - 20
    expect(a.core).toBe(190)        // 200 - 10, no overflow
    expect(r.side).toBe(null)
    expect(r.resist).toBe(1)
    expect(r.deflected).toBe(false)
  })

  it('a bare robot (resolver present, resist 1) takes identical damage', () => {
    const a = wire(actor(), () => ({ side: 'front', resist: 1 }))
    damageManager.apply(SHOT)
    expect(a.armor).toBe(80)
    expect(a.core).toBe(190)
  })

  it('a resolver that declines (null) also leaves damage untouched', () => {
    const a = wire(actor(), () => null)
    damageManager.apply(SHOT)
    expect(a.armor).toBe(80)
    expect(a.core).toBe(190)
  })

  it('an event with no direction never consults the resolver', () => {
    let called = 0
    const a = wire(actor(), () => { called++; return { side: 'front', resist: 0.1 } })
    damageManager.apply({ ...SHOT, hitDir: undefined, hitPoint: undefined })
    expect(called).toBe(0)
    expect(a.armor).toBe(80)
  })
})

describe('plating reduces what gets through', () => {
  beforeEach(() => damageManager.reset())

  it('steel-grade protection roughly halves a hit', () => {
    const a = wire(actor(), () => ({ side: 'front', resist: 0.55 }))
    const r = damageManager.apply(SHOT)
    expect(a.armor).toBe(89)        // 100 - round(20 * 0.55) = 100 - 11
    expect(a.core).toBe(194)        // 200 - round(10 * 0.55) = 200 - 6
    expect(r.side).toBe('front')
    expect(r.deflected).toBe(true)
  })

  it('a bare flank takes full damage while the plated nose does not', () => {
    const sides = { front: 0.55, rear: 1 }
    const a = wire(actor(), (evt) => ({ side: evt._side, resist: sides[evt._side] }))
    damageManager.apply({ ...SHOT, _side: 'front' })
    const afterFront = 100 - a.armor
    a.armor = 100
    damageManager.apply({ ...SHOT, _side: 'rear' })
    const afterRear = 100 - a.armor
    expect(afterRear).toBeGreaterThan(afterFront)
  })

  // Armour stops damage; it does not stop you being shoved or cooked.
  it('does not blunt stability or heat', () => {
    const a = wire(actor(), () => ({ side: 'front', resist: 0.2 }))
    damageManager.apply({ ...SHOT, amounts: { armor: 10, stability: 30, heat: 25 } })
    expect(a.stability).toBe(30)
    expect(a.heat).toBe(25)
  })

  it('still spills into the core once the armour layer is gone', () => {
    const a = wire(actor({ armor: 5 }), () => ({ side: 'front', resist: 0.5 }))
    damageManager.apply({ ...SHOT, amounts: { armor: 40 } })
    expect(a.armor).toBe(0)
    expect(a.core).toBe(185)        // round(40*0.5)=20 → 5 absorbed, 15 overflow
  })

  it('crit on an exposed core still applies, on top of the reduction', () => {
    const plain = wire(actor({ armor: 0 }), () => ({ side: 'front', resist: 0.5 }))
    damageManager.apply({ ...SHOT, amounts: { core: 20 } })
    const noCrit = 200 - plain.core

    const crit = wire(actor({ armor: 0 }), () => ({ side: 'front', resist: 0.5 }))
    damageManager.apply({ ...SHOT, amounts: { core: 20 }, crit: true, critMul: 1.5 })
    expect(200 - crit.core).toBeGreaterThan(noCrit)
  })

  it('cannot be used to heal: a silly resist never adds HP', () => {
    const a = wire(actor(), () => ({ side: 'front', resist: -5 }))
    damageManager.apply(SHOT)
    expect(a.armor).toBeLessThanOrEqual(100)
    expect(a.core).toBeLessThanOrEqual(200)
  })
})
