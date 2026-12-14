// Wheeled robots on real physics: a DC motor spins its wheel joint and the
// wheel's grip on the ground moves the car (nothing slides the chassis). Built
// from a CAD-style scene the way the editor builds one: a chassis, BO motors
// with their shaft pivot, a Wheel part attached into each pivot.
import { describe, it, expect, vi } from 'vitest'
import * as THREE from 'three'

vi.mock('../../src/managers/ObjectManager.js', () => ({ objectManager: { getMesh: () => null } }))
vi.mock('../../src/utils/utmTracking.js', () => ({ trackEvent: () => {}, setLoginEmail: () => {} }))

const { buildGraphFromScene } = await import('../../src/managers/physics/robotics/sceneGraph.js')
const { validateGraph } = await import('../../src/managers/physics/robotics/PhysicsGraph.js')
const { makeWorld, seconds } = await import('./helpers.js')
const { MOTOR_IDS, MOTORS } = await import('../../src/utils/motors.js')

const R_WHEEL = 1.7, W_WHEEL = 1.3

function boxMesh(id, w, h, d, pos) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial())
  m.position.set(pos.x, pos.y, pos.z)
  m.userData.id = id
  return m
}

/** A motor like electronicsFactory builds: body + a world-aligned pivot at the shaft tip, axle along X. */
function motorMesh(id, pos, side) {
  const root = new THREE.Group()
  root.userData.id = id
  root.position.set(pos.x, pos.y, pos.z)
  root.add(new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 0.8), new THREE.MeshBasicMaterial()))
  const pivot = new THREE.Group()
  pivot.position.set(side * 0.7, 0, 0)
  root.add(pivot)
  root.userData.rotorGroup = pivot
  root.userData.rotorAxis = 'x'
  return root
}

/** A Wheel part: axle = its local X (like geometryFactory.createWheelParts). */
function wheelMesh(id, pos) {
  const root = new THREE.Group()
  root.userData.id = id
  root.position.set(pos.x, pos.y, pos.z)
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(R_WHEEL, R_WHEEL, W_WHEEL, 24), new THREE.MeshBasicMaterial())
  tyre.rotation.z = Math.PI / 2
  root.add(tyre)
  return root
}

/** Car facing −Z: motors on ±X, wheels on their shafts. '4wd', or '2wd' + two ball casters. */
function buildCar(kind = '4wd', motorType = 'motor_bo', motorChoice = 'standard', weightKg = null) {
  const scene = new THREE.Scene()
  const meshes = new Map(), objects = [], attachments = {}
  const add = (obj, mesh) => { scene.add(mesh); meshes.set(obj.id, mesh); objects.push(obj) }
  const yAxle = R_WHEEL + 0.02
  // A chassis PLATE (like an acrylic robot base), not a solid block.
  add({ id: 'chassis', type: 'box', scale: { x: 2, y: 0.15, z: 3 } }, boxMesh('chassis', 4, 0.3, 6, { x: 0, y: yAxle + 0.55, z: 0 }))
  const motors = []
  const layout = kind === '2wd' ? [[0, -1, 0], [1, 1, 0]] : [[0, -1, -2], [1, 1, -2], [2, -1, 2], [3, 1, 2]]
  if (kind === '2wd') {
    for (const [i, cz] of [[0, -2.4], [1, 2.4]]) {
      const top = yAxle + 0.4, bottom = 0.06      // ball just clear of the floor: the wheels carry the car
      add({ id: `c${i}`, type: 'caster' }, boxMesh(`c${i}`, 0.8, top - bottom, 0.8, { x: 0, y: (top + bottom) / 2, z: cz }))
    }
  }
  for (const [i, sx, sz] of layout) {
    const m = motorMesh(`m${i}`, { x: sx * 1.6, y: yAxle + 0.2, z: sz }, sx)
    add({ id: `m${i}`, type: motorType, physics: { motor: motorChoice, ...(weightKg ? { mass: weightKg } : {}) } }, m)
    motors.push({ id: `m${i}`, side: sx })
    scene.updateMatrixWorld(true)
    const w = wheelMesh(`w${i}`, { x: sx * 2.95, y: yAxle, z: sz })
    m.userData.rotorGroup.attach(w)
    meshes.set(`w${i}`, w)
    objects.push({ id: `w${i}`, type: 'wheel', wheelDiameter: 2 * R_WHEEL, wheelWidth: W_WHEEL, scale: { x: 1, y: 1, z: 1 } })
    attachments[`w${i}`] = `m${i}`
  }
  scene.updateMatrixWorld(true)
  const objectMgr = { getMesh: (id) => meshes.get(id) ?? null }
  const topLevel = objects.filter(o => !attachments[o.id])
  const { graph } = buildGraphFromScene({
    objects: topLevel, allObjects: objects, objectMgr, attachments, bonds: [], joints: [], rootId: 'chassis',
    robotConfig: { forwardVector: { x: 0, y: 0, z: -1 } },
  })
  return { graph, motors }
}

const yawOf = (q) => new THREE.Euler().setFromQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w), 'YXZ').y

async function drive(left, right, secs = 2, kind = '4wd', motorType = 'motor_bo', motorChoice = 'standard') {
  const { graph, motors } = buildCar(kind, motorType, motorChoice)
  const { rt } = await makeWorld()
  const robot = rt.addRobot(graph)
  rt.run(seconds(rt, 0.6))                               // settle on the wheels
  const p0 = { ...robot.basePose().p }, yaw0 = yawOf(robot.basePose().q)
  for (const m of motors) robot.setMotorCommand(m.id, m.side < 0 ? left : right)
  rt.run(seconds(rt, secs))
  const p = robot.basePose().p
  return { robot, graph, dz: p.z - p0.z, dx: p.x - p0.x, yaw: yawOf(robot.basePose().q) - yaw0, y: p.y }
}

describe('wheeled robot on real physics', () => {
  it('builds round wheels on powered motor joints and no legs', async () => {
    const { graph } = buildCar()
    expect(validateGraph(graph)).toEqual([])
    expect(graph.actuators.filter(a => a.kind === 'motor')).toHaveLength(4)
    expect(graph.joints.filter(j => j.type === 'continuous')).toHaveLength(4)
    const wheelCols = graph.links.flatMap(l => l.colliders).filter(c => c.wheel)
    expect(wheelCols).toHaveLength(4)
    expect(wheelCols[0].radius).toBeCloseTo(R_WHEEL, 1)
    expect(graph.locomotion.type).toBe('wheels')
    const { rt } = await makeWorld()
    const robot = rt.addRobot(graph)
    expect(robot.legs).toHaveLength(0)
  })

  it('stays put with the motors off', async () => {
    const r = await drive(0, 0, 1.5)
    expect(Math.hypot(r.dx, r.dz)).toBeLessThan(0.3)
  })

  it('both motors forward → drives forward (−Z) on its wheels', async () => {
    const r = await drive(200, 200, 2)
    expect(r.dz).toBeLessThan(-3)                 // moved forward a real distance
    expect(Math.abs(r.dx)).toBeLessThan(Math.abs(r.dz) * 0.2)
    expect(Math.abs(r.yaw)).toBeLessThan(0.25)    // straight
    expect(r.y).toBeGreaterThan(R_WHEEL)          // still on its wheels
  })

  it('both motors backward → reverses', async () => {
    const r = await drive(-200, -200, 2)
    expect(r.dz).toBeGreaterThan(3)
  })

  it('2 wheels + caster: drives forward', async () => {
    const r = await drive(200, 200, 2, '2wd')
    expect(r.dz).toBeLessThan(-3)
    expect(Math.abs(r.yaw)).toBeLessThan(0.25)
  })

  it('2 wheels + caster: left forward, right backward → spins on the spot', async () => {
    const r = await drive(220, -220, 2, '2wd')
    expect(Math.abs(r.yaw)).toBeGreaterThan(0.6)
    expect(Math.hypot(r.dx, r.dz)).toBeLessThan(2.5)
  })

  it('all motor choices drive both supported wheeled layouts and preserve signed direction', async () => {
    for (const kind of ['2wd', '4wd']) {
      for (const choice of MOTOR_IDS) {
        const forward = await drive(200, 200, 1.2, kind, 'motor_bo', choice)
        const reverse = await drive(-200, -200, 1.2, kind, 'motor_bo', choice)
        expect(forward.dz, `${kind}/${choice} forward`).toBeLessThan(-0.4)
        expect(reverse.dz, `${kind}/${choice} reverse`).toBeGreaterThan(0.4)
      }
    }
  }, 120_000)

  it('every supported continuous motor component carries each selected motor rating into physics', async () => {
    const types = ['motor', 'motor_bo', 'motor_dc', 'dc_motor', 'motor_enc', 'servo_cr']
    for (const type of types) for (const choice of MOTOR_IDS) {
      const { graph } = buildCar('2wd', type, choice)
      const actuator = graph.actuators.find(a => a.componentId === 'm0')
      expect(actuator, `${type}/${choice} actuator`).toBeTruthy()
      expect(actuator.spec.speedMul).toBe(MOTORS[choice].speed)
      expect(actuator.spec.torqueMul).toBe(MOTORS[choice].torque)
      const { rt } = await makeWorld()
      const robot = rt.addRobot(graph)
      expect(robot.motors.get('m0').model.omega0, `${type}/${choice} speed`).toBeGreaterThan(0)
      expect(robot.motors.get('m0').model.stallNm, `${type}/${choice} torque`).toBeGreaterThan(0)
      rt.dispose()
    }
  }, 120_000)

  it('Light, Normal, Heavy, and Ultra weights become the motor component mass in the physics graph', () => {
    for (const mass of [0.5, 1, 1.5, 2]) {
      const { graph } = buildCar('2wd', 'motor_bo', 'standard', mass)
      const collider = graph.links.flatMap(l => l.colliders).find(c => c.objectId === 'm0')
      expect(collider.mass).toBeCloseTo(mass + 0, 8)
    }
  })
})
