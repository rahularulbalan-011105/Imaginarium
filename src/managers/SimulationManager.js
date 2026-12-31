import { irLineReading } from './testField.js'
import { buildPinToComponentMap, buildSensorInputMap, isSensorPowered, isDriverGrounded, SENSOR_TYPES, useElectronicsStore, pinNameToNumber, isSupplyPinName, isGroundPinName } from '../stores/electronicsStore.js'
import { buildDriverOutputMap, l298nOutputs } from '../utils/l298n.js'
import { crMotorSpeed } from '../utils/continuousServo.js'
import { encoderWiring, outputRpm, stepRpm, quadCount, UNO_INTERRUPT_PINS } from '../utils/encoderMotor.js'
import { motorSpeedMul } from '../utils/motors.js'
import { ratioOf } from '../utils/gearMotor.js'
import { pcaWiring, pulseToAngle, hex, SERVO_MAX_HZ } from '../utils/pca9685.js'

// Parts that take a servo signal: servos, continuous servos, and the gripper's servo.
const SERVO_LIKE = new Set(['servo', 'servo_cr', 'gripper'])
import { buildStepperWiring, isUln2003Powered, uln2003Outputs, createRotor, driveRotor, shaftAngle, ULN2003_INPUTS, MAX_RPM } from '../utils/stepper.js'
import { roboticsHardware } from './physics/robotics/telemetry.js'
import { objectManager } from './ObjectManager.js'
import { parseAndTranspile } from '../utils/arduinoParser.js'
import { createSensorLibraries } from '../arduino/sensorLibs.js'
import { ultrasonicCm, ultrasonicEchoUs, irDetects, gasDigital, MODULE_SENSOR_TYPES, moduleLevel, moduleAnalogRaw, moduleDigital, moduleTriggered, readBMP280, readMPU6050 } from '../arduino/sensorSim.js'
import { createMotionTracker } from '../arduino/motionSim.js'
import { i2cSensorWiring, I2C_SENSOR_TYPES } from '../utils/i2cSensors.js'
import { runSketchSandboxed } from './sketchSandbox.js'
import { ESP32_PINS } from '../utils/esp32Board.js'
import { parseControlAnnotations, controlDefaults } from '../utils/esp32Controls.js'
import { servoWiring, attachIssue, makeIssue } from './physics/robotics/diagnosis.js'
import { reportIssue, clearIssues, setSerialSink, resolveIssue } from './simIssues.js'
import { CircuitBridge, partSandboxRuntime, partSandboxConsts } from '../circuit/simBridge.js'

const MOTOR_TYPES = new Set(['motor', 'motor_bo', 'motor_dc', 'motor_enc'])

// NOTE_* frequency constants — mirrors src/arduino/libraries/Subo/pitches.h so
// official SUBO melody sketches (playTone(NOTE_C5, …)) compile unchanged.
const SUBO_NOTES = {
  NOTE_B0:31,NOTE_C1:33,NOTE_CS1:35,NOTE_D1:37,NOTE_DS1:39,NOTE_E1:41,NOTE_F1:44,NOTE_FS1:46,NOTE_G1:49,NOTE_GS1:52,NOTE_A1:55,NOTE_AS1:58,NOTE_B1:62,
  NOTE_C2:65,NOTE_CS2:69,NOTE_D2:73,NOTE_DS2:78,NOTE_E2:82,NOTE_F2:87,NOTE_FS2:93,NOTE_G2:98,NOTE_GS2:104,NOTE_A2:110,NOTE_AS2:117,NOTE_B2:123,
  NOTE_C3:131,NOTE_CS3:139,NOTE_DB3:139,NOTE_D3:147,NOTE_DS3:156,NOTE_EB3:156,NOTE_E3:165,NOTE_F3:175,NOTE_FS3:185,NOTE_G3:196,NOTE_GS3:208,NOTE_A3:220,NOTE_AS3:233,NOTE_B3:247,
  NOTE_C4:262,NOTE_CS4:277,NOTE_D4:294,NOTE_DS4:311,NOTE_E4:330,NOTE_F4:349,NOTE_FS4:370,NOTE_G4:392,NOTE_GS4:415,NOTE_A4:440,NOTE_AS4:466,NOTE_B4:494,
  NOTE_C5:523,NOTE_CS5:554,NOTE_D5:587,NOTE_DS5:622,NOTE_E5:659,NOTE_F5:698,NOTE_FS5:740,NOTE_G5:784,NOTE_GS5:831,NOTE_A5:880,NOTE_AS5:932,NOTE_B5:988,
  NOTE_C6:1047,NOTE_CS6:1109,NOTE_D6:1175,NOTE_DS6:1245,NOTE_E6:1319,NOTE_F6:1397,NOTE_FS6:1480,NOTE_G6:1568,NOTE_GS6:1661,NOTE_A6:1760,NOTE_AS6:1865,NOTE_B6:1976,
  NOTE_C7:2093,NOTE_CS7:2217,NOTE_D7:2349,NOTE_DS7:2489,NOTE_E7:2637,NOTE_F7:2794,NOTE_FS7:2960,NOTE_G7:3136,NOTE_GS7:3322,NOTE_A7:3520,NOTE_AS7:3729,NOTE_B7:3951,
  NOTE_C8:4186,NOTE_CS8:4435,NOTE_D8:4699,NOTE_DS8:4978,REST:0,
}

// Names that are injected as closure variables — skip any user #define with these
// names to avoid "Identifier already declared" errors in strict mode.
const BUILTIN_NAMES = new Set([
  'analogWrite','digitalWrite','pinMode','digitalRead','analogRead',
  'delay','HIGH','LOW','OUTPUT','INPUT',
  'millis','micros','map','constrain',
  'abs','min','max','sq','sqrt','pow','floor','ceil','round','log','exp',
  'sin','cos','tan','random','randomSeed','Serial','onRuntimeError',
  'Servo','Stepper','Adafruit_PWMServoDriver',
  // Print bases (sketchSandbox defines them; a sketch's own #define is skipped)
  'HEX','DEC','OCT','BIN',
  // Interrupts (encoder sketches)
  'attachInterrupt','detachInterrupt','digitalPinToInterrupt','interrupts','noInterrupts','RISING','FALLING','CHANGE',
  // SUBO library API + constants
  'SuboMatrixInit','setAllLED','setSingleLED','playLEDSeq','stripclear',
  'playTone','stopBuzzer','playBuzSeq','start_motors','drive_motors','runMotor',
  'IO1','IO2','IO3','IO4','IO5','IO6','IO7','IO8','IO9','IO10','IO11','IO12',
  'IO13','IO14','IO15','IO16','IO17','IO18','IO19','IO20','IO21',
  'SUBO_BUZZER_PIN','SUBO_LED_PIN','SUBO_LED_NUM','SUBO_BUTTONR','SUBO_BUTTONL',
  // Legged locomotion API
  'walk','turn','stopWalking',
  // Sensors / outputs API + constants
  'delayMicroseconds','pulseIn','tone','noTone','Wire','Adafruit_SSD1306',
  'A0','A1','A2','A3','A4','A5','A6','A7','INPUT_PULLUP','LED_BUILTIN',
  'A10','A12','A13','A14','A15','A16','A17','A18','A19','INPUT_PULLDOWN',
  'WHITE','BLACK','SSD1306_WHITE','SSD1306_BLACK','SSD1306_INVERSE',
  'SSD1306_SWITCHCAPVCC','SSD1306_EXTERNALVCC','SCREEN_WIDTH','SCREEN_HEIGHT',
  // New sensor libraries (LDR / DHT11 / ColorSensor) + their pin macros
  'LDR','DHT11','ColorSensor','RGB','S0','S1','S2','S3','OUT',
  // I²C sensor libraries (Adafruit_BMP280 · MPU6050_light) — sketchSandbox.js
  'Adafruit_BMP280','MPU6050',
  // Physics-simulated hardware (articulated robots): IMU / joint encoders / battery
  'IMU','Encoder','Battery',
  // ESP32: LEDC PWM / DAC / touch, simulated Wi-Fi + Bluetooth, sim controls
  'ledcSetup','ledcAttachPin','ledcAttach','ledcWrite','ledcDetach','ledcRead',
  'dacWrite','touchRead','analogReadResolution','analogSetAttenuation',
  'WiFi','WiFiClient','BluetoothSerial','BLESerial',
  'WL_IDLE_STATUS','WL_NO_SSID_AVAIL','WL_CONNECTED','WL_CONNECT_FAILED','WL_DISCONNECTED',
  'WIFI_STA','WIFI_AP','WIFI_AP_STA','WIFI_OFF',
  'controlValue','controlPublish',
  // SUBO pitches.h note constants
  ...Object.keys(SUBO_NOTES),
])

// ── ESP32 runtime state ──────────────────────────────────────────────────────
// Lives here (not in a store) because firmware can touch it every loop
// iteration; the Simulation tab polls it at a low rate. Everything in here is
// SIMULATED unless `mode === 'hw'` and a hardware link is attached.
const MAX_LOG = 200
function freshEsp32State() {
  return {
    mode: 'sim',
    firmware: 'idle',                 // idle | running | error
    wifi: {
      status: 0,                      // WL_IDLE_STATUS
      mode: 0, ssid: '', ip: '0.0.0.0', apIp: '192.168.4.1',
      rssi: 0, mac: '24:6F:28:AA:BB:CC', ap: false, connecting: false,
    },
    ble: { kind: null, name: '', connected: false, buf: '', available: 0 },
    net: { available: 0, buf: '', open: false },
    readouts: {},                     // controlPublish(id, v)
    ledc: {},                         // pin → { freq, bits }
    touch: {},                        // gpio → value
    log: [],                          // [{ at, ch, text }] — net / ble / wifi events
    rev: 0,                           // bumped on change so the panel can poll cheaply
  }
}

class SimulationManager {
  constructor() {
    this._running         = false
    this._cancelDelay     = null
    this._sandbox         = null
    this.esp32            = freshEsp32State()
    this._onMotorSpeed    = null
    this._onLedBrightness = null
    this._onServoAngle    = null
    this._onRuntimeError  = null
    this._onSerialOut     = null
    this._onOled          = null
    this._onBuzzer        = null
    this._audio           = null
    this._stopOsc         = null
    this._connections     = {}
    this._objects         = []
    this.motorSpeeds      = {}   // motorId → signed speed −255…+255
    this._motorTerminals  = {}   // motorId → { A: 0, B: 0 }
    this.ledBrightness    = {}
    this.servoAngles      = {}   // servoId → angle 0–180°
    this.stepperRotors    = {}   // stepperId → { pos (full steps), lastT, missed } (utils/stepper.js)
    this.encoders         = {}   // motor_enc id → { revs (motor shaft), rpm (output, actual) } (utils/encoderMotor.js)
    this.motorLoad        = {}   // motorId → load factor 0…1, set by DriveManager while a robot drives
    // Legged locomotion drive intent set by the sketch via walk()/turn(). Units
    // match DrivePanel's drive controls (speed = scene units/s, turn = rad/s) so
    // DriveManager can use them interchangeably. _leggedCmd flips true the first
    // time the code issues any walk/turn/stopWalking call — that's the signal to
    // let the gait engine translate the body instead of skipping it.
    this.leggedDrive      = { speed: 0, turn: 0 }
    this._leggedCmd       = false
  }

  configure(connections, objects, onMotorSpeed, onRuntimeError, onSerialOut, onLedBrightness, onServoAngle, onOled, onBuzzer) {
    this._connections     = connections
    this._objects         = objects
    this._onMotorSpeed    = onMotorSpeed    ?? null
    this._onRuntimeError  = onRuntimeError  ?? null
    this._onSerialOut     = onSerialOut     ?? null
    this._onLedBrightness = onLedBrightness ?? null
    this._onServoAngle    = onServoAngle    ?? null
    this._onOled          = onOled          ?? null
    this._onBuzzer        = onBuzzer        ?? null
  }

  start(code) {
    this.stop()
    this._running = true
    // Reset code-driven legged locomotion each run.
    this.leggedDrive = { speed: 0, turn: 0 }
    this._leggedCmd  = false
    this.actuatorCalls = 0    // Servo.write/walk/turn calls this run (diagnosis: is the code commanding anything?)
    this._warnedCrPwm = false // "a continuous servo needs the Servo library" — once per run
    // "Why isn't it moving" notes go to this sketch's Serial monitor.
    setSerialSink(this._onSerialOut ? (t) => this._onSerialOut?.(t) : null)

    const pinMap    = buildPinToComponentMap(this._connections, this._objects)
    const sensorMap = buildSensorInputMap(this._connections, this._objects)
    const self      = this

    // Which board is this sketch for? ESP32 differs from an AVR in ways the
    // runtime must honour — chiefly a 12-bit ADC (0…4095, not 0…1023).
    this._board = this._objects.some(o => o.type === 'esp32') ? 'esp32'
      : this._objects.some(o => o.type === 'subo') ? 'subo'
      : (!this._objects.some(o => o.type === 'arduino') && this._objects.some(o => o.type === 'attiny85')) ? 'attiny85'
      : (!this._objects.some(o => o.type === 'arduino') && this._objects.some(o => o.type === 'microbit')) ? 'microbit' : 'arduino'

    // ── circuit bridge: the MNA solver + catalogue parts (src/circuit, src/parts).
    // Inactive (no-op) unless the scene holds a catalogue part.
    this._circuitT = null
    this._circuit = new CircuitBridge({
      objects: this._objects, connections: this._connections, pinMap, board: this._board,
      control: (id, key) => useElectronicsStore.getState().sensorValues[`${id}:${key}`],
      hooks: {
        meshOf: (id) => objectManager.objects.get(id),
        led: (id, b) => { self.ledBrightness[id] = b; self._onLedBrightness?.(id, b) },
        motor: (id, v) => { self.motorSpeeds[id] = v; self._onMotorSpeed?.(id, v) },
        beep: (id, on) => { self._onBuzzer?.(id, on ? 2000 : 0) },
        issue: (key, i) => reportIssue(makeIssue('elec', key, i.title, i.detail, '', i.severity)),
        resolve: (key) => resolveIssue(key),
        serial: (t) => self._onSerialOut?.(t),
      },
    })

    // Program-declared Simulation-tab controls. Parsed from `// @control` lines —
    // never guessed from arbitrary C++.
    const parsed = parseControlAnnotations(code)
    this.esp32.controlDefs = parsed.controls
    this.esp32.controlErrors = parsed.errors
    this.esp32.firmware = 'running'
    this.esp32.rev++
    useElectronicsStore.getState().seedEsp32Controls(controlDefaults(parsed.controls))

    // Sensor libraries (LDR / DHT11 / ColorSensor / RGB) — provided to the sketch
    // exactly like the built-in Servo class. Each instance binds to the scene
    // sensor wired to its pin (via sensorMap) and routes readings through the
    // single reusable sensorSim interface.
    const { LDR, DHT11, ColorSensor } = createSensorLibraries({
      sensorMap,
      getStore: () => useElectronicsStore.getState(),
    })

    // ── Arduino API ───────────────────────────────────────────────────────────
    // NOTE: the pure parts of the API (delay, millis, maths, Serial, the Servo /
    // sensor / SUBO classes …) live INSIDE the sandbox frame — see
    // sketchSandbox.js. What remains here is everything that needs the scene,
    // the wiring maps, audio or physics: the sandbox forwards those calls to the
    // `dispatch` table at the end of start(), and reads values back through the
    // per-frame snapshot built by _buildInput().

    // One motor terminal changed (from a direct wire OR an L298N output).
    // Net speed = TERM_A_value − TERM_B_value  (range −255 … +255), so swapping
    // the two connections reverses direction.
    const setMotorTerminal = (motorId, terminal, value, from) => {
      if (!self._motorTerminals[motorId]) self._motorTerminals[motorId] = { A: 0, B: 0 }
      self._motorTerminals[motorId][terminal || 'A'] = value
      const { A, B } = self._motorTerminals[motorId]
      const net = A - B
      if (!self._dbgWrites) self._dbgWrites = 0
      if (++self._dbgWrites <= 20)
        console.log(`[Sim] ${from} → motor T${terminal}: A=${+A.toFixed(1)} B=${+B.toFixed(1)} net=${+net.toFixed(1)}`)
      self.motorSpeeds[motorId] = net
      if (self._onMotorSpeed) self._onMotorSpeed(motorId, net)
      return { A, B, net }
    }

    // ── L298N motor drivers (utils/l298n.js) ──────────────────────────────────
    // A board pin writes a driver INPUT; the driver's OUTPUTS then set the
    // terminals of the motors wired to them.
    const driverOut = buildDriverOutputMap(this._connections, this._objects)
    const drivers = {}   // id → { levels: {IN1…ENB}, enWired: {ENA?,ENB?}, grounded }
    for (const o of this._objects) {
      if (o.type !== 'l298n') continue
      drivers[o.id] = { levels: {}, enWired: {}, grounded: isDriverGrounded(this._connections, o.id) }
    }
    for (const comps of Object.values(pinMap))
      for (const c of comps) if (c.type === 'l298n' && (c.terminal === 'ENA' || c.terminal === 'ENB')) drivers[c.id].enWired[c.terminal] = true
    const writeDriver = (driverId, input, value, pin) => {
      const d = drivers[driverId]
      if (!d) return
      d.levels[input] = value
      const outs = l298nOutputs(d.levels, d.enWired, d.grounded)
      for (const [outPin, targets] of Object.entries(driverOut[driverId] ?? {}))
        for (const t of targets) setMotorTerminal(t.id, t.terminal, outs[outPin], `pin${pin}→${input}→${outPin}`)
    }
    this._reportDriverIssues(drivers, driverOut, pinMap)

    // ── ULN2003 + 28BYJ-48 steppers (utils/stepper.js) ────────────────────────
    // A board pin writes an IN level; the energised OUTs pull the stepper's rotor
    // to the field of its coils. The shaft is set to the rotor's exact position.
    const stepWire = buildStepperWiring(this._connections, this._objects)
    const ulns = {}      // id → { levels: {IN1…IN4}, powered, grounded, leds }
    for (const o of this._objects) {
      if (o.type === 'uln2003') ulns[o.id] = { levels: {}, powered: isUln2003Powered(this._connections, o.id), grounded: isDriverGrounded(this._connections, o.id), leds: '' }
      if (o.type === 'stepper') this.stepperRotors[o.id] = createRotor()
    }
    let warnedFast = false
    const updateUln = (driverId, t) => {
      const d = ulns[driverId]
      if (!d) return
      const outs = uln2003Outputs(d.levels, d.powered, d.grounded)
      const leds = ULN2003_INPUTS.map((_, i) => (outs[`OUT${i + 1}`] ? 1 : 0)).join('')
      if (leds !== d.leds) { d.leds = leds; objectManager.setUlnLeds?.(driverId, leds) }
      // Coils per stepper on this driver (a coil needs its OUT on AND the red common wire).
      const coils = {}
      for (const [outPin, targets] of Object.entries(stepWire.outMap[driverId] ?? {}))
        for (const { id, wire } of targets) (coils[id] ??= {})[wire] = outs[outPin] && stepWire.common.has(id)
      for (const [id, on] of Object.entries(coils)) {
        const rotor = self.stepperRotors[id]
        if (!rotor) continue
        const before = rotor.missed
        if (driveRotor(rotor, on, t)) objectManager.setStepperAngle?.(id, shaftAngle(rotor))
        if (rotor.missed > before && !warnedFast) {
          warnedFast = true
          const name = self._objects.find(o => o.id === id)?.name || 'Stepper'
          reportIssue(makeIssue('code', `code:stepper-fast:${id}`,
            `${name} is stepped too fast and is skipping steps`,
            `A 28BYJ-48 can follow at most about ${MAX_RPM} RPM. Faster than that the rotor falls behind the coils, misses steps and only hums.`,
            'Code: call stepper.setSpeed(10) (RPM, up to ~15) in setup() before stepper.step().', 'warning'))
        }
      }
    }
    // One atomic update of several pins (Stepper.step() sends one per step, stamped
    // with the time it was due) → every touched driver re-evaluates once.
    const _pinsWrite = (list, t) => {
      const touched = new Set()
      for (const [pin, v] of list) {
        for (const comp of (pinMap[Number(pin)] || [])) {
          if (comp.type === 'uln2003') { ulns[comp.id] && (ulns[comp.id].levels[comp.terminal] = v ? 255 : 0); touched.add(comp.id) }
        }
        if ((pinMap[Number(pin)] || []).some(c => c.type !== 'uln2003')) _write(Number(pin), v, true, true)
      }
      for (const id of touched) updateUln(id, Number.isFinite(t) ? t : null)
    }
    this._reportStepperIssues(ulns, stepWire, pinMap)

    // ── Encoder motors (utils/encoderMotor.js) ────────────────────────────────
    this._encWire = encoderWiring(this._connections, this._objects, { pinNum: pinNameToNumber, isSupply: isSupplyPinName, isGround: isGroundPinName })
    this.encoders = {}
    for (const id of Object.keys(this._encWire)) this.encoders[id] = { revs: 0, rpm: 0 }
    this._encT = null
    const wiredPins = new Set(Object.values(this._connections ?? {}).flatMap(c => [c.fromPinId, c.toPinId]))
    this._encFree = new Set(Object.keys(this._encWire).filter(id => !wiredPins.has(`${id}:TERM_A`) && !wiredPins.has(`${id}:TERM_B`)))
    this._reportEncoderIssues(code)

    // ── PCA9685 servo drivers (utils/pca9685.js) ──────────────────────────────
    this._pcaWire = pcaWiring(this._connections, this._objects, { isSupply: isSupplyPinName, isGround: isGroundPinName })
    this._reportPcaIssues(code)

    // ── I²C sensors: BMP280 + MPU6050 (utils/i2cSensors.js) ───────────────────
    // Each frame the sandbox gets every sensor that answers on the bus (wired
    // to SDA/SCL and powered) with its address and reading; Adafruit_BMP280 /
    // MPU6050 in the sketch talk to the one at their address. Auto mode reads
    // the part itself: its height for the BMP280's altitude, its tilt and
    // movement for the MPU6050 (arduino/motionSim.js).
    this._i2cWire = i2cSensorWiring(this._connections, this._objects, { isSupply: isSupplyPinName, isGround: isGroundPinName })
    this._reportI2cIssues()
    this.i2cReadings = {}
    const _motion = createMotionTracker()
    this._i2cInput = () => {
      const st = useElectronicsStore.getState(), now = performance.now(), out = []
      for (const [id, w] of Object.entries(this._i2cWire)) {
        if (!(w.powered && w.sda && w.scl)) continue
        const obj3d = objectManager.objects.get(id)
        let r
        if (w.kind === 'bmp280') {
          let extra = 0
          if (st.autoSense && obj3d) { obj3d.updateMatrixWorld(true); extra = Math.max(0, obj3d.matrixWorld.elements[13]) * 0.05 }   // 1 unit = 5 cm
          r = readBMP280(st, id, extra)
        } else {
          r = readMPU6050(st, id, w.type, st.autoSense ? _motion(id, obj3d, now) : null)
        }
        if (!r) continue
        this.i2cReadings[id] = r
        out.push({ kind: w.kind, addr: w.addr, ...r })
      }
      return out
    }
    // On-board LEDs of the module / I²C sensors: PWR when powered, the signal
    // LED when the module's output is triggered. Updated only on change.
    this._sensorLedState = new Map()
    this._sensorPowered = new Map(this._objects.filter(o => MODULE_SENSOR_TYPES.has(o.type) || I2C_SENSOR_TYPES.has(o.type))
      .map(o => [o.id, isSensorPowered(this._connections, this._objects, o.id)]))

    const _write = (pin, val, isDigital, skipUln = false) => {
      if (!self._running) return
      self._circuit?.writePin(pin, val, isDigital)          // circuit bridge
      const comps = pinMap[pin]
      if (self._circuit?.sim.hasPin(pin) && (!comps || comps.length === 0)) return
      if (!comps || comps.length === 0) {
        console.warn(`[Sim] pin ${pin} written but no component connected — check wire connections`)
        return
      }
      // Raw value is always 0–255 (magnitude of the signal on this pin)
      const value = isDigital ? (val ? 255 : 0) : Math.max(0, Math.min(255, Number(val) || 0))
      for (const comp of comps) {
        if (MOTOR_TYPES.has(comp.type)) {
          const { A, B, net } = setMotorTerminal(comp.id, comp.terminal, value, `pin${pin}=${value}`)
          // Direct wiring only: both terminals on one pin can never turn the motor.
          // (Through a driver, both outputs HIGH is a deliberate brake.)
          if (A !== 0 && B !== 0 && net === 0)
            console.warn('[Sim] Motor speed is 0 because TERM_A and TERM_B are BOTH wired to the same pin. Wire TERM_B to GND instead of D' + pin + '.')
        } else if (comp.type === 'l298n') {
          writeDriver(comp.id, comp.terminal, value, pin)
        } else if (comp.type === 'uln2003') {
          // Raw digitalWrite coil sequences (no Stepper library) — no timestamp,
          // so no speed check: the rotor just follows each pattern.
          if (!skipUln && ulns[comp.id]) { ulns[comp.id].levels[comp.terminal] = value; updateUln(comp.id, null) }
        } else if (comp.type === 'led') {
          self.ledBrightness[comp.id] = value
          if (self._onLedBrightness) self._onLedBrightness(comp.id, value)
        } else if (comp.type === 'servo') {
          // analogWrite fallback: map 0–255 → 0–180°
          const angle = Math.round((value / 255) * 180)
          self.servoAngles[comp.id] = angle
          if (self._onServoAngle) self._onServoAngle(comp.id, angle)
        } else if (comp.type === 'servo_cr') {
          // A servo needs pulses, not PWM duty: analogWrite can't drive it. Like a
          // real one it just doesn't move; the Code tab hint says to use Servo.
          if (!self._warnedCrPwm) { self._warnedCrPwm = true; self._onSerialOut?.('[sim] A continuous servo needs the Servo library: Servo s; s.attach(pin); s.write(0…180)\n') }
        } else if (comp.type === 'buzzer') {
          // Passive buzzer driven on/off via digitalWrite: HIGH → ~2 kHz, LOW → silent.
          if (value > 0) _beep(2000, 0); else _silence()
          if (self._onBuzzer) self._onBuzzer(comp.id, value > 0 ? 2000 : 0)
        }
      }
    }


    // ── Legged locomotion API (beginner "just walk it" path) ───────────────────
    // walk(speed) / turn(rate) / stopWalking() set a drive intent that the gait
    // engine reads to actually move a legged robot's body. speed & rate are −100…
    // +100 (%). Raw Servo.write() still animates individual leg servos for hand-
    // authored gaits — using walk() just takes over the locomotion + auto-gait.
    const LEGGED_CODE_MAX_SPEED = 8    // matches DrivePanel LEGGED_SPEED (units/s)
    const LEGGED_CODE_MAX_TURN  = 1.8  // matches DrivePanel LEGGED_TURN  (rad/s)
    const walk = (speed) => {
      const p = Math.max(-100, Math.min(100, Number(speed) || 0)) / 100
      self.leggedDrive.speed = p * LEGGED_CODE_MAX_SPEED
      self._leggedCmd = true
    }
    const turn = (rate) => {
      const p = Math.max(-100, Math.min(100, Number(rate) || 0)) / 100
      self.leggedDrive.turn = p * LEGGED_CODE_MAX_TURN
      self._leggedCmd = true
    }
    const stopWalking = () => {
      self.leggedDrive.speed = 0
      self.leggedDrive.turn = 0
      self._leggedCmd = true
    }

    // ── Sensor inputs (sensor → controller) ───────────────────────────────────
    // In AUTO mode the value is measured live from the scene (distance to the
    // nearest shape); in MANUAL mode it comes from the Sensor panel. Auto readings
    // are mirrored back to the store so the panels show them. Works regardless of
    // which Run button launched the sim (Code tab or Simulate bar).
    const _store  = () => useElectronicsStore.getState()
    const _report = (id, v) => { const st = _store(); if (st.sensorValues[id] !== v) st.setSensorValue(id, v) }
    // Reading in display units: ultrasonic → cm, ir → 0|1, gas → 0-1023.
    const _read = (s) => {
      const st = _store()
      if (s.type === 'gas_sensor') return st.sensorValues[s.id] ?? 0   // gas: always manual
      if (st.autoSense) {
        const line = s.type === 'ir_sensor' ? irLineReading(s.id) : null   // facing down onto a test field
        if (line != null) { _report(s.id, line); return line }
        const d  = objectManager.senseDistance(s.id)        // scene units, or null
        if (s.type === 'ultrasonic') { const v = ultrasonicCm(d); _report(s.id, v); return v }
        if (s.type === 'ir_sensor')  { const v = irDetects(d);    _report(s.id, v); return v }
      }
      return st.sensorValues[s.id] ?? (s.type === 'ultrasonic' ? 100 : 0)
    }
    // Module sensors (PIR / flame / soil / rain / sound / touch / Hall): the
    // panel value is the physical quantity; sensorSim turns it into what the
    // module's DO/OUT and AO pins really output. In Auto mode the PIR watches
    // the scene in front of its dome and holds OUT HIGH ~3 s after motion.
    const _pir = new Map()          // id → { ref: distance at last trigger, until: hold-end ms }
    const _modLevel = (s) => {
      const st = _store()
      if (s.type === 'pir_sensor' && st.autoSense) {
        const now = performance.now()
        const d = objectManager.senseAlong(s.id, [0, 1, 0], 55, 140)     // 110° cone, 140 units = 7 m
        const p = _pir.get(s.id)
        if (!p) _pir.set(s.id, { ref: d, until: 0 })                     // first look: warm-up, no trigger
        else if ((d == null) !== (p.ref == null) || (d != null && Math.abs(d - p.ref) > 0.5)) { p.ref = d; p.until = now + 3000 }
        const v = now < _pir.get(s.id).until ? 1 : 0
        _report(s.id, v)
        return v
      }
      return moduleLevel(st, s.type, s.id)
    }
    const _modDigital = (s) => {
      const level = _modLevel(s)
      if (s.pin === 'AO') return moduleAnalogRaw(s.type, level, performance.now()) > 512 ? 1 : 0
      return moduleDigital(s.type, level)
    }
    const _modAnalog10 = (s) => {
      const level = _modLevel(s)
      if (s.pin === 'AO') return moduleAnalogRaw(s.type, level, performance.now())
      return moduleDigital(s.type, level) ? 1023 : 0
    }
    this._modLevelOf = (o) => (o.type === 'pir_sensor' && _store().autoSense)
      ? (performance.now() < (_pir.get(o.id)?.until ?? 0) ? 1 : 0)
      : moduleLevel(_store(), o.type, o.id)
    const digitalRead = (pin) => {
      const s = sensorMap[pin]
      if (s && MODULE_SENSOR_TYPES.has(s.type)) return _modDigital(s)
      if (s) {
        if (s.type === 'ir_sensor')  return _read(s) ? 1 : 0
        if (s.type === 'gas_sensor') return gasDigital(_read(s))       // DO threshold
        return 0
      }
      // circuit bridge: a pin wired into the solved circuit reads its real voltage.
      const cv = self._circuit?.readDigital(pin)
      if (cv != null) return cv
      // SUBO on-board push buttons (GPIO 47 = right, 1 = left). Real hardware
      // uses internal pull-ups → idle HIGH (1), pressed LOW (0). State comes from
      // the sim's SUBO panel; only active when a SUBO board is in the scene.
      if (self._objects.some(o => o.type === 'subo')) {
        const sv = _store().sensorValues
        if (pin === 47) return sv['SUBO_BTN_R'] ? 0 : 1
        if (pin === 1)  return sv['SUBO_BTN_L'] ? 0 : 1
      }
      return 0
    }
    // The ESP32's ADC is 12-bit (0…4095); an AVR's is 10-bit (0…1023). Sensor
    // panels work in 10-bit values, so they are scaled up for an ESP32 sketch —
    // otherwise every analogRead() would look stuck at a quarter scale.
    const adcFull = () => (this._board === 'esp32' ? 4095 : 1023)
    const analogRead = (pin) => {
      const s = sensorMap[pin]
      if (!s) return self._circuit?.readAnalog(pin, adcFull()) ?? 0   // circuit bridge
      const full = adcFull()
      if (MODULE_SENSOR_TYPES.has(s.type)) {
        const raw = _modAnalog10(s)
        return Math.max(0, Math.min(full, Math.round(this._board === 'esp32' ? raw * (4095 / 1023) : raw)))
      }
      const v = _read(s)
      if (s.type === 'ir_sensor') return v ? full : 0
      const scaled = this._board === 'esp32' ? v * (4095 / 1023) : v
      return Math.max(0, Math.min(full, Math.round(scaled)))   // gas / generic analog
    }
    // HC-SR04: returns echo pulse width (µs). distance_cm = pulseIn(echo)/58.
    const pulseIn = (pin) => {
      const s = sensorMap[pin]
      if (!s || s.type !== 'ultrasonic') return 0
      return ultrasonicEchoUs(_read(s))
    }

    // ── Buzzer (Web Audio) ────────────────────────────────────────────────────
    const _beep = (freq, durSec) => {
      try {
        if (!self._audio) self._audio = new (window.AudioContext || window.webkitAudioContext)()
        const ctx = self._audio
        if (ctx.state === 'suspended') ctx.resume()
        if (self._stopOsc) self._stopOsc()
        const osc = ctx.createOscillator(), gain = ctx.createGain()
        osc.type = 'square'
        osc.frequency.value = Math.max(20, Math.min(8000, Number(freq) || 440))
        gain.gain.value = 0.04
        osc.connect(gain); gain.connect(ctx.destination); osc.start()
        self._stopOsc = () => { try { osc.stop() } catch (_) {} self._stopOsc = null }
        if (durSec > 0) setTimeout(() => { if (self._stopOsc) self._stopOsc() }, durSec * 1000)
      } catch (_) { /* audio unavailable */ }
    }
    const _silence = () => { if (self._stopOsc) self._stopOsc() }
    const tone = (pin, freq, dur) => {
      _beep(freq, dur ? Number(dur) / 1000 : 0)
      if (self._onSerialOut) self._onSerialOut(`♪ ${Math.round(Number(freq) || 0)}Hz\n`)
      for (const c of (pinMap[pin] || [])) if (c.type === 'buzzer' && self._onBuzzer) self._onBuzzer(c.id, Number(freq) || 0)
    }
    const noTone = (pin) => {
      _silence()
      for (const c of (pinMap[pin] || [])) if (c.type === 'buzzer' && self._onBuzzer) self._onBuzzer(c.id, 0)
    }

    // ── OLED + I2C ────────────────────────────────────────────────────────────
    // Render onto every OLED's 3D screen (works whether launched from the Code tab
    // or the Simulate bar), and also forward to any panel HUD via onOled.
    const _oledSet = (text) => {
      for (const o of self._objects) if (o.type === 'oled') objectManager.setOledScreen(o.id, text)
      if (self._onOled) self._onOled(text)
    }

    const onRuntimeError = (msg) => {
      self._running = false
      self.motorSpeeds   = {}
      self.ledBrightness = {}
      if (self._onRuntimeError) self._onRuntimeError(msg)
    }

    // ── Servo binding (the sandboxed Servo class forwards here) ───────────────
    // STRICT electronics — like a real board: Servo.attach(pin) reaches only a
    // servo whose SIGNAL is wired to that pin, and a servo moves only when its
    // VCC and GND are wired too. (The old auto-bind quietly claimed an unwired
    // servo, which no real Arduino can do.) A miss is reported with WHERE to
    // fix it: Electronics (a servo isn't wired) or Code (wrong pin number).
    // Continuous-rotation servos (servo_cr) use the same Servo class and wiring
    // rules, but write() sets their SPEED (utils/continuousServo.js).
    const sceneServos = self._objects.filter(o => SERVO_LIKE.has(o.type)).map(o => ({ id: o.id, name: o.name }))
    const servoWire = servoWiring(sceneServos, self._connections)
    const _servoAttach = (pin) => {
      const p = Number(pin)
      if ((pinMap[p] || []).some(c => SERVO_LIKE.has(c.type))) return
      if (sceneServos.length) reportIssue(attachIssue(p, sceneServos, servoWire))
    }
    const _driveServo = (comp, a) => {
      if (servoWire.get(comp.id)?.powered === false) return   // no VCC/GND → it can't move
      if (comp.type === 'servo_cr') {
        const speed = crMotorSpeed(a)
        self.motorSpeeds[comp.id] = speed
        if (self._onMotorSpeed) self._onMotorSpeed(comp.id, speed)
      } else {
        self.servoAngles[comp.id] = a
        if (self._onServoAngle) self._onServoAngle(comp.id, a)
      }
    }
    const _servoWrite = (pin, angle) => {
      self.actuatorCalls++
      const a = Math.max(0, Math.min(180, Number(angle) || 0))
      for (const comp of (pinMap[Number(pin)] || []))
        if (SERVO_LIKE.has(comp.type)) _driveServo(comp, a)
    }

    // PCA9685: the sketch's I2C command reaches every board at that address that
    // is on the bus and powered; the pulse moves the servos on that channel.
    const _typeOf = new Map(self._objects.map(o => [o.id, o.type]))
    const _pcaSaid = new Set()                         // each problem once per run (setPWM is called a lot)
    const _pcaOut = (addr, ch, us, hz) => {
      self.actuatorCalls++
      const at = Object.entries(self._pcaWire).filter(([, w]) => w.addr === Number(addr))
      if (!at.length) {
        if (_pcaSaid.has(addr)) return
        _pcaSaid.add(addr)
        const all = Object.values(self._pcaWire)
        if (all.length) reportIssue(makeIssue('code', `code:pca-addr:${addr}`,
          `No PCA9685 answers at address ${hex(addr)}`,
          `The code talks to ${hex(addr)}, but your board${all.length > 1 ? 's are' : ' is'} set to ${[...new Set(all.map(w => hex(w.addr)))].join(', ')}. Nothing on the bus answers, so no servo moves.`,
          `Use Adafruit_PWMServoDriver(${hex(all[0].addr)}) in the code, or change the board's address in Properties (A0–A2 jumpers).`))
        else reportIssue(makeIssue('electronics', 'elec:pca-none',
          'The code uses a PCA9685, but there is none in the scene',
          'Adafruit_PWMServoDriver sends its commands over I2C to a PCA9685 board. Without one, nothing receives them.',
          'Electronics → Motor Drivers → PCA9685 Servo Driver, then wire it and plug the servos into its channels.'))
        return
      }
      if (hz > SERVO_MAX_HZ && us > 0 && !_pcaSaid.has('hz') && _pcaSaid.add('hz')) reportIssue(makeIssue('code', 'code:pca-freq',
        `PCA9685 runs at ${Math.round(hz)} Hz: servos need about 50 Hz`,
        'begin() starts the chip at 1000 Hz. A hobby servo expects one pulse every 20 ms (50 Hz); at a much higher rate it ignores the pulses (a real one jitters and heats up).',
        'Call pwm.setPWMFreq(50); right after pwm.begin(); in setup().'))
      const angle = pulseToAngle(us, hz)
      if (angle == null) return
      for (const [, w] of at) {
        if (!(w.sda && w.scl && w.logic)) continue        // not on the bus / chip off (reported at start)
        for (const id of (w.channels[Number(ch)] || [])) _driveServo({ id, type: _typeOf.get(id) }, angle)
      }
    }

    // Sensor-library values, resolved per pin for the sandbox snapshot. Uses the
    // very same library classes the sketch used to call directly, so readings
    // (including "not wired" values) are unchanged.
    const _libInst = new Map()
    const libReaders = (pin) => {
      const s = sensorMap[pin]
      if (!s) return {}
      let L = _libInst.get(pin)
      if (!L) {
        L = { ldr: new LDR(pin), dht: new DHT11(pin), col: new ColorSensor(0, 0, 0, 0, pin) }
        _libInst.set(pin, L)
      }
      const out = {}
      if (s.type === 'ldr_sensor')   { out.ldr = L.ldr.read(); out.ldrPct = L.ldr.readPercentage() }
      if (s.type === 'dht11')        { out.temp = L.dht.readTemperature(); out.hum = L.dht.readHumidity() }
      if (s.type === 'color_sensor') { const c = L.col.readRGB(); out.rgb = { r: c.r, g: c.g, b: c.b }; out.color = L.col.readColor() }
      return out
    }


    // ── SUBO board library shims ──────────────────────────────────────────────
    // Lets real Subo sketches (Subo.h / MotorExpansion.h) run in the simulator.
    // Motor-expansion pins (GPIO): M1A=9, M1B=3, M2A=10, M2B=11 → drive wired motors.
    const _mexSet = (a, b, c, d) => {
      _write(9, a, false); _write(3, b, false); _write(10, c, false); _write(11, d, false)
    }
    // On-board 48-LED NeoPixel matrix — drive every SUBO board's 3D matrix.
    const _matrixSet = (mode, ...args) => {
      for (const o of self._objects) if (o.type === 'subo') objectManager.setSuboMatrix(o.id, mode, ...args)
    }
    // On-board buzzer — real Web-Audio tone. NOTE: SUBO's dur is in SECONDS.
    const playTone       = (f, dur) => {
      _beep(+f || 440, dur ? +dur : 0)
      if (self._onSerialOut) self._onSerialOut(`♪ ${Math.round(+f || 0)}Hz\n`)
    }
    const stopBuzzer     = () => { _silence() }
    const playBuzSeq     = (id) => {
      // Simplified built-in melodies (ids 1–5) played through the buzzer.
      const seqs = {
        1: [523, 659, 784, 1047], 2: [1047, 784, 659, 523], 3: [440, 554, 659, 880],
        4: [659, 659, 0, 659, 0, 523, 659, 784], 5: [523, 587, 659, 698, 784, 880],
      }
      const notes = seqs[Math.round(id)] || seqs[1]
      let t = 0
      for (const n of notes) { const nn = n; setTimeout(() => { if (self._running) { nn ? _beep(nn, 0.16) : _silence() } }, t); t += 190 }
    }

    // SUBO constants (IOn → GPIO, onboard pins) — prepended to the script so the
    // user's library-style code (digitalWrite(IO3,...) etc.) resolves them.
    const SUBO_CONSTS = `const IO1=4,IO2=39,IO3=13,IO4=38,IO5=14,IO6=48,IO7=42,IO8=5,IO9=41,IO10=40,IO11=6,IO12=7,IO13=15,IO14=16,IO15=17,IO16=18,IO17=8,IO18=11,IO19=10,IO20=9,IO21=3,SUBO_BUZZER_PIN=2,SUBO_LED_PIN=12,SUBO_LED_NUM=48,SUBO_BUTTONR=47,SUBO_BUTTONL=1,A0=14,A1=15,A2=16,A3=17,A4=18,A5=19,A6=20,A7=21,INPUT_PULLUP=2,LED_BUILTIN=13,WHITE=1,BLACK=0,SSD1306_WHITE=1,SSD1306_BLACK=0,SSD1306_INVERSE=2,SSD1306_SWITCHCAPVCC=2,SSD1306_EXTERNALVCC=1,SCREEN_WIDTH=128,SCREEN_HEIGHT=64;`

    // ESP32 constants, used INSTEAD of the SUBO set when the sketch targets an
    // ESP32 (the same name cannot be declared twice in one scope). Analog pin
    // aliases and LED_BUILTIN follow the Arduino-ESP32 core for a DevKit V1.
    const ESP32_CONSTS = `const A0=36,A3=39,A4=32,A5=33,A6=34,A7=35,A10=4,A12=2,A13=15,A14=13,A15=12,A16=14,A17=27,A18=25,A19=26,INPUT_PULLUP=5,INPUT_PULLDOWN=9,LED_BUILTIN=2,WHITE=1,BLACK=0,SSD1306_WHITE=1,SSD1306_BLACK=0,SSD1306_INVERSE=2,SSD1306_SWITCHCAPVCC=2,SSD1306_EXTERNALVCC=1,SCREEN_WIDTH=128,SCREEN_HEIGHT=64;`

    // ATtiny85 (ATTinyCore / damellis core): pins 0–5 are PB0–PB5; the analog
    // aliases name ADC channels by the pin they sit on (A1 = PB2, A2 = PB4, A3 = PB3,
    // A0 = PB5/RESET). Used INSTEAD of the SUBO set, like the ESP32's.
    const ATTINY_CONSTS = 'const A0=5,A1=2,A2=4,A3=3,PB0=0,PB1=1,PB2=2,PB3=3,PB4=4,PB5=5,INPUT_PULLUP=2,LED_BUILTIN=1,WHITE=1,BLACK=0,SSD1306_WHITE=1,SSD1306_BLACK=0,SSD1306_INVERSE=2,SSD1306_SWITCHCAPVCC=2,SSD1306_EXTERNALVCC=1,SCREEN_WIDTH=128,SCREEN_HEIGHT=64;'

    // micro:bit (Arduino-nRF5 core, micro:bit variant): buttons A/B on P5/P11.
    const MICROBIT_CONSTS = 'const PIN_BUTTON_A=5,PIN_BUTTON_B=11,LED_ON=1,LED_OFF=0,INPUT_PULLUP=2,A0=0,A1=1,A2=2,WHITE=1,BLACK=0,SSD1306_WHITE=1,SSD1306_BLACK=0,SSD1306_INVERSE=2,SSD1306_SWITCHCAPVCC=2,SSD1306_EXTERNALVCC=1,SCREEN_WIDTH=128,SCREEN_HEIGHT=64;'

    // Default TCS3200 colour-sensor control-pin macros, so `ColorSensor color(S0,
    // S1,S2,S3,OUT);` runs even when a copied sketch omits its own #defines.
    // A sketch that DOES #define them has those skipped (see BUILTIN_NAMES) and
    // uses these instead — harmless because the simulated reading is pin-agnostic.
    const SENSOR_CONSTS = `const S0=4,S1=5,S2=6,S3=7,OUT=8;`

    // pitches.h NOTE_* constants for SUBO buzzer melody sketches.
    const SUBO_NOTE_DEFS = 'const ' + Object.entries(SUBO_NOTES).map(([k, v]) => `${k}=${v}`).join(',') + ';'

    // ── Parse + transpile ─────────────────────────────────────────────────────

    for (const [pin, comps] of Object.entries(pinMap))
      console.log(`[Sim] pin ${pin}:`, comps.map(c => `${c.type} T${c.terminal}`).join(', '))
    for (const [pin, s] of Object.entries(sensorMap))
      console.log(`[Sim] sensor on pin ${pin}: ${s.type} (${s.pin})`)
    if (Object.keys(sensorMap).length === 0)
      console.log('[Sim] no sensors wired to a controller pin — digitalRead/analogRead/pulseIn will read 0')
    // Flag sensors that ARE present but won't read because they lack correct
    // power/ground — so wrong wiring fails loudly instead of silently working.
    for (const o of this._objects) {
      if (!SENSOR_TYPES.has(o.type)) continue
      if (!isSensorPowered(this._connections, this._objects, o.id))
        console.warn(`[Sim] ${o.name || o.type} has no power/ground — needs VCC→5V and GND→GND. Reads as disconnected.`)
    }
    // IMU / Encoder / Battery read the articulated physics sensor models. If the
    // sketch uses them with no physics robot running, say so once — the readings
    // are neutral placeholders, not measurements.
    if (/\b(IMU|Encoder|Battery)\b/.test(code) && !roboticsHardware.active && this._onSerialOut)
      this._onSerialOut('[sim] IMU/Encoder/Battery read physics sensors — start the Simulation to get live values\n')

    // ESP32 interrupt handlers are written `void IRAM_ATTR onA()`: the attribute
    // only places code in fast RAM, so it is dropped before parsing.
    const { code: jsCode, error: parseErr } = parseAndTranspile(code.replace(/IRAM_ATTR/g, ''), BUILTIN_NAMES)
    if (parseErr) {
      this._running = false
      return { error: 'Parse error: ' + parseErr }
    }


    // ── Run the sketch in an isolated frame ───────────────────────────────────
    // The sketch may come from a shared link or someone else's community build,
    // so it never runs in this page's realm (see sketchSandbox.js). It can only
    // reach the app through the calls dispatched below.
    const servoInstances = new Map()          // pin → last angle, for Servo.read()
    const dispatch = (fn, a) => {
      if (!self._running) return
      switch (fn) {
        case 'analogWrite':  _write(a[0], a[1], false); break
        case 'digitalWrite': _write(a[0], a[1], true); break
        case 'pinMode':      self._circuit?.pinMode(a[0], a[1]); break                 // circuit bridge
        case 'part':         self._circuit?.partCall(String(a[0]), String(a[1]), a[2] ?? []); break
        case 'shiftOut':     self._circuit?.shiftOut(a[0], a[1], a[2], a[3]); break
        case 'tone':         tone(a[0], a[1], a[2]); break
        case 'noTone':       noTone(a[0]); break
        case 'serial':       if (self._onSerialOut) self._onSerialOut(a[0]); break
        case 'oled':         _oledSet(a[0]); break
        case 'servoAttach':  _servoAttach(a[0]); break
        case 'servoWrite':   _servoWrite(a[0], a[1]); servoInstances.set(a[0], a[1]); break
        case 'pcaOut':       _pcaOut(Number(a[0]), Number(a[1]), Number(a[2]), Number(a[3])); break
        case 'irqAttach': {
          // attachInterrupt(n, …): on an Uno only pins 2 and 3 can interrupt.
          if (self._board !== 'arduino') break
          const n = Number(a[0]), pin = (n === 0 || n === 1) ? n + 2 : n
          if (!UNO_INTERRUPT_PINS.includes(pin)) reportIssue(makeIssue('code', `code:irq-pin:${pin}`,
            `attachInterrupt on pin ${pin}: an Arduino Uno can only interrupt on pins 2 and 3`,
            'The Uno has two external interrupts, INT0 on pin 2 and INT1 on pin 3. On any other pin the handler never runs, so the count stays at 0.',
            'Wire the encoder A output to pin 2 (or 3) and use attachInterrupt(digitalPinToInterrupt(2), …).'))
          break
        }
        case 'pinsWrite':    if (Array.isArray(a[0])) _pinsWrite(a[0].filter(Array.isArray), Number(a[1])); break
        case 'matrix':       _matrixSet(...a); break
        case 'playTone':     playTone(a[0], a[1]); break
        case 'stopBuzzer':   stopBuzzer(); break
        case 'playBuzSeq':   playBuzSeq(a[0]); break
        case 'driveMotors':  _mexSet(a[0], a[1], a[2], a[3]); break
        case 'walk':         walk(a[0]); break
        case 'turn':         turn(a[0]); break
        case 'stopWalking':  stopWalking(); break
        // ── ESP32 ──────────────────────────────────────────────────────────
        // LEDC PWM and the DAC drive the SAME component path as analogWrite, so
        // an LED wired to a pin dims identically however the sketch writes it.
        case 'ledcAttach':   self.esp32.ledc[a[0]] = { freq: a[1], bits: a[2] }; self.esp32.rev++; break
        case 'ledcDetach':   delete self.esp32.ledc[a[0]]; self.esp32.rev++; break
        case 'ledcWrite': {
          const cfg = self.esp32.ledc[a[0]]
          const maxDuty = cfg ? (2 ** (cfg.bits || 8)) - 1 : 255
          _write(a[0], Math.round((Math.max(0, Math.min(maxDuty, a[1])) / maxDuty) * 255), false)
          break
        }
        case 'dacWrite':     _write(a[0], Math.max(0, Math.min(255, a[1])), false); break
        case 'wifi':         self._esp32Wifi(a); break
        case 'ble':          self._esp32Ble(a); break
        case 'netSend':      self._esp32Net(a); break
        case 'controlPublish': self.esp32.readouts[a[0]] = a[1]; self.esp32.rev++; break
        case 'serialConsume': useElectronicsStore.getState().consumeEsp32SerialIn(a[0]); break
        default: break      // unknown call → ignored
      }
    }

    try {
      this._sandbox = runSketchSandboxed({
        userJs: jsCode,
        // The I²C bus is seeded up front: setup() runs before the first per-frame
        // snapshot arrives, and bmp.begin() / mpu.begin() must see the boards.
        extraRuntime: partSandboxRuntime(),        // catalogue parts' libraries (LiquidCrystal, Keypad …)
        consts: `${this._board === 'esp32' ? ESP32_CONSTS : this._board === 'attiny85' ? ATTINY_CONSTS : this._board === 'microbit' ? MICROBIT_CONSTS : SUBO_CONSTS}\n${SENSOR_CONSTS}\n${SUBO_NOTE_DEFS}\n${partSandboxConsts()}\nIN.parts = ${JSON.stringify(this._circuit?.input() ?? {})};\nIN.i2cBus = ${JSON.stringify(this._circuit?.i2cBus() ?? {})};\nIN.i2c =${JSON.stringify(this._i2cInput ? this._i2cInput() : [])};`,
        onOut: dispatch,
        onError: (msg) => onRuntimeError(msg),
        getInput: () => self._buildInput(sensorMap, pinMap, digitalRead, analogRead, pulseIn, libReaders),
      })
    } catch (e) {
      this._running = false
      return { error: e.message }
    }

    return null
  }

  _esp32Log(ch, text) {
    const L = this.esp32.log
    L.push({ at: Date.now(), ch, text: String(text).slice(0, 300) })
    if (L.length > MAX_LOG) L.splice(0, L.length - MAX_LOG)
    this.esp32.rev++
  }

  /**
   * SIMULATED Wi-Fi. Models the Arduino WiFi lifecycle and status codes against
   * a fake network — a board running in the browser has no radio. Connection
   * takes a moment, as a real one does, so sketches that poll WiFi.status() in a
   * loop behave the way they would on hardware.
   */
  _esp32Wifi([action, a]) {
    const w = this.esp32.wifi
    if (action === 'mode') { w.mode = a; this.esp32.rev++; return }
    if (action === 'begin') {
      w.ssid = a; w.ap = false; w.connecting = true; w.status = 6 /* WL_DISCONNECTED */
      this._esp32Log('wifi', `connecting to "${a}"…`)
      const delayMs = 900 + Math.random() * 900
      clearTimeout(this._wifiTimer)
      this._wifiTimer = setTimeout(() => {
        if (!this._running) return
        // An empty SSID can never associate — everything else "finds" the network.
        if (!a) { w.status = 1 /* WL_NO_SSID_AVAIL */; w.connecting = false; this._esp32Log('wifi', 'no such network'); return }
        w.status = 3 /* WL_CONNECTED */
        w.connecting = false
        w.ip = `192.168.1.${40 + Math.floor(Math.random() * 180)}`
        w.rssi = -(45 + Math.floor(Math.random() * 35))
        this._esp32Log('wifi', `connected · ${w.ip} · ${w.rssi} dBm (simulated)`)
      }, delayMs)
      return
    }
    if (action === 'softAP') {
      w.ssid = a || 'ESP32-AP'; w.ap = true; w.status = 3; w.connecting = false
      w.apIp = '192.168.4.1'
      this._esp32Log('wifi', `access point "${w.ssid}" started · ${w.apIp} (simulated)`)
      this.esp32.rev++
      return
    }
    if (action === 'disconnect') {
      clearTimeout(this._wifiTimer)
      w.status = 6; w.connecting = false; w.ap = false; w.ip = '0.0.0.0'
      this._esp32Log('wifi', 'disconnected')
    }
  }

  /** SIMULATED Bluetooth (BLE UART or Classic SPP). */
  _esp32Ble([kind, action, arg]) {
    const b = this.esp32.ble
    if (action === 'begin') {
      b.kind = kind; b.name = arg || 'ESP32'; b.connected = false
      this._esp32Log('ble', `${kind === 'ble' ? 'BLE' : 'Bluetooth Classic'} "${b.name}" advertising (simulated)`)
      return
    }
    if (action === 'end') { b.connected = false; b.kind = null; this._esp32Log('ble', 'bluetooth stopped'); return }
    // Outgoing text arrives in print()-sized fragments; buffer until a newline
    // so the log reads like a serial monitor ("speed=255", not "speed=" + "255").
    if (action === 'tx') {
      b.txBuf = (b.txBuf ?? '') + String(arg ?? '')
      let i
      while ((i = b.txBuf.indexOf('\n')) >= 0) {
        const line = b.txBuf.slice(0, i).replace(/\\r$/, '')
        b.txBuf = b.txBuf.slice(i + 1)
        this._esp32Log('ble', `→ ${line}`)
      }
      if (b.txBuf.length > 200) { this._esp32Log('ble', `→ ${b.txBuf}`); b.txBuf = '' }
      return
    }
    if (action === 'consume') { b.buf = b.buf.slice(arg); b.available = b.buf.length; this.esp32.rev++ }
  }

  _esp32Net([action, arg]) {
    const n = this.esp32.net
    if (action === 'connect') { n.open = this.esp32.wifi.status === 3; this._esp32Log('net', `connect ${arg} → ${n.open ? 'ok' : 'no network'}`); return }
    if (action === 'tx') { this._esp32Log('net', `→ ${arg}`); return }
    if (action === 'close') { n.open = false; this._esp32Log('net', 'closed') }
  }

  /** UI → simulated peer: deliver bytes the firmware will read. */
  esp32Receive(channel, text) {
    // A phone/terminal sends LINES: terminate the text so a sketch using
    // readStringUntil('\n') sees a complete line (as it would on real hardware).
    if (text != null && !String(text).endsWith('\n')) text = String(text) + '\n'
    if (channel === 'ble') {
      this.esp32.ble.buf = (this.esp32.ble.buf + text).slice(-1024)
      this.esp32.ble.available = this.esp32.ble.buf.length
      this.esp32.ble.connected = true
      this._esp32Log('ble', `← ${text}`)
    } else if (channel === 'net') {
      this.esp32.net.buf = (this.esp32.net.buf + text).slice(-1024)
      this.esp32.net.available = this.esp32.net.buf.length
      this._esp32Log('net', `← ${text}`)
    }
  }

  /** UI toggles a simulated BLE central connecting/disconnecting. */
  esp32SetBleConnected(on) {
    this.esp32.ble.connected = !!on
    this._esp32Log('ble', on ? 'central connected (simulated)' : 'central disconnected')
  }

  /**
   * Snapshot of everything the sketch can read, rebuilt once per animation frame
   * and posted into the sandbox. Values are resolved HERE (scene, wiring maps,
   * physics telemetry) because the frame has no access to any of that.
   */
  _buildInput(sensorMap, pinMap, digitalRead, analogRead, pulseIn, libReaders) {
    const aread = {}, dread = {}, pulse = {}, lib = {}, enc = {}
    for (const pin of Object.keys(sensorMap)) {
      const p = Number(pin)
      aread[p] = analogRead(p)
      dread[p] = digitalRead(p)
      pulse[p] = pulseIn(p)
      lib[p] = libReaders(p)
    }
    // circuit bridge: step the solver one frame, then every circuit pin's level.
    if (this._circuit?.active) {
      const tNow = performance.now()
      const fdt = this._circuitT == null ? 1 / 60 : Math.min(0.1, (tNow - this._circuitT) / 1000)
      this._circuitT = tNow
      this._circuit.frame(fdt)
      for (const p of this._circuit.circuitPins()) {
        if (dread[p] == null) dread[p] = digitalRead(p)
        if (aread[p] == null) aread[p] = analogRead(p)
      }
      Object.assign(pulse, this._circuit.pulses())            // pulseIn() from catalogue parts
    }
    // SUBO on-board buttons are not in sensorMap but are read with digitalRead.
    for (const p of [47, 1]) if (dread[p] == null) dread[p] = digitalRead(p)
    // Encoders read the servo wired to a pin.
    for (const [pin, comps] of Object.entries(pinMap)) {
      const servo = comps.find(c => c.type === 'servo')
      if (!servo) continue
      const e = roboticsHardware.encoder(servo.id)
      enc[Number(pin)] = e ? { deg: e.deg, degPerSec: e.degPerSec } : { deg: 90, degPerSec: 0 }
    }
    // ESP32: touch pads read like a capacitive sensor (lower = touched); the
    // board's own state and the user's control values ride along.
    const E = this.esp32
    const st = useElectronicsStore.getState()
    const touch = {}
    for (const p of ESP32_PINS) if (p.touch != null) touch[p.gpio] = E.touch[p.gpio] ?? 80
    // Encoder motors: advance each motor's real shaft position (PWM → gearbox →
    // load → spin-up lag) and send the exact quadrature count; the sandbox
    // replays it as A/B edges.
    const now = performance.now()
    const dt = this._encT == null ? 0 : Math.min(0.1, (now - this._encT) / 1000)
    this._encT = now
    const quad = {}
    for (const [id, st] of Object.entries(this.encoders)) {
      const o = this._objects.find(x => x.id === id)
      const ratio = ratioOf(o)
      // A motor with no power wires is a measuring wheel: the floor turns it.
      const rolled = this._encFree?.has(id) ? roboticsHardware.wheelRpm(id) : null
      st.rpm = rolled ?? stepRpm(st.rpm, outputRpm(this.motorSpeeds[id] ?? 0, ratio, this.motorLoad[id] ?? 1, motorSpeedMul(o)), dt)
      const turns = rolled == null ? null : roboticsHardware.wheelTurns(id)
      if (turns == null) st.revs += (st.rpm / 60) * dt * ratio   // motor shaft turns
      else { st.revs += (turns - (st.turns ?? turns)) * ratio; st.turns = turns }
      const w = this._encWire[id]
      if (!w?.powered || (w.pinA == null && w.pinB == null)) continue   // unpowered encoder: no pulses
      quad[id] = { a: w.pinA ?? -1, b: w.pinB ?? -1, count: quadCount(st.revs) }
    }
    this._tickSensorLeds()
    return {
      quad, uno: this._board === 'arduino',
      aread, dread, pulse, lib, enc, touch,
      parts: this._circuit?.input() ?? {},
      i2cBus: this._circuit?.i2cBus() ?? {},
      i2c: this._i2cInput ? this._i2cInput() : [],
      imu: roboticsHardware.imu() ?? null,
      battery: roboticsHardware.battery() ?? null,
      hwActive: !!roboticsHardware.active,
      ctrl: st.esp32Controls,
      serialIn: st.esp32SerialIn,
      wifi: { status: E.wifi.status, ip: E.wifi.ip, apIp: E.wifi.apIp, ssid: E.wifi.ssid, rssi: E.wifi.rssi, mac: E.wifi.mac },
      ble: { connected: E.ble.connected, available: E.ble.available, buf: E.ble.buf },
      net: { available: E.net.available, buf: E.net.buf },
    }
  }

  /**
   * "Why don't my motors move?" for each L298N — the two wiring mistakes that
   * leave a driver dead: no shared ground, or no control wires from the board.
   * Shown in the sim HUD and echoed to the Serial monitor (simIssues.js).
   */
  _reportDriverIssues(drivers, driverOut, pinMap) {
    clearIssues('elec:l298n')
    const controlled = new Set()
    for (const comps of Object.values(pinMap))
      for (const c of comps) if (c.type === 'l298n' && /^IN\d$/.test(c.terminal)) controlled.add(c.id)
    for (const o of this._objects) {
      if (o.type !== 'l298n') continue
      const name = o.name || 'L298N'
      const drivesMotors = Object.keys(driverOut[o.id] ?? {}).length > 0
      if (!drivers[o.id].grounded && (drivesMotors || controlled.has(o.id))) {
        reportIssue(makeIssue('electronics', `elec:l298n-gnd:${o.id}`,
          `${name}: GND is not connected to the board`,
          'The driver and the board must share a ground. Without it the IN/EN signals have no reference, so the motors will not move.',
          `Electronics → Wiring: connect ${name} GND → the board's GND.`))
      }
      if (drivesMotors && !controlled.has(o.id)) {
        reportIssue(makeIssue('electronics', `elec:l298n-in:${o.id}`,
          `${name}: no control wires from the board`,
          'Motors are wired to its OUT pins, but none of IN1–IN4 is connected to a board pin, so nothing tells it which way to turn them.',
          `Electronics → Wiring: connect ${name} IN1/IN2 (motor A) and IN3/IN4 (motor B) to board pins, e.g. D7/D8 and D9/D10.`))
      }
    }
  }

  /**
   * "Why doesn't my stepper turn?" — the wiring mistakes that leave a ULN2003 /
   * 28BYJ-48 dead: no ground, no + supply, no IN wires, motor not plugged in, or
   * the red common wire missing.
   */
  _reportStepperIssues(ulns, stepWire, pinMap) {
    clearIssues('elec:uln2003'); clearIssues('elec:stepper'); clearIssues('code:stepper')
    const controlled = new Set()
    for (const comps of Object.values(pinMap)) for (const c of comps) if (c.type === 'uln2003') controlled.add(c.id)
    for (const o of this._objects) {
      if (o.type !== 'uln2003') continue
      const name = o.name || 'ULN2003'
      const used = controlled.has(o.id) || Object.keys(stepWire.outMap[o.id] ?? {}).length > 0
      if (!used) continue
      if (!ulns[o.id].grounded) reportIssue(makeIssue('electronics', `elec:uln2003-gnd:${o.id}`,
        `${name}: GND (−) is not connected to the board`,
        'The driver and the board must share a ground, or the IN signals have no reference and no coil switches on.',
        `Electronics → Wiring: connect ${name} GND → the board's GND.`))
      if (!ulns[o.id].powered) reportIssue(makeIssue('electronics', `elec:uln2003-vcc:${o.id}`,
        `${name}: VCC (+) has no supply`,
        'The motor coils are powered through the driver’s + pin. With nothing on it, no current flows.',
        `Electronics → Wiring: connect ${name} VCC → the board's 5V.`))
      if (!controlled.has(o.id)) reportIssue(makeIssue('electronics', `elec:uln2003-in:${o.id}`,
        `${name}: no control wires from the board`,
        'None of IN1–IN4 is connected to a board pin, so nothing switches the coils.',
        `Electronics → Wiring: connect ${name} IN1–IN4 to board pins, e.g. D8, D9, D10, D11.`))
    }
    for (const o of this._objects) {
      if (o.type !== 'stepper') continue
      const name = o.name || 'Stepper'
      const plugged = Object.values(stepWire.outMap).some(outs => Object.values(outs).some(l => l.some(t => t.id === o.id)))
      if (!plugged) reportIssue(makeIssue('electronics', `elec:stepper-plug:${o.id}`,
        `${name} is not connected to a ULN2003 driver`,
        'A stepper’s coils need a driver — a board pin cannot supply the current.',
        `Select ${name} → Properties → “Plug into ULN2003”, or wire its BLUE/PINK/YELLOW/ORANGE wires to OUT1–OUT4.`, 'warning'))
      else if (!stepWire.common.has(o.id)) reportIssue(makeIssue('electronics', `elec:stepper-com:${o.id}`,
        `${name}: the red common wire is not connected`,
        'Every coil returns through the red wire. Without it no coil current flows, so the motor cannot move.',
        `Electronics → Wiring: connect ${name} RED → the ULN2003's COM pin.`))
    }
  }

  /** PCA9685 boards the sketch can't reach, or whose servos have no power. */
  /** Light each module sensor's PWR / signal LED to match the simulation. */
  _tickSensorLeds() {
    if (!this._sensorPowered) return
    for (const [id, powered] of this._sensorPowered) {
      const o = this._objects.find(x => x.id === id)
      if (!o) continue
      const sig = powered && MODULE_SENSOR_TYPES.has(o.type) && moduleTriggered(o.type, this._modLevelOf?.(o) ?? null)
      const key = `${powered ? 1 : 0}${sig ? 1 : 0}`
      if (this._sensorLedState.get(id) === key) continue
      this._sensorLedState.set(id, key)
      objectManager.setModuleSensorLeds?.(id, { pwr: powered, sig })
    }
  }

  /**
   * "Why does my BMP280 / MPU6050 read nothing?" — the I²C wiring mistakes: no
   * power, SDA/SCL not on the board's I²C pins, the two lines swapped, or two
   * boards fighting over one address.
   */
  _reportI2cIssues() {
    clearIssues('elec:i2c')
    const NAME = { bmp280: 'BMP280', mpu6050: 'MPU6050' }
    const seen = new Map()
    for (const [id, w] of Object.entries(this._i2cWire ?? {})) {
      const o = this._objects.find(x => x.id === id)
      const name = o?.name || NAME[w.kind]
      const pins = this._board === 'esp32' ? 'GPIO21 (SDA) / GPIO22 (SCL)' : this._board === 'subo' ? 'the IO pins you pass to Wire.begin(sda, scl)' : 'SDA (A4) / SCL (A5)'
      if (w.swapped) reportIssue(makeIssue('electronics', `elec:i2c-swap:${id}`,
        `${name}: SDA and SCL are swapped`,
        'The data line went to the board’s clock pin (or the other way round), so nothing answers on the bus.',
        `ELEC → Wiring: connect ${name} SDA → the board’s SDA and SCL → SCL.`))
      else if (w.powered && !(w.sda && w.scl)) reportIssue(makeIssue('electronics', `elec:i2c-bus:${id}`,
        `${name} is not on the I²C bus`,
        `It is powered, but its ${!w.sda && !w.scl ? 'SDA and SCL lines are' : !w.sda ? 'SDA line is' : 'SCL line is'} not connected to the board’s I²C pins, so the sketch cannot reach it.`,
        `ELEC → Wiring: ${name} SDA/SCL → ${pins}.`, 'warning'))
      else if (!w.powered && w.sda && w.scl) reportIssue(makeIssue('electronics', `elec:i2c-pwr:${id}`,
        `${name} has no power`,
        'SDA and SCL are wired, but VCC/GND are not connected to the board, so the chip is off and never answers.',
        `ELEC → Wiring: ${name} VCC → 5V (or 3V3) and GND → GND.`))
      if (w.powered && w.sda && w.scl) {
        const k = `${w.kind}@${w.addr}`
        if (seen.has(k)) reportIssue(makeIssue('electronics', `elec:i2c-addr:${id}`,
          `${name} and ${seen.get(k)} share address 0x${w.addr.toString(16)}`,
          'Two boards of the same kind on one bus answer at the same address, so the sketch reads only one of them.',
          w.kind === 'bmp280' ? 'Wire one board’s SDO to VCC to move it to 0x77.' : 'Wire one board’s AD0 to VCC to move it to 0x69.', 'warning'))
        else seen.set(k, name)
      }
    }
  }

  _reportPcaIssues(code) {
    clearIssues('elec:pca'); clearIssues('code:pca')
    if (!/PWMServoDriver/.test(code)) return
    const BUS = { arduino: 'SDA → SDA (A4) and SCL → SCL (A5)', esp32: 'SDA → GPIO21 and SCL → GPIO22', subo: 'SDA and SCL → two IO pins (Wire.begin(sda, scl))' }
    const bus = BUS[this._board] ?? BUS.arduino
    const seen = new Map()
    for (const o of this._objects) {
      if (o.type !== 'pca9685') continue
      const w = this._pcaWire[o.id], name = o.name || 'PCA9685'
      if (seen.has(w.addr)) reportIssue(makeIssue('electronics', `elec:pca-dup:${o.id}`,
        `${seen.get(w.addr)} and ${name} share address ${hex(w.addr)}`,
        'Two boards at one address both answer every command, so they always do the same thing.',
        `Select ${name} → Properties and give it another address (A0–A2 jumpers).`, 'warning'))
      seen.set(w.addr, name)
      if (w.swapped) reportIssue(makeIssue('electronics', `elec:pca-swap:${o.id}`,
        `${name}: SDA and SCL are swapped`,
        'SDA is the data line and SCL the clock. Crossed over, the chip never sees a valid start condition, so it ignores every command.',
        `Electronics → Wiring: ${bus}.`))
      else if (!(w.sda && w.scl)) reportIssue(makeIssue('electronics', `elec:pca-i2c:${o.id}`,
        `${name} is not on the I2C bus`,
        `The board gets its commands over two wires, SDA and SCL. ${!w.sda && !w.scl ? 'Neither is' : (!w.sda ? 'SDA is' : 'SCL is')} wired to the board's I2C pins, so no command reaches it.`,
        `Electronics → Wiring: ${bus}.`))
      if (!w.logic) reportIssue(makeIssue('electronics', `elec:pca-vcc:${o.id}`,
        `${name}: the chip has no power`,
        'VCC (3–5 V) runs the PCA9685 chip itself. Without VCC and GND it cannot answer on the bus.',
        `Electronics → Wiring: connect ${name} VCC → 5V and GND → GND.`))
      const used = Object.keys(w.channels).length
      if (used && !w.rail) reportIssue(makeIssue('electronics', `elec:pca-vplus:${o.id}`,
        `${name}: the servo headers have no power (V+)`,
        'V+ feeds only the servo headers, separately from the chip’s VCC. Without it the pulses arrive but the servos have no power to move.',
        `Electronics → Wiring: connect ${name} V+ → 5V (fine for a few small servos; a robot with many servos uses a separate 5–6 V supply on the screw terminal).`))
      if (!used) reportIssue(makeIssue('electronics', `elec:pca-empty:${o.id}`,
        `${name}: no servo is plugged into a channel`,
        'The chip makes pulses on its 16 channels, but no servo SIGNAL is connected to any PWM pin.',
        `Select ${name} → Properties → Plug a servo, or wire a servo SIGNAL → PWM0 … PWM15.`, 'warning'))
    }
  }

  /** Encoder motors whose pulses can't reach the code: no power, or A/B not wired. */
  _reportEncoderIssues(code) {
    clearIssues('elec:enc')
    const usesEncoder = /(attachInterrupt|Encoder)/.test(code)
    for (const o of this._objects) {
      if (o.type !== 'motor_enc') continue
      const w = this._encWire[o.id], name = o.name || 'Encoder motor'
      const wiredOut = w.pinA != null || w.pinB != null
      if (wiredOut && !w.powered) reportIssue(makeIssue('electronics', `elec:enc-power:${o.id}`,
        `${name}: the encoder has no power`,
        'The Hall sensors need their own supply. Without VCC and GND the A/B outputs never change, so the count stays at 0 even while the motor turns.',
        `Electronics → Wiring: connect ${name} VCC → 5V and GND → GND.`))
      if (usesEncoder && !wiredOut) reportIssue(makeIssue('electronics', `elec:enc-pins:${o.id}`,
        `${name}: encoder A/B are not wired to the board`,
        'The sketch reads an encoder, but this motor’s ENC_A / ENC_B outputs go nowhere.',
        `Electronics → Wiring: connect ${name} ENC_A → pin 2 and ENC_B → pin 4 (as in the template).`, 'warning'))
    }
  }

  stop() {
    this._running = false
    this._circuit?.stop(); this._circuit = null           // circuit bridge
    clearIssues('elec:enc'); clearIssues('code:irq')
    clearIssues('elec:pca'); clearIssues('code:pca')
    this.encoders = {}
    setSerialSink(null)
    clearIssues('elec:attach'); clearIssues('code:attach'); clearIssues('elec:l298n')
    clearIssues('elec:uln2003'); clearIssues('elec:stepper'); clearIssues('code:stepper')
    // Steppers back to where they were placed, driver LEDs off.
    for (const o of this._objects) {
      if (o.type === 'stepper') objectManager.setStepperAngle?.(o.id, 0)
      if (o.type === 'uln2003') objectManager.setUlnLeds?.(o.id, '0000')
      if (MODULE_SENSOR_TYPES.has(o.type) || I2C_SENSOR_TYPES.has(o.type)) objectManager.setModuleSensorLeds?.(o.id, { pwr: false, sig: false })
    }
    clearIssues('elec:i2c')
    this._sensorPowered = null; this._i2cInput = null; this._modLevelOf = null
    this.stepperRotors = {}
    if (this._stopOsc) this._stopOsc()        // silence the buzzer
    for (const o of this._objects) if (o.type === 'oled') objectManager.setOledScreen(o.id, '')   // blank OLED screens
    for (const o of this._objects) if (o.type === 'subo') objectManager.setSuboMatrix(o.id, 'clear')  // blank SUBO matrix
    if (this._onOled) this._onOled('')         // blank the panel HUD
    for (const [id] of Object.entries(this.ledBrightness)) {
      if (this._onLedBrightness) this._onLedBrightness(id, 0)
    }
    this.motorSpeeds     = {}
    this._motorTerminals = {}
    this.ledBrightness   = {}
    this.servoAngles     = {}
    // ESP32: drop any in-flight simulated connection and stop the radio state
    // machine, so nothing keeps "connecting" after the sketch ends.
    clearTimeout(this._wifiTimer)
    this._wifiTimer = null
    if (this.esp32.firmware !== 'idle') {
      const defs = this.esp32.controlDefs
      this.esp32 = freshEsp32State()
      this.esp32.controlDefs = defs          // keep the UI's controls on screen
      this.esp32.firmware = 'idle'
    }

    // Tearing down the frame kills the sketch outright — no pending timer can
    // resume it, and nothing of it survives.
    if (this._sandbox) {
      this._sandbox.stop()
      this._sandbox = null
    }
    if (this._cancelDelay) {
      this._cancelDelay()
      this._cancelDelay = null
    }
  }

  isRunning() { return this._running }
}

export const simulationManager = new SimulationManager()
