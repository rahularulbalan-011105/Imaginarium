// ─────────────────────────────────────────────────────────────────────────────
// Build blocks: add a mover, a sense or a doer to the robot on screen.
//
// Each module preset (public/presets/build-*.json, written by
// tools/presets/make-build-modules.mjs) opens as its own project on a small test
// stand. When there is already a robot with an Arduino, picking the module adds
// just the module to that robot instead:
//   · bolted to the base's mount point (or the front / back / middle of any
//     other robot, measured from its body)
//   · its wires go to free pins of the robot's Arduino, never to a used one
//   · its blocks join the robot's blocks, and the C++ is made again from them.
//     A program written in C++ is never touched: the user is told instead.
//   · one undo takes all of it back, program included
// Nothing is added when it can't be wired: no half-working modules.
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three'
import { v4 as uuidv4 } from 'uuid'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore, isHandWrittenCode, pinNameToNumber } from '../stores/electronicsStore.js'
import { objectManager } from '../managers/ObjectManager.js'
import { ensureModels, modelKeysFor } from './modelLoader.js'
import { captureCanonical, restoreCanonical, recordSnapshot, begin, commit } from '../managers/history/editorDispatch.js'
import { history } from '../managers/history/HistoryManager.js'
import { SnapshotCommand } from '../managers/history/Command.js'
import { buildAssemblies } from './robotAssembly.js'
import { mountFrameFor } from './weaponMount.js'
import { mountPointWorld } from './mountPoints.js'
import { relativeMatrixBetween } from './mergePreset.js'
import { addModuleBlocks, hasDriveBlock } from './moduleProgram.js'

const BOARD = 'arduino'

/** The robot a module would join: the biggest assembly with an Arduino, or null. */
export function moduleTarget() {
  const byId = new Map(useSceneStore.getState().objects.map((o) => [o.id, o]))
  const selected = useSceneStore.getState().selectedId
  const robots = buildAssemblies().filter((a) => a.memberIds.some((id) => byId.get(id)?.type === BOARD))
  return robots.find((a) => a.memberIds.includes(selected)) ??
    robots.sort((a, b) => b.memberIds.length - a.memberIds.length)[0] ?? null
}

// ── pins ────────────────────────────────────────────────────────────────────
// D0 / D1 are the USB serial port. D2 / D3 come last: an encoder needs them.
const FREE_ORDER = [4, 11, 12, 13, 14, 15, 16, 17, 18, 19, 9, 10, 7, 8, 5, 6, 3, 2]
const INTERRUPT = [2, 3]
export const pinName = (n) => (n >= 14 ? `A${n - 14}` : `D${n}`)

/**
 * Board pins with a wire on them (SDA / SCL are the same copper as A4 / A5).
 * A wire to a part that was deleted (not in `partIds`) holds no pin.
 */
export function usedPins(connections, boardId, partIds = null) {
  const used = new Set()
  for (const c of Object.values(connections ?? {})) {
    const ends = [c.fromPinId, c.toPinId].map((end) => String(end ?? '').split(':'))
    if (partIds && ends.some(([id]) => !partIds.has(id))) continue
    for (const [id, pin] of ends) {
      if (id !== boardId) continue
      const n = pin === 'SDA' ? 18 : pin === 'SCL' ? 19 : pinNameToNumber(pin)
      if (n != null) used.add(n)
    }
  }
  return used
}

/** Give each of a module's signals a free pin: the one it asks for if it can. Null when they run out. */
export function choosePins(wanted, used) {
  const taken = new Set(used), out = {}
  const entries = Object.entries(wanted).sort(([, a], [, b]) => (b.use === 'interrupt') - (a.use === 'interrupt'))
  for (const [name, p] of entries) {
    const n = [p.want, ...(p.use === 'interrupt' ? INTERRUPT : FREE_ORDER)].find((x) => !taken.has(x))
    if (n == null) return null
    taken.add(n)
    out[name] = n
  }
  return out
}

// ── where it goes ───────────────────────────────────────────────────────────
/** Pose of a mount point on the robot: the module's own mount point lands here, facing the robot's front. */
function mountPose(robot, mod) {
  const objects = useSceneStore.getState().objects
  const own = robot.memberIds.map((id) => objects.find((o) => o.id === id)).filter(Boolean)
  const base = own.find((o) => o.mountPoints?.[mod.mount])
  if (base) {
    const mesh = objectManager.getMesh(base.id)
    const p = mountPointWorld(base, mesh, mod.mount)
    return p && { p, q: mesh.getWorldQuaternion(new THREE.Quaternion()), parent: base.id }
  }
  const frame = mountFrameFor(robot.rootId)
  if (!frame) return null
  const { box, q } = frame, mid = box.getCenter(new THREE.Vector3())
  const z = mod.mount === 'nose' ? box.max.z : mod.mount === 'rear' ? box.min.z : mid.z
  // A deck module stands on the robot's top; the others keep their height over the floor.
  const p = new THREE.Vector3(mid.x, mod.onDeck ? frame.mountY : box.min.y + mod.at[1], z)
  return { p: p.applyQuaternion(q), q, parent: robot.rootId }
}

/**
 * Work out everything a module adds to a robot, without changing anything.
 * @returns { ok, parts, bonds, attachments, connections, program, pins, hub, notes } or { ok: false, reason }
 */
export function planModule(data, robot, label) {
  const mod = data?.module
  if (!mod || !Array.isArray(data.objects)) return { ok: false, reason: 'This file is not a robot module.' }
  const scene = useSceneStore.getState(), elec = useElectronicsStore.getState()
  const mine = new Set(robot.memberIds)
  const boardObj = scene.objects.find((o) => mine.has(o.id) && o.type === BOARD)
  if (!boardObj) return { ok: false, reason: 'Your robot has no Arduino to wire this to.' }

  // A free place on the robot (a second leg takes the other side).
  const placed = scene.objects.filter((o) => mine.has(o.id) && o.buildModule?.file === data.file)
  const taken = new Set(placed.map((o) => o.buildModule.slot))
  const slot = mod.slots.findIndex((_, i) => !taken.has(i))
  if (slot < 0) return { ok: false, reason: mod.slots.length > 1 ? `Your robot has no room for another ${label}.` : `Your robot already has this module: ${label}.` }

  const pins = choosePins(mod.pins, usedPins(elec.connections, boardObj.id, new Set(scene.objects.map((o) => o.id))))
  if (!pins) return { ok: false, reason: `The Arduino has too few free pins left for ${label}. It needs ${Object.keys(mod.pins).length}. Take another part off first.` }

  const pose = mountPose(robot, mod)
  if (!pose) return { ok: false, reason: 'Your robot is still loading. Try again in a moment.' }

  const own = new Set(mod.parts)
  const ids = new Map(mod.parts.map((id) => [id, uuidv4()]))
  const at = new THREE.Vector3(...mod.at), shift = new THREE.Vector3(...mod.slots[slot]), e = new THREE.Euler()
  const parts = data.objects.filter((o) => own.has(o.id)).map((o) => {
    const c = JSON.parse(JSON.stringify(o))
    c.id = ids.get(o.id)
    c.name = `${label} · ${o.name}`
    c.buildModule = { file: data.file, slot }
    const p = new THREE.Vector3(o.position.x, o.position.y, o.position.z).sub(at).add(shift).applyQuaternion(pose.q).add(pose.p)
    const q = new THREE.Quaternion().setFromEuler(e.set(o.rotation.x, o.rotation.y, o.rotation.z)).premultiply(pose.q)
    e.setFromQuaternion(q)
    c.position = { x: p.x, y: p.y, z: p.z }
    c.rotation = { x: e.x, y: e.y, z: e.z }
    if (c.attach) c.attach.motorId = ids.get(c.attach.motorId)
    return c
  })
  const hub = ids.get(mod.hub)

  const bonds = Object.values(data.rigid.bonds).filter((b) => own.has(b.parentId) && own.has(b.childId))
    .map((b) => ({ ...b, id: uuidv4(), parentId: ids.get(b.parentId), childId: ids.get(b.childId) }))
  // Every part that was bolted to the stand is bolted to the robot (the Edge Guard has two feet).
  const parentObj = scene.objects.find((o) => o.id === pose.parent)
  for (const b of Object.values(data.rigid.bonds)) {
    if (own.has(b.parentId) || !own.has(b.childId)) continue
    const childId = ids.get(b.childId)
    bonds.push({ id: uuidv4(), parentId: pose.parent, childId, contactLocalNormal: null, contactLocalCenter: null, relativeMatrix: relativeMatrixBetween(parentObj, parts.find((o) => o.id === childId)) })
  }
  const attachments = Object.fromEntries(Object.entries(data.electronics.attachments).filter(([c]) => own.has(c)).map(([c, m]) => [ids.get(c), ids.get(m)]))

  // Signals go to the chosen pins; power and ground to the same rails as on the stand.
  const signal = Object.fromEntries(Object.entries(mod.pins).map(([k, p]) => [p.to, pinName(pins[k])]))
  const skip = new Set(mod.standWires)
  const connections = {}
  for (const w of Object.values(data.electronics.connections)) {
    const [part, pin] = w.toPinId.split(':')
    if (!own.has(part) || skip.has(w.toPinId)) continue
    const from = signal[w.toPinId] ?? w.fromPinId.split(':')[1]
    connections[uuidv4()] = { fromPinId: `${boardObj.id}:${from}`, toPinId: `${ids.get(part)}:${pin}` }
  }

  const notes = []
  let program = null
  if (isHandWrittenCode(elec)) {
    notes.push(`Your program is written in C++, so it was left as it is. ${label} is wired to ${Object.entries(pins).map(([k, n]) => `${pinName(n)} (${k})`).join(', ')}.`)
  } else {
    const copies = scene.objects.some((o) => o.buildModule?.file === data.file) ? slot + 1 : 0
    program = { json: addModuleBlocks(elec.blocksJson, mod.program, { key: `${data.file}#${slot}`, pins, suffix: copies ? String(copies) : '' }) }
    if (mod.program.drive.length && !hasDriveBlock(elec.blocksJson)) notes.push(`${label} can steer a base such as the Rover Base. This robot's blocks don't set the wheel speeds left and right, so for now it only senses.`)
  }
  return { ok: true, parts, bonds, attachments, connections, program, pins, hub, slot, notes }
}

const programNow = () => { const { code, blocksJson, blocksCode } = useElectronicsStore.getState(); return { code, blocksJson, blocksCode } }

/** Add a module to a robot as one undo step. */
export async function addModuleToRobot(data, robot, label) {
  await ensureModels(modelKeysFor(data.objects))     // the parts' 3D models, before they are created
  const plan = planModule(data, robot, label)
  if (!plan.ok) return plan
  let after = null
  if (plan.program) {
    // Blockly is only loaded when a program has to be made.
    const { codeFromBlocks } = await import('../blockly/headless.js')
    const code = await codeFromBlocks(plan.program.json)
    after = { code, blocksJson: plan.program.json, blocksCode: code }
  }
  const before = captureCanonical(), was = programNow()
  begin(`Add ${label}`)
  try {
    const scene = useSceneStore.getState(), rigid = useRigidStore.getState(), elec = useElectronicsStore.getState()
    scene.setObjects([...scene.objects, ...plan.parts])
    rigid.setBonds({ ...rigid.bonds, ...Object.fromEntries(plan.bonds.map((b) => [b.id, b])) })
    elec.setAttachments({ ...elec.attachments, ...plan.attachments })
    elec.setConnections({ ...elec.connections, ...plan.connections })
    recordSnapshot(`Add ${label}`)
    if (after) {
      const put = (p) => useElectronicsStore.setState(p)
      put(after)
      history.record(new SnapshotCommand(was, after, put, `Add ${label} program`))
    }
  } catch (err) {
    restoreCanonical(before)
    useElectronicsStore.setState(was)
    return { ok: false, reason: `Could not add ${label}: ${err?.message || err}` }
  } finally {
    commit()
  }
  useSceneStore.getState().selectObject(plan.hub)
  return plan
}
