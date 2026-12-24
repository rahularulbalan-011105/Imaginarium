import { useSceneStore } from '../stores/sceneStore.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { CONTINUOUS_MOTOR_TYPES, motorSpeedMul, motorTorqueMul } from '../utils/motors.js'

// ─────────────────────────────────────────────────────────────────────────────
// Wheels and gearing — how a robot's drivetrain turns into movement.
//
// A wheel part carries `obj.wheel = { size, tread, gear }`. Each choice is a
// real trade, so there is no "best" drivetrain:
//
//   size   big wheels cover more ground per turn (faster) but the motor has
//          less leverage on them (slower to accelerate)
//   tread  grip decides how much of that push reaches the floor, and how hard
//          the robot can turn without sliding
//   gear   the classic trade: speed or torque, pick one
//
// The multipliers are averaged over the robot's wheels and handed to
// CombatManager._drive, which already scales speed/accel/turn by its own
// drivetrain health (RobotDamageView.driveState). This module only decides what
// an UNDAMAGED drivetrain is worth; damage still cuts it from there.
//
// A robot with no configured wheels gets all-1.0 multipliers, so every existing
// design drives exactly as it does today.
// ─────────────────────────────────────────────────────────────────────────────

export const WHEEL_SIZES = {
  small:  { key: 'small',  label: 'Small',  speed: 0.85, accel: 1.15, radius: 0.7 },
  medium: { key: 'medium', label: 'Medium', speed: 1.00, accel: 1.00, radius: 1.0 },
  large:  { key: 'large',  label: 'Large',  speed: 1.18, accel: 0.88, radius: 1.3 },
}

export const WHEEL_TREADS = {
  slick:    { key: 'slick',    label: 'Slick',    grip: 0.75 },
  standard: { key: 'standard', label: 'Standard', grip: 1.00 },
  grip:     { key: 'grip',     label: 'High-grip', grip: 1.30 },
}

export const WHEEL_GEARS = {
  torque:   { key: 'torque',   label: 'Torque',   speed: 0.72, accel: 1.45 },
  balanced: { key: 'balanced', label: 'Balanced', speed: 1.00, accel: 1.00 },
  speed:    { key: 'speed',    label: 'Speed',    speed: 1.32, accel: 0.70 },
}

export const DEFAULT_WHEEL = { size: 'medium', tread: 'standard', gear: 'balanced' }

const MOTOR = /^(motor|motor_bo|motor_dc)$/
const WHEEL_NAME = /wheel|tyre|tire|track/i
// Fittings that carry a wheel's name ("Front left wheel hub cap", "Left wheel guard",
// "Left track top plate") but do not drive: they are not wheels.
const WHEEL_FITTING = /\b(hub|cap|guard|fender|cover|housing|roller|top|bottom|plate|stripe)\b/i

/** Is this scene object something the drivetrain is built from? */
export function isDrivePart(obj, attachments = null) {
  if (!obj) return false
  if (MOTOR.test(obj.type)) return true
  if (obj.type === 'wheel' || obj.wheel) return true
  if (WHEEL_NAME.test(obj.name || '') && !WHEEL_FITTING.test(obj.name || '')) return true
  // A part riding a motor's rotor is part of that motor's drive unit.
  const att = attachments || useElectronicsStore.getState().attachments || {}
  return !!att[obj.id]
}

/** The wheel config on a part, filled in with defaults. */
export function wheelOf(obj) {
  const w = obj?.wheel || {}
  return {
    size:  WHEEL_SIZES[w.size]   ? w.size  : DEFAULT_WHEEL.size,
    tread: WHEEL_TREADS[w.tread] ? w.tread : DEFAULT_WHEEL.tread,
    gear:  WHEEL_GEARS[w.gear]   ? w.gear  : DEFAULT_WHEEL.gear,
  }
}

/** Multipliers for one wheel. */
export function wheelMultipliers(obj) {
  const { size, tread, gear } = wheelOf(obj)
  const S = WHEEL_SIZES[size], T = WHEEL_TREADS[tread], G = WHEEL_GEARS[gear]
  return {
    // Grip caps how much of the gearing actually reaches the floor: a speed
    // gear on slick tyres spins rather than drives.
    speed: S.speed * G.speed,
    accel: S.accel * G.accel * T.grip,
    turn:  T.grip,
    grip:  T.grip,
  }
}

/**
 * The robot's drivetrain as a whole: the mean of its wheels' multipliers, times
 * the mean of its drive motors' choice (utils/motors.js: speed → top speed and
 * turn rate, torque → acceleration).
 *
 * `configured` counts wheels the author actually set up; when it is 0 and every
 * motor is Standard the multipliers are all 1 and nothing about driving changes.
 */
export function drivetrainOf(rootId) {
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const attachments = useElectronicsStore.getState().attachments || {}
  const members = assemblyMembers(rootId).map(id => byId.get(id)).filter(Boolean)
  const wheels = members.filter(o => isDrivePart(o, attachments))
  const motors = members.filter(o => CONTINUOUS_MOTOR_TYPES.has(o.type))
  const mean = (of) => motors.length ? motors.reduce((s, o) => s + of(o), 0) / motors.length : 1
  const motorSpeed = mean(motorSpeedMul), motorTorque = mean(motorTorqueMul)
  const configured = wheels.filter(o => o.wheel).length
  if (!wheels.length) return { wheels: 0, configured: 0, speed: 1, accel: 1, turn: 1, grip: 1 }

  let speed = 0, accel = 0, turn = 0, grip = 0
  for (const o of wheels) {
    const m = wheelMultipliers(o)
    speed += m.speed; accel += m.accel; turn += m.turn; grip += m.grip
  }
  const n = wheels.length
  return { wheels: n, configured, speed: (speed / n) * motorSpeed, accel: (accel / n) * motorTorque, turn: (turn / n) * motorSpeed, grip: grip / n }
}

/** One-line description of a wheel, for the Properties panel and tooltips. */
export function describeWheel(obj) {
  const { size, tread, gear } = wheelOf(obj)
  return `${WHEEL_SIZES[size].label} · ${WHEEL_TREADS[tread].label} · ${WHEEL_GEARS[gear].label}`
}
