import { create } from 'zustand'
import { v4 as uuidv4 } from 'uuid'
import { esp32GpioFromName } from '../utils/esp32Board.js'
import { L298N_INPUTS } from '../utils/l298n.js'
import { ULN2003_INPUTS } from '../utils/stepper.js'

export const DEFAULT_CODE = `// Arduino Code
// Motor TERM_A connected to Pin ~3 (PWM)
// Motor TERM_B connected to GND

int motorPin = 3;

void setup() {
  pinMode(motorPin, OUTPUT);
}

void loop() {
  // Ramp up
  analogWrite(motorPin, 220);
  delay(2000);

  // Slow
  analogWrite(motorPin, 80);
  delay(1000);

  // Stop
  analogWrite(motorPin, 0);
  delay(1000);
}`

export const useElectronicsStore = create((set, get) => ({
  // connId → { fromPinId, toPinId }
  // e.g. "compA:D3→compB:TERM_A"
  connections: {},

  // In-progress wire in the Wiring panel (read-only mirror for the guided coach):
  // mode 'idle' | 'source' (srcPin picked) | 'confirm' (both picked, awaiting Connect).
  wireDraft: { mode: 'idle', srcPin: null, dstPin: null },
  setWireDraft: (d) => set({ wireDraft: d }),

  code: DEFAULT_CODE,

  // Serialized Blockly workspace (JSON) for the visual code editor, and the
  // C++ those blocks last wrote. code === blocksCode → the program came from
  // the blocks; otherwise it was written in C++ and the blocks must not touch it.
  blocksJson: null,
  blocksCode: null,

  simulation: {
    running: false,
    motorSpeeds: {},   // motorComponentId → 0-255
    servoAngles: {},   // servoComponentId → 0-180
  },

  // objectId → motorId  (geometry objects physically attached to a motor's rotor shaft)
  attachments: {},

  // Live sensor input values, set by the Sensor panel during simulation and read
  // by digitalRead / analogRead / pulseIn. Meaning depends on component type:
  //   ir_sensor → 0|1 (object detected) · gas_sensor → 0-1023 (analog) · ultrasonic → distance (cm)
  sensorValues: {},
  setSensorValue: (id, value) =>
    set(s => ({ sensorValues: { ...s.sensorValues, [id]: value } })),

  // Auto = IR/ultrasonic read the live distance to the nearest scene shape.
  // Manual = values come from the Sensor panel sliders/toggles.
  autoSense: true,
  setAutoSense: (v) => set({ autoSense: v }),

  // ── ESP32 ──────────────────────────────────────────────────────────────────
  // Only USER-driven, low-frequency state lives here (re-renders are cheap at
  // this rate). High-frequency runtime state — Wi-Fi/BLE status, network and
  // readout values coming back from firmware — lives on simulationManager.esp32
  // and is polled by the panel, so a chatty sketch can never storm React.

  /** 'sim' = simulated board · 'hw' = a real board over a hardware link. */
  esp32Mode: 'sim',
  setEsp32Mode: (m) => set({ esp32Mode: m === 'hw' ? 'hw' : 'sim' }),

  /** Program-declared control values: id → number. Read by the firmware. */
  esp32Controls: {},
  setEsp32Control: (id, value) =>
    set((s) => ({ esp32Controls: { ...s.esp32Controls, [id]: value } })),
  /** Seed values from freshly parsed @control annotations (keeps live edits). */
  seedEsp32Controls: (defaults) =>
    set((s) => {
      const next = {}
      for (const [id, v] of Object.entries(defaults)) next[id] = s.esp32Controls[id] ?? v
      return { esp32Controls: next }
    }),

  /** Text typed into the Simulation tab's serial box, drained by Serial.read(). */
  esp32SerialIn: '',
  // Typed input arrives as a LINE, so terminate it: a sketch using
  // Serial.readStringUntil('\n') must see a complete line, like on hardware.
  pushEsp32SerialIn: (text) => set((s) => {
    const t = String(text ?? '')
    return { esp32SerialIn: (s.esp32SerialIn + (t.endsWith('\n') ? t : t + '\n')).slice(-4096) }
  }),
  consumeEsp32SerialIn: (n) => set((s) => ({ esp32SerialIn: s.esp32SerialIn.slice(n) })),

  // ── connections ──────────────────────────────────────────────────────────
  // The ONE connection list every wiring view (Pick a Pin, Workbench, 3D) uses.
  // `extra` may carry an explicit { color }; without it wires are role-coloured.
  addWireConnection: (fromPinId, toPinId, connId, extra) => {
    set(s => ({
      connections: { ...s.connections, [connId]: { fromPinId, toPinId, ...(extra ?? {}) } },
    }))
  },

  // Edit a wire in place (colour, or re-point one end) — same record, same id.
  updateWireConnection: (connId, patch) => {
    set(s => s.connections[connId]
      ? { connections: { ...s.connections, [connId]: { ...s.connections[connId], ...patch } } }
      : {})
  },

  removeWireConnection: (connId) => {
    set(s => {
      const next = { ...s.connections }
      delete next[connId]
      return { connections: next }
    })
  },

  removeConnectionsFor: (componentId) => {
    set(s => {
      const next = {}
      for (const [id, c] of Object.entries(s.connections)) {
        if (!c.fromPinId.startsWith(componentId) && !c.toPinId.startsWith(componentId)) {
          next[id] = c
        }
      }
      return { connections: next }
    })
  },

  // ── attachments ───────────────────────────────────────────────────────────
  attachToMotor: (objectId, motorId) =>
    set(s => ({ attachments: { ...s.attachments, [objectId]: motorId } })),

  detachFromMotor: (objectId) => {
    if (!get().attachments[objectId]) return
    set(s => {
      const next = { ...s.attachments }
      delete next[objectId]
      return { attachments: next }
    })
  },

  detachAllForMotor: (motorId) =>
    set(s => {
      const next = {}
      for (const [id, mid] of Object.entries(s.attachments)) {
        if (mid !== motorId) next[id] = mid
      }
      return { attachments: next }
    }),

  clearAttachments: () => set({ attachments: {} }),

  // ── bulk restore (used when loading a saved project) ─────────────────────
  setConnections: (connections) => set({ connections }),
  setAttachments: (attachments) => set({ attachments }),

  // ── code ─────────────────────────────────────────────────────────────────
  setCode: (code) => set({ code }),
  setBlocksJson: (blocksJson) => set({ blocksJson }),
  setBlocksCode: (blocksCode) => set({ blocksCode }),
  /** A project's blocks (saved with it), or none: never carry blocks across projects. */
  loadBlocks: (blocksJson = null, blocksCode = null) => set({ blocksJson, blocksCode }),

  // ── simulation ───────────────────────────────────────────────────────────
  setMotorSpeed: (motorId, speed) =>
    set(s => ({
      simulation: {
        ...s.simulation,
        motorSpeeds: { ...s.simulation.motorSpeeds, [motorId]: speed },
      },
    })),

  setServoAngle: (servoId, angle) =>
    set(s => ({
      simulation: {
        ...s.simulation,
        servoAngles: { ...s.simulation.servoAngles, [servoId]: angle },
      },
    })),

  startSimulation: () =>
    set(s => ({ simulation: { ...s.simulation, running: true } })),

  stopSimulation: () =>
    set(() => ({ simulation: { running: false, motorSpeeds: {}, servoAngles: {} } })),
}))

// ── Helpers for SimulationManager ────────────────────────────────────────────

// Extract pin number from a pinId like "compId:D3" → 3, "compId:GND1" → null
// SUBO board: silk label IOn → actual ESP32-S3 GPIO (from the Subo Arduino library)
export const SUBO_IO_TO_GPIO = {
  IO1: 4,  IO2: 39, IO3: 13, IO4: 38, IO5: 14, IO6: 48, IO7: 42,
  IO8: 5,  IO9: 41, IO10: 40, IO11: 6, IO12: 7, IO13: 15, IO14: 16,
  IO15: 17, IO16: 18, IO17: 8, IO18: 11, IO19: 10, IO20: 9, IO21: 3,
}
export const SUBO_ADC_IOS = new Set(['IO1', 'IO5', 'IO8', 'IO11', 'IO12', 'IO17', 'IO19', 'IO20', 'IO21'])

export function pinNameToNumber(pinName) {
  if (!pinName) return null
  const d = pinName.match(/^D(\d+)$/)
  if (d) return parseInt(d[1], 10)
  const pm = pinName.match(/^P(\d+)$/)               // micro:bit edge pins P0 / P1 / P2
  if (pm) return parseInt(pm[1], 10)
  // SUBO IOn label → its GPIO number, so wiring to IOn maps the same as the code's pins
  if (pinName in SUBO_IO_TO_GPIO) return SUBO_IO_TO_GPIO[pinName]
  // ESP32 header pins are named by GPIO ('GPIO23'), and TX0/RX0 are GPIO1/3 —
  // the board table is the authority (utils/esp32Board.js).
  const g = esp32GpioFromName(pinName)
  if (g != null) return g
  return null
}

// Terminals that indicate the component receives a signal (not GND/power returns)
const SIGNAL_TERMINALS = ['TERM', 'ANODE', 'SIGNAL']

// Given connections + scene objects, build pin-number → component lookup.
// For motors, `terminal` is 'A' (TERM_A) or 'B' (TERM_B).
// Net motor speed = TERM_A_value − TERM_B_value, so swapping connections reverses direction.
// Returns pin → [{ id, type, terminal }, ...] so multiple components on the same pin all fire.
export function buildPinToComponentMap(connections, objects) {
  const byId = {}
  for (const o of objects) byId[o.id] = o

  const map = {}   // pin → [{ id, type, terminal }]
  for (const { fromPinId, toPinId } of Object.values(connections)) {
    const pairs = [[fromPinId, toPinId], [toPinId, fromPinId]]
    for (const [a, b] of pairs) {
      const [, aPin] = a.split(':')
      const [bComp, bPin] = b.split(':')
      const pinNum = pinNameToNumber(aPin)
      if (pinNum === null) continue
      const bObj = byId[bComp]
      if (!bObj) continue
      let terminal
      if (bObj.type === 'l298n') {
        // Motor driver: a board pin feeds one of its control inputs. `terminal`
        // names the input (IN1…IN4 / ENA / ENB); SimulationManager turns those
        // into OUT levels and on into the motors wired to them (utils/l298n.js).
        if (!L298N_INPUTS.includes(bPin)) continue
        terminal = bPin
      } else if (bObj.type === 'uln2003') {
        // Stepper driver: IN1…IN4 switch the coils (utils/stepper.js).
        if (!ULN2003_INPUTS.includes(bPin)) continue
        terminal = bPin
      } else {
        if (!SIGNAL_TERMINALS.some(t => bPin?.startsWith(t))) continue
        // For motors, track which terminal so direction is determined by polarity.
        // TERM_A → positive contribution; TERM_B → negative contribution.
        terminal = bPin === 'TERM_B' ? 'B' : 'A'
      }
      if (!map[pinNum]) map[pinNum] = []
      if (!map[pinNum].some(c => c.id === bComp && c.terminal === terminal))
        map[pinNum].push({ id: bComp, type: bObj.type, terminal })
    }
  }
  return map
}

// Sensor components whose output pins feed a value back to the controller.
export const SENSOR_TYPES = new Set(['ir_sensor', 'ultrasonic', 'gas_sensor', 'color_sensor', 'ldr_sensor', 'dht11', 'potentiometer'])
const SENSOR_OUTPUT_PINS = ['OUT', 'DO', 'AO', 'ECHO', 'SIGNAL', 'DATA', 'WIPER']

// ── Pin ROLE tests (by pin-key name, matching PIN_DEFS naming across boards) ──
// A sensor's VCC must reach a positive supply rail; its GND must reach a ground
// rail. These recognise the far-end pin a sensor's power/ground legs connect to.
//   supply : Arduino 5V · generic VCC/3V3/VIN · SUBO IOn_V
//   ground : Arduino GND/GND1/GND2 · SUBO IOn_G
export function isSupplyPinName(name) {
  if (!name) return false
  return /^(5V|3V3|3V|VIN|VCC)$/.test(name) || name.endsWith('_V')
}
export function isGroundPinName(name) {
  if (!name) return false
  return /^GND\d*$/.test(name) || name === 'G' || name.endsWith('_G')
}

// A sensor only produces real readings when it is BOTH powered (its VCC pin
// wired to a supply rail) AND grounded (its GND pin wired to a ground rail).
// Missing/incorrect power or ground → dead hardware, exactly like the real part.
export function isSensorPowered(connections, objects, sensorId) {
  let powered = false, grounded = false
  for (const { fromPinId, toPinId } of Object.values(connections)) {
    for (const [a, b] of [[fromPinId, toPinId], [toPinId, fromPinId]]) {
      const [aComp, aPin] = a.split(':')
      const [, bPin] = b.split(':')
      if (aComp !== sensorId) continue           // a = the sensor's own pin
      if (aPin === 'VCC' && isSupplyPinName(bPin)) powered  = true
      if (aPin === 'GND' && isGroundPinName(bPin)) grounded = true
    }
  }
  return powered && grounded
}

// A motor driver only works when it shares a ground with the board driving it:
// its GND pin must reach a ground pin on another part. (Without that the board's
// HIGH/LOW has no reference — the classic "motors don't move" wiring mistake.)
export function isDriverGrounded(connections, driverId) {
  for (const { fromPinId, toPinId } of Object.values(connections)) {
    for (const [a, b] of [[fromPinId, toPinId], [toPinId, fromPinId]]) {
      const [aComp, aPin] = a.split(':')
      const [bComp, bPin] = b.split(':')
      if (aComp === driverId && aPin === 'GND' && bComp !== driverId && isGroundPinName(bPin)) return true
    }
  }
  return false
}

// pinNum → { id, type, pin } for any MCU pin wired to a SENSOR's output pin, so
// digitalRead/analogRead/pulseIn(pin) can return that sensor's live value.
// A sensor is only included if it is correctly powered + grounded — an output
// on the right pin but with no/wrong power is skipped, so it reads as dead.
export function buildSensorInputMap(connections, objects) {
  const byId = {}
  for (const o of objects) byId[o.id] = o
  const map = {}
  for (const { fromPinId, toPinId } of Object.values(connections)) {
    for (const [a, b] of [[fromPinId, toPinId], [toPinId, fromPinId]]) {
      const [, aPin] = a.split(':')
      const [bComp, bPin] = b.split(':')
      const pinNum = pinNameToNumber(aPin)
      if (pinNum === null) continue
      const bObj = byId[bComp]
      if (!bObj || !SENSOR_TYPES.has(bObj.type)) continue
      if (!SENSOR_OUTPUT_PINS.includes(bPin)) continue
      if (!isSensorPowered(connections, objects, bComp)) continue
      map[pinNum] = { id: bComp, type: bObj.type, pin: bPin }
    }
  }
  // Slide switch (SPDT): MID joins A (position 0) or B (position 1). A controller pin on one contact and
  // ground on another makes an input; it reads LOW only while the switch connects those two contacts.
  for (const o of objects) {
    if (o.type !== 'slideswitch') continue
    for (const [sig, gnd] of [['MID', 'A'], ['MID', 'B'], ['A', 'MID'], ['B', 'MID']]) {
      const sigId = `${o.id}:${sig}`, gndId = `${o.id}:${gnd}`
      let pinNum = null, grounded = false
      for (const { fromPinId, toPinId } of Object.values(connections)) {
        for (const [a, b] of [[fromPinId, toPinId], [toPinId, fromPinId]]) {
          const [bComp, bPin] = b.split(':')
          if (a === sigId && bComp !== o.id) { const n = pinNameToNumber(bPin); if (n !== null) pinNum = n }
          if (a === gndId && bComp !== o.id && isGroundPinName(bPin)) grounded = true
        }
      }
      if (pinNum !== null && grounded) map[pinNum] = { id: o.id, type: 'slideswitch', pin: sig === 'MID' ? gnd : sig }
    }
  }
  // Push buttons: one leg reaches a controller pin, the other reaches ground. Pressing
  // closes the switch, pulling the pin LOW (idle reads HIGH through INPUT_PULLUP).
  for (const o of objects) {
    if (o.type !== 'pushbutton') continue
    for (const [sig, gnd] of [['PIN1', 'PIN2'], ['PIN2', 'PIN1']]) {
      const sigId = `${o.id}:${sig}`, gndId = `${o.id}:${gnd}`
      let pinNum = null, grounded = false
      for (const { fromPinId, toPinId } of Object.values(connections)) {
        for (const [a, b] of [[fromPinId, toPinId], [toPinId, fromPinId]]) {
          const [bComp, bPin] = b.split(':')
          if (a === sigId && bComp !== o.id) { const n = pinNameToNumber(bPin); if (n !== null) pinNum = n }
          if (a === gndId && bComp !== o.id && isGroundPinName(bPin)) grounded = true
        }
      }
      if (pinNum !== null && grounded) map[pinNum] = { id: o.id, type: 'pushbutton', pin: sig }
    }
  }
  return map
}

// Legacy: motor-only map (kept for backward compat)
export function buildPinToMotorMap(connections) {
  const map = {}
  for (const { fromPinId, toPinId } of Object.values(connections)) {
    const pairs = [[fromPinId, toPinId], [toPinId, fromPinId]]
    for (const [a, b] of pairs) {
      const [, aPin] = a.split(':')
      const [bComp, bPin] = b.split(':')
      const pinNum = pinNameToNumber(aPin)
      if (pinNum !== null && bPin?.startsWith('TERM')) map[pinNum] = bComp
    }
  }
  return map
}

/** True when the program was written in C++ (not made by the blocks, not the starter sketch). */
export function isHandWrittenCode(s) {
  if (!s.code || s.code === DEFAULT_CODE) return false
  return !(s.blocksJson && s.code === s.blocksCode)
}
