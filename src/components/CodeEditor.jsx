import { useEffect, useRef, useState } from 'react'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { runSketch, stopSketch, onSketchOutput, getSketchOutput } from '../managers/sketchRunner.js'
import CompilerOutput from './CompilerOutput.jsx'
import CodeImport from './CodeImport.jsx'
import { analyzeArduino } from '../utils/arduinoDiagnostics.js'
import { LEGGED_TEMPLATES } from '../utils/leggedTemplates.js'
import { L298N_EXAMPLE_SKETCH } from '../utils/l298n.js'
import { STEPPER_EXAMPLE_SKETCH } from '../utils/stepper.js'
import { CR_SERVO_EXAMPLE_SKETCH } from '../utils/continuousServo.js'
import { ENCODER_EXAMPLE_SKETCH } from '../utils/encoderMotor.js'
import { PCA_EXAMPLE_SKETCH } from '../utils/pca9685.js'
import { GRIPPER_EXAMPLE_SKETCH, GRIPPER_ARM_SKETCH } from '../utils/gripper.js'
import { MECANUM_EXAMPLE_SKETCH } from '../utils/mecanum.js'
import { ELECTRONICS_TYPES } from '../utils/elecTypes.js'

const TEMPLATES = [
  {
    label: 'L298N: 2 motors',
    code: L298N_EXAMPLE_SKETCH,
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
  const CONTROLLABLE = [...ELECTRONICS_TYPES].filter(t => !['arduino', 'subo', 'esp32', 'attiny85', 'microbit'].includes(t))
  const hasConnections  = Object.keys(connections).length > 0
  const hasArduino      = objects.some(o => o.type === 'arduino' || o.type === 'subo' || o.type === 'esp32' || o.type === 'attiny85' || o.type === 'microbit')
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
  const board           = hasEsp32 ? 'esp32' : hasSubo ? 'subo'
    : (!objects.some(o => o.type === 'arduino') && objects.some(o => o.type === 'attiny85')) ? 'attiny85'
    : (!objects.some(o => o.type === 'arduino') && objects.some(o => o.type === 'microbit')) ? 'microbit' : 'arduino'
  // ESP32 examples are a lazy chunk: they only matter when an ESP32 is present,
  // and they must not sit in the startup bundle.
  const [esp32Examples, setEsp32Examples] = useState(null)
  useEffect(() => {
    if (!hasEsp32 || esp32Examples) return
    let live = true
    import('../utils/esp32Examples.js').then(m => { if (live) setEsp32Examples(m.ESP32_EXAMPLES) })
    return () => { live = false }
  }, [hasEsp32, esp32Examples])
  // Module + I²C sensor examples (PIR, flame, soil, rain, sound, touch, BMP280,
  // MPU6050, Hall): a lazy chunk too, appended after the built-in templates.
  const [sensorExamples, setSensorExamples] = useState(null)
  useEffect(() => {
    if (sensorExamples) return
    let live = true
    import('../arduino/sensorExamples.js').then(m => { if (live) setSensorExamples(m.SENSOR_EXAMPLES.map(({ label, code }) => ({ label, code }))) })
    return () => { live = false }
  }, [sensorExamples])
  const templates       = hasEsp32 ? (esp32Examples ?? []) : (sensorExamples ? [...TEMPLATES, ...sensorExamples] : TEMPLATES)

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

  // Serial output + runtime errors come from the shared runner (managers/sketchRunner.js),
  // so a sketch started from here or by Claude over MCP shows up in this monitor.
  useEffect(() => {
    const show = ({ serial, runtimeError: e }) => {
      setSerialLog(serial.length > 4000 ? serial.slice(serial.length - 4000) : serial)
      setRuntimeError(e)
    }
    show(getSketchOutput())          // output from a run that started before this panel opened
    return onSketchOutput(show)
  }, [])

  const handleRun = async () => {
    if (startingRef.current) return
    startingRef.current = true
    let res
    try { res = await runSketch(code) } finally { startingRef.current = false }
    if (res.error && res.report) {
      // Transpiler safety-net (should be rare once diagnostics pass) — surface it
      // through the same panel as a single error.
      const report = res.report
      setDiag({ ok: false, errors: [{ severity: 'error', kind: 'transpile', line: 1, col: 1, file: 'sketch.ino', message: res.error, explain: 'The code compiled past the analyzer but the transpiler could not process it.', suggestion: '', snippet: code.split('\n')[0] ?? '', caret: '^' }], warnings: report.warnings, stats: report.stats })
    } else if (res.report) {
      setDiag(res.report)
    }
  }

  const handleStop = () => stopSketch()

  const noArduino    = !hasArduino
  const noComponent  = !hasControllable
  const noConnection = hasArduino && hasControllable && !hasConnections && !standalone

  const hasMotorSpeeds = Object.keys(simulation.motorSpeeds ?? {}).length > 0
  const hasServoAngles = Object.keys(simulation.servoAngles ?? {}).length > 0

  const boardName = hasEsp32 ? 'ESP32 DevKit V1' : hasSubo ? 'SUBO' : 'Arduino Uno'
  const canRun = hasArduino && hasControllable && (hasConnections || standalone)
  const [bottomTab, setBottomTab] = useState('output')     // 'output' | 'serial'
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const hlRef = useRef(null)

  // Verify = the compiler check on its own (Arduino IDE's ✓): report only, nothing runs.
  const handleVerify = () => { setDiag(analyzeArduino(code, { board })); setBottomTab('output') }
  const trackCursor = (e) => {
    const ta = e.currentTarget, before = ta.value.slice(0, ta.selectionStart).split('\n')
    setCursor({ line: before.length, col: before[before.length - 1].length + 1 })
  }
  const syncScroll = (e) => {
    const { scrollTop, scrollLeft } = e.currentTarget
    if (gutterRef.current) gutterRef.current.scrollTop = scrollTop
    if (hlRef.current) { hlRef.current.scrollTop = scrollTop; hlRef.current.scrollLeft = scrollLeft }
  }

  const fontSize = full ? 13 : 12
  const mono = { fontFamily: "'Fira Code', 'Consolas', 'Menlo', monospace", fontSize, lineHeight: 1.6, tabSize: 2 }

  return (
    <div className="ide flex flex-col h-full" style={{ background: IDE.page }}>

      {/* Toolbar — Arduino IDE 2: round Verify / Upload, board selector, serial monitor on the right */}
      <div className="flex items-center gap-2 px-3 shrink-0" style={{ height: 52, background: IDE.toolbar, borderBottom: `1px solid ${IDE.line}` }}>
        <IdeRound title="Verify — check the sketch for errors" onClick={handleVerify}>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </IdeRound>
        {simulation.running ? (
          <IdeRound title="Stop the sketch" onClick={handleStop} data-tour="code-run" stop>
            <rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" />
          </IdeRound>
        ) : (
          <IdeRound title={canRun ? 'Upload — run the sketch in the simulator' : 'Add a board and a part (and wire them) to run'} onClick={handleRun} disabled={!canRun} data-tour="code-run">
            <path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5" />
          </IdeRound>
        )}

        {/* Opening an imported file clears the old report, as typing does. */}
        <CodeImport onOpened={() => setDiag(null)} />
      </div>

      {/* File tab */}
      <div className="flex items-end px-2 shrink-0" style={{ height: 34, background: IDE.tabBar, borderBottom: `1px solid ${IDE.line}` }}>
        <div className="px-4 h-[30px] flex items-center text-[12.5px] font-semibold rounded-t-md"
          style={{ background: '#fff', color: IDE.ink, borderTop: `2px solid ${IDE.teal}`, border: `1px solid ${IDE.line}`, borderBottom: 'none', borderTopColor: IDE.teal, borderTopWidth: 2 }}>
          sketch.ino
        </div>
      </div>

      {/* Editor: line numbers + syntax-highlighted layer under a transparent textarea */}
      <div className="flex flex-1 min-h-0" style={{ background: '#fff' }}>
        <div ref={gutterRef} aria-hidden="true" className="shrink-0 overflow-hidden select-none text-right py-3 pl-3 pr-3"
          style={{ ...mono, color: IDE.lineNo, minWidth: 46, background: '#fff' }}>
          {Array.from({ length: Math.max(1, code.split('\n').length) }, (_, i) => (
            <div key={i} style={{ color: i + 1 === cursor.line ? IDE.ink : undefined }}>{i + 1}</div>
          ))}
        </div>
        <div className="relative flex-1 min-w-0">
          <pre ref={hlRef} aria-hidden="true" className="absolute inset-0 m-0 p-3 overflow-hidden pointer-events-none whitespace-pre"
            style={{ ...mono, color: IDE.ink }}
            dangerouslySetInnerHTML={{ __html: highlightArduino(code) + '\n' }} />
          <textarea
            ref={codeRef}
            value={code}
            aria-label="Arduino C++ code"
            onChange={e => { setCode(e.target.value); if (diag) setDiag(null); trackCursor(e) }}
            onKeyUp={trackCursor} onClick={trackCursor}
            onScroll={syncScroll}
            spellCheck={false}
            wrap="off"
            className="ide-code absolute inset-0 w-full h-full p-3 resize-none focus:outline-none border-0 whitespace-pre"
            style={{ ...mono, color: 'transparent', background: 'transparent', caretColor: IDE.ink }}
          />
        </div>
      </div>

      {/* Bottom panel — Output (compiler report) */}
      {/* data-theme="dark": the console is always dark, so the compiler report uses its dark tokens */}
      <div data-theme="dark" className="shrink-0 flex flex-col" style={{ background: IDE.console, borderTop: `1px solid ${IDE.line}`, maxHeight: '42%' }}>
        <div className="flex items-center gap-1 px-2 shrink-0" style={{ height: 30, background: IDE.consoleBar }}>
          {[['output', 'Output']].map(([id, label]) => (
            <button key={id} onClick={() => setBottomTab(id)}
              className="px-3 h-full text-[11.5px] font-semibold"
              style={{ color: bottomTab === id ? '#fff' : '#9aa5a6', borderBottom: bottomTab === id ? `2px solid ${IDE.tealBright}` : '2px solid transparent' }}>
              {label}
            </button>
          ))}
          <div className="flex-1" />
        </div>

        <div className="overflow-y-auto pt-2" style={{ minHeight: 64 }}>
          {bottomTab === 'output' ? (
            <>
              {!diag && !runtimeError && (
                <div className="px-3 pb-3 text-[11.5px]" style={{ ...mono, fontSize: 11.5, color: '#9aa5a6' }}>
                  Press ✓ Verify to check the sketch, or → Upload to run it.
                </div>
              )}
              <CompilerOutput result={diag} onJump={jumpTo} />
              {runtimeError && (
                <div className="mx-3 mb-2 px-2.5 py-2 rounded text-[11px] font-mono leading-snug" style={{ background: 'rgb(127 29 29 / 0.35)', border: '1px solid rgb(185 28 28 / 0.6)', color: '#fca5a5' }}>
                  <div className="font-semibold text-[10px] uppercase tracking-wide mb-0.5" style={{ color: '#f87171' }}>⚠ Runtime Error</div>
                  {runtimeError}
                </div>
              )}
              {simulation.running && (hasMotorSpeeds || hasServoAngles) && (
                <div className="px-3 pb-2 space-y-1">
                  {hasMotorSpeeds && Object.entries(simulation.motorSpeeds).map(([id, speed]) => (
                    <Meter key={id} label={objects.find(o => o.id === id)?.name ?? id} value={speed} pct={Math.abs(speed) / 255} />
                  ))}
                  {hasServoAngles && Object.entries(simulation.servoAngles).map(([id, angle]) => (
                    <Meter key={id} label={objects.find(o => o.id === id)?.name ?? id} value={`${angle}°`} pct={angle / 180} />
                  ))}
                </div>
              )}
            </>
          ) : (
            <pre ref={serialRef} className="m-0 px-3 pb-3 whitespace-pre-wrap break-words overflow-y-auto"
              style={{ ...mono, fontSize: 11.5, color: '#e6eaea', maxHeight: 180 }}>
              {serialLog || <span style={{ color: '#7d8a8b' }}>{simulation.running ? 'Waiting for Serial output…' : 'Not running. Upload the sketch to see Serial output.'}</span>}
            </pre>
          )}
        </div>
      </div>

      {/* Status bar */}
      <div className="flex items-center gap-4 px-3 shrink-0 text-[11px]" style={{ height: 24, background: IDE.teal, color: '#fff' }}>
        <span>Ln {cursor.line}, Col {cursor.col}</span>
        <span className="opacity-80">UTF-8</span>
        <div className="flex-1" />
        <span className="flex items-center gap-1.5">
          <span className={`w-2 h-2 rounded-full ${simulation.running ? 'animate-pulse' : ''}`} style={{ background: simulation.running ? '#7CFC9A' : 'rgb(255 255 255 / 0.45)' }} />
          {simulation.running ? 'Running' : 'Idle'}
        </span>
      </div>
    </div>
  )
}

// ── Arduino IDE look ───────────────────────────────────────────────────────
const IDE = {
  teal: '#006468', tealBright: '#17A1A5', tealSoft: '#E5F2F2',
  page: '#ffffff', toolbar: '#F7F9F9', tabBar: '#ECF1F1', line: '#DAE3E3',
  ink: '#1D2B2C', muted: '#7F8C8D', lineNo: '#A0AEAF',
  console: '#1E2424', consoleBar: '#151A1A',
}

function IdeRound({ title, onClick, disabled, outline, stop, children, ...rest }) {
  return (
    <button onClick={onClick} disabled={disabled} title={title} aria-label={title} {...rest}
      className="ide-round w-8 h-8 rounded-full flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      style={outline
        ? { background: '#fff', color: IDE.teal, border: `1.5px solid ${IDE.teal}` }
        : { background: stop ? '#C0392B' : IDE.teal, color: '#fff' }}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
    </button>
  )
}

function Meter({ label, value, pct }) {
  return (
    <div className="flex items-center gap-2 text-[10.5px]" style={{ color: '#c9d1d1' }}>
      <span className="truncate w-[90px]">{label}</span>
      <div className="flex-1 h-1.5 rounded-full overflow-hidden" style={{ background: '#334040' }}>
        <div className="h-full transition-all duration-100" style={{ width: `${Math.min(1, pct) * 100}%`, background: IDE.tealBright }} />
      </div>
      <span className="w-9 text-right tabular-nums">{value}</span>
    </div>
  )
}

// Arduino IDE syntax colours: types/keywords/constants teal, Arduino API
// functions orange, comments grey, strings/numbers dark teal, #directives olive.
const KEYWORDS = new Set('void int long short unsigned signed char float double bool boolean byte word String const static volatile struct class enum return if else for while do switch case break continue default goto sizeof new delete true false HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN NULL nullptr uint8_t uint16_t uint32_t int8_t int16_t int32_t size_t auto'.split(' '))
const API = new Set('setup loop pinMode digitalWrite digitalRead analogRead analogWrite delay delayMicroseconds millis micros map constrain min max abs random randomSeed tone noTone pulseIn attachInterrupt detachInterrupt Serial begin print println available read write attach detach Servo Wire SPI ledcSetup ledcAttachPin ledcWrite dacWrite touchRead sqrt pow sin cos'.split(' '))
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const TOKEN = /(\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#[^\n]*)|(\b\d+(?:\.\d+)?[fFuUlL]?\b|\b0x[0-9a-fA-F]+\b)|([A-Za-z_]\w*)/gm
export function highlightArduino(src) {
  let out = '', last = 0
  src.replace(TOKEN, (m, comment, str, dir, num, word, idx) => {
    out += esc(src.slice(last, idx)); last = idx + m.length
    const c = comment ? 'ide-c' : str ? 'ide-s' : dir ? 'ide-d' : num ? 'ide-n'
      : KEYWORDS.has(word) ? 'ide-k' : API.has(word) ? 'ide-f' : null
    out += c ? `<span class="${c}">${esc(m)}</span>` : esc(m)
    return m
  })
  return out + esc(src.slice(last))
}

function Hint({ icon, text }) {
  return (
    <div className="flex items-center gap-1.5 text-[11px]" style={{ color: '#8A5A00' }}>
      <span>{icon}</span>
      <span>{text}</span>
    </div>
  )
}
