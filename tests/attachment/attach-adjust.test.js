// Moving / turning a part that is already attached: it works for any attached part
// at any time, in every direction, and never disturbs the others.
import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import { objectManager } from '../../src/managers/ObjectManager.js'
import { sceneManager } from '../../src/managers/SceneManager.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useElectronicsStore } from '../../src/stores/electronicsStore.js'
import { useAttachAdjust, syncAttachAdjust, startAttachAdjust, finishAttachAdjust, chooseAttached, moveAttached, turnAttached } from '../../src/managers/attachAdjust.js'
import { saveShaftPose } from '../../src/managers/shaftAdjust.js'
import { resetBaseline, undo } from '../../src/managers/history/editorDispatch.js'

let scene
beforeEach(() => {
  scene = new THREE.Scene()
  objectManager.scene = scene
  objectManager.objects = new Map()
  objectManager.attachedObjects = new Map()
  useSceneStore.setState({ objects: [], selectedId: null, secondaryId: null, extraIds: [], extraFor: null })
  useRigidStore.setState({ bonds: {} })
  useElectronicsStore.setState({ attachments: {} })
  useAttachAdjust.setState({ job: null })
  const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 100)
  cam.position.set(4, 12, 20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(true)
  sceneManager.camera = cam
})

function add(id, size, [x, y, z], type = 'box') {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial())
  mesh.userData.id = id
  mesh.position.set(x, y, z)
  scene.add(mesh); mesh.updateMatrixWorld(true)
  objectManager.objects.set(id, mesh)
  useSceneStore.setState((s) => ({ objects: [...s.objects, { id, name: id, type, position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } }] }))
  return mesh
}
function bond(parent, child, normal, center) {
  const c = objectManager.getMesh(child)
  const v = (a) => a && { x: a[0], y: a[1], z: a[2] }
  useRigidStore.getState().addBond(parent, child, objectManager.computeChildRelativeMatrix(parent, c.position, c.rotation), v(normal), v(center))
}
const select = (id) => { useSceneStore.getState().selectObject(id); syncAttachAdjust() }
const pos = (id) => objectManager.getMesh(id).getWorldPosition(new THREE.Vector3()).toArray().map((n) => +n.toFixed(4) + 0)
const job = () => useAttachAdjust.getState().job
/** Mesh, store and the per-frame bond pass must all agree. */
function settled() {
  const before = [...objectManager.objects.keys()].map((id) => [id, pos(id), objectManager.getMesh(id).quaternion.toArray()])
  objectManager.propagateAllBonds(useRigidStore.getState().getBonds())
  for (const [id, p, q] of before) {
    expect(pos(id)).toEqual(p)
    objectManager.getMesh(id).quaternion.toArray().forEach((n, i) => expect(n).toBeCloseTo(q[i], 5))
    const o = useSceneStore.getState().objects.find((x) => x.id === id).position
    ;[o.x, o.y, o.z].forEach((n, i) => expect(n).toBeCloseTo(p[i], 3))
  }
}

/** A plate (top at y = 1) with two servos on it and a sensor on the first servo. */
function robot() {
  add('plate', [10, 1, 10], [0, 0.5, 0])
  add('servoA', [1, 1, 1], [-3, 1.5, 0], 'servo')
  bond('plate', 'servoA', [0, 1, 0], [-3, 0.5, 0])
  startAttachAdjust('plate', 'servoA')
  add('servoB', [1, 1, 1], [3, 1.5, 0], 'servo')
  bond('plate', 'servoB', [0, 1, 0], [3, 0.5, 0])
  startAttachAdjust('plate', 'servoB')
  add('sensor', [1, 1, 1], [-3, 2.5, 0], 'ultrasonic')
  bond('servoA', 'sensor', [0, 1, 0], [0, 0.5, 0])
  startAttachAdjust('servoA', 'sensor')
}

describe('which part can be adjusted', () => {
  it('offers every attached part again, after OK and after attaching others', () => {
    robot()
    finishAttachAdjust()
    for (const id of ['servoA', 'servoB', 'sensor', 'servoA']) {
      select(id)
      expect(job()).toMatchObject({ active: id, second: id, open: true })
    }
    select('plate')
    expect(job().active).toBe('plate')
  })
  it('stays available while selected after OK', () => {
    robot(); select('servoB'); finishAttachAdjust(); syncAttachAdjust()
    expect(job()).toMatchObject({ active: 'servoB', open: false })
  })
  it('offers nothing for loose, locked or split parts, or several at once', () => {
    robot()
    add('loose', [1, 1, 1], [0, 5, 0])
    select('loose'); expect(job()).toBeNull()
    useSceneStore.getState().updateObject('servoA', { locked: true })
    select('servoA'); expect(job()).toBeNull()
    useSceneStore.getState().setSelectionList(['servoB', 'loose']); syncAttachAdjust(); expect(job()).toBeNull()
    select('servoB'); expect(job()).not.toBeNull()
    useRigidStore.getState().removeBondsForObject('servoB'); syncAttachAdjust(); expect(job()).toBeNull()
  })
})

describe('moving and turning', () => {
  it.each([['left', [-1, 0, 0]], ['right', [1, 0, 0]], ['up', [0, 1, 0]], ['down', [0, -1, 0]], ['front', [0, 0, 1]], ['back', [0, 0, -1]]])('moves %s, on a top face and on a side face', (dir, d) => {
    robot()
    add('side', [1, 1, 1], [5.5, 3, 0]); bond('plate', 'side', [1, 0, 0], [5, 2.5, 0])
    for (const id of ['servoB', 'side']) {
      const p = pos(id), others = ['plate', 'servoA', 'sensor'].map(pos)
      select(id); moveAttached(dir, 0.5)
      expect(pos(id)).toEqual(p.map((n, i) => n + d[i] * 0.5))
      expect(['plate', 'servoA', 'sensor'].map(pos)).toEqual(others)
      settled()
    }
  })
  it('carries what sits on the part and leaves the rest', () => {
    robot(); select('servoA'); moveAttached('front', 1)
    expect(pos('servoA')).toEqual([-3, 1.5, 1])
    expect(pos('sensor')).toEqual([-3, 2.5, 1])
    expect(pos('servoB')).toEqual([3, 1.5, 0])
    settled()
  })
  it('turns in place even after sliding, picking another part and coming back', () => {
    robot()
    select('servoA'); moveAttached('back', 2)
    select('servoB'); moveAttached('right', 1); turnAttached(30)
    select('servoA'); turnAttached(90)
    expect(pos('servoA')).toEqual([-3, 1.5, -2])
    expect(pos('sensor')).toEqual([-3, 2.5, -2])
    expect(pos('servoB')).toEqual([4, 1.5, 0])
    expect(objectManager.getMesh('servoB').rotation.y).toBeCloseTo(Math.PI / 6)
    expect(objectManager.getMesh('servoA').rotation.y).toBeCloseTo(Math.PI / 2)
    settled()
  })
  it('works for parts joined without picked faces (Stick together)', () => {
    add('plate', [10, 1, 10], [0, 0.5, 0]); add('box', [1, 1, 1], [2, 1.5, 0]); bond('plate', 'box')
    select('box'); turnAttached(45)
    expect(pos('box')).toEqual([2, 1.5, 0])
    moveAttached('left', 1); expect(pos('box')).toEqual([1, 1.5, 0])
    settled()
  })
  it('can move the other half of the joint', () => {
    robot(); select('servoB'); chooseAttached('plate'); syncAttachAdjust()
    expect(job()).toMatchObject({ active: 'plate', second: 'servoB' })
    moveAttached('left', 1)
    expect(pos('plate')).toEqual([-1, 0.5, 0]); expect(pos('servoB')).toEqual([3, 1.5, 0]); expect(pos('servoA')).toEqual([-4, 1.5, 0])
    settled()
  })
  it('never pushes a part under the grid, and keeps the joint', () => {
    robot()
    add('side', [1, 1, 1], [5.5, 0.5, 0]); bond('plate', 'side', [1, 0, 0], [5, 0, 0])
    select('side'); moveAttached('down', 0.5)
    expect(pos('side')[1]).toBeCloseTo(0.5); expect(pos('plate')[1]).toBeCloseTo(1)
    settled()
  })
  it('each step is one undo', () => {
    robot(); resetBaseline(); select('servoB')
    moveAttached('right', 1); moveAttached('right', 1); undo()
    expect(useSceneStore.getState().objects.find((o) => o.id === 'servoB').position.x).toBeCloseTo(4)
  })
})

describe('on a servo horn', () => {
  it('moves and turns the arm again after selecting something else', () => {
    robot()
    const rotor = new THREE.Group(), motor = objectManager.getMesh('servoB')
    motor.add(rotor); motor.userData.rotorGroup = rotor; motor.userData.rotorAxis = 'y'
    add('arm', [2, 0.2, 0.4], [3, 2.2, 0])
    objectManager.reattachAtWorld('arm', 'servoB')
    useElectronicsStore.setState({ attachments: { arm: 'servoB' } }); saveShaftPose('arm')
    select('servoA'); select('arm')
    expect(job()).toMatchObject({ active: 'arm', shaft: true })
    moveAttached('right', 0.5); expect(pos('arm')).toEqual([3.5, 2.2, 0])
    turnAttached(90); expect(pos('arm')).toEqual([3, 2.2, -0.5])
    expect(useSceneStore.getState().objects.find((o) => o.id === 'arm').attach.motorId).toBe('servoB')
    select('servoB'); moveAttached('left', 1); expect(pos('arm')).toEqual([2, 2.2, -0.5])
  })
})
