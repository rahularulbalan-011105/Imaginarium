// Writes a Blocks (Blockly) version of every starter project that has a program
// (obstacle avoiders, wheeled cars, Solarvision rover, and the generic sample sketch
// the part-only starters carry) into public/presets/<file>.json  →  electronics.blocksJson / blocksCode.
//
//   node tools/presets/build-preset-blocks.mjs
//
// The blocks are a faithful translation of each preset's C++ (same pins, same
// numbers, same order). `electronics.code` is NOT touched: the original C++
// keeps running until the user presses "Use blocks for this program" in
// Code → Blocks (see isHandWrittenCode in stores/electronicsStore.js).
// tests/arduino/preset-blocks.test.js checks every file this writes.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Blockly from 'blockly'
import { defineArduinoBlocks } from '../../src/blockly/arduinoBlocks.js'
import { arduinoGenerator } from '../../src/blockly/arduinoGenerator.js'

defineArduinoBlocks()
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

// ── tiny serialization DSL ───────────────────────────────────────────────────
const blk = (type, fields, inputs) => ({ type, ...(fields ? { fields } : {}), ...(inputs ? { inputs } : {}) })
const val = (b) => ({ block: b })
const N = (n) => blk('math_number', { NUM: n })
const T = (s) => blk('text', { TEXT: s })
const VAR = (name) => ({ id: 'var_' + name })
const get = (name) => blk('variables_get', { VAR: VAR(name) })
const set = (name, v) => blk('variables_set', { VAR: VAR(name) }, { VALUE: val(v) })
const math = (op, a, b) => blk('math_arithmetic', { OP: op }, { A: val(a), B: val(b) })
const cmp = (op, a, b) => blk('logic_compare', { OP: op }, { A: val(a), B: val(b) })
const and = (a, b) => blk('logic_operation', { OP: 'AND' }, { A: val(a), B: val(b) })
// a chain of statement blocks → the first block, each one's `next` the following
const chain = (list) => {
  const l = list.filter(Boolean)
  for (let i = l.length - 2; i >= 0; i--) l[i].next = { block: l[i + 1] }
  return l[0]
}
const ifElse = (cond, thenList, elseList) => ({
  type: 'controls_if', extraState: { hasElse: true },
  inputs: { IF0: val(cond), DO0: { block: chain(thenList) }, ELSE: { block: chain(elseList) } },
})
const repeat = (times, body) => blk('controls_repeat_ext', null, { TIMES: val(N(times)), DO: { block: chain(body) } })
const wait = (ms) => blk('arduino_delay', null, { MS: val(N(ms)) })
const serialBegin = () => blk('arduino_serial_begin', { BAUD: '9600' })
const serialPrint = (v) => blk('arduino_serial_print', null, { VALUE: val(v) })
const distance = (trig, echo) => blk('part_ultrasonic_cm', { TRIG: trig, ECHO: echo })
const motor = (pin, speed) => blk('part_motor_speed', { PIN: pin }, { SPEED: val(N(speed)) })
const servoAttach = (pin) => blk('arduino_servo_attach', { PIN: pin })
const servoWrite = (pin, angle) => blk('arduino_servo_write', { PIN: pin }, { ANGLE: val(N(angle)) })
const pca = (addr, ch, angle) => blk('part_pca_servo', { ADDR: addr, CH: ch }, { ANGLE: val(typeof angle === 'number' ? N(angle) : angle) })
const walk = (s) => blk('part_walk', null, { SPEED: val(N(s)) })
const turn = (r) => blk('part_turn', null, { RATE: val(N(r)) })
const stop = () => blk('part_stop_walking')

const program = (vars, setup, loop) => ({
  blocks: {
    languageVersion: 0,
    blocks: [{
      type: 'arduino_setup_loop', x: 40, y: 40,
      inputs: { SETUP: { block: chain(setup) }, LOOP: { block: chain(loop) } },
    }],
  },
  variables: vars.map((name) => ({ name, id: 'var_' + name })),
})

// ── Mars rover: L298N on IN1..IN4 = pins 5, 6, 10, 11 (PWM both directions) ──
// drive(left, right): a positive side PWMs its first IN pin, a negative one its second.
const drive = (left, right) => [
  motor(5, Math.max(left, 0)), motor(6, Math.max(-left, 0)),
  motor(10, Math.max(right, 0)), motor(11, Math.max(-right, 0)),
]
const marsRover = program(['distance'],
  [serialBegin(), servoAttach(9), servoWrite(9, 90)],
  [
    set('distance', distance(2, 3)),
    serialPrint(get('distance')),
    ifElse(and(cmp('GT', get('distance'), N(0)), cmp('LT', get('distance'), N(40))), [
      ...drive(0, 0),        // something ahead: stop
      servoWrite(9, 40),     // raise the arm to look
      wait(400),
      ...drive(-180, -180),  // back up
      wait(700),
      ...drive(200, -200),   // turn right on the spot
      wait(1200),
      servoWrite(9, 90),
    ], [
      ...drive(200, 200),    // all clear: drive forward
    ]),
    wait(60),
  ])

// ── Robot dog: tail on PCA9685 channel 15; legs are driven by walk()/turn() ──
const dog = program(['distance'],
  [serialBegin(), pca('0x40', 15, 90), wait(1000)],
  [
    set('distance', distance(2, 3)),
    serialPrint(get('distance')),
    ifElse(and(cmp('GT', get('distance'), N(0)), cmp('LT', get('distance'), N(35))), [
      stop(),                                                       // something ahead: stop
      repeat(4, [pca('0x40', 15, 55), wait(180), pca('0x40', 15, 125), wait(180)]),   // wag
      pca('0x40', 15, 90),
      turn(70), wait(1500), turn(0),                                // turn away
    ], [
      walk(70),
    ]),
    wait(100),
  ])

// ── K-1000: same loop, no tail ───────────────────────────────────────────────
const k1000 = program(['distance'],
  [serialBegin(), serialPrint(T('K-1000 online')), wait(1000)],
  [
    set('distance', distance(2, 3)),
    serialPrint(get('distance')),
    ifElse(and(cmp('GT', get('distance'), N(0)), cmp('LT', get('distance'), N(35))), [
      stop(), wait(800),                                            // obstacle: stop and look
      turn(70), wait(2500), turn(0),                                // turn away
    ], [
      walk(70),
    ]),
    wait(100),
  ])

// ── Humanoid: legs PCA9685 0x40 (L 0-5, R 8-13), arms PCA9685 0x41 (L 0-2, R 8-10) ──
// The two sides are mirror images, so the same move uses opposite angles; every
// angle below is the preset's `90 + legDir/armDir * offset` worked out.
const standPose = () => [
  // arms: shoulder pitch level, shoulder roll 10° out, elbow straight
  pca('0x41', 0, 90), pca('0x41', 1, 100), pca('0x41', 2, 90),
  pca('0x41', 8, 90), pca('0x41', 9, 80), pca('0x41', 10, 90),
  // legs: crouch(8) — hips forward 8°, knees 16°, ankles keep the feet flat
  pca('0x40', 0, 90), pca('0x40', 1, 90), pca('0x40', 2, 82), pca('0x40', 3, 74), pca('0x40', 4, 82), pca('0x40', 5, 90),
  pca('0x40', 8, 90), pca('0x40', 9, 90), pca('0x40', 10, 98), pca('0x40', 11, 106), pca('0x40', 12, 98), pca('0x40', 13, 90),
]
const wave = () => [
  pca('0x41', 9, 10), wait(400),                        // lift the right arm out to the side
  repeat(3, [pca('0x41', 10, 150), wait(300), pca('0x41', 10, 100), wait(300)]),
  pca('0x41', 10, 90), pca('0x41', 9, 80), wait(400),
]
const tiltAxis = () => blk('part_imu_tilt', { AXIS: 'Roll' })
const constrain = (x, lo, hi) => blk('math_constrain_range', null, { X: val(x), LO: val(N(lo)), HI: val(N(hi)) })
// arms while walking: swing 25° * sin(0.4 steps/s), lift the arm on the high side of the lean
const swingAngle = math('MINUS', N(90), math('MULTIPLY', N(25),
  blk('math_trig3', { OP: 'sin' }, { NUM: val(math('MULTIPLY', blk('arduino_millis'), N(0.144))) })))
const armsWalking = () => [
  set('tilt', tiltAxis()),
  pca('0x41', 0, swingAngle), pca('0x41', 8, structuredClone(swingAngle)),
  pca('0x41', 1, math('ADD', N(90), math('ADD', N(15), constrain(math('MULTIPLY', get('tilt'), N(2)), 0, 35)))),
  pca('0x41', 9, math('MINUS', N(90), math('ADD', N(15), constrain(math('MULTIPLY', get('tilt'), N(-2)), 0, 35)))),
  pca('0x41', 2, 65), pca('0x41', 10, 115),
]
const humanoid = program(['distance', 'tilt'],
  [serialBegin(), ...standPose(), wait(1000)],
  [
    set('distance', distance(2, 3)),
    serialPrint(get('distance')),
    ifElse(and(cmp('GT', get('distance'), N(0)), cmp('LT', get('distance'), N(30))), [
      stop(), wait(800),                                            // something in front: stop
      ...wave(),                                                    // say hello
      ...standPose(),
      turn(100), wait(6000), turn(0),                               // turn away on the spot
    ], [
      walk(100),
      ...armsWalking(),
    ]),
    wait(50),
  ])

// ── Robot cars: the same drive() moves, no sensor ────────────────────────────
const car = (speed, spin, spinMs) => program([], [], [
  ...drive(speed, speed), wait(2000),                            // forward
  ...drive(0, 0), wait(300),                                     // stop
  ...drive(spin, -spin), wait(spinMs),                           // turn right on the spot
  ...drive(0, 0), wait(300),
  ...drive(-180, -180), wait(1000),                              // back up a little
  ...drive(-spin, spin), wait(spinMs),                           // turn left on the spot
  ...drive(0, 0), wait(500),
])
const twoWheel = car(200, 200, 700)
const fourWheel = car(200, 255, 2500)

// ── Solarvision rover: arms on servos 3 (L shoulder) 4 (L elbow) 7 (R shoulder) 8 (R elbow) ──
// arms(lift, bend): L shoulder 90 - lift, R shoulder 90 + lift, L elbow 90 - bend, R elbow 90 + bend.
const forLoop = (name, from, to, by, body) => blk('controls_for', { VAR: VAR(name) },
  { FROM: val(N(from)), TO: val(N(to)), BY: val(N(by)), DO: { block: chain(body) } })
const armsTo = (lift, bend) => [   // lift / bend are blocks; each use needs fresh copies
  servoWrite3(3, math('MINUS', N(90), lift())), servoWrite3(7, math('ADD', N(90), lift())),
  servoWrite3(4, math('MINUS', N(90), bend())), servoWrite3(8, math('ADD', N(90), bend())),
]
const servoWrite3 = (pin, angleBlock) => blk('arduino_servo_write', { PIN: pin }, { ANGLE: val(angleBlock) })
const solarvision = program(['a'],
  [
    servoAttach(3), servoAttach(4), servoAttach(7), servoAttach(8),
    ...armsTo(() => N(0), () => N(0)),                           // carry the ball low
    wait(500),
  ],
  [
    ...drive(180, 180), wait(2000),                              // roll forward
    ...drive(0, 0),
    // lift the ball: a = 0, 5 … 35  (lift a, bend a / 2)
    forLoop('a', 0, 35, 5, [...armsTo(() => get('a'), () => math('DIVIDE', get('a'), N(2))), wait(60)]),
    wait(700),
    // and back down: the loop block only counts up, so lift = 35 - a  (35, 30 … 0)
    forLoop('a', 0, 35, 5, [...armsTo(() => math('MINUS', N(35), get('a')), () => math('DIVIDE', math('MINUS', N(35), get('a')), N(2))), wait(60)]),
    ...drive(180, -180), wait(900),                              // turn on the spot
    ...drive(0, 0), wait(400),
  ])

// ── The part-only starters (claw, leg, head, propeller, name plate): the generic
// sample sketch every new project starts with — a motor ramp on pin 3.
const sample = program([], [], [
  motor(3, 220), wait(2000),    // ramp up
  motor(3, 80), wait(1000),     // slow
  motor(3, 0), wait(1000),      // stop
])

const PROGRAMS = {
  'mars-rover': marsRover, 'robot-dog': dog, 'k-1000': k1000, humanoid,
  '2-wheel-chassis': twoWheel, '4-wheel-chassis': fourWheel, 'solarvision-rover': solarvision,
  'simple-claw': sample, 'single-leg': sample, 'robotic-head': sample, 'propeller': sample, 'name-plate': sample,
}

export function blocksToCode(json) {
  const ws = new Blockly.Workspace()
  try { Blockly.serialization.workspaces.load(json, ws); return arduinoGenerator.workspaceToCode(ws) } finally { ws.dispose() }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [file, json] of Object.entries(PROGRAMS)) {
    const p = path.join(ROOT, 'public', 'presets', file + '.json')
    const raw = fs.readFileSync(p, 'utf8')
    const data = JSON.parse(raw)
    // Round-trip through Blockly so the stored JSON is exactly what the panel would save.
    const ws = new Blockly.Workspace()
    Blockly.serialization.workspaces.load(json, ws)
    const saved = Blockly.serialization.workspaces.save(ws)
    const code = arduinoGenerator.workspaceToCode(ws)
    ws.dispose()
    data.electronics.blocksJson = saved
    data.electronics.blocksCode = code
    const indent = raw.startsWith('{\n') ? 2 : 0
    fs.writeFileSync(p, JSON.stringify(data, null, indent || undefined) + (raw.endsWith('\n') ? '\n' : ''))
    console.log(`${file}: ${saved.blocks.blocks.length ? 'ok' : '??'} — ${code.split('\n').length} lines of C++`)
  }
}
