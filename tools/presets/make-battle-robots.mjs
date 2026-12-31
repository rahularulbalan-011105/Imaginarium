// Writes the eight Battle Robots starter projects to public/presets/.
//
//   node tools/presets/make-battle-robots.mjs
//   node tools/thumbs/render-preset-thumbs.cjs battle-robot-<name>   (dev server running)
//
// Every part is one of the editor's own shapes (or its Wheel part), so it can be
// selected, moved, turned and resized. Models only: no motors, joints or code.
// Sizes are scene units (1 = 1 cm), Y up, the robot faces −Z and stands on y = 0.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'presets')
const STAMP = '2026-12-21T00:00:00.000Z'
const HALF_PI = Math.PI / 2
const DARK = '#2b303a', STEEL = '#c3cad3', GREY = '#6b7280', TYRE = '#1f2328'

const r = (n) => Math.round(n * 10000) / 10000
const vec = ([x, y, z]) => ({ x: r(x), y: r(y), z: r(z) })

/** One robot's parts list, with a helper per kind of shape. */
function robot() {
  const parts = []
  const add = (type, name, position, scale, color, extra = {}) => {
    const { rotation = [0, 0, 0], material = 'standard', ...rest } = extra
    parts.push({ name, type, position: vec(position), rotation: vec(rotation), scale: vec(scale), color, material, visible: true, ...rest })
  }
  // Sizes below are full width / height / length; a shape at scale 1 is 2 units across.
  const box = (name, at, [w, h, d], color, extra) => add('box', name, at, [w / 2, h / 2, d / 2], color, extra)
  // Round bar along an axis.
  const turn = { x: [0, 0, HALF_PI], y: [0, 0, 0], z: [HALF_PI, 0, 0] }
  const cyl = (name, at, radius, length, axis, color, extra = {}) =>
    add('cylinder', name, at, [radius, length / 2, radius], color, { rotation: turn[axis], ...extra })
  // Slope whose low edge points to the front (−Z).
  const wedge = (name, at, [w, h, d], color, extra = {}) =>
    add('wedge', name, at, [d / 2, h / 2, w / 2], color, { rotation: [0, HALF_PI, 0], ...extra })
  const wheel = (name, at, diameter, width, rim = '#d1d5db') =>
    add('wheel', name, at, [1, 1, 1], rim, { wheelDiameter: diameter, wheelWidth: width, tyreColor: TYRE })
  const dome = (name, at, radius, color) => add('half_sphere', name, at, [radius / 1.2, radius / 1.2, radius / 1.2], color)
  const metal = { material: 'metallic' }
  return { parts, box, cyl, wedge, wheel, dome, metal }
}

const SIDES = [['Left', -1], ['Right', 1]]

/** Open-tray chassis: floor, four walls and a removable top armour deck. */
function chassis(m, { width, length, color, deck }) {
  m.box('Chassis floor', [0, 0.9, 0], [width, 0.4, length], DARK)
  for (const [side, s] of SIDES) m.box(`${side} side armour`, [s * (width / 2 - 0.25), 2.1, 0], [0.5, 2, length], color)
  m.box('Front wall', [0, 2.1, -length / 2 + 0.25], [width - 1, 2, 0.5], color)
  m.box('Rear wall', [0, 2.1, length / 2 - 0.25], [width - 1, 2, 0.5], color)
  m.box('Top armour deck', [0, 3.3, 0], [width, 0.4, length], deck)
  // deck screws and a status light
  let n = 0
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    m.cyl(`Deck screw ${++n}`, [x * (width / 2 - 0.6), 3.6, z * (length / 2 - 0.6)], 0.25, 0.2, 'y', STEEL, m.metal)
  }
  m.dome('Status light', [0, 3.75, length / 2 - 1.2], 0.5, '#22c55e')
}

/** One wheel with its hub cap on each side, at every z given. */
function wheels(m, { width, zs, diameter = 3.4, thick = 1.3, rim }) {
  const names = zs.length > 1 ? ['Front', 'Rear'] : ['Drive']
  const x = width / 2 + thick / 2 + 0.2
  zs.forEach((z, i) => {
    for (const [side, s] of SIDES) {
      const label = `${names[i]} ${side.toLowerCase()} wheel`
      m.wheel(label, [s * x, diameter / 2, z], diameter, thick, rim)
      m.cyl(`${label} hub cap`, [s * (x + thick / 2 + 0.15), diameter / 2, z], 0.45, 0.3, 'x', STEEL, m.metal)
    }
  })
}

const BUILDS = {
  'battle-robot-wedge': ['Wedge Bot', (m) => {
    const width = 8, length = 11
    chassis(m, { width, length, color: '#f2b705', deck: '#374151' })
    wheels(m, { width, zs: [-2.8, 2.8] })
    m.wedge('Front wedge', [0, 1.6, -8], [10.8, 2.9, 5], '#f2b705')
    m.box('Wedge lip', [0, 0.2, -10.6], [10.8, 0.2, 0.6], STEEL, m.metal)
    for (const [side, s] of SIDES) {
      m.box(`${side} wheel guard`, [s * 4.9, 3.75, 0], [2, 0.3, 9], DARK)
      m.box(`${side} deck stripe`, [s * 2, 3.55, -0.5], [0.8, 0.1, 7], DARK)
    }
    m.wedge('Rear slope', [0, 4.25, 3], [5, 1.5, 3], '#f2b705', { rotation: [0, -HALF_PI, 0] })
  }],

  'battle-robot-vertical-spinner': ['Vertical Spinner Bot', (m) => {
    const width = 8, length = 10
    chassis(m, { width, length, color: '#dc2626', deck: '#7f1d1d' })
    wheels(m, { width, zs: [-1.2, 3], rim: '#f3f4f6' })
    for (const [side, s] of SIDES) m.box(`${side} disc support`, [s * 1.6, 1.9, -7], [0.7, 1.6, 4.4], DARK)
    m.cyl('Spinner disc', [0, 3, -8.2], 2.7, 0.9, 'x', STEEL, m.metal)
    m.cyl('Disc axle', [0, 3, -8.2], 0.4, 4.4, 'x', GREY, m.metal)
    m.cyl('Disc centre cap', [0, 3, -8.2], 1, 1.2, 'x', '#dc2626')
    m.box('Upper disc tooth', [0, 5.8, -8.2], [0.9, 0.8, 1], DARK)
    m.box('Lower disc tooth', [0, 0.55, -8.2], [0.9, 0.5, 1], DARK)
    for (const [side, s] of SIDES) m.wedge(`${side} front skirt`, [s * 3.3, 1.2, -6], [1.6, 2, 2], '#dc2626')
    m.box('Rear motor cover', [0, 4.1, 1.8], [4, 1.2, 3], DARK)
  }],

  'battle-robot-horizontal-spinner': ['Horizontal Spinner Bot', (m) => {
    const width = 9, length = 10
    chassis(m, { width, length, color: '#2563eb', deck: '#1e3a8a' })
    wheels(m, { width, zs: [-2.6, 2.6] })
    m.cyl('Spinner mount', [0, 4, -1], 1.6, 1, 'y', DARK)
    m.cyl('Spinner shaft', [0, 4.9, -1], 0.5, 1, 'y', STEEL, m.metal)
    m.box('Spinner bar', [0, 5.6, -1], [15, 0.6, 1.6], STEEL, m.metal)
    for (const [side, s] of SIDES) m.box(`${side} bar tip`, [s * 7.2, 5.6, -1.5], [1.2, 1, 2.2], '#f97316')
    m.cyl('Bar cap', [0, 6.15, -1], 0.9, 0.5, 'y', '#f97316')
    for (const [side, s] of SIDES) m.wedge(`${side} front wedge`, [s * 2.4, 1.5, -6.2], [3.4, 2.6, 2.4], '#2563eb')
    m.box('Rear bumper', [0, 1.5, 5.4], [9, 1, 0.8], DARK)
  }],

  'battle-robot-lifter': ['Lifter Bot', (m) => {
    const width = 8, length = 11
    chassis(m, { width, length, color: '#16a34a', deck: '#14532d' })
    wheels(m, { width, zs: [-3, 3] })
    for (const [side, s] of SIDES) {
      m.box(`${side} fork`, [s * 2.4, 0.45, -8.2], [1, 0.4, 5.6], STEEL, m.metal)
      m.wedge(`${side} fork tip`, [s * 2.4, 0.45, -11.8], [1, 0.4, 1.6], STEEL, m.metal)
      m.box(`${side} lift arm`, [s * 2.4, 2.8, -4.6], [0.7, 0.7, 7.4], '#facc15', { rotation: [-0.62, 0, 0] })
      m.box(`${side} pivot bracket`, [s * 2.4, 4.3, -1.4], [1, 1.6, 1.6], DARK)
    }
    m.cyl('Arm pivot', [0, 4.7, -1.6], 0.45, 6.6, 'x', GREY, m.metal)
    m.box('Fork cross bar', [0, 0.65, -5.8], [6, 0.8, 0.6], DARK)
    m.box('Rear counterweight', [0, 4.1, 3], [5, 1.2, 2.6], DARK)
  }],

  'battle-robot-flipper': ['Flipper Bot', (m) => {
    const width = 9, length = 11
    chassis(m, { width, length, color: '#ea580c', deck: '#431407' })
    wheels(m, { width, zs: [-3, 3], rim: '#fed7aa' })
    m.box('Flipper plate', [0, 5.5, -2.1], [7, 0.45, 9], STEEL, { rotation: [0.4, 0, 0], material: 'metallic' })
    m.cyl('Flipper hinge', [0, 3.8, 2.2], 0.45, 7.6, 'x', GREY, m.metal)
    for (const [side, s] of SIDES) {
      m.box(`${side} hinge block`, [s * 3.9, 3.9, 2.2], [0.8, 1, 1.4], DARK)
      m.cyl(`${side} support sleeve`, [s * 2.2, 4.1, -1.6], 0.55, 1.4, 'y', DARK)
      m.cyl(`${side} support rod`, [s * 2.2, 5, -1.6], 0.3, 1, 'y', STEEL, m.metal)
      m.wedge(`${side} front wedge`, [s * 3, 1.5, -6.7], [2.6, 2.6, 2.4], '#ea580c')
    }
    m.box('Front lip', [0, 0.4, -6], [3.4, 0.4, 1], DARK)
  }],

  'battle-robot-drum': ['Drum Bot', (m) => {
    const width = 9, length = 10
    chassis(m, { width, length, color: '#7c3aed', deck: '#3b0764' })
    wheels(m, { width, zs: [-2.4, 2.8] })
    for (const [side, s] of SIDES) m.box(`${side} drum cheek`, [s * 3.9, 2, -6.8], [0.8, 3, 3.8], '#7c3aed')
    const y = 2.1, z = -7.2, radius = 1.7
    m.cyl('Drum', [0, y, z], radius, 6.6, 'x', GREY, m.metal)
    m.cyl('Drum axle', [0, y, z], 0.4, 9.4, 'x', STEEL, m.metal)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2, x = i % 2 ? 1.6 : -1.6
      m.box(`Drum tooth ${i + 1}`, [x, y + Math.cos(a) * radius, z + Math.sin(a) * radius], [1.6, 0.6, 0.6], '#facc15', { rotation: [a, 0, 0] })
    }
    m.box('Deck vent', [0, 3.6, 0], [3.6, 0.2, 2.4], GREY)
    m.cyl('Antenna', [3.4, 4.9, 3.6], 0.1, 2.8, 'y', DARK)
  }],

  'battle-robot-tracked': ['Tracked Battle Bot', (m) => {
    const width = 8, length = 12
    chassis(m, { width, length, color: '#4d7c0f', deck: '#365314' })
    for (const [side, s] of SIDES) {
      const x = s * 5.3
      m.box(`${side} track top`, [x, 3.4, 0], [2, 0.4, length], TYRE)
      m.box(`${side} track bottom`, [x, 0.4, 0], [2, 0.4, length], TYRE)
      for (const [end, e] of [['front', -1], ['rear', 1]]) {
        m.cyl(`${side} track ${end} roller`, [x, 1.9, e * (length / 2)], 1.7, 2, 'x', TYRE)
        m.cyl(`${side} ${end} roller cap`, [x + s * 1.1, 1.9, e * (length / 2)], 0.6, 0.3, 'x', STEEL, m.metal)
      }
      for (let i = 0; i < 3; i++) m.wheel(`${side} road wheel ${i + 1}`, [x, 1.9, -3 + i * 3], 2.6, 1.4, '#a3a380')
      for (let i = 0; i < 9; i++) {
        const z = -5.6 + i * 1.4
        m.box(`${side} top cleat ${i + 1}`, [x, 3.72, z], [2.2, 0.25, 0.5], DARK)
        m.box(`${side} bottom cleat ${i + 1}`, [x, 0.12, z], [2.2, 0.24, 0.5], DARK)
      }
      m.box(`${side} track guard`, [x, 4.2, 0], [2.4, 0.25, 9], '#4d7c0f')
    }
    m.wedge('Front glacis', [0, 2.1, -7], [7.4, 2.2, 2], '#4d7c0f')
    m.cyl('Sensor turret', [0, 4.1, -0.5], 2, 1.2, 'y', '#365314')
    m.dome('Turret dome', [0, 5.3, -0.5], 1.6, '#84cc16')
    m.box('Camera lens', [0, 4.1, -2.5], [1, 0.6, 0.4], '#38bdf8')
  }],

  'battle-robot-four-wheel': ['Four-Wheel Battle Bot', (m) => {
    const width = 7, length = 11
    chassis(m, { width, length, color: '#0891b2', deck: '#164e63' })
    wheels(m, { width, zs: [-4, 4], diameter: 4.6, thick: 2, rim: '#fbbf24' })
    for (const [end, e] of [['Front', -1], ['Rear', 1]]) {
      m.box(`${end} bumper`, [0, 1.8, e * 6.4], [6.4, 1.4, 0.8], DARK)
      for (const [side, s] of SIDES) m.box(`${end} ${side.toLowerCase()} bumper mount`, [s * 2, 1.8, e * 5.8], [0.6, 0.6, 0.8], GREY)
    }
    m.wedge('Nose armour', [0, 4.2, -3.8], [6, 1.4, 3], '#0891b2')
    m.box('Cabin armour', [0, 4.5, 0.4], [5, 2, 5], '#0891b2')
    for (const [side, s] of SIDES) {
      m.box(`${side} window`, [s * 2.55, 4.7, 0.4], [0.15, 0.9, 3], '#0f172a')
      m.cyl(`${side} roll bar post`, [s * 2.4, 6, 2.6], 0.25, 1.2, 'y', STEEL, m.metal)
      m.cyl(`${side} headlight`, [s * 2.4, 2.3, -6.9], 0.5, 0.3, 'z', '#fef08a')
    }
    m.cyl('Roll bar', [0, 6.6, 2.6], 0.25, 5.3, 'x', STEEL, m.metal)
  }],
}

// Every part is bonded to the first one (the chassis floor), so the editor, the
// lobby and the arena all see ONE robot. Without bonds each part is its own
// "robot" and the arena shows a lone chassis plate. relativeMatrix = parent⁻¹ × child,
// the same convention the editor's own Attach uses.
const worldOf = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
  new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
function bondsFor(objects) {
  const [root, ...rest] = objects
  const inv = worldOf(root).invert()
  const bonds = {}
  for (const o of rest) {
    const id = `${o.id}-bond`
    bonds[id] = { id, parentId: root.id, childId: o.id, relativeMatrix: inv.clone().multiply(worldOf(o)).toArray(), contactLocalNormal: null, contactLocalCenter: null }
  }
  return bonds
}

for (const [file, [label, build]] of Object.entries(BUILDS)) {
  const m = robot()
  build(m)
  const objects = m.parts.map((p, i) => ({ id: `${file}-${i + 1}`, ...p, metadata: { createdAt: STAMP, updatedAt: STAMP } }))
  writeFileSync(join(OUT, `${file}.json`), JSON.stringify({
    projectId: file,
    name: label,
    version: '1.1',
    settings: { gridVisible: true, axesVisible: true },
    electronics: { connections: {}, code: '', attachments: {}, blocksJson: null, blocksCode: null },
    surface: { patches: {} },
    rigid: { bonds: bondsFor(objects) },
    joints: { joints: {} },
    robots: { blueprints: {} },
    physics: { version: 1, customGravity: -9.80665 },
    objects,
  }) + '\n')
  console.log(`${file}.json  ${objects.length} parts`)
}
