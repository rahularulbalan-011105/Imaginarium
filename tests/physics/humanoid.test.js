// A humanoid leg has 6 servos (hip yaw, hip roll, hip pitch, knee, ankle
// pitch, ankle roll) — more freedom than placing the foot needs. Regression:
// the gait solved the foot's POSITION only, so a standing humanoid spun its hip
// yaw ~90° and tipped its feet, and fell over before any code ran. Legs with 5+
// joints now also hold the foot's authored orientation (flat, facing forward).
import { describe, it, expect } from 'vitest'
import { makeWorld, seconds, forwardProgress } from './helpers.js'

const Y = { x: 0, y: 1, z: 0 }, FWD = { x: 0, y: 0, z: -1 }, RIGHT = { x: 1, y: 0, z: 0 }
const box = (hx, hy, hz, mass, p = { x: 0, y: 0, z: 0 }, material) => ({ shape: 'box', halfExtents: { x: hx * S, y: hy * S, z: hz * S }, offset: { p: { x: p.x * S, y: p.y * S, z: p.z * S } }, mass, ...(material ? { material } : {}) })

/** Body + two 6-DOF legs, standing straight on flat feet: ~32 cm tall (1 su = 1 cm). */
const S = 5   // authored at 1 su = 5 cm; scaled to centimetres
function humanoid() {
  const HIP = 5.0 * S, KNEE = 2.8 * S, ANKLE = 0.7 * S, FOOT_H = 0.1 * S
  const links = [{ id: 'base', origin: { x: 0, y: HIP + 1.4 * S, z: 0 }, colliders: [box(1.5, 1.2, 0.8, 0.6, { x: 0, y: 0, z: 0 }, 'plastic')] }]
  const joints = [], actuators = []
  for (const [s, side] of [[-1, 'L'], [1, 'R']]) {
    const x = 0.8 * S * s
    const chain = [
      ['yaw',   Y,     { x, y: HIP + 0.1 * S, z: 0 }, box(0.25, 0.1, 0.3, 0.03)],
      ['roll',  FWD,   { x, y: HIP, z: 0 },       box(0.25, 0.2, 0.25, 0.04)],
      ['pitch', RIGHT, { x, y: HIP, z: 0 },       box(0.2, (HIP - KNEE) / 2 / S, 0.25, 0.05, { x: 0, y: -(HIP - KNEE) / 2 / S, z: 0 })],
      ['knee',  RIGHT, { x, y: KNEE, z: 0 },      box(0.2, (KNEE - ANKLE) / 2 / S, 0.25, 0.05, { x: 0, y: -(KNEE - ANKLE) / 2 / S, z: 0 })],
      ['ankleP', RIGHT, { x, y: ANKLE, z: 0 },    box(0.2, 0.15, 0.2, 0.03, { x: 0, y: -0.2, z: 0 })],
      ['ankleR', FWD,  { x, y: ANKLE, z: 0 },     null],
    ]
    let parent = 'base'
    for (const [name, axis, anchor, col] of chain) {
      const id = `${side}_${name}`
      const isFoot = name === 'ankleR'
      links.push(isFoot
        ? { id, origin: anchor, colliders: [box(0.7, FOOT_H / S, 1.2, 0.06, { x: 0, y: (FOOT_H - ANKLE) / S, z: -0.2 }, 'rubber')], isFoot: true, footPoint: { x, y: 0, z: -0.2 * S } }
        : { id, origin: anchor, colliders: [col] })
      joints.push({ id: `j_${id}`, type: 'revolute', parent, child: id, anchor, axis, limits: { min: -1.4, max: 1.4 }, damping: 0.001, friction: 0.002 })
      actuators.push({ id: `s_${id}`, jointId: `j_${id}`, kind: 'servo', componentId: `s_${id}`, spec: { preset: 'ds3218' } })
      parent = id
    }
  }
  return { id: 'humanoid', baseLinkId: 'base', forward: FWD, links, joints, actuators, imu: { linkId: 'base' }, locomotion: { type: 'legs', gait: {}, balance: {} }, standHeight: HIP + 1.4 * S }
}

describe('humanoid (6-DOF legs)', () => {
  it('the gait can work its legs', async () => {
    const { rt } = await makeWorld()
    expect(rt.addRobot(humanoid()).walkability()).toMatchObject({ ok: true })
  })

  it.each([['engine default contacts', {}], ['the app\'s stiffer contacts', { contactHz: 60 }]])('stands on the gait without spinning its hips or tipping its feet (%s)', async (_, cfg) => {
    const { rt } = await makeWorld(cfg)
    const r = rt.addRobot(humanoid())
    r.setMode('gait'); r.setCommand({ forward: 0, turn: 0, strafe: 0 })
    rt.run(seconds(rt, 3))
    for (const side of ['L', 'R']) {
      expect(Math.abs(r.joints.get(`j_${side}_yaw`).angle)).toBeLessThan(0.1)   // was ~1.55 rad
      expect(Math.abs(r.joints.get(`j_${side}_ankleR`).angle)).toBeLessThan(0.15)
    }
    expect(Math.abs(r.imu.truePitch)).toBeLessThan(0.2)
    expect(Math.abs(r.imu.trueRoll)).toBeLessThan(0.2)
    expect(r.basePose().p.y).toBeGreaterThan(r.graph.standHeight * 0.85)
    expect(r.bodyGroundContact).toBe(false)
  })

  it('walks forward and turns on the gait without falling (app contacts)', async () => {
    const { rt } = await makeWorld({ contactHz: 60 })
    const r = rt.addRobot(humanoid())
    r.setMode('gait'); r.setCommand({ forward: 0, turn: 0, strafe: 0 })
    rt.run(seconds(rt, 1))
    const start = { ...r.basePose().p }
    r.setCommand({ forward: 1, turn: 0, strafe: 0 })
    rt.run(seconds(rt, 15))
    expect(forwardProgress(r, start)).toBeGreaterThan(3)
    expect(r.bodyGroundContact).toBe(false)
    expect(Math.abs(r.imu.trueRoll)).toBeLessThan(0.3)
    r.setCommand({ forward: 0, turn: 1, strafe: 0 })
    rt.run(seconds(rt, 8))
    expect(r.bodyGroundContact).toBe(false)
    expect(Math.abs(r.imu.trueRoll)).toBeLessThan(0.3)
  })

  // Regression: legs that hold the foot's orientation kept every foot facing
  // the body's way, so a biped on one foot could only turn by slipping — turn()
  // barely turned it (and the wrong way) and it wandered off a straight line.
  // The gait now yaws the feet (a planted foot keeps its heading while the body
  // turns over it) and the IMU holds the heading while walking straight.
  const yawOf = (r) => { const q = r.basePose().q; return Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x)) }
  it.each([[1], [-1]])('turns the way it is told while walking (turn %i)', async (turn) => {
    const { rt } = await makeWorld({ contactHz: 60 })
    const r = rt.addRobot(humanoid())
    r.setMode('gait'); r.setCommand({ forward: 0, turn: 0, strafe: 0 })
    rt.run(seconds(rt, 1))
    const y0 = yawOf(r)
    r.setCommand({ forward: 0.5, turn, strafe: 0 })
    rt.run(seconds(rt, 10))
    expect(r.bodyGroundContact).toBe(false)
    expect((yawOf(r) - y0) * turn).toBeGreaterThan(0.25)   // ≥ ~15° the commanded way
  })

  it('holds its heading while walking straight', async () => {
    const run = async (headingHold) => {
      const { rt } = await makeWorld({ contactHz: 60 })
      const g = humanoid(); g.locomotion.gait = { headingHold }
      const r = rt.addRobot(g)
      r.setMode('gait'); r.setCommand({ forward: 0, turn: 0, strafe: 0 })
      rt.run(seconds(rt, 1))
      const y0 = yawOf(r)
      r.setCommand({ forward: 1, turn: 0, strafe: 0 })
      rt.run(seconds(rt, 15))
      return { drift: Math.abs(yawOf(r) - y0), down: r.bodyGroundContact }
    }
    const held = await run(2.5)
    expect(held.down).toBe(false)
    expect(held.drift).toBeLessThan(0.1)                  // < ~6°
  })

  it('the IMU ankle balance makes it walk further (same steps, same time)', async () => {
    const walkFor = async (ankleBalance) => {
      const { rt } = await makeWorld({ contactHz: 60 })
      const g = humanoid(); g.locomotion.balance = { ankleBalance }
      const r = rt.addRobot(g)
      r.setMode('gait'); r.setCommand({ forward: 0, turn: 0, strafe: 0 })
      rt.run(seconds(rt, 1))
      const start = { ...r.basePose().p }
      r.setCommand({ forward: 1, turn: 0, strafe: 0 })
      rt.run(seconds(rt, 12))
      return { d: forwardProgress(r, start), down: r.bodyGroundContact }
    }
    const withImu = await walkFor(0.3), without = await walkFor(0)
    expect(withImu.down).toBe(false)
    expect(withImu.d).toBeGreaterThan(without.d)
  })
})
