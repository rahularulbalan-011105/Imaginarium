import { useEffect, useRef, useState } from 'react'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { simulationManager } from '../managers/SimulationManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { analyzeArduino } from '../utils/arduinoDiagnostics.js'
import { enterSimForCode } from '../managers/simForCode.js'
import CompilerOutput from './CompilerOutput.jsx'
import { LEGGED_TEMPLATES } from '../utils/leggedTemplates.js'
import { L298N_EXAMPLE_SKETCH } from '../utils/l298n.js'
import { STEPPER_EXAMPLE_SKETCH } from '../utils/stepper.js'
import { CR_SERVO_EXAMPLE_SKETCH } from '../utils/continuousServo.js'
import { ENCODER_EXAMPLE_SKETCH } from '../utils/encoderMotor.js'
import { PCA_EXAMPLE_SKETCH } from '../utils/pca9685.js'
import { GRIPPER_EXAMPLE_SKETCH, GRIPPER_ARM_SKETCH } from '../utils/gripper.js'
import { MECANUM_EXAMPLE_SKETCH } from '../utils/mecanum.js'
import { LINE_FOLLOWER_SKETCH, OBSTACLE_AVOIDER_SKETCH, COLOR_PATCH_SKETCH, LDR_EDGE_SKETCH, ULTRASONIC_AVOIDER_SKETCH, SUMO_EDGE_SKETCH, MAZE_WALL_SKETCH } from '../utils/fields.js'

const TEMPLATES = [
  {
    label: 'L298N: 2 motors',
    code: L298N_EXAMPLE_SKETCH,
  },
  {
    label: 'Line follower (2 IR sensors)',
    code: LINE_FOLLOWER_SKETCH,
  },
  {
    label: 'Obstacle avoider (3 IR)',
    code: OBSTACLE_AVOIDER_SKETCH,
  },
  {
    label: 'Obstacle avoider (ultrasonic)',
    code: ULTRASONIC_AVOIDER_SKETCH,
  },
  {
    label: 'Sumo: stay in the ring (2 IR)',
    code: SUMO_EDGE_SKETCH,
  },
  {
    label: 'Maze solver (2 ultrasonic)',
    code: MAZE_WALL_SKETCH,
  },
  {
    label: 'Colour patches (colour sensor)',
    code: COLOR_PATCH_SKETCH,
  },
  {
    label: 'LDR edge follower (1 light sensor)',
    code: LDR_EDGE_SKETCH,
  },
  {
    label: 'Mecanum robot: forward, sideways, turn',
    code: MECANUM_EXAMPLE_SKETCH,
  },
  {
    label: 'Gripper: close, hold, let go',
    code: GRIPPER_EXAMPLE_SKETCH,
  },
  {
    label: 'Gripper arm: grab, lift, drop',
    code: GRIPPER_ARM_SKETCH,
  },
  {
    label: 'PCA9685: sweep servos on channels 0–3',
    code: PCA_EXAMPLE_SKETCH,
  },
  {
    label: 'Encoder motor: one exact turn + RPM',
    code: ENCODER_EXAMPLE_SKETCH,
  },
  {
    label: 'Continuous servos: 2-wheel drive',
    code: CR_SERVO_EXAMPLE_SKETCH,
  },
  {
    label: 'Stepper: 28BYJ-48 + ULN2003',
    code: STEPPER_EXAMPLE_SKETCH,
  },
  {
    label: 'Motor ramp',
    code: `// Motor TERM_A → Pin ~3, TERM_B → GND
int motorPin = 3;

void setup() {
  pinMode(motorPin, OUTPUT);
}

void loop() {
  analogWrite(motorPin, 220);
  delay(2000);
  analogWrite(motorPin, 80);
  delay(1000);
  analogWrite(motorPin, 0);
  delay(1000);
}`,
  },
  {
    label: 'Legged: walk',
    code: `// LEGGED ROBOT — walk it with code.
// walk(speed) and turn(rate) take -100..100 (%). The built-in gait
// engine moves the legs; you just steer the body. (You can still use
// Servo.write() directly for a hand-authored gait instead.)
void setup() {
}

void loop() {
  walk(80);        // walk forward
  delay(2000);
  turn(60);        // curve to the left while walking (negative = right)
  delay(1200);
  walk(-60);       // walk backward
  delay(1500);
  stopWalking();   // stand still
  delay(1000);
}`,
  },
  ...LEGGED_TEMPLATES,
  {
    label: 'Servo sweep',
    code: `// Servo SIGNAL → Pin ~9, VCC → 5V, GND → GND
#include <Servo.h>
Servo myServo;

void setup() {
  myServo.attach(9);
}

void loop() {
  for (int angle = 0; angle <= 180; angle += 5) {
    myServo.write(angle);
    delay(30);
  }
  for (int angle = 180; angle >= 0; angle -= 5) {
    myServo.write(angle);
    delay(30);
  }
}`,
  },
  {
    label: 'LED blink',
    code: `// LED ANODE → Pin ~5, CATHODE → GND
int ledPin = 5;

void setup() {
  pinMode(ledPin, OUTPUT);
}

void loop() {
  analogWrite(ledPin, 200);
  delay(500);
  analogWrite(ledPin, 0);
  delay(500);
}`,
  },
  {
    label: 'OLED display',
    code: `// OLED display (SSD1306, 128x64, I2C)
// Wiring: GND -> GND, VCC -> 5V/3.3V, SCL -> SCL, SDA -> SDA
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT);
// On real hardware use: Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);

int count = 0;

void setup() {
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);   // start the screen
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(WHITE);
  display.setCursor(0, 0);
  display.println("Hello from");
  display.println("Constructa!");
  display.display();                           // push the text to the screen
  delay(1500);
}

void loop() {
  // Redraw a live counter every second
  display.clearDisplay();
  display.setCursor(0, 0);
  display.println("Counter:");
  display.println(count);
  display.display();
  count = count + 1;
  delay(1000);
}`,
  },
  {
    label: 'SUBO: LED matrix',
    code: `#include <Subo.h>

void setup() {
  SuboMatrixInit();          // required before any LED call
}

void loop() {
  setAllLED(0, 128, 0);      // fill the 48-LED matrix green
  delay(400);
  setSingleLED(1, 128, 0, 0); // light LED #1 red
  delay(400);
  playLEDSeq(2);             // built-in rainbow animation
  delay(700);
  stripclear();              // all off
  delay(400);
}`,
  },
  {
    label: 'SUBO: Buzzer',
    code: `#include <Subo.h>

void setup() {
  SuboMatrixInit();
}

void loop() {
  playTone(NOTE_C5, 0.2);    // dur is in SECONDS
  delay(250);
  playTone(NOTE_E5, 0.2);
  delay(250);
  playTone(NOTE_G5, 0.2);
  delay(250);
  playBuzSeq(1);             // built-in melody
  delay(1200);
}`,
  },
  {
    label: 'SUBO: Motors',
    code: `#include <Subo.h>
#include <MotorExpansion.h>

void setup() {
  start_motors();            // required before driving (uses IO18–IO21)
}

void loop() {
  runMotor("F", 200);        // forward
  delay(1000);
  runMotor("L", 180);        // turn left
  delay(600);
  runMotor("S", 0);          // stop
  delay(1000);
}`,
  },
  {
    label: 'SUBO: Button',
    code: `#include <Subo.h>

void setup() {
  SuboMatrixInit();
  pinMode(SUBO_BUTTONL, INPUT_PULLUP);
}

void loop() {
  if (digitalRead(SUBO_BUTTONL) == LOW) {   // pressed (active-low)
    setAllLED(128, 0, 0);                   // red while held
  } else {
    stripclear();
  }
  delay(20);
}`,
  },
]

export default function CodeEditor({ full = false }) {
  const code           = useElectronicsStore((s) => s.code)
  const setCode        = useElectronicsStore((s) => s.setCode)
  const simulation     = useElectronicsStore((s) => s.simulation)
  const connections    = useElectronicsStore((s) => s.connections)
  const startSimulation = useElectronicsStore((s) => s.startSimulation)
  const stopSimulation  = useElectronicsStore((s) => s.stopSimulation)
  const setMotorSpeed   = useElectronicsStore((s) => s.setMotorSpeed)
  const setServoAngle   = useElectronicsStore((s) => s.setServoAngle)
  const objects         = useSceneStore((s) => s.objects)

  const [diag, setDiag]                   = useState(null)   // analyzeArduino() report
  const [runtimeError, setRuntimeError]   = useState(null)   // error thrown while executing
  const [serialLog, setSerialLog]         = useState('')
  const [showTemplates, setShowTemplates] = useState(false)
  const serialRef    = useRef(null)
  const templatesRef = useRef(null)
  const codeRef      = useRef(null)   // textarea, for jump-to-error
  const startingRef  = useRef(false)  // Run pressed, waiting for the simulator to come up
  const gutterRef    = useRef(null)   // line numbers (full editor), scroll-synced to the textarea

  useEffect(() => {
    if (serialRef.current) serialRef.current.scrollTop = serialRef.current.scrollHeight
  }, [serialLog])

  // Close template dropdown on outside click
  useEffect(() => {
    if (!showTemplates) return
    const handler = (e) => {
      if (templatesRef.current && !templatesRef.current.contains(e.target))
        setShowTemplates(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showTemplates])

  // Components a sketch can drive OR read — motors/LED/servo/buzzer/OLED plus
  // every sensor (so sensor-only sketches like an LDR/DHT11/ColorSensor reader
  // are runnable, not just actuator sketches).
  const CONTROLLABLE = ['motor', 'motor_bo', 'motor_dc', 'l298n', 'uln2003', 'pca9685', 'gripper', 'stepper','led', 'servo', 'servo_cr', 'motor_enc', 'ir_sensor', 'ultrasonic', 'buzzer', 'oled', 'gas_sensor', 'color_sensor', 'ldr_sensor', 'dht11', 'subo', 'esp32']
  const hasConnections  = Object.keys(connections).length > 0
  const hasArduino      = objects.some(o => o.type === 'arduino' || o.type === 'subo' || o.type === 'esp32')
  // Count ANY controllable component (sensors/buzzer/OLED included), not just
  // motors/LEDs/servos — otherwise a scene with only an OLED or sensor wrongly
  // shows "add an electronics component" and disables Run.
  const hasControllable = objects.some(o => CONTROLLABLE.includes(o.type))
  // SUBO has on-board peripherals (matrix / buzzer / buttons) that run with no
  // external component or wiring — so a SUBO board alone is runnable.
  const hasSubo         = objects.some(o => o.type === 'subo')
  // An ESP32 is runnable on its own too: it has an onboard LED, touch pins and
  // the sketch's own declared controls, so it needs no external wiring.
  const hasEsp32        = objects.some(o => o.type === 'esp32')
  const standalone      = hasSubo || hasEsp32
  const board           = hasEsp32 ? 'esp32' : hasSubo ? 'subo' : 'arduino'
  // ESP32 examples are a lazy chunk: they only matter when an ESP32 is present,
  // and they must not sit in the startup bundle.
  const [esp32Examples, setEsp32Examples] = useState(null)
  useEffect(() => {
    if (!hasEsp32 || esp32Examples) return
    let live = true
    import('../utils/esp32Examples.js').then(m => { if (live) setEsp32Examples(m.ESP32_EXAMPLES) })
    return () => { live = false }
  }, [hasEsp32, esp32Examples])
  const templates       = hasEsp32 ? (esp32Examples ?? []) : TEMPLATES

  // Jump the editor caret to a diagnostic's line/column and scroll it into view.
  const jumpTo = (line, col) => {
    const ta = codeRef.current
    if (!ta) return
    const lines = code.split('\n')
    let start = 0
    for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1
    const lineText = lines[line - 1] ?? ''
    const caret = start + Math.max(0, Math.min(col - 1, lineText.length))
    ta.focus()
    ta.setSelectionRange(start, start + lineText.length)     // highlight the offending line
    // Approximate scroll: line-height × (line-1), centred.
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 16
    ta.scrollTop = Math.max(0, (line - 1) * lh - ta.clientHeight / 2)
    // Re-place the caret at the column after the browser processes the range.
    requestAnimationFrame(() => ta.setSelectionRange(caret, caret))
  }

  const handleRun = async () => {
    if (startingRef.current) return
    setRuntimeError(null)
    setSerialLog('')
    window.dispatchEvent(new Event('constructa:code-run'))   // → community popup + code_run analytics (App listener)

    // ── Compile pass: full diagnostics BEFORE running. Errors withhold execution. ──
    const report = analyzeArduino(code, { board })
    setDiag(report)
    if (!report.ok) return   // blocking errors — do not start the simulation

    // A robot only moves under the simulator — enter it first (no-op when it's
    // already on, or when the scene has no servos/motors).
    startingRef.current = true
    try { await enterSimForCode() } finally { startingRef.current = false }

    simulationManager.configure(
      connections,
      objects,
      setMotorSpeed,
      (errMsg) => { setRuntimeError(errMsg); stopSimulation() },
      (output) => {
        setSerialLog(prev => {
          const next = prev + output
          return next.length > 4000 ? next.slice(next.length - 4000) : next
        })
      },
      (ledId, brightness) => objectManager.animateLed(ledId, brightness),
      (servoId, angle) => setServoAngle(servoId, angle)
    )

    const err = simulationManager.start(code)
    if (err) {
      // Transpiler safety-net (should be rare once diagnostics pass) — surface it
      // through the same panel as a single error.
      setDiag({ ok: false, errors: [{ severity: 'error', kind: 'transpile', line: 1, col: 1, file: 'sketch.ino', message: err.error, explain: 'The code compiled past the analyzer but the transpiler could not process it.', suggestion: '', snippet: code.split('\n')[0] ?? '', caret: '^' }], warnings: report.warnings, stats: report.stats })
    } else {
      startSimulation()
    }
  }

  const handleStop = () => {
    simulationManager.stop()
    objectManager.resetAllLeds()
    stopSimulation()
    setRuntimeError(null)
  }

  const noArduino    = !hasArduino
  const noComponent  = !hasControllable
  const noConnection = hasArduino && hasControllable && !hasConnections && !standalone

  const hasMotorSpeeds = Object.keys(simulation.motorSpeeds ?? {}).length > 0
  const hasServoAngles = Object.keys(simulation.servoAngles ?? {}).length > 0

  return (
    <div className={`flex flex-col h-full ${full ? '' : 'bg-slate-950'}`} style={full ? { background: 'rgb(var(--g-900))' } : undefined}>

      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-700/50 shrink-0">
        <span className="text-xs font-semibold text-gray-300">{full ? 'C++ Coding' : 'Arduino Code'}</span>
        {full && (
          <span className="text-[10px] text-gray-500">
            {hasEsp32
              ? 'ESP32 DevKit V1 target · simulated in the browser (no compile/flash)'
              : 'Arduino sketch · Block Coding edits the same code'}
          </span>
        )}

        {/* Templates dropdown */}
        <div className="relative ml-1" ref={templatesRef}>
          <button
            onClick={() => setShowTemplates(v => !v)}
            title="Insert a code template"
            className="text-[10px] text-gray-500 hover:text-gray-300 px-1.5 py-0.5 rounded border border-gray-700/50 hover:border-gray-500 transition-colors leading-none"
          >
            Templates ▾
          </button>
          {showTemplates && (
            <div className="absolute left-0 top-full mt-1 z-50 bg-gray-800 border border-gray-700 rounded shadow-xl min-w-[130px]">
              {templates.map((t) => (
                <button
                  key={t.label}
                  onClick={() => { setCode(t.code); setShowTemplates(false) }}
                  className="block w-full text-left px-3 py-1.5 text-[11px] text-gray-300 hover:bg-gray-700 transition-colors"
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className={`ml-auto w-2 h-2 rounded-full ${simulation.running ? 'bg-green-400 animate-pulse' : 'bg-gray-600'}`} />
        <span className="text-[10px] text-gray-500">{simulation.running ? 'Running' : 'Idle'}</span>
      </div>

      {/* Prerequisite hints */}
      {(noArduino || noComponent || noConnection) && (
        <div className="px-3 py-2 space-y-1 shrink-0 border-b border-gray-700/30">
          {noArduino   && <Hint icon="⚠" text="Add an Arduino, ESP32 or SUBO board to the scene" />}
          {noComponent && <Hint icon="⚠" text="Add an electronics component (motor, servo, LED, sensor, buzzer, OLED…)" />}
          {!noArduino && !noComponent && noConnection && (
            <Hint icon="⚠" text="Draw a wire from an Arduino pin to the component" />
          )}
        </div>
      )}

      {/* Code textarea (+ line-number gutter in the full editor) */}
      <div className="flex flex-1 min-h-0">
        {full && (
          <div ref={gutterRef} aria-hidden="true"
            className="code-text shrink-0 overflow-hidden select-none text-right font-mono py-3 pl-3 pr-2 leading-relaxed text-[13px]"
            style={{ fontFamily: "'Fira Code', 'Consolas', monospace", color: '#64748b', background: '#0b1222', minWidth: 44 }}>
            {Array.from({ length: Math.max(1, code.split('\n').length) }, (_, i) => <div key={i}>{i + 1}</div>)}
          </div>
        )}
        <textarea
          ref={codeRef}
          value={code}
          aria-label="Arduino C++ code"
          onChange={e => { setCode(e.target.value); if (diag) setDiag(null) }}
          onScroll={full ? (e) => { if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop } : undefined}
          spellCheck={false}
          wrap={full ? 'off' : undefined}
          className={`code-text flex-1 bg-slate-950 text-green-300 font-mono p-3 resize-none focus:outline-none border-0 leading-relaxed min-h-0 ${full ? 'text-[13px]' : 'text-xs'}`}
          style={{ fontFamily: "'Fira Code', 'Consolas', monospace", tabSize: 2 }}
        />
      </div>

      {/* Run/Stop controls */}
      <div data-tour="code-run" className="flex gap-2 px-3 py-2 border-t border-gray-700/50 shrink-0">
        {simulation.running ? (
          <button
            onClick={handleStop}
            className="flex-1 flex items-center justify-center gap-2 py-2 rounded bg-red-700 hover:bg-red-600 text-white text-xs font-medium transition-colors"
          >
            <span>■</span> Stop
          </button>
        ) : (
          <button
            onClick={handleRun}
            disabled={!hasArduino || !hasControllable || (!hasConnections && !standalone)}
            className="flex-1 flex items-center justify-center gap-2 py-2 rounded bg-green-700 hover:bg-green-600 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium transition-colors"
          >
            <span>▶</span> Run
          </button>
        )}
      </div>

      {/* Compiler output — Arduino-IDE-style diagnostics (errors/warnings/success) */}
      <CompilerOutput result={diag} onJump={jumpTo} />

      {/* Runtime error (thrown while executing) */}
      {runtimeError && (
        <div className="mx-3 mb-2 px-2.5 py-2 bg-red-900/30 border border-red-700/50 rounded text-[11px] text-red-300 font-mono shrink-0 leading-snug">
          <div className="text-red-400 font-semibold text-[10px] uppercase tracking-wide mb-0.5">⚠ Runtime Error</div>
          {runtimeError}
        </div>
      )}

      {/* Component state indicators */}
      {simulation.running && (hasMotorSpeeds || hasServoAngles) && (
        <div className="px-3 pb-1 shrink-0 space-y-1">
          {hasMotorSpeeds && (
            <>
              <div className="text-[9px] text-gray-500 uppercase tracking-wider">Motors</div>
              {Object.entries(simulation.motorSpeeds).map(([id, speed]) => {
                const obj = objects.find(o => o.id === id)
                return (
                  <div key={id} className="flex items-center gap-2 text-[10px] text-gray-400">
                    <span className="truncate max-w-[70px]">{obj?.name ?? id}</span>
                    <div className="flex-1 h-1.5 bg-gray-800 rounded-full overflow-hidden">
                      <div className="h-full bg-green-500 transition-all duration-100" style={{ width: `${(Math.abs(speed) / 255) * 100}%` }} />
                    </div>
                    <span className="w-7 text-right tabular-nums">{speed}</span>
                  </div>
                )
              })}
            </>
          )}
          {hasServoAngles && (
            <>
              <div className="text-[9px] text-gray-500 uppercase tracking-wider mt-1">Servos</div>
              {Object.entries(simulation.servoAngles).map(([id, angle]) => {
                const obj = objects.find(o => o.id === id)
                return (
                  <div key={id} className="flex items-center gap-2 text-[10px] text-gray-400">
                    <span className="truncate max-w-[70px]">{obj?.name ?? id}</span>
                    <div className="flex-1 h-1.5 bg-gray-800 rounded-full overflow-hidden">
                      <div className="h-full bg-indigo-500 transition-all duration-100" style={{ width: `${(angle / 180) * 100}%` }} />
                    </div>
                    <span className="w-8 text-right tabular-nums">{angle}°</span>
                  </div>
                )
              })}
            </>
          )}
        </div>
      )}

      {/* Serial monitor */}
      {(simulation.running || serialLog) && (
        <div className="px-3 pb-3 shrink-0">
          <div className="flex items-center justify-between mb-1">
            <span className="text-[9px] text-gray-500 uppercase tracking-wider">Serial Monitor</span>
            {serialLog && (
              <button
                onClick={() => setSerialLog('')}
                className="text-[9px] text-gray-600 hover:text-gray-400 transition-colors"
              >
                Clear
              </button>
            )}
          </div>
          <pre
            ref={serialRef}
            className="bg-slate-900 text-green-400 font-mono text-[10px] p-2 rounded border border-slate-700/40 h-20 overflow-y-auto whitespace-pre-wrap break-words"
          >
            {serialLog || <span className="text-gray-600 not-italic">No output yet…</span>}
          </pre>
        </div>
      )}
    </div>
  )
}

function Hint({ icon, text }) {
  return (
    <div className="flex items-center gap-1.5 text-[10px] text-yellow-500">
      <span>{icon}</span>
      <span>{text}</span>
    </div>
  )
}
