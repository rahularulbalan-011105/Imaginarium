// ─────────────────────────────────────────────────────────────────────────────
// What a motor has to do — speed, torque and load of one moving part (pure).
//
//  load (kg)   = the part itself + everything it carries (bonded / attached
//                children, recursively) + its share of the rest of the robot
//                (body weight ÷ number of moving joints).
//  Servo joint : torque = preset stall torque × motor torque; load torque =
//                (carried + body share) · g · arm; speed = rated velocity ×
//                motor speed × (1 − load/torque)   — the DC torque–speed line.
//  Drive motor : torque = gearbox/servo stall torque × motor torque; load
//                torque = rolling resistance share (utils/gearMotor.js); speed =
//                rpm of the chosen motor × (1 − load/torque) → wheel surface
//                speed. These are the same models the simulation runs.
//
// Rated rpm / torque come only from the motor's own spec (gearbox ratio and
// efficiency, motor choice); the part's MATERIAL changes mass, so it only
// reaches the result through the load.
//
// `ctx.massOf(o)` supplies each part's mass (so the popup can preview a pending
// weight / motor without touching the store).
// ─────────────────────────────────────────────────────────────────────────────
import { driveRating, rollingLoadNm, loadFactor, hasGearbox, ratioOf, GEAR_RATIOS, DEFAULT_WHEEL_RADIUS_M } from './gearMotor.js'
import { motorSpeedMul, motorTorqueMul, motorOf, isMotorPart } from './motors.js'
import { SERVO_PRESETS, DEFAULT_SERVO_PRESET } from '../managers/physics/robotics/ServoActuator.js'

const SU_PER_M = 100            // 1 scene unit = 1 cm
const DEFAULT_ARM_SU = 4        // lever arm when nothing is attached yet (a short horn)

/**
 * @param host  the motor part
 * @param ctx   { objects, memberIds, attachments, bonds, massOf, gravity, rollingFriction, wheelRadiusM? }
 */
export function jointSummary(host, ctx) {
  const g = Math.abs(ctx.gravity ?? 9.81)
  const byId = new Map(ctx.objects.map((o) => [o.id, o]))
  const members = ctx.memberIds.map((id) => byId.get(id)).filter(Boolean)
  if (!members.some((o) => o.id === host.id)) members.push(host)

  // Everything this part carries.
  const carried = new Set(), stack = [host.id]
  while (stack.length) {
    const cur = stack.pop()
    const kids = [
      ...(ctx.bonds ?? []).filter((b) => b.parentId === cur).map((b) => b.childId),
      ...Object.entries(ctx.attachments ?? {}).filter(([, m]) => m === cur).map(([k]) => k),
    ]
    for (const k of kids) if (k !== host.id && !carried.has(k) && byId.has(k)) { carried.add(k); stack.push(k) }
  }
  const ownKg = ctx.massOf(host)
  const carriedKg = [...carried].reduce((s, id) => s + ctx.massOf(byId.get(id)), 0)
  const totalKg = members.reduce((s, o) => s + ctx.massOf(o), 0)
  const joints = Math.max(1, members.filter((o) => isMotorPart(o)).length)
  const bodyShareKg = Math.max(0, totalKg - ownKg - carriedKg) / joints
  const loadKg = ownKg + carriedKg + bodyShareKg
  const motorKg = motorOf(host).weightKg

  if (host.type === 'servo') {
    const preset = SERVO_PRESETS[host.physics?.servo?.preset] ?? SERVO_PRESETS[DEFAULT_SERVO_PRESET]
    const armSU = [...carried].reduce((m, id) => {
      const o = byId.get(id)
      return Math.max(m, Math.hypot((o.position?.x ?? 0) - (host.position?.x ?? 0), (o.position?.y ?? 0) - (host.position?.y ?? 0), (o.position?.z ?? 0) - (host.position?.z ?? 0)))
    }, 0) || DEFAULT_ARM_SU
    const torqueNm = (host.physics?.servo?.maxTorque ?? preset.maxTorque) * motorTorqueMul(host)
    const loadNm = (carriedKg + bodyShareKg) * g * (armSU / SU_PER_M)
    const lf = loadFactor(torqueNm, loadNm)
    const omega = preset.maxVelocity * motorSpeedMul(host) * lf
    return {
      speed: (omega * 180) / Math.PI, unit: '°/S', torqueNm, loadNm, loadKg, motorKg, totalKg, weak: torqueNm < loadNm, stalled: lf <= 0,
      rated: { speed: (preset.maxVelocity * motorSpeedMul(host) * 180) / Math.PI, unit: '°/S', torqueNm, ratio: null, efficiency: preset.efficiency },
    }
  }

  const rating = driveRating(host)
  const r = ctx.wheelRadiusM ?? DEFAULT_WHEEL_RADIUS_M
  const driveMotors = Math.max(1, members.filter((o) => isMotorPart(o) && o.type !== 'servo').length)
  const loadNm = rollingLoadNm({ massKg: totalKg, gravity: g, rollingFriction: ctx.rollingFriction ?? 0.015, wheelRadiusM: r, driveMotors })
  const lf = loadFactor(rating.stallNm, loadNm)
  const rpm = rating.rpm * lf
  const ratio = hasGearbox(host) ? ratioOf(host) : null
  return {
    speed: ((rpm * 2 * Math.PI) / 60) * r * SU_PER_M, unit: 'SU/S', torqueNm: rating.stallNm, loadNm, loadKg, motorKg, totalKg,
    weak: rating.stallNm < loadNm, stalled: lf <= 0, rpm,
    // Datasheet values of the chosen motor: material never changes these.
    rated: { speed: rating.rpm, unit: 'rpm', torqueNm: rating.stallNm, ratio, efficiency: ratio ? GEAR_RATIOS.find((g) => g.ratio === ratio)?.efficiency ?? null : null },
  }
}
