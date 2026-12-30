// A spinning weapon online is drawn from the server's word (ContactWeaponManager), on each screen.
import { describe, it, expect, afterEach } from 'vitest'
import { contactWeapons } from '../../src/managers/ContactWeaponManager.js'
import { WeaponUnit } from '../../src/combat/weaponUnit.js'

const rig = () => { const unit = new WeaponUnit('drum-spinner'); return { slot: 0, unit, weaponId: 'drum-spinner', channels: unit.channels, restore() {} } }
afterEach(() => contactWeapons.clear())
const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

describe('drawing a blade online', () => {
  it('two screens that started apart, at different frame rates, end up showing the same blade', () => {
    const a = rig().channels.spin, b = rig().channels.spin; b.angle = 2.5
    const at = (t) => 1 + 20 * t                       // the server's blade
    for (let i = 1; i <= 120; i++) contactWeapons.drawSpin(a, 20, 1 / 60, at(i / 60))
    for (let i = 1; i <= 60; i++) contactWeapons.drawSpin(b, 20, 1 / 30, at(i / 30))
    expect(apart(a.angle, at(2))).toBeLessThan(0.02); expect(apart(b.angle, a.angle)).toBeLessThan(0.02)
  })
  it('never turns a blade that is standing still', () => {
    const a = rig().channels.spin; a.angle = 1
    contactWeapons.drawSpin(a, 0, 1 / 60, 3); expect(a.angle).toBeCloseTo(1); expect(a.speed).toBe(0)
  })
  it('stops every blade on both robots when the fight is cut off, and runs them down after a normal ending', () => {
    const [x, y] = [rig(), rig()]; contactWeapons._rigs.set('me', [x]); contactWeapons._rigs.set('friend', [y])
    for (const r of [x, y]) r.channels.spin.speed = r.channels.spin.c.max
    contactWeapons.coast(0.75); for (const r of [x, y]) expect(r.channels.spin.speed / r.channels.spin.c.max).toBeCloseTo(0.5)
    contactWeapons.coast(0.76); for (const r of [x, y]) expect(r.channels.spin.speed).toBeCloseTo(0)
    for (const r of [x, y]) r.channels.spin.speed = 10
    contactWeapons.haltAll(); for (const r of [x, y]) expect(r.channels.spin.speed).toBe(0)
  })
})
