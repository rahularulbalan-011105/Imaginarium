import { describe, it, expect } from 'vitest'
import { roleOf, criticalOf, criticalStateOf, driveStateOf, toughnessOf, shieldOf } from '../../src/combat/partRules.js'

const part = (o, side = 0, wrecked = false) => ({
  role: roleOf(o), critical: criticalOf(o), tyre: o.type === 'wheel', side, wrecked, state: 0, damage: 0, cap: 100,
})

describe('every electronic part is a weak point', () => {
  const electronics = ['arduino', 'l298n', 'ultrasonic', 'oled', 'pir_sensor', 'uln2003', 'battery_9v']
  it('shields nothing and breaks sooner than a block', () => {
    for (const type of electronics) {
      const o = { type }
      expect(roleOf(o), type).toBe('electronics')
      expect(shieldOf(part(o)).mul).toBe(1)
      expect(toughnessOf(o, roleOf(o))).toBeGreaterThan(toughnessOf({ type: 'box' }, 'armor'))
    }
  })
  it('motors are weak too; blocks and casters are not electronics', () => {
    expect(toughnessOf({ type: 'motor_bo' }, 'drive')).toBeGreaterThan(1)
    expect(roleOf({ type: 'motor_enc' })).toBe('drive')
    expect(roleOf({ type: 'box' })).toBe('armor')
    expect(roleOf({ type: 'caster' })).toBe('part')
  })
})

describe('what losing a part does', () => {
  const rig = (gone = []) => [
    ['motorL', 'motor_bo', 1], ['wheelL', 'wheel', 1], ['motorR', 'motor_bo', -1], ['wheelR', 'wheel', -1],
    ['board', 'arduino', 0], ['driver', 'l298n', 0], ['cell', 'battery_9v', 0],
  ].map(([name, type, side]) => part({ type }, side, gone.includes(name)))

  it('the board or the battery alone ends it', () => {
    expect(criticalStateOf(rig(['board'])).lostController).toBe(true)
    expect(criticalStateOf(rig(['cell'])).lostPower).toBe(true)
  })
  it('one wheel or motor gone: still in, but that side is dead', () => {
    for (const lost of ['wheelL', 'motorL']) {
      const d = driveStateOf(rig([lost]))
      expect(d.left).toBe(0)
      expect(d.right).toBe(1)
      expect(criticalStateOf(rig([lost])).lostDrive).toBe(false)
    }
  })
  it('both sides gone, or no driver: it cannot move', () => {
    expect(criticalStateOf(rig(['wheelL', 'wheelR'])).lostDrive).toBe(true)
    expect(criticalStateOf(rig(['motorL', 'wheelR'])).lostDrive).toBe(true)
    expect(criticalStateOf(rig(['driver'])).lostDrive).toBe(true)
  })
})
