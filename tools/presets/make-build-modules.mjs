// Writes the eleven Build blocks presets (bases, movers, senses, doers) to public/presets/.
//
//   node tools/presets/make-build-modules.mjs
//   node tools/thumbs/render-preset-thumbs.cjs build-<name>   (dev server running)
//
// Two are bases: complete robots that drive. Nine are modules: each file is a
// module bolted to a small test stand with its own Arduino, so it works when it
// is opened on its own. `module` in the file says which parts are the module,
// where it bolts on, which pins it needs and what blocks it adds, and
// src/utils/buildModules.js uses that to add the same module to a robot.
//
// Real sizes: 1 unit = 1 cm, Y up, the front faces +Z, wheels stand on y = 0.
// Electronics are library parts at their library scale (measured in the editor).
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as THREE from 'three'
import * as Blockly from 'blockly'
import { defineArduinoBlocks } from '../../src/blockly/arduinoBlocks.js'
import { arduinoGenerator } from '../../src/blockly/arduinoGenerator.js'
import { addModuleBlocks } from '../../src/utils/moduleProgram.js'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'presets')
const HALF = Math.PI / 2
const r = (n) => Math.round(n * 10000) / 10000 + 0
const V = (a) => new THREE.Vector3(...a)

// ── the look ────────────────────────────────────────────────────────────────
const PLATE = '#2f6fed', DARK = '#2b303a', STEEL = '#c3cad3', ORANGE = '#f97316', TEAL = '#14b8a6', RUBBER = '#1f2328', SAND = '#f3efe4'

// ── shared sizes ────────────────────────────────────────────────────────────
// Every base and the test stand carry their plate at the same height, so a
// module built on the stand fits any of them without packing.
const AXLE = 3.25                 // a 65 mm wheel
const UNDER = AXLE + 1.2          // the plate sits on the gear motors (24 mm thick)
const TOP = UNDER + 0.6
const STAND = 7                   // plate centre → nose, on the stand and the Easy Base

// Shaft pivots of the library parts, in their own frame (measured in the editor).
const PIVOT = { servo: [0, 1.01, 0.11], motor_bo: [2.56, 2.08, -0.05], motor_enc: [2.56, 2.08, -0.05] }
const MG = 1.69                   // the MG996R is drawn 1.69 × the SG90

/** Rotation that sends the part's own x, y, z axes to these world directions. */
const facing = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(x), V(y), V(z)))
const SHAFT_X = facing([0, 0, 1], [1, 0, 0], [0, 1, 0])      // a servo lying down: shaft to +x, long side upright
const SHAFT_NX = facing([0, 0, -1], [-1, 0, 0], [0, 1, 0])   // the same, shaft to −x
const LENS_DOWN = new THREE.Quaternion().setFromEuler(new THREE.Euler(HALF, 0, 0))
const FLAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-HALF, 0, 0))

/** A project being built: parts, welds, shaft riders and wires, by readable id. */
function build(prefix) {
  const parts = [], bonds = [], riders = {}, wires = []
  const get = (id) => parts.find((p) => p.id === `${prefix}-${id}`)
  const matrix = (p) => new THREE.Matrix4().compose(
    V([p.position.x, p.position.y, p.position.z]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rotation.x, p.rotation.y, p.rotation.z)),
    V([p.scale.x, p.scale.y, p.scale.z]))
  const add = (id, name, type, at, { q = new THREE.Quaternion(), scale = [1, 1, 1], color = '#556677', ...rest } = {}) => {
    const e = new THREE.Euler().setFromQuaternion(q)
    parts.push({
      id: `${prefix}-${id}`, name, type, position: { x: r(at[0]), y: r(at[1]), z: r(at[2]) }, rotation: { x: r(e.x), y: r(e.y), z: r(e.z) },
      scale: { x: r(scale[0]), y: r(scale[1]), z: r(scale[2]) }, color, material: 'standard', visible: true, ...rest,
    })
    return id
  }
  return {
    prefix, parts, bonds, riders, wires, get, add,
    /** Sizes are full width (x), height (y) and depth (z); a box at scale 1 is 2 across. */
    box: (id, name, at, [w, h, d], color, extra) => add(id, name, 'box', at, { scale: [w / 2, h / 2, d / 2], color, ...extra }),
    post: (id, name, at, radius, height, color, extra) => add(id, name, 'cylinder', at, { scale: [radius, height / 2, radius], color, ...extra }),
    /** Weld children to a parent (the parent carries them). */
    weld(parent, ...children) {
      for (const c of children) {
        const p = get(parent), k = get(c)
        bonds.push({ id: `${prefix}-weld-${c}`, parentId: p.id, childId: k.id, relativeMatrix: matrix(p).invert().multiply(matrix(k)).toArray().map(r), contactLocalNormal: null, contactLocalCenter: null })
      }
    },
    /** Put parts on a servo horn or motor shaft: they turn with it. */
    ride(host, ...children) {
      const h = get(host)
      const pivot = matrix(h).multiply(new THREE.Matrix4().makeTranslation(...PIVOT[h.type]))
      for (const c of children) {
        const k = get(c), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3()
        pivot.clone().invert().multiply(matrix(k)).decompose(p, q, s)
        k.attach = { motorId: h.id, position: { x: r(p.x), y: r(p.y), z: r(p.z) }, quaternion: { x: r(q.x), y: r(q.y), z: r(q.z), w: r(q.w) }, scale: { x: r(s.x), y: r(s.y), z: r(s.z) } }
        riders[k.id] = h.id
      }
    },
    wire(a, b) { const f = (s) => `${prefix}-${s}`; wires.push([f(a), f(b)]) },
  }
}

// ── blocks, written short ───────────────────────────────────────────────────
const B = (type, fields, inputs, extra) => ({ type, ...(fields && { fields }), ...(inputs && { inputs: Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, { block: typeof v === 'number' ? num(v) : v }])) }), ...extra })
const num = (NUM) => ({ type: 'math_number', fields: { NUM } })
const get = (v) => B('variables_get', { VAR: v })
const set = (v, to) => B('variables_set', { VAR: v }, { VALUE: to })
const math = (OP, A, C) => B('math_arithmetic', { OP }, { A, B: C })
const is = (OP, A, C) => B('logic_compare', { OP }, { A, B: C })
const either = (A, C) => B('logic_operation', { OP: 'OR' }, { A, B: C })
const both = (A, C) => B('logic_operation', { OP: 'AND' }, { A, B: C })
const between = (X, LO, HI) => B('logic_between', null, { X, LO, HI })
const chain = (list) => list.reduceRight((next, b) => ({ ...b, ...(next && { next: { block: next } }) }), null)
/** when(test, [then…], test, [then…], [else…]) */
function when(...a) {
  const inputs = {}, tests = Math.floor(a.length / 2)
  for (let i = 0; i < tests; i++) { inputs[`IF${i}`] = a[2 * i]; inputs[`DO${i}`] = chain(a[2 * i + 1]) }
  const hasElse = a.length % 2 === 1
  if (hasElse) inputs.ELSE = chain(a[a.length - 1])
  return B('controls_if', null, inputs, { extraState: { ...(tests > 1 && { elseIfCount: tests - 1 }), ...(hasElse && { hasElse: true }) } })
}
const wheels = (left, right) => [set('$left', left), set('$right', right)]
const millis = () => B('arduino_millis')
/** middle + swing × sin(turning angle): a smooth back-and-forth that never waits. */
const sway = (middle, swing, slow, OP = 'sin') => math('ADD', middle, math('MULTIPLY', swing, B('math_trig3', { OP }, { NUM: math('DIVIDE', millis(), slow) })))
const attach = (pin) => B('arduino_servo_attach', { PIN: pin })
const turnTo = (pin, ANGLE) => B('arduino_servo_write', { PIN: pin }, { ANGLE })
const cm = (TRIG, ECHO) => B('part_ultrasonic_cm', { TRIG, ECHO })
const sees = (PIN) => B('part_ir_sees', { PIN })
const print = (VALUE) => B('arduino_serial_print', null, { VALUE })
const text = (TEXT) => B('text', { TEXT })
const serial = () => B('arduino_serial_begin', { BAUD: '9600' })
const led = (STATE) => B('part_led_set', { PIN: 13, STATE })
const pause = (ms) => ({ ...B('arduino_delay', null, { MS: ms }), rank: 99 })
const drive = () => ({ ...B('part_l298n_drive', null, { LEFT: get('$left'), RIGHT: get('$right') }), rank: 90 })
const countDown = (v) => set(v, math('MINUS', get(v), 1))

// ── plates and boards ───────────────────────────────────────────────────────
/** The base plate: the part everything hangs from, with the module mount points. */
const plate = (b, name, width, half, color) =>
  b.box('plate', name, [0, (UNDER + TOP) / 2, 0], [width, TOP - UNDER, 2 * half], color, { front: '+z', mountPoints: { nose: [0, 1, 1], rear: [0, 1, -1], belly: [0, 1, 0] } })

/** Arduino flat on four spacers at the back of the plate (USB to the side). */
function board(b, half) {
  const z = -half + 2.7
  for (const [i, [x, dz]] of [[-2.9, -1.9], [2.9, -1.9], [-2.9, 1.9], [2.9, 1.9]].entries()) b.post(`spacer${i}`, 'Board spacer', [-2.4 + x, TOP + 0.15, z + dz], 0.25, 0.3, STEEL)
  b.add('uno', 'Arduino Uno', 'arduino', [-2.4, TOP + 0.3 + 0.54, z], { q: FLAT })
  b.weld('plate', 'spacer0', 'spacer1', 'spacer2', 'spacer3', 'uno')
}
/** L298N beside the Arduino: ENA 5, IN1 7, IN2 8 (left), ENB 6, IN3 9, IN4 10 (right), as the blocks expect. */
function motorDriver(b, half) {
  b.add('driver', 'Motor driver (L298N)', 'l298n', [3.65, TOP + 0.08, -half + 2.7])
  b.weld('plate', 'driver')
  for (const [pin, to] of [['D5', 'ENA'], ['D7', 'IN1'], ['D8', 'IN2'], ['D6', 'ENB'], ['D9', 'IN3'], ['D10', 'IN4'], ['VIN', '12V'], ['GND1', 'GND']]) b.wire(`uno:${pin}`, `driver:${to}`)
}
/** Gear motor under the plate with a wheel on its shaft. side +1 = left (+x). */
function gearWheel(b, id, name, side, axleZ, along, extra) {
  // Shaft to the side, gearbox end at the axle, the motor can running `along` ±z.
  const q = facing([0, 0, -along], [side, 0, 0], V([0, 0, -along]).cross(V([side, 0, 0])).toArray())
  b.add(`${id}-motor`, `${name} motor`, 'motor_bo', [side * 4.3, AXLE, axleZ + along * 2.56], { q, ...extra })
  b.add(`${id}-wheel`, `${name} wheel`, 'wheel', [side * 7.78, AXLE, axleZ], { color: '#facc15', wheelDiameter: 6.5, wheelWidth: 2.6 })
  b.weld('plate', `${id}-motor`)
  b.ride(`${id}-motor`, `${id}-wheel`)
  const [a, c] = side > 0 ? ['OUT1', 'OUT2'] : ['OUT3', 'OUT4']
  b.wire(`driver:${a}`, `${id}-motor:TERM_A`); b.wire(`driver:${c}`, `${id}-motor:TERM_B`)
}
/** Test stand: the same plate on four feet, with an Arduino. */
function stand(b, { feet = true } = {}) {
  plate(b, 'Test stand', 12, STAND, SAND)
  if (feet) for (const [i, [x, z]] of [[-5.2, -6.2], [5.2, -6.2], [-5.2, 6.2], [5.2, 6.2]].entries()) {
    b.post(`leg${i}`, 'Stand leg', [x, UNDER / 2 + 0.15, z], 0.45, UNDER - 0.3, STEEL)
    b.post(`foot${i}`, 'Rubber foot', [x, 0.15, z], 0.7, 0.3, RUBBER)
    b.weld('plate', `leg${i}`, `foot${i}`)
  }
  // A heavy bench plate: a module that hangs off the edge must not tip the stand when its servos jerk.
  if (feet) b.get('plate').physics = { mass: 0.5 }
  board(b, STAND)
}
/** Stand light: shows what a sensor found. */
function standLight(b) {
  b.post('lamp', 'Light holder', [3.6, TOP + 0.4, -4.3], 0.45, 0.8, DARK)
  b.add('led', 'Signal light', 'led', [3.6, TOP + 1.3, -4.3], { color: '#ef4444' })
  b.weld('plate', 'lamp', 'led')
  b.wire('uno:D13', 'led:ANODE'); b.wire('uno:GND3', 'led:CATHODE')
}

// ── bases ───────────────────────────────────────────────────────────────────
function roverBase() {
  const b = build('rover'), L = 10
  plate(b, 'Rover plate', 12, L, PLATE)
  board(b, L); motorDriver(b, L)
  // Four fixed wheels skid when they turn: strong 1:120 gearboxes and a short wheelbase let them.
  const strong = { gearRatio: 120 }
  gearWheel(b, 'fl', 'Front left', 1, 3.6, 1, strong); gearWheel(b, 'fr', 'Front right', -1, 3.6, 1, strong)
  gearWheel(b, 'bl', 'Back left', 1, -3.6, -1, strong); gearWheel(b, 'br', 'Back right', -1, -3.6, -1, strong)
  b.box('rail-l', 'Left rail', [5.75, TOP + 0.3, 3], [0.5, 0.6, 13.6], DARK); b.box('rail-r', 'Right rail', [-5.75, TOP + 0.3, 3], [0.5, 0.6, 13.6], DARK)
  b.weld('plate', 'rail-l', 'rail-r')
  return { b, program: baseProgram(200, 3000, 1500) }
}
function easyBase() {
  const b = build('easy')
  plate(b, 'Easy plate', 12, STAND, TEAL)
  board(b, STAND); motorDriver(b, STAND)
  gearWheel(b, 'l', 'Left', 1, 0, -1); gearWheel(b, 'r', 'Right', -1, 0, -1)
  // The boards sit at the back, so the robot rides on its wheels and the back caster. The front one
  // hangs 1.2 mm clear, or it could lift the drive wheels off the floor; the back one 0.6 mm, so a
  // Measuring Wheel behind it still presses down.
  for (const [id, name, z, clear] of [['front', 'Front', 4.1, 0.12], ['back', 'Back', -4.1, 0.06]]) {
    b.box(`${id}-pad`, `${name} caster pad`, [0, UNDER - 0.425, z], [3.6, 0.85, 3.6], DARK)
    b.add(`${id}-caster`, `${name} caster`, 'caster', [0, (3.6 + clear) / 2, z], { color: '#b4bfcb', casterHeight: 3.6 - clear, casterBall: 1.6 })
    b.weld('plate', `${id}-pad`); b.weld(`${id}-pad`, `${id}-caster`)
  }
  return { b, program: baseProgram(130, 2500, 900) }
}
/** Drive straight, turn on the spot, again. A sensor module changes left / right before the motors get them. */
const baseProgram = (speed, straight, turn) => ({
  rank: 0, setup: [serial()], bench: [],
  loop: [
    when(is('LT', B('math_modulo', null, { DIVIDEND: millis(), DIVISOR: straight + turn }), straight), wheels(speed, speed), wheels(speed, -speed)),
    drive(), pause(20),
  ],
})

// ── modules (drawn on the stand: nose at z = 7, rear at z = −7) ─────────────
const F = STAND, R = -STAND

function twoJointLeg() {
  const b = build('leg'); stand(b)
  const z = R - 5, hip = 9.6, knee = 5.4
  b.box('post', 'Hip post', [4.2, (UNDER + 11.15) / 2, R - 0.4], [2.4, 11.15 - UNDER, 0.8], DARK)   // on the plate's back edge, clear of the boards
  b.box('beam', 'Hip beam', [4.2, 11.4, (R + z - 0.8) / 2], [2, 0.5, R - (z - 0.8)], DARK)
  b.add('hip', 'Hip servo', 'servo', [4.2, hip, z], { q: SHAFT_X, variant: 'sg90', physics: { mass: 0.009, servo: { preset: 'sg90' } } })
  b.box('thigh', 'Thigh', [5.55, (hip + knee) / 2, z], [0.5, hip - knee + 1.4, 1.3], ORANGE)
  b.add('knee', 'Knee servo', 'servo', [4.75, knee, z], { q: SHAFT_X, variant: 'sg90', physics: { mass: 0.009, servo: { preset: 'sg90' } } })
  b.box('shin', 'Shin', [6.1, 3.7, z], [0.5, 4.4, 1.1], STEEL)
  b.box('shoe', 'Foot', [6.1, 1.3, z + 0.3], [1.3, 0.6, 2.2], RUBBER)
  b.weld('plate', 'post'); b.weld('post', 'beam'); b.weld('beam', 'hip')
  b.ride('hip', 'thigh', 'knee'); b.ride('knee', 'shin', 'shoe')
  servoWires(b, 'hip', 'D11'); servoWires(b, 'knee', 'D12')
  return {
    b, hub: 'post', mount: 'rear', pins: { HIP: ['hip:SIGNAL', 11], KNEE: ['knee:SIGNAL', 12] }, slots: [[0, 0, 0], [-10.3, 0, 0]], bench: [],
    program: {
      rank: 50, setup: [attach('@HIP'), attach('@KNEE')],
      // The hip swings; the knee bends only while the leg comes forward, as in a step.
      loop: [turnTo('@HIP', sway(90, 25, 6)), turnTo('@KNEE', math('ADD', 90, B('math_constrain_range', null, { X: math('MULTIPLY', -45, B('math_trig3', { OP: 'cos' }, { NUM: math('DIVIDE', millis(), 6) })), LO: 0, HI: 45 })))],
      bench: [pause(20)],
    },
  }
}

function liftArm() {
  const b = build('arm'); stand(b)
  const z = F - 5.3, y = TOP + 0.4 + 2.7
  b.box('foot', 'Arm foot', [-3.4, TOP + 0.2, z], [4, 0.4, 5], DARK)
  b.box('cheek-f', 'Servo bracket', [-3.1, y - 0.6, z + 1.05], [3.2, 4.2, 0.4], DARK); b.box('cheek-b', 'Servo bracket', [-3.1, y - 0.6, z - 1.05], [3.2, 4.2, 0.4], DARK)
  b.add('lift', 'Lift servo (MG996R)', 'servo', [-3.2, y, z], { q: SHAFT_NX, scale: [MG, MG, MG], variant: 'mg996r', physics: { mass: 0.055, servo: { preset: 'mg996r' } } })
  b.box('beam', 'Arm beam', [-5.3, y + 0.19, z + 4.4], [0.6, 1.4, 10.4], ORANGE)
  b.box('tray', 'Lift tray', [-3.6, y - 0.36, z + 11.2], [2.8, 0.3, 3.6], STEEL)
  b.box('tray-back', 'Tray back', [-3.6, y + 0.39, z + 9.4], [2.8, 1.8, 0.3], STEEL)
  b.weld('plate', 'foot'); b.weld('foot', 'cheek-f', 'cheek-b', 'lift')
  b.ride('lift', 'beam', 'tray', 'tray-back')
  servoWires(b, 'lift', 'D11')
  return {
    b, hub: 'foot', mount: 'nose', deck: true, pins: { LIFT: ['lift:SIGNAL', 11] },
    program: { rank: 50, setup: [attach('@LIFT')], loop: [turnTo('@LIFT', sway(110, 35, 15))], bench: [pause(20)] },
  }
}

function measuringWheel() {
  const b = build('measure')
  // On its own it is a small two-wheel cart that rolls half a metre and stops. Nothing drives the
  // measuring wheel: the floor turns it, and its encoder counts.
  stand(b, { feet: false }); motorDriver(b, STAND)
  gearWheel(b, 'l', 'Left', 1, 2.5, -1); gearWheel(b, 'r', 'Right', -1, 2.5, -1)
  const z = R - 4.2
  // Half a millimetre lower than the other wheels, so it always presses on the floor.
  const low = AXLE - 0.05
  b.add('encoder', 'Encoder motor', 'motor_enc', [-1.4, low, z + 2.56], { q: facing([0, 0, -1], [1, 0, 0], [0, -1, 0]), gearRatio: 48 })
  b.add('wheel', 'Measuring wheel', 'wheel', [2.08, low, z], { color: TEAL, wheelDiameter: 6.5, wheelWidth: 2.6, physics: { material: 'plastic' } })   // hard and smooth: it rolls, and slides sideways when the robot turns
  b.box('clamp', 'Motor clamp', [-1.4, TOP + 0.14, R + 0.8], [3.4, 0.28, 1.6], DARK)
  b.weld('plate', 'clamp'); b.weld('clamp', 'encoder')
  b.ride('encoder', 'wheel')
  b.wire('uno:D2', 'encoder:ENC_A'); b.wire('uno:D4', 'encoder:ENC_B'); b.wire('uno:5V', 'encoder:VCC'); b.wire('uno:GND2', 'encoder:GND')
  return {
    b, hub: 'clamp', mount: 'rear', bench: [],
    pins: { A: ['encoder:ENC_A', 2, 'interrupt'], B: ['encoder:ENC_B', 4] },
    program: {
      rank: 5, setup: [serial()],
      // 11 pulses × 4 edges × 48:1 gearbox = 2112 counts for one turn of a 20.4 cm tyre.
      loop: [set('$wheelCm', math('DIVIDE', math('MULTIPLY', B('part_encoder_count', { A: '@A', B: '@B' }), 20.42), 2112)), print(get('$wheelCm'))],
      bench: [when(is('LT', get('$wheelCm'), 50), wheels(140, 140), wheels(0, 0)), drive(), pause(20)],
    },
  }
}

function lookAroundEye() {
  const b = build('eye'); stand(b); standLight(b)
  const x = 4.2, z = F - 0.95
  b.box('foot', 'Eye foot', [x, TOP + 0.15, z], [3.4, 0.3, 1.7], DARK)
  // The servo stands on the plate with its long side across, so it clears a box behind it.
  b.add('neck', 'Neck servo', 'servo', [x, TOP + 0.3 + 1.23, z], { q: facing([0, 0, -1], [0, 1, 0], [1, 0, 0]), variant: 'sg90', physics: { mass: 0.009, servo: { preset: 'sg90' } } })
  const px = x + 0.11, head = TOP + 0.3 + 2.46
  b.box('head', 'Head plate', [px, head + 0.1, z + 0.2], [3, 0.3, 2.2], ORANGE)
  b.add('eyes', 'Distance eyes', 'ultrasonic', [px, head + 0.25 + 1.31, z + 0.35])
  b.weld('plate', 'foot'); b.weld('foot', 'neck'); b.ride('neck', 'head', 'eyes')
  servoWires(b, 'neck', 'D12'); sonarWires(b, 'eyes', 'A0', 'A1')
  return {
    b, hub: 'foot', mount: 'nose', deck: true, pins: { PAN: ['neck:SIGNAL', 12], TRIG: ['eyes:TRIG', 14], ECHO: ['eyes:ECHO', 15] },
    program: {
      rank: 20, setup: [serial(), attach('@PAN')],
      loop: [set('$eyePan', sway(90, 35, 5)), turnTo('@PAN', get('$eyePan')), set('$eyeCm', cm('@TRIG', '@ECHO'))],
      // Something ahead: see which side it is on, then turn the other way for half a second.
      // It finishes one turn before it looks for the next, so it never dithers.
      drive: [
        when(both(is('LTE', get('$eyeHold'), 0), between(get('$eyeCm'), 1, 20)), [set('$eyeHold', 25), when(is('GTE', get('$eyePan'), 90), [set('$eyeTurn', 1)], [set('$eyeTurn', -1)])]),
        when(is('GT', get('$eyeHold'), 0), [countDown('$eyeHold'), set('$left', math('MULTIPLY', 200, get('$eyeTurn'))), set('$right', math('MULTIPLY', -200, get('$eyeTurn')))]),
      ],
      bench: [print(get('$eyeCm')), when(between(get('$eyeCm'), 1, 25), [led('HIGH')], [led('LOW')]), pause(20)],
    },
  }
}

/** Two IR modules looking at the floor from a bar on the nose. */
function floorEyes(b, x, names, color) {
  for (const [side, s] of [['left', 1], ['right', -1]]) {
    b.box(`${side}-arm`, 'Sensor arm', [s * x, (1.27 + TOP + 0.4) / 2, F + 0.2], [0.9, TOP + 0.4 - 1.27, 0.4], color)
    b.add(side, names[side], 'ir_sensor', [s * x, 1.1, F + 1.55], { q: LENS_DOWN })
  }
}
function lineReader() {
  const b = build('line'); stand(b); standLight(b)
  b.box('bar', 'Sensor bar', [0, TOP + 0.2, F - 0.5], [4.1, 0.4, 1], TEAL)
  floorEyes(b, 1.6, { left: 'Left line eye', right: 'Right line eye' }, TEAL)
  b.weld('plate', 'bar'); b.weld('bar', 'left-arm', 'right-arm'); b.weld('left-arm', 'left'); b.weld('right-arm', 'right')
  irWires(b, 'left', 'A2'); irWires(b, 'right', 'A3')
  return {
    b, hub: 'bar', mount: 'nose', pins: { L: ['left:OUT', 16], R: ['right:OUT', 17] },
    program: {
      rank: 10, setup: [], loop: [],
      // The tape runs between the two eyes: steer towards the one that sees black.
      drive: [when(sees('@L'), wheels(-60, 130), sees('@R'), wheels(130, -60), wheels(110, 110))],
      bench: [when(either(sees('@L'), sees('@R')), [led('HIGH')], [led('LOW')]), pause(20)],
    },
  }
}
function edgeGuard() {
  const b = build('edge'); stand(b); standLight(b)
  for (const [side, s] of [['left', 1], ['right', -1]]) b.box(`${side}-foot`, 'Guard foot', [s * 4.9, TOP + 0.2, F - 0.5 + 0.35], [0.9, 0.4, 0.7], ORANGE)
  floorEyes(b, 4.9, { left: 'Left edge eye', right: 'Right edge eye' }, ORANGE)
  b.weld('plate', 'left-foot', 'right-foot'); b.weld('left-foot', 'left-arm'); b.weld('right-foot', 'right-arm'); b.weld('left-arm', 'left'); b.weld('right-arm', 'right')
  irWires(b, 'left', 'A4'); irWires(b, 'right', 'A5')
  return {
    b, hub: 'left-foot', mount: 'nose', pins: { L: ['left:OUT', 18], R: ['right:OUT', 19] },
    program: {
      rank: 40, setup: [], loop: [],
      // An eye that gets no light back is over the edge (or over a black border): back up, then turn away.
      drive: [
        when(either(sees('@L'), sees('@R')), [set('$edgeHold', 45)]),
        when(is('GT', get('$edgeHold'), 0), [countDown('$edgeHold'), when(is('GT', get('$edgeHold'), 22), wheels(-150, -150), wheels(200, -200))]),
      ],
      bench: [when(either(sees('@L'), sees('@R')), [led('HIGH')], [led('LOW')]), pause(20)],
    },
  }
}
function floorColour() {
  const b = build('colour'); stand(b)
  b.box('hanger', 'Sensor hanger', [0, UNDER - 0.2, 0], [4, 0.4, 3], DARK)
  for (const [i, x] of [-1.6, 1.6].entries()) b.post(`rod${i}`, 'Hanger rod', [x, 3.05, 0], 0.22, 2.4, STEEL)
  b.add('sensor', 'Colour sensor (TCS3200)', 'color_sensor', [0, 1.75, 0], { q: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)) })
  b.weld('plate', 'hanger'); b.weld('hanger', 'rod0', 'rod1', 'sensor')
  for (const [pin, to] of [['D4', 'S0'], ['D11', 'S1'], ['D12', 'S2'], ['A0', 'S3'], ['A1', 'OUT'], ['5V', 'VCC'], ['GND2', 'GND']]) b.wire(`uno:${pin}`, `sensor:${to}`)
  // The stand names the colour on a small screen.
  b.box('screen-back', 'Screen holder', [3.6, TOP + 1.5, -5.4], [3, 3, 0.3], DARK)
  b.add('screen', 'Screen (OLED)', 'oled', [3.6, TOP + 1.7, -5.15], { q: LENS_DOWN })
  b.weld('plate', 'screen-back'); b.weld('screen-back', 'screen')
  for (const [pin, to] of [['5V', 'VCC'], ['GND1', 'GND'], ['A4', 'SDA'], ['A5', 'SCL']]) b.wire(`uno:${pin}`, `screen:${to}`)
  const five = { S0: '@S0', S1: '@S1', S2: '@S2', S3: '@S3', OUT: '@OUT' }
  return {
    b, hub: 'hanger', mount: 'belly', pins: { S0: ['sensor:S0', 4], S1: ['sensor:S1', 11], S2: ['sensor:S2', 12], S3: ['sensor:S3', 14], OUT: ['sensor:OUT', 15] },
    program: {
      rank: 45, setup: [serial()], loop: [print(B('part_floor_color_name', five))],
      drive: [when(B('part_floor_color_is', { ...five, COLOR: 'Red' }), wheels(0, 0))],     // red means stop
      bench: [B('part_oled_clear'), B('part_oled_text', { LINE: 0, SIZE: '1' }, { TEXT: text('Floor colour') }), B('part_oled_text', { LINE: 2, SIZE: '2' }, { TEXT: B('part_floor_color_name', five) }), B('part_oled_show'), pause(100)],
    },
  }
}

function frontClaw() {
  const b = build('claw'); stand(b)
  b.box('bracket', 'Claw bracket', [0, 3.7, F + 0.4], [1.9, 3.4, 0.8], DARK)
  b.box('cap', 'Bracket cap', [0, TOP + 0.2, F - 0.25], [1.9, 0.4, 2.1], DARK)
  b.add('claw', 'Claw', 'gripper', [0, 2.6, F + 3.9])
  b.box('mast', 'Sensor mast', [0, TOP + 1.4, F - 0.35], [1.6, 2.8, 0.4], DARK)
  b.add('sonar', 'Claw eyes', 'ultrasonic', [0, TOP + 1.75, F + 0.75], { q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, 0, 0)) })
  b.weld('plate', 'cap'); b.weld('cap', 'bracket', 'mast'); b.weld('bracket', 'claw'); b.weld('mast', 'sonar')
  servoWires(b, 'claw', 'D11'); sonarWires(b, 'sonar', 'D12', 'D4')
  return {
    b, hub: 'cap', mount: 'nose', pins: { GRIP: ['claw:SIGNAL', 11], TRIG: ['sonar:TRIG', 12], ECHO: ['sonar:ECHO', 4] },
    program: {
      rank: 50, setup: [serial(), attach('@GRIP')],
      loop: [set('$clawCm', cm('@TRIG', '@ECHO')), when(between(get('$clawCm'), 1, 9), [B('part_gripper', { PIN: '@GRIP', STATE: 'CLOSE' })], [B('part_gripper', { PIN: '@GRIP', STATE: 'OPEN' })])],
      bench: [print(get('$clawCm')), pause(20)],
    },
  }
}

function autoLidBox() {
  const b = build('lid'); stand(b)
  const x = 3, w = 5.6, d = 4.9, z = F - 6.15, h = 4.5, t = 0.3
  b.box('floor', 'Box floor', [x, TOP + t / 2, z], [w, t, d], TEAL)
  b.box('front', 'Box front', [x, TOP + h / 2, z + d / 2 - t / 2], [w, h, t], TEAL); b.box('back', 'Box back', [x, TOP + h / 2, z - d / 2 + t / 2], [w, h, t], TEAL)
  b.box('side-l', 'Box side', [x + w / 2 - t / 2, TOP + h / 2, z], [t, h, d - 2 * t], TEAL); b.box('side-r', 'Box side', [x - w / 2 + t / 2, TOP + h / 2, z], [t, h, d - 2 * t], TEAL)
  const hz = z - d / 2 + 0.1, hy = TOP + h + 0.2
  b.box('servo-post', 'Servo post', [-0.95, (TOP + hy - 1.6) / 2, hz], [1.8, hy - 1.6 - TOP, 1], DARK)
  b.add('hinge', 'Lid servo', 'servo', [-1, hy, hz], { q: SHAFT_X, variant: 'sg90', physics: { mass: 0.009, servo: { preset: 'sg90' } } })
  b.box('lid', 'Lid', [x - 0.05, hy, z + 0.05], [w + 0.3, 0.35, d + 0.3], ORANGE)
  b.add('sonar', 'Hand sensor', 'ultrasonic', [x, TOP + 2.6, z + d / 2 + 0.85])
  b.weld('plate', 'floor'); b.weld('floor', 'front', 'back', 'side-l', 'side-r', 'servo-post'); b.weld('servo-post', 'hinge'); b.weld('front', 'sonar')
  b.ride('hinge', 'lid')
  servoWires(b, 'hinge', 'D12'); sonarWires(b, 'sonar', 'A2', 'A3')
  return {
    b, hub: 'floor', mount: 'nose', deck: true, pins: { LID: ['hinge:SIGNAL', 12], TRIG: ['sonar:TRIG', 16], ECHO: ['sonar:ECHO', 17] },
    program: {
      rank: 50, setup: [attach('@LID')],
      // A hand in front opens the lid; it stays open for about two seconds after the hand goes.
      loop: [when(between(cm('@TRIG', '@ECHO'), 1, 15), [set('$lidHold', 90)]), when(is('GT', get('$lidHold'), 0), [countDown('$lidHold'), turnTo('@LID', 15)], [turnTo('@LID', 90)])],
      bench: [pause(20)],
    },
  }
}

function servoWires(b, id, pin) { b.wire(`uno:${pin}`, `${id}:SIGNAL`); b.wire('uno:5V', `${id}:VCC`); b.wire('uno:GND2', `${id}:GND`) }
function sonarWires(b, id, trig, echo) { b.wire(`uno:${trig}`, `${id}:TRIG`); b.wire(`uno:${echo}`, `${id}:ECHO`); b.wire('uno:5V', `${id}:VCC`); b.wire('uno:GND2', `${id}:GND`) }
function irWires(b, id, pin) { b.wire(`uno:${pin}`, `${id}:OUT`); b.wire('uno:5V', `${id}:VCC`); b.wire('uno:GND2', `${id}:GND`) }

// ── project files ───────────────────────────────────────────────────────────
const STAND_PART = /^(plate|leg\d|foot\d|spacer\d|uno|driver|lamp|led|screen|screen-back|[lr]-(motor|wheel))$/
const MOUNT = { nose: [0, TOP, F], rear: [0, TOP, R], belly: [0, TOP, 0] }

export function project(file, name, made) {
  const { b, program } = made
  const isBase = !made.hub
  const pins = Object.fromEntries(Object.entries(made.pins ?? {}).map(([k, [, n]]) => [k, n]))
  const blocksJson = addModuleBlocks(null, program, { key: file, pins, bench: true })
  const ws = new Blockly.Workspace()
  Blockly.serialization.workspaces.load(blocksJson, ws)
  const code = arduinoGenerator.workspaceToCode(ws)
  ws.dispose()
  const data = {
    name, version: '1.1',
    settings: { gridVisible: true, axesVisible: false },
    objects: b.parts,
    electronics: {
      connections: Object.fromEntries(b.wires.map(([fromPinId, toPinId], i) => [`${b.prefix}-wire-${i}`, { fromPinId, toPinId }])),
      code, attachments: b.riders, blocksJson, blocksCode: code,
    },
    surface: { patches: {} }, rigid: { bonds: Object.fromEntries(b.bonds.map((x) => [x.id, x])) },
    joints: { joints: {} }, robots: { blueprints: {} }, physics: { version: 1, customGravity: -9.80665 },
  }
  if (!isBase) {
    const own = b.parts.map((p) => p.id).filter((id) => !STAND_PART.test(id.slice(b.prefix.length + 1)))
    data.module = {
      parts: own, hub: `${b.prefix}-${made.hub}`,
      mount: made.mount, at: MOUNT[made.mount].map(r), onDeck: !!made.deck, slots: made.slots ?? [[0, 0, 0]],
      pins: Object.fromEntries(Object.entries(made.pins).map(([k, [to, want, use = 'digital']]) => [k, { to: `${b.prefix}-${to}`, want, use }])),
      standWires: (made.bench ?? []).map((p) => `${b.prefix}-${p}`),
      program: { rank: program.rank, setup: program.setup, loop: program.loop, drive: program.drive ?? [] },
    }
  }
  return data
}

export const BUILDS = [
  ['build-rover-base', 'Rover Base', roverBase], ['build-easy-base', 'Easy Base', easyBase],
  ['build-two-joint-leg', 'Two-joint Leg', twoJointLeg], ['build-lift-arm', 'Lift Arm', liftArm], ['build-measuring-wheel', 'Measuring Wheel', measuringWheel],
  ['build-look-around-eye', 'Look-around Eye', lookAroundEye], ['build-line-reader', 'Line Reader', lineReader], ['build-edge-guard', 'Edge Guard', edgeGuard], ['build-floor-colour-reader', 'Floor Colour Reader', floorColour],
  ['build-front-claw', 'Front Claw', frontClaw], ['build-auto-lid-box', 'Auto Lid Box', autoLidBox],
]

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  defineArduinoBlocks()
  for (const [file, name, make] of BUILDS) {
    const data = project(file, name, make())
    writeFileSync(join(OUT, `${file}.json`), JSON.stringify(data, null, 1) + '\n')
    console.log(`${file}.json  ${data.objects.length} parts, ${Object.keys(data.electronics.connections).length} wires`)
  }
}
