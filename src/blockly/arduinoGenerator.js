import * as Blockly from 'blockly'
import { onPartsRegistered } from '../parts/registry.js'

// ──────────────────────────────────────────────────────────────────────────
// Arduino C++ code generator for the block workspace.
// Adapted from the AtumX "cppGenerator" pattern (Blocks-AI-2.0): a custom
// Blockly.Generator whose forBlock[] functions emit Arduino C++ that the app's
// existing arduinoParser/SimulationManager already understands.
// ──────────────────────────────────────────────────────────────────────────

export const arduinoGenerator = new Blockly.Generator('Arduino')
arduinoGenerator.INDENT = '  '

// Operator precedence (lower binds tighter)
const Order = {
  ATOMIC: 0,
  UNARY: 4,
  MULTIPLICATIVE: 5,
  ADDITIVE: 6,
  RELATIONAL: 7,
  EQUALITY: 7,
  LOGICAL_NOT: 8,
  LOGICAL_AND: 9,
  LOGICAL_OR: 10,
  NONE: 99,
}
arduinoGenerator.ORDER_ATOMIC = Order.ATOMIC
arduinoGenerator.ORDER_NONE = Order.NONE

// Per-run scratch state: #includes, global definitions, loop-var counter.
arduinoGenerator.init = function (workspace) {
  this._workspace = workspace
  this.includes_ = new Set(['<Arduino.h>'])
  this.definitions_ = Object.create(null)
  this.setups_ = Object.create(null)       // lines a part block needs at the top of setup() (lcd.begin …)
  this._loopVar = 0

  // Variable name database — required for getVariableName()
  if (!this.nameDB_) this.nameDB_ = new Blockly.Names(this.RESERVED_WORDS_ || '')
  else this.nameDB_.reset()
  this.nameDB_.setVariableMap(workspace.getVariableMap())
  this.nameDB_.populateVariables(workspace)
  this.nameDB_.populateProcedures(workspace)
}

// Assemble: includes + globals (variables + servos) + setup()/loop() code.
arduinoGenerator.finish = function (code) {
  // Declare every workspace variable as a global
  const varDefs = []
  try {
    for (const v of Blockly.Variables.allUsedVarModels(this._workspace)) {
      const type = variableType(this._workspace, v.getId())
      varDefs.push(`${type} ${this.getVariableName(v.getId())} = ${type === 'String' ? '""' : '0'};`)
    }
  } catch (_) { /* no variables */ }

  const includes = [...this.includes_].map(i => `#include ${i}`).join('\n')
  const defs = [...varDefs, ...Object.values(this.definitions_)].join('\n')

  this._workspace = null
  this.definitions_ = null
  this.includes_ = null
  this.nameDB_?.reset()

  return [includes, defs, code].filter(s => s && s.trim()).join('\n\n') + '\n'
}

/** Is there a live block of this type (on this pin) anywhere in the program? */
const uses = (block, type, pin) => block.workspace.getBlocksByType(type, false)
  .some((b) => b.isEnabled() && (pin == null || b.getFieldValue('PIN') === pin))

// A variable is a word if it is ever set to one, a decimal if it is ever set to a
// reading with decimals, and a whole number otherwise.
const DECIMALS = new Set(['arduino_dht_temperature', 'arduino_dht_humidity', 'sensor_bmp280_read', 'sensor_mpu6050_read', 'part_imu_tilt', 'part_tmp36_celsius', 'math_trig3', 'math_single'])
function variableType(ws, id) {
  let type = 'int'
  for (const set of ws.getAllBlocks(false)) {
    if ((set.type !== 'variables_set' && set.type !== 'math_change') || set.getFieldValue('VAR') !== id || !set.isEnabled()) continue
    const value = set.getInputTargetBlock(set.type === 'variables_set' ? 'VALUE' : 'DELTA')
    if (!value) continue
    if (value.outputConnection?.getCheck()?.includes('String')) return 'String'
    if (value.getDescendants(false).some((b) => DECIMALS.has(b.type) || (b.type === 'math_number' && !Number.isInteger(Number(b.getFieldValue('NUM')))))) type = 'float'
  }
  return type
}

// Append the code of statement blocks chained below this one.
arduinoGenerator.scrub_ = function (block, code, thisOnly) {
  const nextBlock = block.nextConnection && block.nextConnection.targetBlock()
  const nextCode = (!thisOnly && nextBlock) ? this.blockToCode(nextBlock) : ''
  return code + nextCode
}

const G = arduinoGenerator.forBlock

// ── Top container: setup() + loop() ─────────────────────────────────────────
G['arduino_setup_loop'] = function (block, gen) {
  const setup = gen.statementToCode(block, 'SETUP')
  const loop  = gen.statementToCode(block, 'LOOP')
  // Once-only lines part blocks registered (lcd.begin, strip.begin …) open setup().
  const pre = Object.values(gen.setups_ ?? {}).map(l => gen.INDENT + l + '\n').join('')
  return `void setup() {\n${pre}${setup}}\n\nvoid loop() {\n${loop}}\n`
}

// ── Pins / IO ───────────────────────────────────────────────────────────────
G['arduino_pinmode'] = function (block) {
  return `pinMode(${block.getFieldValue('PIN')}, ${block.getFieldValue('MODE')});\n`
}
// A pin that is written to is an output, unless the program sets its mode itself.
function outputPin(block, gen) {
  const pin = block.getFieldValue('PIN')
  if (!uses(block, 'arduino_pinmode', pin)) gen.setups_['out_' + pin] = `pinMode(${pin}, OUTPUT);`
}
G['arduino_digitalwrite'] = function (block, gen) {
  outputPin(block, gen)
  return `digitalWrite(${block.getFieldValue('PIN')}, ${block.getFieldValue('LEVEL')});\n`
}
G['arduino_digitalread'] = function (block) {
  return [`digitalRead(${block.getFieldValue('PIN')})`, Order.ATOMIC]
}
G['arduino_analogwrite'] = function (block, gen) {
  outputPin(block, gen)
  const val = gen.valueToCode(block, 'VALUE', Order.NONE) || '0'
  return `analogWrite(${block.getFieldValue('PIN')}, ${val});\n`
}
G['arduino_analogread'] = function (block) {
  return [`analogRead(${block.getFieldValue('PIN')})`, Order.ATOMIC]
}
G['arduino_delay'] = function (block, gen) {
  const ms = gen.valueToCode(block, 'MS', Order.NONE) || '0'
  return `delay(${ms});\n`
}

// Printing needs Serial.begin once; add it when the program has no "serial begin" block.
function beginSerial(block, gen) {
  if (!uses(block, 'arduino_serial_begin')) gen.setups_.serial = 'Serial.begin(9600);'
}

// ── Serial ──────────────────────────────────────────────────────────────────
G['arduino_serial_begin'] = function (block) {
  return `Serial.begin(${block.getFieldValue('BAUD')});\n`
}
G['arduino_serial_print'] = function (block, gen) {
  beginSerial(block, gen)
  const v = gen.valueToCode(block, 'VALUE', Order.NONE) || '""'
  return `Serial.println(${v});\n`
}

// ── Servo ───────────────────────────────────────────────────────────────────
function ensureServo(gen, pin) {
  gen.includes_.add('<Servo.h>')
  gen.definitions_['servo_pin' + pin] = `Servo servo_pin${pin};`
}
G['arduino_servo_attach'] = function (block, gen) {
  const pin = block.getFieldValue('PIN')
  ensureServo(gen, pin)
  return `servo_pin${pin}.attach(${pin});\n`
}
G['arduino_servo_write'] = function (block, gen) {
  const pin = block.getFieldValue('PIN')
  ensureServo(gen, pin)
  // No "attach servo" block for this pin: attach it once at the start.
  if (!uses(block, 'arduino_servo_attach', pin)) gen.setups_['servo_' + pin] = `servo_pin${pin}.attach(${pin});`
  const angle = gen.valueToCode(block, 'ANGLE', Order.NONE) || '0'
  return `servo_pin${pin}.write(${angle});\n`
}

// ── Sensor libraries (LDR / DHT11 / ColorSensor) ─────────────────────────────
// Each ensure* helper declares the library object once (with its #include),
// exactly like ensureServo — the resulting Arduino C++ runs unchanged in the
// text editor too.
function ensureLDR(gen, pin) {
  gen.includes_.add('<LDR.h>')
  gen.definitions_['ldr_pin' + pin] = `LDR ldr_pin${pin}(${pin});`
}
function ensureDHT(gen, pin) {
  gen.includes_.add('<DHT11.h>')
  gen.definitions_['dht_pin' + pin] = `DHT11 dht_pin${pin}(${pin});`
}
function ensureColor(gen, pin) {
  gen.includes_.add('<ColorSensor.h>')
  gen.definitions_['color_pin' + pin] = `ColorSensor color_pin${pin}(S0, S1, S2, S3, ${pin});`
}
G['arduino_read_ldr'] = function (block, gen) {
  const pin = block.getFieldValue('PIN')
  ensureLDR(gen, pin)
  return [`ldr_pin${pin}.read()`, Order.ATOMIC]
}
G['arduino_dht_temperature'] = function (block, gen) {
  const pin = block.getFieldValue('PIN')
  ensureDHT(gen, pin)
  return [`dht_pin${pin}.readTemperature()`, Order.ATOMIC]
}
G['arduino_dht_humidity'] = function (block, gen) {
  const pin = block.getFieldValue('PIN')
  ensureDHT(gen, pin)
  return [`dht_pin${pin}.readHumidity()`, Order.ATOMIC]
}
G['arduino_read_color'] = function (block, gen) {
  const pin = block.getFieldValue('PIN')
  ensureColor(gen, pin)
  return [`color_pin${pin}.readColor()`, Order.ATOMIC]
}

// ── Module sensors: plain pin reads with each module's REAL polarity ─────────
G['sensor_pir_motion']     = (block) => [`(digitalRead(${block.getFieldValue('PIN')}) == HIGH)`, Order.EQUALITY]
G['sensor_flame_detected'] = (block) => [`(digitalRead(${block.getFieldValue('PIN')}) == LOW)`, Order.EQUALITY]
G['sensor_rain_detected']  = (block) => [`(digitalRead(${block.getFieldValue('PIN')}) == LOW)`, Order.EQUALITY]
G['sensor_sound_detected'] = (block) => [`(digitalRead(${block.getFieldValue('PIN')}) == HIGH)`, Order.EQUALITY]
G['sensor_touch']          = (block) => [`(digitalRead(${block.getFieldValue('PIN')}) == HIGH)`, Order.EQUALITY]
G['sensor_hall_magnet']    = (block) => [`(digitalRead(${block.getFieldValue('PIN')}) == LOW)`, Order.EQUALITY]
G['sensor_sound_level']    = (block) => [`analogRead(${block.getFieldValue('PIN')})`, Order.ATOMIC]
G['sensor_soil_moisture']  = (block) => [`map(analogRead(${block.getFieldValue('PIN')}), 1023, 0, 0, 100)`, Order.ATOMIC]

// ── I²C sensors (Adafruit_BMP280 · MPU6050_light) ───────────────────────────
function ensureBMP(gen) {
  gen.includes_.add('<Wire.h>')
  gen.includes_.add('<Adafruit_BMP280.h>')
  gen.definitions_['bmp280'] = 'Adafruit_BMP280 bmp;'
}
function ensureMPU(gen) {
  gen.includes_.add('<Wire.h>')
  gen.includes_.add('<MPU6050_light.h>')
  gen.definitions_['mpu6050'] = 'MPU6050 mpu(Wire);'
}
G['sensor_bmp280_begin'] = function (block, gen) {
  ensureBMP(gen)
  return `bmp.begin(${block.getFieldValue('ADDR')});\n`
}
G['sensor_bmp280_read'] = function (block, gen) {
  ensureBMP(gen)
  const w = block.getFieldValue('WHAT')
  if (w === 'T') return ['bmp.readTemperature()', Order.ATOMIC]
  if (w === 'A') return ['bmp.readAltitude(1013.25)', Order.ATOMIC]
  return ['(bmp.readPressure() / 100.0)', Order.ATOMIC]
}
G['sensor_mpu6050_begin'] = function (block, gen) {
  ensureMPU(gen)
  return 'Wire.begin();\nmpu.begin();\nmpu.calcOffsets();\n'
}
G['sensor_mpu6050_update'] = function (block, gen) {
  ensureMPU(gen)
  return 'mpu.update();\n'
}
G['sensor_mpu6050_read'] = function (block, gen) {
  ensureMPU(gen)
  return [`mpu.${block.getFieldValue('WHAT')}()`, Order.ATOMIC]
}

// ── SUBO board (official Subo library) ───────────────────────────────────────
G['subo_matrix_init'] = function (block, gen) {
  gen.includes_.add('<Subo.h>')
  return 'SuboMatrixInit();\n'
}
G['subo_set_all_led'] = function (block, gen) {
  gen.includes_.add('<Subo.h>')
  const r = gen.valueToCode(block, 'R', Order.NONE) || '0'
  const g = gen.valueToCode(block, 'G', Order.NONE) || '0'
  const b = gen.valueToCode(block, 'B', Order.NONE) || '0'
  return `setAllLED(${r}, ${g}, ${b});\n`
}
G['subo_play_tone'] = function (block, gen) {
  gen.includes_.add('<Subo.h>')
  const f = gen.valueToCode(block, 'F', Order.NONE) || '0'
  const d = gen.valueToCode(block, 'D', Order.NONE) || '0'
  return `playTone(${f}, ${d});\n`
}
G['subo_run_motor'] = function (block, gen) {
  gen.includes_.add('<Subo.h>')
  gen.includes_.add('<MotorExpansion.h>')
  const dir = block.getFieldValue('DIR')
  const speed = gen.valueToCode(block, 'SPEED', Order.NONE) || '0'
  return `runMotor("${dir}", ${speed});\n`
}

// ── Logic ───────────────────────────────────────────────────────────────────
G['controls_if'] = function (block, gen) {
  let n = 0, code = ''
  do {
    const cond = gen.valueToCode(block, 'IF' + n, Order.NONE) || 'false'
    const branch = gen.statementToCode(block, 'DO' + n)
    code += `${n === 0 ? 'if' : ' else if'} (${cond}) {\n${branch}}`
    n++
  } while (block.getInput('IF' + n))
  if (block.getInput('ELSE')) {
    code += ` else {\n${gen.statementToCode(block, 'ELSE')}}`
  }
  return code + '\n'
}
const COMPARE = { EQ: '==', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=' }
G['logic_compare'] = function (block, gen) {
  const op = COMPARE[block.getFieldValue('OP')]
  const order = (op === '==' || op === '!=') ? Order.EQUALITY : Order.RELATIONAL
  const a = gen.valueToCode(block, 'A', order) || '0'
  const b = gen.valueToCode(block, 'B', order) || '0'
  return [`${a} ${op} ${b}`, order]
}
G['logic_operation'] = function (block, gen) {
  const and = block.getFieldValue('OP') === 'AND'
  const op = and ? '&&' : '||'
  const order = and ? Order.LOGICAL_AND : Order.LOGICAL_OR
  const a = gen.valueToCode(block, 'A', order) || 'false'
  const b = gen.valueToCode(block, 'B', order) || 'false'
  return [`${a} ${op} ${b}`, order]
}
G['logic_negate'] = function (block, gen) {
  const a = gen.valueToCode(block, 'BOOL', Order.LOGICAL_NOT) || 'false'
  return [`!${a}`, Order.LOGICAL_NOT]
}
G['logic_boolean'] = function (block) {
  return [block.getFieldValue('BOOL') === 'TRUE' ? 'true' : 'false', Order.ATOMIC]
}

// ── Loops ───────────────────────────────────────────────────────────────────
G['controls_repeat_ext'] = function (block, gen) {
  const times = gen.valueToCode(block, 'TIMES', Order.NONE) || '0'
  const v = '_i' + (gen._loopVar++)
  const branch = gen.statementToCode(block, 'DO')
  return `for (int ${v} = 0; ${v} < ${times}; ${v}++) {\n${branch}}\n`
}
G['controls_whileUntil'] = function (block, gen) {
  const until = block.getFieldValue('MODE') === 'UNTIL'
  let cond = gen.valueToCode(block, 'BOOL', until ? Order.LOGICAL_NOT : Order.NONE) || 'false'
  if (until) cond = `!(${cond})`
  const branch = gen.statementToCode(block, 'DO')
  return `while (${cond}) {\n${branch}}\n`
}
G['controls_for'] = function (block, gen) {
  const v = gen.getVariableName(block.getFieldValue('VAR'))
  const from = gen.valueToCode(block, 'FROM', Order.NONE) || '0'
  const to   = gen.valueToCode(block, 'TO', Order.NONE) || '0'
  const by   = gen.valueToCode(block, 'BY', Order.NONE) || '1'
  const branch = gen.statementToCode(block, 'DO')
  return `for (${v} = ${from}; ${v} <= ${to}; ${v} += ${by}) {\n${branch}}\n`
}

// ── Math / text / variables ─────────────────────────────────────────────────
G['math_number'] = function (block) {
  return [String(Number(block.getFieldValue('NUM'))), Order.ATOMIC]
}
const ARITH = {
  ADD: ['+', Order.ADDITIVE], MINUS: ['-', Order.ADDITIVE],
  MULTIPLY: ['*', Order.MULTIPLICATIVE], DIVIDE: ['/', Order.MULTIPLICATIVE],
}
G['math_arithmetic'] = function (block, gen) {
  const key = block.getFieldValue('OP')
  if (key === 'POWER') {
    const a = gen.valueToCode(block, 'A', Order.NONE) || '0'
    const b = gen.valueToCode(block, 'B', Order.NONE) || '0'
    return [`pow(${a}, ${b})`, Order.ATOMIC]
  }
  const [op, order] = ARITH[key] || ['+', Order.ADDITIVE]
  const a = gen.valueToCode(block, 'A', order) || '0'
  const b = gen.valueToCode(block, 'B', order) || '0'
  return [`${a} ${op} ${b}`, order]
}
G['variables_get'] = function (block, gen) {
  return [gen.getVariableName(block.getFieldValue('VAR')), Order.ATOMIC]
}
G['variables_set'] = function (block, gen) {
  const v = gen.getVariableName(block.getFieldValue('VAR'))
  const val = gen.valueToCode(block, 'VALUE', Order.NONE) || '0'
  return `${v} = ${val};\n`
}
G['math_change'] = function (block, gen) {
  const v = gen.getVariableName(block.getFieldValue('VAR'))
  const delta = gen.valueToCode(block, 'DELTA', Order.NONE) || '0'
  return `${v} += ${delta};\n`
}
G['text'] = function (block) {
  const s = String(block.getFieldValue('TEXT')).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return [`"${s}"`, Order.ATOMIC]
}
G['text_print'] = function (block, gen) {
  beginSerial(block, gen)
  const v = gen.valueToCode(block, 'TEXT', Order.NONE) || '""'
  return `Serial.println(${v});\n`
}

// ── Catalogue parts (src/parts): each part's blocks bring their generators ────
// helpers handed to a part generator: include('<LiquidCrystal.h>'), define(key,
// line) for a global, setup(key, line) for a once-only setup() line.
export const PART_GEN_HELPERS = {
  Order,
  include: (gen, inc) => gen.includes_.add(inc),
  define: (gen, key, line) => { gen.definitions_[key] = line },
  setup: (gen, key, line) => { gen.setups_[key] = line },
}
onPartsRegistered((p) => {
  for (const [type, fn] of Object.entries(p.blockly?.generators ?? {})) {
    G[type] = (block, gen) => fn(block, gen, PART_GEN_HELPERS)
  }
})
