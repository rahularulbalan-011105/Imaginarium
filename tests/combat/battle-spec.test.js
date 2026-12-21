import { describe, it, expect } from 'vitest'
import { battleSpeed, motorSpeedOf, weightState } from '../../src/combat/battleSpec.js'

const bo = (motor) => ({ type: 'motor_bo', physics: { motor } })

describe('weight and motor speed', () => {
  it('every extra kg slows the robot, right up to the limit', () => {
    expect(battleSpeed(5)).toBeGreaterThan(battleSpeed(25))
    expect(battleSpeed(25)).toBeGreaterThan(battleSpeed(59))
  })
  it('the four motors run in order', () => {
    const v = ['micro', 'turbo', 'standard', 'hightorque'].map(m => battleSpeed(10, motorSpeedOf([bo(m)])))
    expect([...v].sort((a, b) => b - a)).toEqual(v)
  })
  it('warns near 60 kg and blocks above it', () => {
    expect([weightState(40), weightState(55), weightState(61)]).toEqual(['ok', 'near', 'over'])
  })
})
