// Browser-side half of tools/thumbs/render-thumbs.cjs: build each part exactly
// as the editor does (electronicsFactory / GLB cache), frame it from a fixed
// three-quarter view and return a transparent WebP thumbnail per part.
// Runs inside the Vite dev server so `three` and the app modules resolve as in
// the app.
import * as THREE from 'three'
import * as F from '../../src/utils/electronicsFactory.js'
import { COMPONENT_VARIANTS } from '../../src/utils/componentVariants.js'
import { ensureModels, cloneModel, modelKeyOf } from '../../src/utils/modelLoader.js'
import { createGeometry, createMaterial } from '../../src/utils/geometryFactory.js'
import { SHAPE_COLORS } from '../../src/utils/shapeColors.js'
import { isNonPhysical } from '../../src/managers/physics/robotics/sceneGraph.js'
import { createSpurGearGeometry, createBoltGroup, createScrewGroup } from '../../src/utils/geometryFactory.js'
import { buildRoundGroup } from '../../src/managers/ObjectManager.js'
import { WHEEL_DEFAULTS, WHEEL_TYRE_COLOR, WHEEL_RIM_COLOR, CASTER_DEFAULTS, CASTER_BALL_COLOR, CASTER_BODY_COLOR } from '../../src/utils/wheels.js'

const BUILDERS = {
  arduino: F.createArduinoGroup, subo: F.createSuboGroup, esp32: F.createEsp32Group,
  ultrasonic: F.createUltrasonicGroup, ir_sensor: F.createIRSensorGroup, gas_sensor: F.createGasSensorGroup,
  color_sensor: F.createColorSensorGroup, ldr_sensor: F.createLDRGroup, dht11: F.createDHT11Group,
  oled: F.createOLEDGroup, tft28: F.createTft28Group,
  servo: F.createServoGroup, motor_dc: F.createMotorDCGroup, motor_bo: F.createMotorBOGroup,
  motor_enc: F.createEncoderMotorGroup, servo_cr: F.createContinuousServoGroup, gripper: F.createGripperGroup,
  stepper: F.createStepperGroup, led: () => F.createLEDGroup('#ef4444'), buzzer: F.createBuzzerGroup,
  l298n: F.createL298NGroup, pca9685: F.createPca9685Group, uln2003: F.createUln2003Group,
}
// Variant cards must show their own model and scale. This mirrors the models
// and size overrides used when each variant is placed in the scene.
for (const variant of Object.keys(COMPONENT_VARIANTS)) {
  const def = COMPONENT_VARIANTS[variant]
  if (['n20', 'n20_enc', 'metal_gear', 'metal_gear_enc'].includes(variant)) {
    BUILDERS[variant] = () => F.createGearMotorGroup(variant)
  } else {
    BUILDERS[variant] = () => {
      const group = variant.includes('servo') || ['sg90', 'mg996r', 'ds3218', 'ds3235', 'fs90r'].includes(variant)
        ? (def.base === 'servo_cr' ? F.createContinuousServoGroup() : F.createServoGroup())
        : variant.endsWith('_enc') ? F.createEncoderMotorGroup() : F.createMotorBOGroup({ single: variant === 'bo_single' })
      const s = def.scale ?? 1
      group.scale.setScalar(s)
      return group
    }
  }
}
for (const type of ['pir_sensor', 'flame_sensor', 'soil_moisture', 'rain_sensor', 'sound_sensor', 'touch_sensor', 'bmp280', 'accelerometer', 'gyroscope', 'hall_sensor']) {
  BUILDERS[type] = () => F.createModuleSensorGroup(type)
}
const SHAPES = ['box', 'cylinder', 'sphere', 'cone', 'rectprism', 'torus', 'capsule', 'tetrahedron', 'octahedron', 'dodecahedron', 'prism', 'hexagon', 'pyramid', 'pentpyramid', 'plane',
  'icosahedron', 'half_sphere', 'round_roof', 'wedge', 'tube', 'polygon', 'paraboloid', 'star_shape', 'heart']
for (const t of SHAPES) BUILDERS['shape_' + t] = () => {
  const m = new THREE.Mesh(createGeometry(t), createMaterial(SHAPE_COLORS[t]))
  if (t === 'plane') m.rotation.x = -Math.PI / 2
  return m
}
// Scribble: a freehand loop drawn as a thick stroke.
BUILDERS.shape_scribble = () => {
  const pts = Array.from({ length: 60 }, (_, i) => { const t = (i / 59) * Math.PI * 3.2; return new THREE.Vector3(Math.cos(t) * (0.6 + t * 0.12), Math.sin(t * 1.3) * 0.15, Math.sin(t) * (0.6 + t * 0.12) - 0.3) })
  return new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 160, 0.12, 10), createMaterial(SHAPE_COLORS.scribble ?? '#f97316'))
}
// Battle chassis (Design → Library), at the proportions they are added with.
for (const [name, type, scale] of [['box', 'box', [1.4, 0.6, 1.8]], ['wedge', 'wedge', [1.8, 0.6, 1.4]], ['long', 'box', [1.0, 0.6, 2.6]], ['low', 'box', [1.6, 0.35, 2.0]], ['wide', 'box', [2.2, 0.6, 1.6]]]) {
  BUILDERS['chassis_' + name] = () => {
    const m = new THREE.Mesh(createGeometry(type), createMaterial(SHAPE_COLORS[type]))
    m.scale.set(...scale)
    return m
  }
}
// Mechanical parts (Build → Mechanical), with the same defaults sceneStore gives them.
const MECH_GREY = '#9ca3af'
const wheel = (extra = {}) => buildRoundGroup({ id: 'thumb', type: 'wheel', color: WHEEL_RIM_COLOR, material: 'standard', ...WHEEL_DEFAULTS, tyreColor: WHEEL_TYRE_COLOR, ...extra })
Object.assign(BUILDERS, {
  mech_wheel: () => wheel(),
  'mech_mecanum-A': () => wheel({ wheelStyle: 'mecanum', rollerHand: 'A', color: '#ffd23f', tyreColor: '#1c1d21' }),
  'mech_mecanum-B': () => wheel({ wheelStyle: 'mecanum', rollerHand: 'B', color: '#ffd23f', tyreColor: '#1c1d21' }),
  mech_caster: () => buildRoundGroup({ id: 'thumb', type: 'caster', color: CASTER_BODY_COLOR, material: 'standard', ...CASTER_DEFAULTS, ballColor: CASTER_BALL_COLOR }),
  mech_gear: () => new THREE.Mesh(createSpurGearGeometry({ teeth: 12, module: 0.25, faceWidth: 0.5 }), createMaterial(MECH_GREY, 'metallic')),
  mech_bolt: () => createBoltGroup(MECH_GREY),
  mech_screw: () => createScrewGroup(MECH_GREY),
  mech_star: () => new THREE.Mesh(createGeometry('star'), createMaterial(MECH_GREY, 'metallic')),
})
const WEAPONS = ['weapon_autocannon', 'weapon_shotgun', 'weapon_rocket', 'weapon_flame']
// These catalog entries intentionally share a physical model (size/behavior
// variants, or the same MPU6050 board). Use different true three-quarter views
// so the picker does not repeat the exact same thumbnail for each entry.
const VIEW_DIRECTIONS = {
  motor_bo: [1, 0.12, -1.25], bo_single: [1, 0.12, -1.25],   // side on: one shaft or two
  sg90: [1, 0.85, -1.25], mg996r: [-1, 0.95, 1.2],
  ds3218: [1, 1.0, 1.0], ds3235: [-1, 0.8, -1.2], fs90r: [-1, 0.9, 1.25],
  accelerometer: [-1, 0.9, 1.25], gyroscope: [1, 0.9, -1.25],
  neopixel_strip_4: [0, 1.2, 1], neopixel_strip_20: [0, 1.2, 1],
}

export async function renderThumbs(size = 160, only = null) {
  // Every catalogue component has a procedural Three.js model. Render those
  // models into the same image set as the built-in electronics so every card
  // in the merged Electronics library has a real part thumbnail.
  const { default: catalogue } = await import('../../src/parts/catalog/index.js')
  for (const part of catalogue) {
    if (!BUILDERS[part.type] && !WEAPONS.includes(part.type)) {
      BUILDERS[part.type] = () => part.build({ ...part.props })
    }
  }
  const keys = only ?? [...Object.keys(BUILDERS), ...WEAPONS]
  const modelKey = (k) => COMPONENT_VARIANTS[k]?.base ?? modelKeyOf(k)
  await ensureModels([...new Set(keys.filter((k) => !k.startsWith('shape_') && !k.startsWith('chassis_')).map(modelKey))])

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(1)
  renderer.setSize(size, size)
  renderer.setClearColor(0x000000, 0)
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js')
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.6
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8c4d6, 1.6))
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(4, 8, 6); scene.add(key)
  const rim = new THREE.DirectionalLight(0xffffff, 0.5); rim.position.set(-6, 3, -4); scene.add(rim)
  const camera = new THREE.PerspectiveCamera(28, 1, 0.01, 1000)

  const out = {}
  for (const k of keys) {
    const obj = BUILDERS[k] ? BUILDERS[k]() : cloneModel(modelKeyOf(k))
    if (!obj) continue
    obj.traverse((n) => { if (isNonPhysical(n) || n.isSprite) n.visible = false; if (n.isMesh) n.frustumCulled = false })
    scene.add(obj)
    obj.updateMatrixWorld(true)
    // Frame on the 1st–99th percentile of the vertices, so a stray far-off piece
    // in a GLB (some exports carry one) can't shrink the part to a speck.
    const shown = (n) => { for (let p = n; p; p = p.parent) if (!p.visible) return false; return true }
    const xs = [], ys = [], zs = [], v = new THREE.Vector3()
    obj.traverse((n) => {
      if (!n.isMesh || !shown(n)) return
      const pos = n.geometry.attributes.position
      const step = Math.max(1, Math.floor(pos.count / 4000))
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i).applyMatrix4(n.matrixWorld)
        xs.push(v.x); ys.push(v.y); zs.push(v.z)
      }
    })
    const q = (a, t) => { a.sort((m, n) => m - n); return a[Math.min(a.length - 1, Math.floor(t * a.length))] }
    const box = new THREE.Box3(
      new THREE.Vector3(q(xs, 0.01), q(ys, 0.01), q(zs, 0.01)),
      new THREE.Vector3(q(xs, 0.99), q(ys, 0.99), q(zs, 0.99)))
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    const dir = new THREE.Vector3(...(VIEW_DIRECTIONS[k] ?? [1, 0.9, 1.25])).normalize()
    // The library's fit-to-frame camera normally erases size differences.
    // Preserve the catalogued scale for variants (standard servos and TT gear
    // motors are physically larger than their micro counterparts).
    const variantScale = COMPONENT_VARIANTS[k]?.scale ?? 1
    const detailZoom = k === 'neopixel_strip_4' ? 1.4 : k === 'neopixel_strip_20' ? 3.2 : 1
    const dist = sphere.radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.02 / variantScale / detailZoom
    camera.position.copy(sphere.center).addScaledVector(dir, dist)
    camera.near = dist / 100; camera.far = dist * 10
    camera.updateProjectionMatrix()
    camera.lookAt(sphere.center)
    renderer.render(scene, camera)
    out[k] = renderer.domElement.toDataURL('image/webp', 0.92)
    scene.remove(obj)
  }
  renderer.dispose()
  return out
}
