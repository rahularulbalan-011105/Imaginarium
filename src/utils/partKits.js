// Ready-made parts (Design > Library): small working kits that are ADDED to the
// project, unlike a starter project, which replaces it. A kit is an ordinary project
// file, public/presets/kit-<slug>.json, written by tools/presets/make-part-kits.mjs.
//
//   · every id in a kit starts with `kit-<slug>__`; a copy gets fresh ones
//   · no board in the project yet → the kit brings its Arduino, wired
//   · an Arduino is already there → the kit's spare one is left out and its wires go to
//     yours, on free pins
//   · code: while the editor holds nothing of your own, it holds one sketch that runs
//     every kit in the project (utils/kitSketch.js); your own code is only changed when
//     you press "Add it to my code"
//   · one undo takes the parts and wires back out
import { v4 as uuidv4 } from 'uuid'
import { create } from 'zustand'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore, DEFAULT_CODE } from '../stores/electronicsStore.js'
import { captureCanonical, restoreCanonical, recordSnapshot } from '../managers/history/editorDispatch.js'
import { ensureModels, modelKeysFor } from './modelLoader.js'
import { sceneManager } from '../managers/SceneManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { assemble, renamed, withPins, addToSketch } from './kitSketch.js'
import { analyzeArduino } from './arduinoDiagnostics.js'

export const PART_KITS = [
  { file: 'kit-gate-barrier', label: 'Gate barrier', blurb: 'A servo lifts the arm when a car comes.', tip: 'Press Simulate, then drag the toy car up to the gate.', group: 'electronics' },
  { file: 'kit-hungry-mouth', label: 'Hungry mouth', blurb: 'Opens wide when food comes near.', tip: 'Press Simulate, then drag the apple close to the mouth.', group: 'electronics' },
  { file: 'kit-hand-presser', label: 'Hand-sensing presser', blurb: 'Presses the pump when it sees a hand.', tip: 'Press Simulate, then drag the hand in front of the bottle.', group: 'electronics' },
  { file: 'kit-turning-face', label: 'Turning face', blurb: 'A screen face that looks left and right.', tip: 'Press Simulate and watch the face turn.', group: 'electronics' },
  { file: 'kit-distance-dial', label: 'Distance dial', blurb: 'A needle shows how far away something is.', tip: 'Press Simulate, then drag the blue block nearer and further away.', group: 'electronics' },
  { file: 'kit-lights-horn', label: 'Lights and horn', blurb: 'Two flashing lights and a buzzer.', tip: 'Press Simulate to flash the lights and beep.', group: 'electronics' },
  { file: 'kit-chassis-plates', label: 'Chassis plates', blurb: 'Three bases with screw holes and wire slots.', tip: 'Keep the size you need and delete the others.', group: 'shapes' },
  { file: 'kit-brackets', label: 'Servo and motor brackets', blurb: 'Two brackets for servos, two for wheel motors.', tip: 'Slide the servo or motor into its bracket, then attach the bracket to your base.', group: 'shapes' },
  { file: 'kit-sensor-mast', label: 'Sensor mast', blurb: 'Holds a distance sensor up high.', tip: 'Push the two eyes of the distance sensor through the round holes.', group: 'shapes' },
  { file: 'kit-robot-covers', label: 'Robot covers', blurb: 'Car, cat and flying saucer shells.', tip: 'They fit over the medium chassis plate (12 x 16 cm).', group: 'shapes' },
  { file: 'kit-challenge-set', label: 'Challenge set', blurb: 'Blocks to carry, two bays and slalom cones.', tip: 'Pick up each block with a claw and drop it in the bay of the same colour.', group: 'shapes' },
]

/** What the last added kit did, shown in the library: { kit, code, codeUsed, notes } or null. */
export const useKitNotice = create(() => ({ notice: null }))

const BOARDS = new Set(['arduino', 'subo', 'esp32'])
// Where a signal goes when its own pin is taken. 0/1 are the USB serial pins, 13 the
// on-board LED, A4/A5 the I²C bus.
const FREE_ORDER = ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10', 'D11', 'D12', 'A0', 'A1', 'A2', 'A3', 'D13']
const isSignal = (pin) => /^(D|A)\d+$/.test(pin)
const splitPin = (id) => { const i = id.lastIndexOf(':'); return [id.slice(0, i), id.slice(i + 1)] }

/**
 * The parts, bonds and wires one copy of a kit adds, with nothing written yet.
 * @param data the kit's project file
 * @param ctx  { objects, connections } of the project it is added to
 * @param at   { x, z } where the kit's own middle goes
 */
export function prepareKit(data, { objects, connections }, at = { x: 0, z: 0 }) {
  const slug = data.projectId, tag = uuidv4().slice(0, 8)
  const d = JSON.parse(JSON.stringify(data).replaceAll(`${slug}__`, `${slug}-${tag}__`))
  const notes = []
  let unwired = false

  // Centre the kit (without the things to try it with) on the point.
  const own = d.objects.filter((o) => !o.kitProp)
  const mid = (axis) => { const v = own.map((o) => o.position[axis]); return (Math.min(...v) + Math.max(...v)) / 2 }
  const dx = at.x - mid('x'), dz = at.z - mid('z')
  for (const o of d.objects) { o.position.x += dx; o.position.z += dz }

  let parts = d.objects, bonds = Object.values(d.rigid.bonds), wires = Object.entries(d.electronics.connections)
  let sketch = d.kit.sketch ?? null
  const spare = parts.find((o) => o.type === 'arduino'), host = objects.find((o) => BOARDS.has(o.type))
  if (spare && host) {
    parts = parts.filter((o) => o !== spare)
    bonds = bonds.filter((b) => b.childId !== spare.id && b.parentId !== spare.id)
    if (host.type !== 'arduino') {
      wires = wires.filter(([, w]) => splitPin(w.fromPinId)[0] !== spare.id)
      unwired = true
      notes.push('Your board is not an Arduino Uno, so wire this one up yourself in Electronics > Wiring.')
    } else {
      const used = new Set(Object.values(connections).flatMap((w) => [w.fromPinId, w.toPinId]).map(splitPin).filter(([id]) => id === host.id).map(([, p]) => p))
      const wanted = new Set(wires.map(([, w]) => splitPin(w.fromPinId)).filter(([id, pin]) => id === spare.id && isSignal(pin)).map(([, pin]) => pin))
      const move = {}
      for (const pin of wanted) {
        const to = used.has(pin) ? FREE_ORDER.find((p) => !used.has(p) && !wanted.has(p)) : pin
        move[pin] = to ?? null
        if (to) used.add(to)
      }
      wires = wires.flatMap(([id, w]) => {
        const [from, pin] = splitPin(w.fromPinId)
        if (from !== spare.id) return [[id, w]]            // part to part, e.g. resistor to LED
        const to = pin in move ? move[pin] : pin
        return to ? [[id, { ...w, fromPinId: `${host.id}:${to}` }]] : []
      })
      if (sketch) sketch = withPins(sketch, Object.fromEntries(Object.entries(d.kit.pins).filter(([, pin]) => move[pin]).map(([name, pin]) => [name, move[pin]])))
      if (Object.values(move).includes(null)) notes.push('Your Arduino has no free pins left, so some wires are missing.')
      notes.push('It is wired to the Arduino you already have.')
    }
  }
  return { parts, bonds, wires: Object.fromEntries(wires), attachments: d.electronics.attachments, sketch, rootId: d.kit.root, notes, unwired, bringsBoard: !!spare && !host }
}

/** Step the camera back until every part shows, once their meshes are built. */
function showWhole(ids, tries = 40) {
  const meshes = ids.map((id) => objectManager.getMesh(id))
  if (meshes.every(Boolean)) {
    sceneManager.fitAll(meshes)
    // Room to spare: the simulation bar takes the bottom of the view.
    sceneManager.camera.position.sub(sceneManager.orbitControls.target).multiplyScalar(1.3).add(sceneManager.orbitControls.target)
    sceneManager.orbitControls.update()
  }
  else if (tries > 0) setTimeout(() => showWhole(ids, tries - 1), 100)
}

let lastKitCode = null   // the sketch the kits last wrote: still in the editor = not the user's own

/** Fetch a kit and add it to the open project at { x, z }. */
export async function addKit(kit, at) {
  const res = await fetch(`${import.meta.env.BASE_URL}presets/${kit.file}.json`, { cache: 'no-cache' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const data = await res.json()
  await ensureModels(modelKeysFor(data.objects))
  return mergeKit(data, kit, at)
}

/** Write a kit into the project as one undoable step. */
export function mergeKit(data, kit, at) {
  const scene = useSceneStore.getState(), elec = useElectronicsStore.getState()
  const empty = !scene.objects.length
  const made = prepareKit(data, { objects: scene.objects, connections: elec.connections }, at)
  const before = captureCanonical()
  // The sketch each kit in the project runs, kept on its base part.
  const theirs = scene.objects.map((o) => o.kitSketch).filter(Boolean)
  const code = elec.code ?? ''
  const free = !code.trim() || code === DEFAULT_CODE || code === lastKitCode || (theirs.length > 0 && code === assemble(theirs))
  const codeUsed = !!made.sketch && !made.unwired && free
  if (made.sketch) made.sketch = renamed(made.sketch, assemble(theirs))
  if (codeUsed) made.parts = made.parts.map((o) => (o.id === made.rootId ? { ...o, kitSketch: made.sketch } : o))
  try {
    scene.setObjects([...scene.objects, ...made.parts])
    const rigid = useRigidStore.getState()
    rigid.setBonds({ ...rigid.bonds, ...Object.fromEntries(made.bonds.map((b) => [b.id, b])) })
    elec.setAttachments({ ...elec.attachments, ...made.attachments })
    elec.setConnections({ ...elec.connections, ...made.wires })
    if (codeUsed) { lastKitCode = assemble([...theirs, made.sketch]); elec.setCode(lastKitCode) }
    recordSnapshot(`Add ${kit.label}`)
  } catch (e) {
    restoreCanonical(before)
    throw e
  }
  useKitNotice.setState({ notice: { id: made.rootId, kit, sketch: made.unwired ? null : made.sketch, codeUsed, notes: made.notes } })
  if (empty) showWhole(made.parts.map((o) => o.id))
  // No id: nothing gets selected, so no properties card covers the kit.
  return { id: null, placed: true, ...made, codeUsed }
}

/** Put a kit's code into the sketch in the editor. Returns an error text, or null when done. */
export function addSketchToMine(sketch) {
  const elec = useElectronicsStore.getState()
  const next = addToSketch(elec.code ?? '', sketch)
  if (!next) return 'Your code has no setup() and loop() to add it to.'
  const bad = analyzeArduino(next, { board: 'arduino' }).errors[0]
  if (bad) return `Line ${bad.line}: ${bad.message}`
  elec.setCode(next)
  return null
}
