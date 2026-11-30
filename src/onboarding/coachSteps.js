// Guided-coach script — plain instructions to the user (no robot voice, no emoji).
//   why  → one line on why this step matters
//   how  → the concise instruction
//   cta  → the one-line goal
//   selector → PRIMARY anchor (card placement + main arrow), a data-tour id
//   arrows   → OPTIONAL extra data-tour ids to also point at (multi-tool steps)
//   toolTip  → { tool, text } small "what this tool does" note (shown even on video steps)
//   detect   → read-only state rule; the coach waits for the real action
//
// detect.type: 'ack' | 'objectType'(+count) | 'bigWheels' | 'panel' | 'connection'(+count)
//   | 'attachPointPicked'(+count) | 'attached'(+count) | 'bond'(+count) | 'flatChassis'
//   | 'codeRunning' | 'simActive' | 'simStopped'
//
// Videos (public/tutorial/): filmed steps play a clip in the card; others show text.

// Correct wiring plan for Step 9 and its wrong-connection detector.
//   Both motors: TERM_A → D3, TERM_B → GND (matches the “Motor ramp” template)
// Returns { ready, wrong: [connId…], missing: [reqWire…], allDone, arduino }.
// A connection is WRONG if it isn't one of the four planned wires.
export function wiringReport(scene, elec) {
  const motors = scene.objects.filter((o) => ['motor_bo', 'motor', 'motor_dc'].includes(o.type))
  const arduino = scene.objects.find((o) => o.type === 'arduino' || o.type === 'subo')
  if (!motors[0] || !motors[1] || !arduino) return { ready: false, wrong: [], missing: [], allDone: false }
  const a = arduino.id
  const gnds = [`${a}:GND1`, `${a}:GND2`, `${a}:GND`]
  // Both motors' TERM_A → D3 (matches the "Motor ramp" code template, pin 3);
  // both TERM_B → any GND.
  const required = [
    { key: 'm1a', motor: `${motors[0].id}:TERM_A`, ard: `${a}:D3`, arduPin: 'D3',   label: 'Motor 1 TERM_A → D3' },
    { key: 'm1b', motor: `${motors[0].id}:TERM_B`, gnd: true,      arduPin: 'GND1', label: 'Motor 1 TERM_B → GND' },
    { key: 'm2a', motor: `${motors[1].id}:TERM_A`, ard: `${a}:D3`, arduPin: 'D3',   label: 'Motor 2 TERM_A → D3' },
    { key: 'm2b', motor: `${motors[1].id}:TERM_B`, gnd: true,      arduPin: 'GND2', label: 'Motor 2 TERM_B → GND' },
  ]
  const conns = Object.entries(elec.connections || {}).map(([id, c]) => ({ id, x: c.fromPinId, y: c.toPinId }))
  const met = new Set()
  const wrong = []
  for (const c of conns) {
    let matched = null
    for (const r of required) {
      const other = c.x === r.motor ? c.y : (c.y === r.motor ? c.x : null)
      if (!other) continue
      if (r.gnd ? gnds.includes(other) : other === r.ard) { matched = r.key; break }
    }
    if (matched) met.add(matched); else wrong.push(c.id)
  }
  const missing = required.filter((r) => !met.has(r.key))
  return { ready: true, wrong, missing, allDone: wrong.length === 0 && missing.length === 0, arduino }
}

// ── "Build your first robot" — a REAL, working 2-wheel rover ──────────────────
export const COACH_STEPS = [
  {
    id: 'mission-start', selector: 'viewport', icon: '🤖',
    title: "Build a robot car",
    why: "You'll build a two-wheel robot, wire it, program it and drive it in the simulator.",
    how: "Body, motors, wheels, Arduino, wiring, code, then Simulate. Each step moves on by itself once it is done.",
    cta: "Start",
    success: "Started",
    detect: { type: 'ack' },
  },
  {
    id: 'add-chassis', selector: 'shape-box', fallback: 'tab-library', icon: '⬛',
    title: "Step 1 — Add a body",
    why: "Every other part gets fixed to one solid base.",
    how: "In Design, click Cube, then click the grid where it should go.",
    cta: "Add a cube.",
    success: "Body added.",
    detect: { type: 'objectType', any: ['box'] },
  },
  {
    id: 'flatten-chassis', selector: 'mode-scale', icon: '⤢', demo: 'scale',
    title: "Step 2 — Make it a flat chassis",
    why: "A wide, thin base leaves room for the motors and the board.",
    how: "Press R (Scale) and drag the handles: length and width over 4 cm, height about 0.5 cm. You can also type the sizes in the part card under More settings.",
    toolTip: { tool: 'Scale', text: 'Resizes the selected object — drag the handles to stretch or shrink it.' },
    cta: "Length and width over 4, height about 0.5.",
    success: "Chassis ready.",
    detect: { type: 'flatChassis' },
  },
  {
    // Point at the BO Motor button; until the Elec panel is open, fall back to
    // the ELEC rail button so the arrow first leads the user THERE, then to the motor.
    id: 'add-motors', selector: 'elec-motor_bo', fallback: 'tab-electronics', icon: '⚙',
    title: "Step 3 — Add two motors",
    why: "One motor per side lets the robot drive and steer. With only one it turns in circles.",
    how: "Open Build → Electronics, click Wheel motor, then click the grid next to the chassis. Do it twice, one on each side.",
    cta: "Add two motors, one per side.",
    success: "Two motors added.",
    detect: { type: 'objectType', any: ['motor', 'motor_bo', 'motor_dc'], count: 2 },
  },
  {
    // Drop-to-attach (managers/attach.js): a part dropped onto another sticks to it.
    id: 'bond-motor', selector: 'mode-handles', fallback: 'viewport', icon: '🧲',
    title: "Step 4 — Fix the motors on",
    why: "Loose parts fall off as soon as the robot moves.",
    how: "Drag each motor onto the chassis and let go: it sticks, and you see “stuck to …”. Already touching? Select a motor and the chassis, then press Stick.",
    cta: "Drag both motors onto the chassis.",
    success: "Motors fixed on.",
    detect: { type: 'bond', count: 2 },
  },
  {
    id: 'add-wheels', icon: '⭕', exitTools: true,
    selector: 'lib-mechanical', fallback: 'tab-library',
    title: "Step 5 — Add two wheels",
    why: "Each motor needs a wheel on its shaft.",
    how: "In Design, scroll to Mechanical parts, click Robot Wheel, then click the grid next to a motor. Do it twice.",
    cta: "Add two Robot Wheels.",
    detect: { type: 'bigWheels', count: 2, min: 2.6 },
    success: "Two wheels added.",
  },
  {
    id: 'attach-wheels', selector: 'mode-handles', fallback: 'viewport', icon: '🔩',
    title: "Step 6 — Put the wheels on the shafts",
    why: "A wheel on the shaft turns when its motor turns.",
    how: "Drag each wheel to the end of a motor shaft and let go: it snaps on, lined up. Or select the wheel and the motor and press Mount.",
    cta: "Mount both wheels.",
    success: "Wheels mounted.",
    detect: { type: 'attached', count: 2 },
  },
  {
    id: 'add-brain', selector: 'elec-arduino', fallback: 'tab-electronics', icon: '🧠',
    title: "Step 7 — Add an Arduino",
    why: "The Arduino runs your program and switches the motors on and off.",
    how: "In Build → Electronics, click Arduino, then click on the chassis to place it.",
    cta: "Add an Arduino.",
    success: "Arduino added.",
    detect: { type: 'objectType', any: ['arduino', 'subo'] },
  },
  {
    // Pin-by-pin guided sequence. Walks: motor TERM → Arduino pin → Connect, for
    // all 4 wires. Uses the live wire-draft (idle/source/confirm) + connection
    // count to point at the exact next thing. Pins match the code (D5, D6).
    //   wire 1: Motor1 TERM_A → D5    wire 2: Motor1 TERM_B → GND1
    //   wire 3: Motor2 TERM_A → D6    wire 4: Motor2 TERM_B → GND2
    id: 'wire-all', icon: '🔌', fallback: 'tab-wiring',
    selector: (scene, elec) => {
      const rep = wiringReport(scene, elec)
      if (!rep.ready) return 'tab-wiring'
      // A wrong wire exists → point at its wire chip so the user removes it.
      if (rep.wrong.length) return `conn-cut-${rep.wrong[0]}`
      const next = rep.missing[0]
      if (!next) return 'wire-connect'
      const draft = elec.wireDraft || { mode: 'idle' }
      if (draft.mode === 'confirm') return 'wire-connect'                 // both picked → Connect
      if (draft.mode === 'source')  return `pin-${rep.arduino.id}:${next.arduPin}` // motor picked → Arduino pin
      return `pin-${next.motor}`                                          // start → the correct motor terminal
    },
    title: "Step 8 — Wire the motors",
    why: "Each motor needs two wires: one to a signal pin, one to ground (GND). The simulator lets a pin drive a motor directly; a real robot puts a motor driver such as the L298N in between.",
    how: "Open Build → Wiring and follow the arrow: click a motor’s TERM_A pin, then D3 on the Arduino. Then TERM_B to a GND pin. Do both motors. A wrong wire gets the arrow: click it, then press Delete.",
    cta: "Both motors: TERM_A → D3, TERM_B → GND.",
    success: "Motors wired.",
    detect: { type: 'wiredCorrectly' },
  },
  {
    id: 'open-code', selector: 'tab-code', icon: '{ }',
    title: "Step 9 — Open the code",
    why: "The robot is built and wired, but it has no program yet.",
    how: "Click Code on the right, then the C++ tab. Blocks work too if you prefer not to type.",
    cta: "Open Code → C++.",
    success: "Code open.",
    detect: { type: 'panel', value: 'code' },
  },
  {
    id: 'run-code', selector: 'code-run', icon: '▶',
    title: "Step 10 — Run a program",
    why: "A program sets how fast the motors on pin 3 turn.",
    how: "Load the “Motor ramp” template, or type analogWrite(3, 200); inside loop(), then click Run.",
    cta: "Load the motor template and click Run.",
    success: "Program running.",
    detect: { type: 'codeRunning' },
  },
  {
    id: 'drive-it', selector: 'simulate-header', fallback: 'simulate', icon: '🚗',
    title: "Step 11 — Simulate",
    why: "Simulate puts the robot in a world with real physics.",
    how: "Click Simulate in the top bar, then steer with the arrow keys.",
    cta: "Click Simulate and drive.",
    success: "Driving.",
    detect: { type: 'simActive' },
  },
  {
    id: 'mission-done', selector: 'simulate-header', icon: '🏆',
    title: "Done",
    why: "You built, wired and programmed a robot that drives.",
    how: "Click Stop to go back to editing. Next: add a Distance sensor so it can stop before walls, or open one of the starter projects.",
    cta: "Click Stop to finish.",
    success: "Tutorial complete.",
    detect: { type: 'simStopped' },
  },
]
