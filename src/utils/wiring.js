// Shared wiring vocabulary for every wiring view (Pick a Pin, Workbench, 3D).
//
// There is ONE connection list — electronicsStore.connections:
//   connId → { fromPinId: 'compId:PIN', toPinId: 'compId:PIN', color? }
// Every view reads and writes that list; nothing keeps its own copy. `color` is
// optional — without it a wire is coloured by its electrical role.
import { ESP32_PIN_NAMES } from './esp32Board.js'
import { L298N_PIN_ORDER } from './l298n.js'
import { ULN2003_PIN_ORDER, STEPPER_WIRES } from './stepper.js'
import { ENC_MOTOR_PIN_ORDER } from './encoderMotor.js'
import { PCA_PIN_ORDER } from './pca9685.js'
import { TFT28_PIN_ORDER } from './tft28.js'
import { BREADBOARD_PINS } from './nets.js'

export const ELEC_TYPES = new Set(['arduino', 'subo', 'esp32', 'microbit', 'motor', 'motor_bo', 'motor_dc', 'led', 'servo', 'ir_sensor', 'ultrasonic', 'buzzer', 'oled', 'tft28', 'gas_sensor', 'color_sensor', 'ldr_sensor', 'dht11', 'l298n', 'stepper', 'uln2003', 'servo_cr', 'motor_enc', 'pca9685', 'gripper', 'breadboard', 'resistor', 'pushbutton', 'potentiometer', 'capacitor', 'diode', 'transistor', 'battery', 'slideswitch'])

export const PIN_DEFS = {
  // L298N motor driver: motor outputs, power terminal, logic header (utils/l298n.js).
  l298n:    L298N_PIN_ORDER,
  // 28BYJ-48 stepper (wires by colour) and its ULN2003 driver (utils/stepper.js).
  stepper:  STEPPER_WIRES,
  uln2003:  ULN2003_PIN_ORDER,
  // PCA9685 servo driver: header (GND OE SCL SDA VCC V+) + PWM0…PWM15 (utils/pca9685.js).
  pca9685:  PCA_PIN_ORDER,
  // ESP32 pin names are derived from the board table (utils/esp32Board.js) so the
  // wiring UI and the 3D board can never drift apart.
  esp32:    ESP32_PIN_NAMES,
  microbit: ['P0','P1','P2','3V','GND'],   // the five big edge rings; P0/P1/P2 are GPIO 0/1/2
  arduino:  ['D2','D3','D4','D5','D6','D7','D8','D9','D10','D11','5V','GND1','GND2','SDA','SCL'],   // SDA = A4, SCL = A5 (I2C)
  // Official Subo IO header (Subo.h): IO1..IO21 + power rails. Matches SUBO_PIN_ORDER in
  // electronicsFactory so these map to the same pinIds as the 3D pin spheres.
  subo:     ['IO1','IO2','IO3','IO4','IO5','IO6','IO7','IO8','IO9','IO10','IO11','IO12','IO13','IO14','IO15','IO16','IO17','IO18','IO19','IO20','IO21','5V','GND1','GND2'],
  motor:    ['TERM_A','TERM_B'],
  motor_bo: ['TERM_A','TERM_B'],
  motor_dc: ['TERM_A','TERM_B'],
  motor_enc: ENC_MOTOR_PIN_ORDER,     // TT motor + Hall encoder (utils/encoderMotor.js)
  led:      ['ANODE','CATHODE'],
  servo:    ['SIGNAL','VCC','GND'],
  servo_cr: ['SIGNAL','VCC','GND'],   // continuous servo: same lead
  gripper:  ['SIGNAL','VCC','GND'],   // the gripper's servo lead
  ir_sensor:  ['OUT','GND','VCC'],
  ultrasonic: ['VCC','TRIG','ECHO','GND'],
  buzzer:     ['SIGNAL','GND'],
  oled:       ['GND','VCC','SCL','SDA'],
  // Waveshare 2.8" touch LCD: its 13-pin GH1.25 header (utils/tft28.js).
  tft28:      TFT28_PIN_ORDER,
  gas_sensor: ['VCC','GND','DO','AO'],
  color_sensor: ['VCC','GND','S0','S1','S2','S3','OUT'],
  ldr_sensor:   ['VCC','GND','AO','DO'],
  dht11:        ['VCC','GND','DATA'],
  // Basics: breadboard (utils/nets.js has its hidden strips), resistor, push button, potentiometer.
  breadboard:   BREADBOARD_PINS,
  resistor:     ['A','B'],
  pushbutton:   ['PIN1','PIN2'],
  potentiometer: ['VCC','WIPER','GND'],
  capacitor:    ['POS','NEG'],           // electrolytic: + leg, − leg (striped)
  diode:        ['A','K'],               // anode, cathode (the banded end)
  transistor:   ['C','B','E'],           // NPN TO-92: collector, base, emitter
  battery:      ['BAT_V','BAT_G'],       // 9 V: + and − (named so the sensors' VCC/GND checks recognise them)
  slideswitch:  ['A','MID','B'],         // SPDT: MID connects to A or to B
}

/** 'power' | 'gnd' | 'signal' for a pin name. */
export function pinRole(pin) {
  if (/^(5V|3V3|3V|12V|VCC|VIN|V\+|ANODE|COM|RED|BAT_V|POS)$/i.test(pin)) return 'power'
  if (/^(GND\d*|CATHODE|BAT_G|NEG)$/i.test(pin)) return 'gnd'
  return 'signal'
}

export const ROLE_COLORS = { power: '#ef4444', gnd: '#1f2937' }
// Distinct signal colours (no red / near-black so they never read as power/ground).
export const SIGNAL_COLORS = ['#f97316', '#3b82f6', '#22c55e', '#a855f7', '#06b6d4', '#ec4899', '#eab308', '#14b8a6']
export const ROLE_LABEL = { power: 'Power', gnd: 'GND', signal: 'Signal' }

const pinOf = (pinId) => (pinId ?? '').split(':')[1] ?? ''
function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h) }

/** Electrical role of a connection: GND wins, then power, else signal. */
export function connectionRole(conn) {
  // A wire to a breadboard power rail takes the rail's colour (+ red, − black), like Tinkercad's.
  const rail = [pinOf(conn.fromPinId), pinOf(conn.toPinId)].map(p => /^(TP|BP)\d+$/.test(p) ? 'power' : /^(TM|BM)\d+$/.test(p) ? 'gnd' : null)
  if (rail.includes('gnd')) return 'gnd'
  if (rail.includes('power')) return 'power'
  const roles = [pinRole(pinOf(conn.fromPinId)), pinRole(pinOf(conn.toPinId))]
  if (roles.includes('gnd')) return 'gnd'
  if (roles.includes('power')) return 'power'
  return 'signal'
}

/** { role, color, label } for a connection — the same answer in every view. */
export function wireStyle(connId, conn) {
  const role = connectionRole(conn)
  const color = conn.color || ROLE_COLORS[role] || SIGNAL_COLORS[hash(connId) % SIGNAL_COLORS.length]
  return { role, color, label: ROLE_LABEL[role] }
}

/** 'Arduino_1 · D9' for a pin id. */
export function friendlyPin(pinId, objects) {
  if (!pinId) return '?'
  const [compId, pin] = pinId.split(':')
  const comp = objects.find(o => o.id === compId)
  return `${comp?.name ?? compId} · ${pin}`
}

/**
 * Can pin `a` be wired to pin `b`? → { ok, reason }. The user always makes the
 * connection; this only refuses the ones that can never be right:
 * a pin to itself, two pins of the same part, a repeat of an existing wire, and
 * a power pin straight onto a ground pin (a short circuit).
 * `ignoreId` = a wire being re-routed, so it doesn't count as its own duplicate.
 */
export function pinCheck(connections, a, b, ignoreId = null, selfOk = null) {
  if (!a || !b) return { ok: false, reason: '' }
  if (a === b) return { ok: false, reason: 'A wire needs two different pins' }
  const [ca, pa] = a.split(':'), [cb, pb] = b.split(':')
  if (ca === cb && !(selfOk && selfOk(ca))) return { ok: false, reason: "Can't wire a part to itself" }   // (a jumper between two breadboard holes is fine)
  const rest = ignoreId ? Object.fromEntries(Object.entries(connections).filter(([id]) => id !== ignoreId)) : connections
  if (isDuplicate(rest, a, b)) return { ok: false, reason: 'These pins are already wired together' }
  const ra = pinRole(pa), rb = pinRole(pb)
  if ((ra === 'power' && rb === 'gnd') || (ra === 'gnd' && rb === 'power')) return { ok: false, reason: 'Short circuit — power can’t connect straight to ground' }
  return { ok: true, reason: '' }
}

/** True if this exact pair is already wired (either direction). */
export function isDuplicate(connections, a, b) {
  return Object.values(connections).some(c =>
    (c.fromPinId === a && c.toPinId === b) || (c.fromPinId === b && c.toPinId === a))
}
