// ─────────────────────────────────────────────────────────────────────────────
// The two things a player chooses between: WEIGHT and MOTOR SPEED.
//
// The battle (CombatStats), the part popup, the weight bar and the battle
// screens all read this file, so the number a player sees is the number the
// robot fights with. Pure: no stores, no scene.
// ─────────────────────────────────────────────────────────────────────────────

import { motorOf } from '../utils/motors.js'

export const WEIGHT_LIMIT_KG = 60

/** Top speed (cm/s) of a weightless robot on Standard motors. */
export const BASE_SPEED = 28

// Motors that can drive a robot. A servo is a joint, not a drive motor, unless
// it is the continuous (360°) kind.
const DRIVE_MOTORS = new Set(['motor', 'motor_bo', 'motor_dc', 'dc_motor', 'motor_enc', 'servo_cr'])
export const isDriveMotor = (o) => DRIVE_MOTORS.has(o?.type)

/** 1 for a weightless robot, 0.8 at the limit: every extra kg slows it a little. */
const HALF_SPEED_KG = 4 * WEIGHT_LIMIT_KG
export const weightFactor = (kg) => HALF_SPEED_KG / (HALF_SPEED_KG + Math.max(0, kg))

/** Mean speed multiplier of the robot's drive motors (no motors = Standard). */
export function motorSpeedOf(objects) {
  const motors = objects.filter(isDriveMotor)
  if (!motors.length) return 1
  return motors.reduce((n, o) => n + motorOf(o).speed, 0) / motors.length
}

/** Top speed (cm/s) from the two choices. */
export const battleSpeed = (kg, motorSpeed = 1) => BASE_SPEED * motorSpeed * weightFactor(kg)

/** ok → near (from 85 %) → over. */
export const weightState = (kg) => (kg > WEIGHT_LIMIT_KG ? 'over' : kg > WEIGHT_LIMIT_KG * 0.85 ? 'near' : 'ok')
export const WEIGHT_COLOR = { ok: '#16a34a', near: '#d97706', over: '#dc2626' }

/** "85 g" under a kilogram, else "12.4 kg". */
export const fmtWeight = (kg) => (kg < 1 ? `${Math.round(kg * 1000)} g` : `${kg.toFixed(1)} kg`)
