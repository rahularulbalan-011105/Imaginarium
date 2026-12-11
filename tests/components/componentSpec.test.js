// Motor choice: the MOTORS table, its effect on speed / torque / mass / power, and the joint-load summary.
import { describe, it, expect } from 'vitest'
import { WEIGHT_OPTIONS, weightOptionOf, physicsPatch } from '../../src/utils/componentSpec.js'
import { MOTORS, MOTOR_IDS, motorOf, motorMassDelta, motorHostOf, isMotorPart, motorPowerMul } from '../../src/utils/motors.js'
import { sideSpeedScale, driveRating } from '../../src/utils/gearMotor.js'
import { jointSummary } from '../../src/utils/jointLoad.js'
import { effectiveMass } from '../../src/managers/physics/MassCalculator.js'
import { computePowerDraw } from '../../src/robot/PowerSystem.js'

const noLoad = () => 0
const mk = (type, motor, extra = {}) => ({ id: type + (motor ?? ''), type, physics: motor ? { motor } : undefined, position: { x: 0, y: 0, z: 0 }, ...extra })

describe('MOTORS table', () => {
  it('has the four motors, Standard is the neutral reference', () => {
    expect(MOTOR_IDS).toEqual(['micro', 'standard', 'hightorque', 'turbo'])
    expect(MOTORS.standard).toMatchObject({ speed: 1, torque: 1, power: 1 })
  })
  it('trades speed for torque: fast = weak, strong = slow, heavy and thirsty', () => {
    expect(MOTORS.micro.speed).toBeGreaterThan(MOTORS.turbo.speed)
    expect(MOTORS.turbo.speed).toBeGreaterThan(MOTORS.standard.speed)
    expect(MOTORS.standard.speed).toBeGreaterThan(MOTORS.hightorque.speed)
    expect(MOTORS.hightorque.torque).toBeGreaterThan(MOTORS.turbo.torque)
    expect(MOTORS.turbo.torque).toBeGreaterThan(MOTORS.standard.torque)
    expect(MOTORS.standard.torque).toBeGreaterThan(MOTORS.micro.torque)
    expect(MOTORS.micro.weightKg).toBeLessThan(MOTORS.standard.weightKg)
    expect(MOTORS.hightorque.weightKg).toBeGreaterThan(MOTORS.standard.weightKg)
    expect(MOTORS.hightorque.power).toBeGreaterThan(MOTORS.micro.power)
  })
  it('an unset motor is Standard; only motor parts move; a wheel uses its host motor', () => {
    expect(motorOf({ type: 'servo' }).id).toBe('standard')
    expect(isMotorPart({ type: 'box' })).toBe(false)
    const m = { id: 'm', type: 'motor_bo' }, w = { id: 'w', type: 'wheel' }, body = { id: 'b', type: 'box' }
    expect(motorHostOf(w, [m, w, body], { w: 'm' })).toBe(m)
    expect(motorHostOf(w, [m, w, body], {})).toBeNull()
    expect(motorHostOf(body, [m, w, body], {})).toBeNull()
  })
})

describe('part weight', () => {
  it('writes real mass, keeps other physics, drops the retired speedLevel', () => {
    const o = { id: 'a', type: 'box', physics: { material: 'metal', speedLevel: 15 } }
    const p = { ...o, ...physicsPatch(o, { weightKg: 1.5 }) }
    expect(effectiveMass(p)).toBe(1.5)
    expect(p.physics.material).toBe('metal')
    expect('speedLevel' in p.physics).toBe(false)
    expect(weightOptionOf(p).id).toBe('heavy')
    expect(WEIGHT_OPTIONS.map((w) => w.kg)).toEqual([0.5, 1.0, 1.5, 2.0])
  })
})

describe('motor → simulation numbers', () => {
  it('Standard changes nothing; others scale the component\'s own rating', () => {
    const base = driveRating({ type: 'motor_bo', gearRatio: 48 })
    expect(driveRating({ type: 'motor_bo', gearRatio: 48, physics: { motor: 'standard' } })).toEqual(base)
    const ht = driveRating({ type: 'motor_bo', gearRatio: 48, physics: { motor: 'hightorque' } })
    expect(ht.rpm).toBeCloseTo(base.rpm * MOTORS.hightorque.speed)
    expect(ht.stallNm).toBeCloseTo(base.stallNm * MOTORS.hightorque.torque)
  })
  it('drive side speed follows the chosen motor, and a weak motor under load is slower than a strong one', () => {
    const byId = (motor) => new Map([['a', mk('motor_dc', motor, { id: 'a' })]])
    expect(sideSpeedScale(['a'], byId(), noLoad).scale).toBe(1)
    expect(sideSpeedScale(['a'], byId('micro'), noLoad).scale).toBeCloseTo(MOTORS.micro.speed)
    expect(sideSpeedScale(['a'], byId('hightorque'), noLoad).scale).toBeCloseTo(MOTORS.hightorque.speed)
    const heavy = () => driveRating({ type: 'motor_dc' }).stallNm * 0.6     // 60 % of a Standard's stall torque
    const micro = sideSpeedScale(['a'], byId('micro'), heavy), ht = sideSpeedScale(['a'], byId('hightorque'), heavy)
    expect(micro.scale).toBe(0)                  // micro cannot turn this load…
    expect(ht.scale).toBeGreaterThan(0.2)        // …high-torque can, slowly
  })
  it('motor weight adds to the part (relative to the Standard built into it)', () => {
    const base = effectiveMass({ id: 's', type: 'servo' })
    expect(effectiveMass({ id: 's', type: 'servo', physics: { motor: 'standard' } })).toBe(base)
    expect(effectiveMass({ id: 's', type: 'servo', physics: { motor: 'hightorque' } })).toBeCloseTo(base + motorMassDelta({ type: 'servo', physics: { motor: 'hightorque' } }))
    expect(effectiveMass({ id: 's', type: 'servo', physics: { motor: 'hightorque' } })).toBeGreaterThan(base)
    expect(effectiveMass({ id: 'b', type: 'box', physics: { motor: 'hightorque' } })).toBe(effectiveMass({ id: 'b', type: 'box' }))   // non-motor parts ignore it
  })
  it('a stronger motor draws more current in the power estimate', () => {
    const bp = { actuators: [{ type: 'servo', componentId: 's' }] }
    const draw = (motor) => computePowerDraw(bp, new Map([['s', mk('servo', motor, { id: 's' })]]))
    expect(draw('hightorque')).toBeGreaterThan(draw('standard'))
    expect(draw('micro')).toBeLessThan(draw('standard'))
    expect(motorPowerMul({ type: 'servo', physics: { motor: 'micro' } })).toBe(MOTORS.micro.power)
  })
})

describe('jointSummary (load vs torque)', () => {
  const body = { id: 'body', type: 'box', position: { x: 0, y: 0, z: 0 }, physics: { mass: 0.1 } }
  const leg = { id: 'leg', type: 'box', position: { x: 0, y: -8, z: 0 }, physics: { mass: 0.1 } }
  const ctxFor = (servo) => ({
    objects: [body, servo, leg], memberIds: ['body', servo.id, 'leg'], attachments: { leg: servo.id },
    bonds: [{ parentId: 'body', childId: servo.id }], massOf: effectiveMass, gravity: 9.81,
  })
  it('load = part + what it carries + its share of the body, and weak when torque < load', () => {
    const servo = mk('servo', 'micro', { id: 'srv' })
    const s = jointSummary(servo, ctxFor(servo))
    expect(s.weak).toBe(true)
    expect(s.loadKg).toBeGreaterThan(effectiveMass(servo) + 0.1)         // includes the leg and the body share
    expect(s.unit).toBe('°/S')
    const strong = jointSummary({ ...servo, physics: { motor: 'hightorque' } }, ctxFor({ ...servo, physics: { motor: 'hightorque' } }))
    expect(strong.torqueNm).toBeGreaterThan(s.torqueNm)
    expect(strong.weak).toBe(false)
  })
  it('heavier body → the same motor goes weak / slow; a stronger motor copes', () => {
    const servo = mk('servo', 'standard', { id: 'srv' })
    const heavy = { ...ctxFor(servo), objects: [{ ...body, physics: { mass: 0.25 } }, servo, leg] }
    const weak = jointSummary(servo, heavy)
    expect(weak.weak).toBe(true)
    const okSummary = jointSummary(servo, ctxFor(servo))
    expect(weak.speed).toBeLessThan(okSummary.speed)
  })
})
