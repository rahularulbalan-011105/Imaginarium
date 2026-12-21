// A part riding a motor (a wheel) or a servo (an arm) is placed by three.js
// parenting; its stored pose goes stale once it is mounted. The robot sent to
// the other player must carry where it REALLY is, or their lobby preview and
// arena show the wheel floating beside the robot.
import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'

const meshes = new Map()
vi.mock('../../src/managers/ObjectManager.js', () => ({
  objectManager: {
    getMesh: (id) => meshes.get(id) || null,
    getAttachedLocalTransform: (id) => {
      const m = meshes.get(id)
      if (!m || m.parent?.name !== 'rotor') return null
      return { position: { ...m.position }, quaternion: { x: m.quaternion.x, y: m.quaternion.y, z: m.quaternion.z, w: m.quaternion.w }, scale: { ...m.scale } }
    },
  },
}))

const { serializeRobot } = await import('../../src/net/serializeRobot.js')
const { useSceneStore } = await import('../../src/stores/sceneStore.js')
const { useElectronicsStore } = await import('../../src/stores/electronicsStore.js')

describe('serializeRobot: parts riding a motor', () => {
  it('sends the live world pose and the exact rotor mount, not the stale stored pose', () => {
    // Motor at (5, 1, 0), turned 90° about Y; its rotor sits 1 su along its +X.
    const motor = new THREE.Group(); motor.position.set(5, 1, 0); motor.rotation.y = Math.PI / 2
    const rotor = new THREE.Group(); rotor.name = 'rotor'; rotor.position.set(1, 0, 0); motor.add(rotor)
    const wheel = new THREE.Mesh(); wheel.position.set(0.5, 0, 0); rotor.add(wheel)
    motor.updateMatrixWorld(true)
    meshes.set('m', motor); meshes.set('w', wheel)

    useSceneStore.setState({ objects: [
      { id: 'm', name: 'Motor', type: 'motor_bo', position: { x: 5, y: 1, z: 0 }, rotation: { x: 0, y: Math.PI / 2, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
      // Stored where it was BEFORE it was mounted — far off.
      { id: 'w', name: 'Wheel', type: 'wheel', position: { x: 20, y: 9, z: -4 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
    ] })
    useElectronicsStore.setState({ attachments: { w: 'm' } })

    const out = serializeRobot('m')
    const w = out.parts.find(p => p.id === 'w')
    const real = wheel.getWorldPosition(new THREE.Vector3())
    expect(w.position.x).toBeCloseTo(real.x, 3)
    expect(w.position.y).toBeCloseTo(real.y, 3)
    expect(w.position.z).toBeCloseTo(real.z, 3)
    expect(w.rotation.y).toBeCloseTo(Math.PI / 2, 3)
    expect(w.attach.motorId).toBe('m')
    expect(w.attach.position.x).toBeCloseTo(0.5, 6)
    expect(out.attachments).toEqual({ w: 'm' })
    expect(out.parts.find(p => p.id === 'm').position).toEqual({ x: 5, y: 1, z: 0 })
  })

  it('sends a bonded part where the bond pass put it, not its stale stored pose', async () => {
    const plate = new THREE.Mesh(); plate.position.set(2, 3, 4); plate.rotation.y = 0.5; plate.updateMatrixWorld(true)
    const chassis = new THREE.Mesh(); chassis.updateMatrixWorld(true)
    meshes.set('c', chassis); meshes.set('p', plate)
    useSceneStore.setState({ objects: [
      { id: 'c', name: 'Chassis', type: 'box', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
      { id: 'p', name: 'Plate', type: 'box', position: { x: 40, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
    ] })
    useElectronicsStore.setState({ attachments: {} })
    const { useRigidStore } = await import('../../src/stores/rigidStore.js')
    useRigidStore.setState({ bonds: { b1: { id: 'b1', parentId: 'c', childId: 'p', relativeMatrix: plate.matrixWorld.toArray() } } })
    const p = serializeRobot('c').parts.find(x => x.id === 'p')
    expect(p.position).toEqual({ x: 2, y: 3, z: 4 })
    expect(p.rotation.y).toBeCloseTo(0.5, 4)
    expect(p.attach).toBeUndefined()
  })
})
