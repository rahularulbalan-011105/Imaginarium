// "Build your first robot": a line-following car. The lesson starts from the
// 2-wheel robot car starter (it has casters, so it drives straight), adds two IR
// "eyes" at the front looking down, wires them, adds the program and runs it on
// the Oval line track. Everything here is lesson-only help: loading the car,
// snapping an eye onto its spot, checking the eye wiring.
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore, isSupplyPinName, isGroundPinName } from '../stores/electronicsStore.js'
import { objectManager } from '../managers/ObjectManager.js'
import { sceneManager } from '../managers/SceneManager.js'
import { recordSnapshot } from '../managers/history/editorDispatch.js'
import { stickAfterDrop, unstick } from '../managers/attach.js'
import { useUiStore } from '../stores/uiStore.js'
import { pickField } from '../managers/testField.js'
import { PRESETS } from '../utils/presets.js'
import { v4 as uuidv4 } from 'uuid'

export const LESSON_CAR = PRESETS.find((p) => p.file === '2-wheel-chassis')
// A NEW project with only the car's body and parts in place (chassis, wheels,
// motors, Arduino, motor driver and the motor wires). The starter's own program
// is left out: the child adds the line-follower program in step 5.
export async function loadLessonCar() {
  const res = await fetch(`${import.meta.env.BASE_URL}presets/${LESSON_CAR.file}.json`)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  pickField(null)          // start on the plain green grid; the track comes in step 6
  window.dispatchEvent(new CustomEvent('constructa:load-project', {
    detail: {
      ...data,
      projectId: uuidv4(),
      name: 'My line follower',
      electronics: { ...data.electronics, code: EMPTY_SKETCH },
    },
  }))
}
const EMPTY_SKETCH = `void setup() {
}

void loop() {
}
`

// The two eyes and the Arduino pins their OUT goes to (the program reads these).
export const EYES = [
  { key: 'left',  name: 'Left eye',  side: 1,  pin: 'D2' },
  { key: 'right', name: 'Right eye', side: -1, pin: 'D4' },
]

const isEye = (o) => o.type === 'ir_sensor'
export const arduinoOf = (objects) => objects.find((o) => o.type === 'arduino')
/** The car's base: the biggest plain part (the starter's chassis is a CSG plate). */
function chassisOf(objects) {
  return objects.find((o) => o.type === 'csg') ?? objects.find((o) => o.type === 'box') ?? null
}

/**
 * Where the eyes go: just in front of the chassis, at its underside, either side
 * of the middle, facing down. The starter car drives toward −X, so its left is +Z.
 * The two eyes sit 3.2 cm apart: the 2.4 cm tape fits between them.
 */
export function eyeSpots(objects = useSceneStore.getState().objects) {
  const ch = chassisOf(objects)
  const m = ch && objectManager.getMesh(ch.id)
  if (!m) return null
  m.updateMatrixWorld(true)
  const b = new THREE.Box3().setFromObject(m)
  if (b.isEmpty()) return null
  const z0 = (b.min.z + b.max.z) / 2
  return EYES.map((e) => ({
    ...e,
    position: { x: b.min.x - 1.58, y: b.min.y + 0.17, z: z0 + e.side * 1.6 },
    rotation: { x: Math.PI / 2, y: 0, z: Math.PI / 2 },   // face down, long side pointing forward
  }))
}

/** Which eye spots already hold an eye (matched by name). */
export function eyesPlaced(objects) {
  // Counted only once it sits on its spot: click-to-place finishes (moves the part
  // to the click, rests it) after the first snap, and the snap then runs again.
  const spots = eyeSpots(objects)
  if (!spots) return 0
  return spots.filter((s) => objects.some((o) => isEye(o) && o.name === s.name &&
    Math.hypot(o.position.x - s.position.x, o.position.y - s.position.y, o.position.z - s.position.z) < 0.05)).length
}

/**
 * Put any IR sensor the child just added onto the next free spot. Returns true
 * when something moved. Called while the "add the eyes" step is open.
 */
export function snapNewEyes() {
  const st = useSceneStore.getState()
  const spots = eyeSpots(st.objects)
  if (!spots) return false
  let moved = false
  for (const o of st.objects) {
    if (!isEye(o)) continue
    // A new one takes the next free spot; a placed one is put back if the
    // click-to-place code (which runs after us) moved it to where it was clicked.
    let spot = spots.find((s) => s.name === o.name)
    if (!spot) {
      spot = spots.find((s) => !useSceneStore.getState().objects.some((x) => isEye(x) && x.name === s.name))
      if (!spot) continue
    }
    const p = o.position, q = spot.position
    if (o.name === spot.name && Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 0.02) continue
    unstick([o.id])                      // drop any bond made where it first landed
    useSceneStore.getState().updateObject(o.id, { name: spot.name, position: spot.position, rotation: spot.rotation })
    // The mesh follows the store on the next render; move it now so the bond test
    // below sees it touching the chassis.
    const mesh = objectManager.getMesh(o.id)
    if (mesh) {
      mesh.position.set(spot.position.x, spot.position.y, spot.position.z)
      mesh.rotation.set(spot.rotation.x, spot.rotation.y, spot.rotation.z)
      mesh.updateMatrixWorld(true)
    }
    // Bond it to the chassis it touches, even when "stick on drop" is off.
    const ui = useUiStore.getState(), was = ui.autoStick
    useUiStore.setState({ autoStick: true })
    try { stickAfterDrop(o.id, { quiet: true }) } finally { useUiStore.setState({ autoStick: was }) }
    moved = true
  }
  if (moved) { recordSnapshot('Lesson: eye on'); sceneManager.requestRender?.(300) }
  return moved
}

// ── Orange rings on the floor under the free eye spots ─────────────────────
let rings = null
export function showEyeRings(on) {
  const scene = sceneManager.scene
  if (!scene) return
  if (!rings) {
    rings = new THREE.Group()
    rings.userData.isLessonHelper = true
    const geo = new THREE.RingGeometry(0.9, 1.25, 40)
    const mat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide })
    for (let i = 0; i < 2; i++) {
      const r = new THREE.Mesh(geo, mat)
      r.rotation.x = -Math.PI / 2
      r.renderOrder = 10
      r.raycast = () => {}           // never in the way of a click
      rings.add(r)
    }
  }
  if (!on) { rings.parent?.remove(rings); sceneManager.requestRender?.(200); return }
  const objects = useSceneStore.getState().objects
  const spots = eyeSpots(objects) ?? []
  spots.forEach((s, i) => {
    const r = rings.children[i]
    r.visible = !objects.some((o) => isEye(o) && o.name === s.name)
    r.position.set(s.position.x, 0.06, s.position.z)
  })
  if (rings.parent !== scene) scene.add(rings)
  sceneManager.requestRender?.(200)
}

// ── Wiring check for one eye ─────────────────────────────────────────────────
/**
 * { ready, done, missing:[{from,to,label}], wrong:[connId] } for an eye:
 * OUT → its Arduino pin, VCC → 5V, GND → a GND pin.
 */
export function eyeWiring(eyeKey, objects, connections) {
  const eye = EYES.find((e) => e.key === eyeKey)
  const part = objects.find((o) => isEye(o) && o.name === eye.name)
  const ard = arduinoOf(objects)
  if (!part || !ard) return { ready: false, done: false, missing: [], wrong: [] }
  const want = [
    { pin: 'OUT', to: eye.pin, ok: (p) => p === eye.pin, label: `OUT → ${eye.pin}` },
    { pin: 'VCC', to: '5V',    ok: isSupplyPinName,      label: 'VCC → 5V' },
    { pin: 'GND', to: 'GND1',  ok: isGroundPinName,      label: 'GND → GND' },
  ]
  const met = new Set(), wrong = []
  for (const [id, c] of Object.entries(connections)) {
    for (const [a, b] of [[c.fromPinId, c.toPinId], [c.toPinId, c.fromPinId]]) {
      const [aId, aPin] = a.split(':'), [bId, bPin] = b.split(':')
      if (aId !== part.id) continue
      const w = want.find((x) => x.pin === aPin)
      if (w && bId === ard.id && w.ok(bPin)) met.add(w.pin)
      else wrong.push(id)
    }
  }
  const missing = want.filter((w) => !met.has(w.pin)).map((w) => ({
    from: `${part.id}:${w.pin}`,
    to: `${ard.id}:${w.pin === 'GND' ? freeGnd(ard.id, connections) : w.to}`,
    label: w.label,
  }))
  return { ready: true, done: !missing.length && !wrong.length, missing, wrong }
}
// Point the GND wire at a ground pin nobody uses yet (the motor driver has GND1).
function freeGnd(ardId, connections) {
  const used = new Set(Object.values(connections).flatMap((c) => [c.fromPinId, c.toPinId]))
  return ['GND2', 'GND3', 'GND1'].find((g) => !used.has(`${ardId}:${g}`)) ?? 'GND2'
}

// ── The program ──────────────────────────────────────────────────────────────
export const LINE_FOLLOWER_CODE = `// Line follower
// Two IR eyes look at the floor: 1 = black line, 0 = white floor.
// The line runs between the eyes. When one eye sees it,
// the robot turns toward that side to bring the line back to the middle.

const int LEFT_EYE  = 2;
const int RIGHT_EYE = 4;

// L298N motor driver: left motor on pins 5 and 6, right motor on 10 and 11
const int IN1 = 5;
const int IN2 = 6;
const int IN3 = 10;
const int IN4 = 11;

void drive(int left, int right) {
  analogWrite(IN1, left);
  analogWrite(IN2, 0);
  analogWrite(IN3, right);
  analogWrite(IN4, 0);
}

void setup() {
  pinMode(LEFT_EYE, INPUT);
  pinMode(RIGHT_EYE, INPUT);
  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
  pinMode(IN3, OUTPUT);
  pinMode(IN4, OUTPUT);
}

void loop() {
  int left  = digitalRead(LEFT_EYE);
  int right = digitalRead(RIGHT_EYE);

  if (left == 1) {
    drive(0, 120);      // line under the left eye: turn left
  } else if (right == 1) {
    drive(120, 0);      // line under the right eye: turn right
  } else {
    drive(90, 90);      // line in the middle: straight on
  }
}
`
export const putLineFollowerCode = () => useElectronicsStore.getState().setCode(LINE_FOLLOWER_CODE)
export const hasLineFollowerCode = (code) => (code ?? '').includes('digitalRead(LEFT_EYE)')
