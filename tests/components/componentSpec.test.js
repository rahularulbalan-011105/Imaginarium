// Motor choice: the MOTORS table, its effect on speed / torque / mass / power, and the joint-load summary.
import { describe, it, expect } from 'vitest'
import { WEIGHT_OPTIONS, weightOptionOf, physicsPatch } from '../../src/utils/componentSpec.js'
import { MOTORS, MOTOR_IDS, motorOf, motorMassDelta, motorHostOf, isMotorPart, motorPowerMul, gaitPace } from '../../src/utils/motors.js'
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

  it('each weight and selected motor is stored together on the real component and survives project serialization', () => {
    for (const [index, weight] of WEIGHT_OPTIONS.entries()) for (const motor of MOTOR_IDS) {
      const source = { id: `drive-${index}-${motor}`, type: 'motor_bo', physics: { collider: 'auto', motor: 'standard' } }
      const configured = { ...source, ...physicsPatch(source, { weightKg: weight.kg, motor }) }
      const reopened = JSON.parse(JSON.stringify(configured))
      expect(reopened.physics.mass).toBe(weight.kg)
      expect(reopened.physics.motor).toBe(motor)
      expect(weightOptionOf(reopened).id).toBe(weight.id)
      expect(driveRating(reopened).rpm).toBeCloseTo(driveRating({ ...source, physics: { ...source.physics, motor } }).rpm)
    }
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

// ── Material: motor housing changes MASS only ─────────────────────────────────
import { housingMassDelta, getMassForObject } from '../../src/managers/physics/MassCalculator.js'
import { materialWeightPatch, materialSelectable } from '../../src/combat/buildMaterials.js'
import { MATERIALS } from '../../src/managers/physics/robotics/materials.js'
import { gearSpecs } from '../../src/utils/gearMotor.js'

describe('motor material (housing)', () => {
  const bo = (material) => ({ id: 'm', type: 'motor_bo', gearRatio: 48, physics: material ? { material } : undefined })
  it('plastic / unset weighs exactly the catalogue mass; heavier materials add shell volume × Δdensity', () => {
    const base = getMassForObject(bo())
    expect(getMassForObject(bo('plastic'))).toBeCloseTo(base, 9)
    const al = getMassForObject(bo('aluminium')), fe = getMassForObject(bo('iron'))
    expect(al).toBeGreaterThan(base)
    expect(fe).toBeGreaterThan(al)
    expect(fe - base).toBeCloseTo(housingMassDelta('motor_bo', 'iron'), 9)
    expect(housingMassDelta('motor_bo', 'aluminium')).toBeCloseTo(24e-6 * (MATERIALS.aluminium.density - MATERIALS.plastic.density), 9)
    expect(housingMassDelta('box', 'iron')).toBe(0)                        // not a motor
  })
  it('motors and servos can now be given a material; boards still cannot', () => {
    for (const t of ['motor_bo', 'motor_dc', 'servo']) expect(materialSelectable(t)).toBe(true)
    expect(materialSelectable('arduino')).toBe(false)
  })
  it('choosing a material drops a typed mass override so density × volume governs', () => {
    const o = { id: 'm', type: 'motor_bo', physics: { mass: 0.5, material: 'plastic' } }
    expect('mass' in materialWeightPatch(o, 'iron').physics).toBe(false)
    expect(effectiveMass({ ...o, ...materialWeightPatch(o, 'iron') })).toBeGreaterThan(effectiveMass({ id: 'm', type: 'motor_bo' }))
    const p = { ...o, ...physicsPatch(o, { material: 'aluminium' }) }
    expect(p.physics.mass).toBeUndefined(); expect(p.physics.material).toBe('aluminium')
    expect(physicsPatch(o, { material: 'aluminium', weightKg: 1.5 }).physics.mass).toBe(1.5)   // an explicit weight chosen with it wins
  })
  it('rated rpm and torque never change with material', () => {
    const rated = (m) => driveRating(bo(m))
    expect(rated('iron')).toEqual(rated('plastic'))
    expect(rated('aluminium')).toEqual(rated(undefined))
    expect(rated('iron').rpm).toBeCloseTo(gearSpecs(48).rpm)
    expect(rated('iron').stallNm).toBeCloseTo(gearSpecs(48).stallNm)
    const servo = (m) => ({ id: 's', type: 'servo', physics: m ? { material: m } : undefined, position: { x: 0, y: 0, z: 0 } })
    const ctx = (s) => ({ objects: [s], memberIds: [s.id], attachments: {}, bonds: [], massOf: effectiveMass, gravity: 9.81 })
    expect(jointSummary(servo('iron'), ctx(servo('iron'))).rated).toEqual(jointSummary(servo(), ctx(servo())).rated)
  })
  it('heavier housing → heavier robot and joint load → less effective speed, same rating', () => {
    const body = { id: 'b', type: 'box', position: { x: 0, y: 0, z: 0 }, physics: { mass: 0.2 } }
    const mk2 = (m) => ({ id: 'bo', type: 'motor_bo', gearRatio: 48, physics: m ? { material: m } : undefined, position: { x: 1, y: 0, z: 0 } })
    const run = (m) => { const mo = mk2(m); return jointSummary(mo, { objects: [body, mo], memberIds: ['b', 'bo'], attachments: {}, bonds: [{ parentId: 'b', childId: 'bo' }], massOf: effectiveMass, gravity: 9.81, rollingFriction: 0.015, driveMotors: 1 }) }
    const plastic = run(), iron = run('iron')
    expect(iron.totalKg).toBeGreaterThan(plastic.totalKg)
    expect(iron.loadKg).toBeGreaterThan(plastic.loadKg)
    expect(iron.loadNm).toBeGreaterThan(plastic.loadNm)
    expect(iron.speed).toBeLessThanOrEqual(plastic.speed)
    expect(iron.rated).toEqual(plastic.rated)
    expect(iron.torqueNm).toBe(plastic.torqueNm)
  })
})

describe('motor section and walking pace', () => {
  it('a wheel MODEL (or any part) on a turning motor edits that motor; a part on a servo horn does not', () => {
    const m = { id: 'm', type: 'motor_bo' }, model = { id: 'w', type: 'model' }
    const s = { id: 's', type: 'servo' }, leg = { id: 'l', type: 'box' }
    expect(motorHostOf(model, [m, model], { w: 'm' })).toBe(m)
    expect(motorHostOf(model, [m, model], {})).toBeNull()
    expect(motorHostOf(leg, [s, leg], { l: 's' })).toBeNull()
  })
  it('pace follows the leg servos’ motor speed, within what each kind of walker can hold', () => {
    const of = (motor) => MOTORS[motor].speed
    expect(gaitPace([of('standard'), of('standard')], 4)).toBe(1)
    expect(gaitPace([of('turbo')], 4)).toBeCloseTo(1.4)
    expect(gaitPace([of('micro')], 4)).toBe(1.5)
    expect(gaitPace([of('hightorque')], 4)).toBe(0.75)          // a slow trot tips over
    expect(gaitPace([of('hightorque')], 2)).toBeCloseTo(of('hightorque'))   // a biped follows the motor right down (no 0.75 floor)
    expect(gaitPace([], 4)).toBe(1)
  })
})
