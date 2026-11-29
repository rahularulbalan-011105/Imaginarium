// Guided-coach script — narrated by the robot being built.
//   why  → the robot talking (short, human, rendered as a 🤖 speech bubble)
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
//   Motor 1: TERM_A → D5, TERM_B → GND      Motor 2: TERM_A → D6, TERM_B → GND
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
    title: 'Meet your robot',
    why: "Hi! I'm your robot — well, I will be, once you build me. Ready?",
    how: "We'll build my body, add motors and wheels, give me a brain, wire me up, and drive me.",
    cta: "Yes, let's do this! 🚀",
    success: "Let's go! 🚀",
    detect: { type: 'ack' },
  },
  {
    id: 'add-chassis', selector: 'shape-box', fallback: 'tab-library', icon: '⬛',
    title: 'Step 1 — Give me a body',
    why: "First things first: I need a BODY. Something solid to bolt all my parts onto. Any body. Even a cube. I'm not picky.",
    how: 'Open the Library, click Cube, then click the grid where it should go.',
    cta: 'Add a Cube.',
    success: "A body! Sure, it's a cube — but it's MY cube. Now let's shape it. ⬛",
    detect: { type: 'objectType', any: ['box'] },
  },
  {
    id: 'flatten-chassis', selector: 'mode-scale', icon: '⤢', demo: 'scale',
    title: 'Step 2 — Flatten me out',
    why: "A bit boxy, aren't I? Squash me into a wide, thin chassis so my parts have room.",
    how: 'Use the Scale tool — make length & width above 4, thickness about 0.5. (Or Design → Edit → Edit → Dimensions.)',
    toolTip: { tool: 'Scale', text: 'Resizes the selected object — drag the handles to stretch or shrink it.' },
    cta: 'Wide & flat: L/W > 4, thickness ~0.5.',
    success: "Now THAT'S a chassis. ⤢",
    detect: { type: 'flatChassis' },
  },
  {
    // Point at the BO Motor button; until the Elec panel is open, fall back to
    // the ELEC rail button so the arrow first leads the user THERE, then to the motor.
    id: 'add-motors', selector: 'elec-motor_bo', fallback: 'tab-electronics', icon: '⚙',
    title: 'Step 3 — Give me muscles',
    why: 'I need TWO motors — one per side — so I can drive AND steer. One alone just spins me in circles.',
    how: 'Open Build → Electronics, click Wheel motor, then click the grid beside me. Do it twice: one motor on each side.',
    cta: 'Add TWO motors, one per side.',
    success: 'Twin engines! I can feel the power. ⚙⚙',
    detect: { type: 'objectType', any: ['motor', 'motor_bo', 'motor_dc'], count: 2 },
  },
  {
    // Drop-to-attach (managers/attach.js): a part dropped onto another sticks to it.
    id: 'bond-motor', selector: 'mode-handles', fallback: 'viewport', icon: '🧲',
    title: 'Step 4 — Bolt my motors on',
    why: "My motors are just resting there — one bump and they're gone! Stick them to my body.",
    how: 'Drag each motor onto me and let go: it sticks (you’ll see “stuck to …”). Already touching? Select a motor and me, then press Stick.',
    cta: 'Drag both motors onto the chassis.',
    success: "Locked on. We're one robot now. 🧲",
    detect: { type: 'bond', count: 2 },
  },
  {
    id: 'add-wheels', icon: '⭕', exitTools: true,
    selector: 'lib-mechanical', fallback: 'tab-library',
    title: 'Step 5 — I need wheels',
    why: 'Motors with nothing to spin?! Give me two chunky wheels.',
    how: 'Open Design → Library, scroll to Mechanical parts, click Robot Wheel, then click the grid next to a motor. Do it twice.',
    cta: 'Add two Robot Wheels.',
    detect: { type: 'bigWheels', count: 2, min: 2.6 },
    success: 'Look at those wheels. 😍⭕⭕',
  },
  {
    id: 'attach-wheels', selector: 'mode-handles', fallback: 'viewport', icon: '🔩',
    title: 'Step 6 — Pop my wheels on',
    why: "Now snap those wheels onto my shafts — this is when I finally look like a real robot!",
    how: 'Drag each wheel to the end of a motor’s shaft and let go: it snaps on, lined up. Do both wheels.',
    cta: 'Attach both wheels to their motors.',
    success: 'Wheels on! I can taste the open road. 🔩🚗',
    detect: { type: 'attached', count: 2 },
  },
  {
    id: 'add-brain', selector: 'elec-arduino', fallback: 'tab-electronics', icon: '🧠',
    title: 'Step 7 — Give me a brain',
    why: "I've got no thoughts in my head — mostly because I have no head. Drop an Arduino on me!",
    how: 'In Build → Electronics, click Arduino, then click on my chassis to place it.',
    cta: 'Add an Arduino.',
    success: 'Now I can think! 🧠',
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
    title: 'Step 8 — Wire me up',
    why: "My brain can't reach my motors yet — connect us! Each motor needs a signal pin AND a ground.",
    how: 'Follow the arrow: click a motor TERM, then the Arduino pin, then ⚡ Connect. BOTH motors: TERM_A → D3, TERM_B → GND. Wire it wrong and I’ll flag it — the arrow will point at the wire — click it, then Delete.',
    cta: 'TERM A → pin → Connect, then TERM B → GND → Connect — both motors.',
    success: 'I can feel my motors! 🔌⚡',
    detect: { type: 'wiredCorrectly' },
  },
  {
    id: 'open-code', selector: 'tab-code', icon: '{ }',
    title: 'Step 9 — Teach me',
    why: "I'm built and wired… and standing perfectly still, because nobody told me what to DO!",
    how: 'Open Code → C++. (Prefer no typing? Block Coding works too.)',
    cta: 'Open Code → C++.',
    success: 'Ready for orders. { }',
    detect: { type: 'panel', value: 'code' },
  },
  {
    id: 'run-code', selector: 'code-run', icon: '▶',
    title: 'Step 10 — Upload my orders',
    why: 'Give me a program telling my D3 motors how fast to spin — then hit Run!',
    how: 'Load the "Motor ramp" Template (it uses pin 3) — or write analogWrite(3, 200); — then click ▶ Run.',
    cta: 'Load the motor template and click ▶ Run.',
    success: 'Orders received! ▶',
    detect: { type: 'codeRunning' },
  },
  {
    id: 'drive-it', selector: 'simulate-header', fallback: 'simulate', icon: '🚗',
    title: 'Step 11 — Bring me to life',
    why: "This is the moment! Start the simulation, grab the controls, and let's GO!",
    how: 'Click Simulate in the top bar, and steer me with the arrow keys!',
    cta: 'Click Simulate and drive me!',
    success: "I'M ALIVE!! Look at me GO! 🚗💨",
    detect: { type: 'simActive' },
  },
  {
    id: 'mission-done', selector: 'simulate-header', icon: '🏆',
    title: 'You built me! 🏆',
    why: 'From a lonely cube to a driving, thinking robot — YOU did that. Thank you!',
    how: 'Stop Simulation to keep editing. Next: add sensors so I can SEE, try Blocks, or enter me in a Battle. 👀',
    cta: 'Click ⏹ Stop Simulation to finish.',
    success: 'Tutorial complete — now go build my siblings! 🎉',
    detect: { type: 'simStopped' },
  },
]
