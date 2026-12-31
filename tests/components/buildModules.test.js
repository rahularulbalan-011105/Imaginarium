// Build blocks presets: two bases and nine modules that bolt onto a robot.
// Checks the project files (real parts, wires, pins, program) and the add-to-a-robot
// planning: free pins, mount points, stacked programs and the refusals.
import { describe, it, expect, beforeEach } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BUILD_PRESETS, findPreset } from '../../src/utils/presets.js'
import { choosePins, moduleTarget, planModule, usedPins } from '../../src/utils/buildModules.js'
import { addModuleBlocks, chainToList, hasDriveBlock } from '../../src/utils/moduleProgram.js'
import { baseFront } from '../../src/utils/mountPoints.js'
import { codeFromBlocks } from '../../src/blockly/headless.js'
import { defineArduinoBlocks } from '../../src/blockly/arduinoBlocks.js'
import { analyzeArduino } from '../../src/utils/arduinoDiagnostics.js'
import { bootstrapHtml } from '../../src/managers/sketchSandbox.js'
import { PIN_DEFS } from '../../src/utils/wiring.js'
import { allParts, loadParts } from '../../src/parts/registry.js'
import ElectronicsLibrary from '../../src/components/ElectronicsLibrary.jsx'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useElectronicsStore } from '../../src/stores/electronicsStore.js'
import { objectManager } from '../../src/managers/ObjectManager.js'
import { BUILDS, project } from '../../tools/presets/make-build-modules.mjs'

const pub = (...p) => resolve(__dirname, '../../public', ...p)
const load = (file) => ({ ...JSON.parse(readFileSync(pub('presets', `${file}.json`), 'utf8')), file })
const ITEMS = BUILD_PRESETS.flatMap((g) => g.items)
const MODULES = ITEMS.filter((p) => p.module), BASES = ITEMS.filter((p) => !p.module)
const SHAPES = new Set(['box', 'cylinder', 'wheel', 'caster'])
const matrixOf = (o) => new THREE.Matrix4().compose(new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)), new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))

/** Put a project in the stores, with a plain mesh for each part. */
function open(d) {
  useSceneStore.setState({ objects: d.objects, selectedId: null, standaloneIds: [] })
  useRigidStore.setState({ bonds: d.rigid.bonds })
  useElectronicsStore.setState({ connections: d.electronics.connections, attachments: d.electronics.attachments, code: d.electronics.code, blocksJson: d.electronics.blocksJson, blocksCode: d.electronics.blocksCode })
  objectManager.objects = new Map(d.objects.map((o) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2))
    m.position.set(o.position.x, o.position.y, o.position.z); m.rotation.set(o.rotation.x, o.rotation.y, o.rotation.z); m.scale.set(o.scale.x, o.scale.y, o.scale.z)
    m.updateMatrixWorld(true)
    return [o.id, m]
  }))
}
/** Add a module to what is open, as addModuleToRobot does (without the 3D models). */
async function join(file) {
  const plan = planModule(load(file), moduleTarget(), findPreset(file).label)
  if (!plan.ok) return plan
  const s = useSceneStore.getState(), e = useElectronicsStore.getState()
  const code = plan.program ? await codeFromBlocks(plan.program.json) : e.code
  open({
    objects: [...s.objects, ...plan.parts],
    rigid: { bonds: { ...useRigidStore.getState().bonds, ...Object.fromEntries(plan.bonds.map((b) => [b.id, b])) } },
    electronics: { connections: { ...e.connections, ...plan.connections }, attachments: { ...e.attachments, ...plan.attachments }, code, blocksJson: plan.program?.json ?? e.blocksJson, blocksCode: plan.program ? code : e.blocksCode },
  })
  return plan
}
const board = () => useSceneStore.getState().objects.find((o) => o.type === 'arduino').id
const errorsIn = (code) => analyzeArduino(code).errors

describe('Build blocks files', () => {
  it('lists the two bases and nine modules', () => {
    expect(BUILD_PRESETS.map((g) => [g.group, g.items.length])).toEqual([['Bases', 2], ['Movers', 3], ['Senses', 4], ['Doers', 2]])
    for (const p of ITEMS) {
      expect(findPreset(p.file)).toBe(p)
      expect(existsSync(pub('presets', `${p.file}.json`)), p.file).toBe(true)
      expect(existsSync(pub('thumbs', `preset_${p.file}.webp`)), `${p.file} picture`).toBe(true)
    }
  })

  it('matches what the generator writes', () => {
    expect(BUILDS.map(([file]) => file).sort()).toEqual(ITEMS.map((p) => p.file).sort())
    defineArduinoBlocks()
    for (const [file, name, make] of BUILDS) expect({ ...JSON.parse(JSON.stringify(project(file, name, make()))), file }, file).toEqual(load(file))
  })

  it('uses only shapes and parts shown in the Electronics panel', async () => {
    await loadParts()
    const html = renderToStaticMarkup(createElement(ElectronicsLibrary))
    const cards = new Set([...html.matchAll(/<button[^>]*data-tour="elec-([^"]+)"/g)].map((m) => m[1]))
    for (const { file } of ITEMS) for (const o of load(file).objects) {
      if (!SHAPES.has(o.type)) expect(cards.has(o.variant ?? o.type) || cards.has(o.type), `${file}: ${o.type}`).toBe(true)
    }
  })

  it.each(ITEMS.map((p) => p.file))('%s: every wire, weld and shaft rider is real', async (file) => {
    await loadParts()
    const d = load(file), byId = new Map(d.objects.map((o) => [o.id, o])), pinsOf = (t) => PIN_DEFS[t] ?? allParts().find((p) => p.type === t)?.pins
    expect(byId.size).toBe(d.objects.length)
    for (const c of Object.values(d.electronics.connections)) for (const end of [c.fromPinId, c.toPinId]) {
      const [id, pin] = end.split(':'), o = byId.get(id)
      expect(o, end).toBeTruthy()
      expect(pinsOf(o.type).some((p) => (p.name ?? p.id ?? p) === pin), end).toBe(true)
    }
    // A weld holds the child exactly where it is drawn.
    for (const b of Object.values(d.rigid.bonds)) {
      const at = new THREE.Vector3().setFromMatrixPosition(matrixOf(byId.get(b.parentId)).multiply(new THREE.Matrix4().fromArray(b.relativeMatrix))), c = byId.get(b.childId).position
      expect(at.distanceTo(new THREE.Vector3(c.x, c.y, c.z)), b.id).toBeLessThan(0.01)
    }
    for (const [child, host] of Object.entries(d.electronics.attachments)) {
      expect(['servo', 'motor_bo', 'motor_enc']).toContain(byId.get(host).type)
      expect(byId.get(child).attach.motorId).toBe(host)
    }
    // One robot: everything hangs together.
    const seen = new Set([d.objects[0].id]), links = [...Object.values(d.rigid.bonds).map((b) => [b.parentId, b.childId]), ...Object.entries(d.electronics.attachments)]
    for (let n = -1; n !== seen.size;) { n = seen.size; for (const [a, b] of links) if (seen.has(a) || seen.has(b)) { seen.add(a); seen.add(b) } }
    expect(seen.size).toBe(d.objects.length)
  })

  it.each(ITEMS.map((p) => p.file))('%s: the blocks make exactly its C++, without errors', async (file) => {
    const { code, blocksJson, blocksCode } = load(file).electronics
    expect(blocksCode).toBe(code)
    expect(await codeFromBlocks(blocksJson)).toBe(code)
    expect(errorsIn(code)).toEqual([])
  })
})

describe('adding a module to a robot', () => {
  beforeEach(() => open(load('build-rover-base')))

  for (const base of BASES) it.each(MODULES.map((p) => p.file))(`${base.label} + %s: wired to free pins, same relative place as on the stand`, async (file) => {
    open(load(base.file))
    const before = usedPins(useElectronicsStore.getState().connections, board())
    const plate = useSceneStore.getState().objects.find((o) => o.mountPoints)
    const plan = await join(file)
    expect(plan.ok).toBe(true)
    const pins = Object.values(plan.pins)
    expect(new Set(pins).size).toBe(pins.length)
    for (const p of pins) { expect(before.has(p), `pin ${p}`).toBe(false); expect(p).toBeGreaterThan(1) }
    const mod = load(file).module, half = plate.scale.z, at = { nose: half, rear: -half, belly: 0 }[mod.mount]
    const hub0 = load(file).objects.find((o) => o.id === mod.hub), hub = plan.parts.find((o) => o.id === plan.hub)
    expect(hub.position.z - at).toBeCloseTo(hub0.position.z - mod.at[2], 3)
    expect(hub.position.y).toBeCloseTo(hub0.position.y, 3)
    expect(moduleTarget().memberIds.length).toBe(useSceneStore.getState().objects.length)     // one robot
    expect(hasDriveBlock(useElectronicsStore.getState().blocksJson)).toBe(true)
    expect(errorsIn(useElectronicsStore.getState().code)).toEqual([])
  })

  it('stacks sensors in order: speed, sensors, motors, pause', async () => {
    for (const f of ['build-edge-guard', 'build-look-around-eye', 'build-line-reader']) expect((await join(f)).ok).toBe(true)
    const top = useElectronicsStore.getState().blocksJson.blocks.blocks.find((b) => b.type === 'arduino_setup_loop')
    const ranks = chainToList(top.inputs.LOOP.block).map((b) => +b.data.split(':')[2])
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    expect(ranks.slice(-2)).toEqual([90, 99])
  })

  it('gives a second leg the other side and its own pins, then has no room for a third', async () => {
    const a = await join('build-two-joint-leg'), b = await join('build-two-joint-leg')
    expect(b.slot).toBe(1)
    expect(Object.values(a.pins).some((p) => Object.values(b.pins).includes(p))).toBe(false)
    const c = await join('build-two-joint-leg')
    expect(c.ok).toBe(false)
    expect(c.reason).toMatch(/no room/)
  })

  it('refuses when the Arduino is full, and adds nothing', async () => {
    for (const f of ['build-lift-arm', 'build-look-around-eye', 'build-line-reader', 'build-edge-guard', 'build-front-claw']) expect((await join(f)).ok, f).toBe(true)
    const n = useSceneStore.getState().objects.length, out = await join('build-two-joint-leg')
    expect(out.ok).toBe(false)
    expect(out.reason).toMatch(/free pins/)
    expect(useSceneStore.getState().objects.length).toBe(n)
  })

  it('needs an interrupt pin for the measuring wheel', () => {
    const wanted = { B: { want: 4 }, A: { want: 2, use: 'interrupt' } }
    expect(choosePins(wanted, new Set([2]))).toEqual({ A: 3, B: 4 })
    expect(choosePins(wanted, new Set([2, 3]))).toBeNull()
  })

  it('leaves a program written in C++ alone', async () => {
    useElectronicsStore.setState({ code: 'void setup(){}\nvoid loop(){}\n', blocksCode: null })
    const plan = await join('build-line-reader')
    expect(plan.program).toBeNull()
    expect(plan.notes[0]).toMatch(/A2/)
  })

  it('frees the pins of a deleted module and replaces its old blocks', async () => {
    const first = await join('build-line-reader')
    const was = useElectronicsStore.getState().code
    const gone = new Set(first.parts.map((o) => o.id))
    useSceneStore.setState({ objects: useSceneStore.getState().objects.filter((o) => !gone.has(o.id)) })
    const again = await join('build-line-reader')
    expect(again.pins).toEqual(first.pins)
    expect(useElectronicsStore.getState().code).toBe(was)
  })

  it('follows a base that was turned', async () => {
    const d = load('build-easy-base'), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)
    const turned = d.objects.map((o) => {
      const p = new THREE.Vector3(o.position.x, o.position.y, o.position.z).applyQuaternion(q)
      const e = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)).premultiply(q))
      return { ...o, position: { x: p.x, y: p.y, z: p.z }, rotation: { x: e.x, y: e.y, z: e.z } }
    })
    open({ ...d, objects: turned })
    const f = baseFront(turned, (id) => objectManager.getMesh(id))
    expect(f.x).toBeCloseTo(1, 5); expect(f.z).toBeCloseTo(0, 5)
    const plan = await join('build-line-reader')
    expect(plan.parts.find((o) => o.id === plan.hub).position.x).toBeGreaterThan(5)
  })

  it('keeps a person\'s own blocks', () => {
    const mine = { type: 'arduino_delay', id: 'mine', inputs: { MS: { shadow: { type: 'math_number', fields: { NUM: 5 } } } } }
    const ws = addModuleBlocks({ blocks: { languageVersion: 0, blocks: [{ type: 'arduino_setup_loop', inputs: { LOOP: { block: mine } } }] } }, load('build-lift-arm').module.program, { key: 'k', pins: { LIFT: 11 } })
    expect(chainToList(ws.blocks.blocks[0].inputs.LOOP.block).some((b) => b.id === 'mine')).toBe(true)
  })
})

describe('sketch runtime', () => {
  it('knows PI, and a sketch may still declare its own', () => {
    const script = (js) => /<script>([\s\S]*)<\/script>/.exec(bootstrapHtml(js, ''))[1]
    const run = (js) => { const out = []; const w = { postMessage: (m) => out.push(m) }; new Function('parent', 'addEventListener', script(js))(w, () => {}); return out }
    for (const [js, want] of [['send("x", [PI, TWO_PI]);', Math.PI], ['const PI = 3; send("x", [PI]);', 3]]) {
      const out = run(js)
      expect(out.find((m) => m.f === 'x').a[0]).toBeCloseTo(want, 6)
      expect(out.filter((m) => m.t === 'err').map((m) => m.m)).toEqual([])
    }
  })
})
