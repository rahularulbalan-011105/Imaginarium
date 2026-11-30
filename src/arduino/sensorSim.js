// ─────────────────────────────────────────────────────────────────────────────
// sensorSim — the single, reusable simulation interface for sensor readings.
//
// Every simulated sensor library (LDR / DHT11 / ColorSensor) routes its readings
// through here, so realistic, scene-driven simulation can later be added in ONE
// place without touching the libraries, the Arduino parser, the runtime wiring,
// or Blockly. Today it returns simulated/mock values, honouring any MANUAL value
// the user set in the electronics store — exactly the convention the existing
// ultrasonic / IR / gas sensors already use (electronicsStore.sensorValues).
//
// Store value keys (electronicsStore.sensorValues, keyed by scene object id):
//   ldr_sensor  → <id>            : 0–1023 raw analog light level
//   dht11       → <id>            : temperature °C
//               → <id>:hum        : relative humidity %
//   color_sensor→ <id>:rgb        : { r, g, b } 0–255
// A sensor with no manual value simply returns the simulated default.
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULTS = {
  ldrRaw:   512,                    // mid ambient light
  tempC:    25.0,                   // room temperature
  humidity: 50.0,                   // moderate humidity
  rgb:      { r: 120, g: 90, b: 60 },
}

const clamp   = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const clamp8  = (v) => clamp(Math.round(Number(v) || 0), 0, 255)
const num     = (v) => (v != null && !Number.isNaN(Number(v))) ? Number(v) : null
const valueAt = (store, key) => (key != null ? store?.sensorValues?.[key] : undefined)

// id == null means the sensor is not correctly wired/powered (not resolved from
// the pin map) → return a DISCONNECTED reading, not a simulated default. This is
// what makes wrong wiring actually fail instead of silently "working".

// LDR: virtual ambient-light level, 0 (dark) … 1023 (bright).
export function readLDR(store, id) {
  if (id == null) return 0                          // floating input reads ~dark
  const m = num(valueAt(store, id))
  return clamp(Math.round(m ?? DEFAULTS.ldrRaw), 0, 1023)
}

// LDR helper: light as a 0–100 % of full scale.
export function readLDRPercentage(store, id) {
  if (id == null) return 0
  return Math.round((readLDR(store, id) / 1023) * 100)
}

// DHT11: temperature in °C.
export function readTemperature(store, id) {
  if (id == null) return NaN                        // real DHT returns NaN on fault
  const m = num(valueAt(store, id))
  return m ?? DEFAULTS.tempC
}

// DHT11: relative humidity in %.
export function readHumidity(store, id) {
  if (id == null) return NaN
  const m = num(valueAt(store, id != null ? `${id}:hum` : null))
  return m ?? DEFAULTS.humidity
}

// Color sensor: reflected colour as { r, g, b } (0–255), or null if disconnected.
export function readColorRGB(store, id) {
  if (id == null) return null                       // no power/signal → no reading
  const m = valueAt(store, id != null ? `${id}:rgb` : null)
  if (m && typeof m === 'object') return { r: clamp8(m.r), g: clamp8(m.g), b: clamp8(m.b) }
  return { ...DEFAULTS.rgb }
}

// Classify an RGB triple into a named colour by its HUE, so a patch keeps its
// name when it's lit more or less brightly (the sensor a little higher or
// lower). Mirrors ColorSensor::readColor() in libraries/ColorSensor line for line.
export function classifyColor({ r, g, b }) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
  if (mx < 80) return 'Black'                        // too little light back
  if (mx - mn < mx * 0.25) return 'White'            // no strong tint (white / grey)
  let h                                              // hue, 0…360°
  if (mx === r) h = (60 * (g - b)) / (mx - mn)
  else if (mx === g) h = 120 + (60 * (b - r)) / (mx - mn)
  else h = 240 + (60 * (r - g)) / (mx - mn)
  if (h < 0) h += 360
  if (h < 15 || h >= 330) return 'Red'
  if (h < 40) return 'Orange'
  if (h < 70) return 'Yellow'
  if (h < 165) return 'Green'
  if (h < 195) return 'Cyan'
  if (h < 260) return 'Blue'
  return 'Magenta'
}
