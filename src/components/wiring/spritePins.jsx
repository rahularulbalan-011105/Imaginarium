// Terminal positions for parts drawn from their 3D-model sprite (see spriteRenderer.js).
//
// Each entry gives, per pin NAME, [x, y] as FRACTIONS of the sprite (0–1 across/down), measured against the
// rendered model so a terminal sits exactly on the real socket / pad / screw terminal. Pin names come from
// PIN_DEFS and are untouched, so saved projects, wiring and simulation keep working; only the drawn position
// of a terminal moves. A part with no entry here keeps the position its shape function gave it.
//
// `aspect` = sprite width / height, so the card keeps the model's true proportions (no stretching).

import { PHYS_CM, PX_PER_CM } from './physical.jsx'

const P = 0.0338                                    // Arduino header pitch (2.54 mm) as a fraction of board length
const dx = (n) => (n <= 7 ? 0.924 - n * P : 0.924 - 7 * P - 1.6 * P - (n - 8) * P)   // D0 … D13 along the top header
const arduino = () => {
  const out = {}
  for (let n = 2; n <= 11; n++) out[`D${n}`] = [dx(n), 0.055]
  out['5V'] = [0.589, 0.94]; out.GND1 = [0.622, 0.94]; out.GND2 = [0.656, 0.94]
  out.SDA = [0.889, 0.94]; out.SCL = [0.921, 0.94]
  return out
}

// PCA9685: 6-pin header down the left edge; 16 servo outputs in four groups of four (signal = the yellow row).
const pca = () => {
  const out = { GND: [0.042, 0.25], OE: [0.042, 0.35], SCL: [0.042, 0.448], SDA: [0.042, 0.548], VCC: [0.042, 0.649], 'V+': [0.042, 0.75] }
  const gx = [[0.148, 0.188, 0.229, 0.269], [0.363, 0.404, 0.444, 0.485], [0.579, 0.619, 0.659, 0.700], [0.793, 0.833, 0.875, 0.915]]
  gx.flat().forEach((x, ch) => { out[`PWM${ch}`] = [x, 0.665] })
  return out
}
// ULN2003: IN1–IN4 + the power pair along the bottom edge, motor socket (OUT1–OUT4, COM) at the top.
const uln = () => ({
  IN1: [0.083, 0.919], IN2: [0.156, 0.919], IN3: [0.227, 0.919], IN4: [0.300, 0.919], GND: [0.575, 0.919], VCC: [0.644, 0.919],
  OUT1: [0.271, 0.141], OUT2: [0.343, 0.141], OUT3: [0.414, 0.141], OUT4: [0.486, 0.141], COM: [0.557, 0.141],
})

// Sensors & motor: terminals measured on the rendered pads / header / motor tab.
const row = (names, xs, y) => Object.fromEntries(names.map((n, i) => [n, [xs[i], y]]))

export const SPRITE_PINS = {
  ultrasonic: { aspect: 360 / 209, silk: true, pins: row(['VCC', 'TRIG', 'ECHO', 'GND'], [0.409, 0.467, 0.521, 0.58], 0.705) },
  oled:       { aspect: 214 / 216, pins: row(['GND', 'VCC', 'SCL', 'SDA'], [0.361, 0.453, 0.544, 0.632], 0.045) },
  gas_sensor: { aspect: 134 / 256, pins: row(['VCC', 'GND', 'DO', 'AO'], [0.311, 0.428, 0.572, 0.692], 0.78) },
  // Keep the IR silk markings visible, but stagger the wiring labels so the
  // closely spaced header pins remain easy to identify at the sensor's true size.
  ir_sensor:  { aspect: 73 / 248, pins: row(['OUT', 'GND', 'VCC'], [0.242, 0.457, 0.63], 0.785) },
  dht11:      { aspect: 112 / 224, pins: row(['VCC', 'GND', 'DATA'], [0.31, 0.476, 0.65], 0.755) },
  motor_dc:   { aspect: 280 / 148, pins: { TERM_A: [0.14, 0.25], TERM_B: [0.14, 0.74] } },
  l298n:      { aspect: 260 / 259, pins: {} },       // terminals keep their (already correct) fractions; only the card's aspect changes

  arduino: { aspect: 544 / 386, pins: arduino() },
  pca9685: { aspect: 500 / 203, pins: pca() },
  uln2003: { aspect: 280 / 256, silkRe: /^OUT|^COM$/, pins: uln() },
}

/** Re-place `shape`'s terminals on its sprite (and give the card the model's true aspect). */
export function applySpritePins(shape, type) {
  const spec = SPRITE_PINS[type]
  if (!spec) return shape
  const cm = PHYS_CM[type]                                  // true size → the card (one px/cm for every part)
  const w = cm ? cm[0] * PX_PER_CM : shape.w, h = cm ? cm[1] * PX_PER_CM : Math.round(shape.w / spec.aspect)
  const pins = shape.pins.map((q) => {
    const f = spec.pins[q.pin]
    const silk = q.silk || spec.silk || (spec.silkRe && spec.silkRe.test(q.pin))     // the model prints its own labels / pitch is tight
    if (!f) return { ...q, silk, x: (q.x / shape.w) * w, y: (q.y / shape.h) * h }
    return { ...q, silk, x: f[0] * w, y: f[1] * h }
  })
  // the hand-drawn fallback art is stretched onto the same card, so it never mismatches the terminals
  const art = <g transform={`scale(${w / shape.w} ${h / shape.h})`}>{shape.art}</g>
  return { ...shape, w, h, pins, art }
}
