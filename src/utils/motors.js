// ─────────────────────────────────────────────────────────────────────────────
// MOTORS — the ONE place the selectable motors are defined (tweak values here).
//
// A moving part (servo / Leg Joint, DC · BO · encoder motor, 360° servo — and a
// wheel, which runs from the motor it sits on) carries `obj.physics.motor`
// = a key of MOTORS. Unset = 'standard'.
//
//   speed   × the component's own rated no-load speed   (standard = 1)
//   torque  × the component's own rated stall torque     (standard = 1)
//   weightKg  the motor's own mass. The component's built-in mass already
//             contains a Standard motor, so the part weighs
//             base + (motor.weightKg − standard.weightKg).
//   power   × the component's current draw (stall current of a servo)
//
// So 'standard' leaves every existing robot exactly as it was, and the others
// trade one thing for another: fast = weak, strong = slow + heavy + thirsty.
// The *Text fields are only the words shown on the cards.
// Pure data + functions, imports nothing (physics code, UI and tests use it).
// ─────────────────────────────────────────────────────────────────────────────

export const MOTORS = {
  micro:        { id: 'micro',        label: 'Micro',        speed: 1.8, torque: 0.35, weightKg: 0.010, power: 0.5,
                  speedText: 'Very high', torqueText: 'Low',         weightText: 'Very light' },
  standard:     { id: 'standard',     label: 'Standard',     speed: 1.0, torque: 1.0,  weightKg: 0.025, power: 1.0,
                  speedText: 'Medium',    torqueText: 'Medium',      weightText: 'Medium' },
  hightorque:   { id: 'hightorque',   label: 'High-torque',  speed: 0.45, torque: 2.6, weightKg: 0.060, power: 2.2,
                  speedText: 'Low',       torqueText: 'High',        weightText: 'Heavy' },
  turbo:        { id: 'turbo',        label: 'Geared turbo', speed: 1.4, torque: 1.5,  weightKg: 0.045, power: 1.8,
                  speedText: 'High',      torqueText: 'Medium-high', weightText: 'Heavy' },
}
export const MOTOR_IDS = Object.keys(MOTORS)
export const DEFAULT_MOTOR = 'standard'

/** Continuously rotating drive components shared by every simulation path. */
export const CONTINUOUS_MOTOR_TYPES = new Set(['servo_cr', 'motor', 'motor_bo', 'motor_dc', 'dc_motor', 'motor_enc'])
/** Parts that carry a motor (position servos included). A wheel uses its host's. */
export const MOTOR_TYPES = new Set(['servo', ...CONTINUOUS_MOTOR_TYPES])
export const isMotorPart = (obj) => MOTOR_TYPES.has(obj?.type)

/** The chosen motor of a motor part (anything else: the Standard). */
export const motorOf = (obj) => MOTORS[obj?.physics?.motor] ?? MOTORS[DEFAULT_MOTOR]
export const motorSpeedMul  = (obj) => (isMotorPart(obj) ? motorOf(obj).speed  : 1)
export const motorTorqueMul = (obj) => (isMotorPart(obj) ? motorOf(obj).torque : 1)
export const motorPowerMul  = (obj) => (isMotorPart(obj) ? motorOf(obj).power  : 1)
/** Extra mass (kg, may be negative) the chosen motor adds to the part's base mass. */
export const motorMassDelta = (obj) => (isMotorPart(obj) ? motorOf(obj).weightKg - MOTORS[DEFAULT_MOTOR].weightKg : 0)

/**
 * How fast a legged robot can step, from its leg servos' motor speeds (1 =
 * Standard). Cadence and walking speed scale with it, so each step keeps its
 * shape and slow motors are not asked to swing faster than they can.
 * Floors (measured on the starter robots): a biped needs the full slow-down to
 * stay up; a trotting 4+ leg robot is dynamic and tips over below 0.75.
 */
export function gaitPace(speedMuls, legs = 4) {
  const s = speedMuls.filter(Number.isFinite)
  if (!s.length) return 1
  return Math.max(legs === 2 ? 0.3 : 0.75, Math.min(1.5, s.reduce((a, b) => a + b, 0) / s.length))
}

/**
 * The part whose motor moves `obj`: a motor part is its own host; a wheel is
 * driven by the motor it is attached to — a Wheel part, or anything else (a
 * wheel model, a disc) riding the shaft of a turning motor. Everything else
 * (body, plates, plain legs) cannot move → null (no Motor section).
 */
export function motorHostOf(obj, objects, attachments) {
  if (!obj) return null
  if (isMotorPart(obj)) return obj
  const host = objects?.find((o) => o.id === attachments?.[obj.id])
  if (obj.type === 'wheel') return isMotorPart(host) ? host : null
  return CONTINUOUS_MOTOR_TYPES.has(host?.type) ? host : null
}
