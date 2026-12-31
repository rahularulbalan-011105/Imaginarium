// The Battle Arena's drive stats must follow the motor chosen on each drive motor.
import { describe, it, expect, vi } from 'vitest'

vi.mock('../../src/managers/ObjectManager.js', () => ({ objectManager: { getMesh: () => null } }))

const { useSceneStore } = await import('../../src/stores/sceneStore.js')
const { useElectronicsStore } = await import('../../src/stores/electronicsStore.js')
const { drivetrainOf } = await import('../../src/combat/wheelSpec.js')
const { MOTOR_IDS, MOTORS } = await import('../../src/utils/motors.js')

const at = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }
function robot(motor) {
  const physics = motor ? { motor } : undefined
  useSceneStore.setState({ objects: [
    { id: 'l', type: 'motor_bo', physics, ...at }, { id: 'r', type: 'motor_bo', physics, ...at },
    { id: 'wl', type: 'wheel', ...at }, { id: 'wr', type: 'wheel', ...at },
  ] })
  useElectronicsStore.setState({ attachments: { wl: 'l', wr: 'r' } })
  return ['l', 'r', 'wl', 'wr'].map((id) => drivetrainOf(id)).find((d) => d.wheels > 0)
}

describe('arena drivetrain follows the motors', () => {
  it('Standard (or unset) leaves every existing robot unchanged', () => {
    for (const d of [robot(), robot('standard')]) expect([d.speed, d.accel, d.turn]).toEqual([1, 1, 1])
  })
  it('each motor scales top speed and turn by its speed, acceleration by its torque', () => {
    for (const id of MOTOR_IDS) {
      const d = robot(id)
      expect(d.speed, id).toBeCloseTo(MOTORS[id].speed)
      expect(d.turn, id).toBeCloseTo(MOTORS[id].speed)
      expect(d.accel, id).toBeCloseTo(MOTORS[id].torque)
    }
  })
})
