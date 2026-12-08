// Guided-coach script: plain instructions to the child (no emoji).
//   title    → what to do, in a few words
//   how      → the one instruction
//   selector → the data-tour anchor the arrow points at (may be a function of live state)
//   fallback → an anchor to point at while the primary isn't on screen yet
//   detect   → read-only state rule; the step moves on once the real action is done
//
// detect.type: 'ack' | 'eyes'(+count) | 'panel' | 'eyeWired'(+eye) | 'lfCode'
//   | 'trackReady' | 'simActive' | 'simStopped'
//
// Videos (public/tutorial/): a filmed step plays its clip above the instruction.
import { useFieldStore } from '../managers/testField.js'

// ── "Build your first robot" — a line-following car ──────────────────────────
// Small steps, each finished by the real action (detect). The lesson starts from
// the 2-wheel robot car starter and adds two IR eyes, their wires and the program
// (onboarding/lineFollower.js), then runs it on the Oval line track.
//   action → a button in the card that does the step's set-up (load the car, add the program)
//   helper → 'eyes': orange rings show the eye spots and a new IR sensor snaps onto one
//   keepEyes → keep snapping the eyes back onto their spots
//   wire   → which eye's wiring the step checks (arrow goes pin by pin)
export const COACH_STEPS = [
  {
    id: 'lf-start', selector: null,
    title: 'Make a line-following robot',
    how: 'Your robot will follow a black line by itself. It uses two IR sensors as eyes. Press Start to get a robot car.',
    action: { label: 'Start', run: 'loadCar' },
    detect: { type: 'ack' },
  },
  {
    id: 'lf-eyes', selector: 'elec-ir_sensor', fallback: 'tab-electronics', helper: 'eyes',
    title: 'Add two eyes',
    how: 'Open Electronics, click IR sensor, then click next to the car. It jumps onto an orange ring. Do it twice.',
    detect: { type: 'eyes', count: 2 },
  },
  {
    id: 'lf-wire-left', wire: 'left', fallback: 'tab-workbench', keepEyes: true,
    title: 'Wire the left eye',
    how: 'Open the Wiring tab. Click the pin the arrow points at, then the Arduino pin it shows. Three wires: OUT → D2, VCC → 5V, GND → GND.',
    detect: { type: 'eyeWired', eye: 'left' },
  },
  {
    id: 'lf-wire-right', wire: 'right', fallback: 'tab-workbench', keepEyes: true,
    title: 'Wire the right eye',
    how: 'Same again: OUT → D4, VCC → 5V, GND → GND.',
    detect: { type: 'eyeWired', eye: 'right' },
  },
  {
    id: 'lf-code', selector: null,
    title: 'Add the program',
    how: 'The program reads both eyes. When one sees the line, the robot turns that way. Press the button to add it.',
    action: { label: 'Add the program', run: 'putCode' },
    detect: { type: 'lfCode' },
  },
  {
    id: 'lf-track', closeWorkspace: true,
    // the arrow: ▾ beside Simulate → the Oval picture → Robot to start
    selector: () => !document.querySelector('[data-tour="field-line-oval"]') ? 'field-menu'
      : useFieldStore.getState().kind !== 'line-oval' ? 'field-line-oval' : 'field-start',
    title: 'Put it on the track',
    how: 'Click the arrow next to Simulate, pick Oval, then press Robot to start.',
    detect: { type: 'trackReady' },
  },
  {
    id: 'lf-go', selector: 'simulate-header', closeWorkspace: true,
    title: 'Simulate',
    how: 'Click Simulate and watch your robot follow the line. Press Stop when you are done. Next, try the Curves track.',
    detect: { type: 'simRun' },
  },
]
