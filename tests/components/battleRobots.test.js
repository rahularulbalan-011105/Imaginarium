// Battle Robots starter projects: every card has its own project file and picture,
// built only from editable shapes and wheels, standing on the workplane.
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BATTLE_ROBOT_PRESETS, PRESETS, findPreset } from '../../src/utils/presets.js'
import { BATTLE_PROFILES } from '../../src/combat/battleProfiles.js'
import { DamageManager } from '../../src/combat/DamageManager.js'
import { weaponById } from '../../src/combat/weaponCatalogue.js'
import { createGeometry } from '../../src/utils/geometryFactory.js'
import ElectronicsLibrary from '../../src/components/ElectronicsLibrary.jsx'
import { allParts, loadParts } from '../../src/parts/registry.js'
import { PIN_DEFS } from '../../src/utils/wiring.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { analyzeArduino } from '../../src/utils/arduinoDiagnostics.js'

const pub = (...p) => resolve(__dirname, '../../public', ...p)
const load = (file) => JSON.parse(readFileSync(pub('presets', `${file}.json`), 'utf8'))

// What the Electronics panel really offers: the cards it draws. A type registered in src/parts is
// not enough, the panel hides whole categories (batteries, breadboards, ...).
const libraryCards = async () => {
  await loadParts()
  const html = renderToStaticMarkup(createElement(ElectronicsLibrary))
  return new Set([...html.matchAll(/<button[^>]*data-tour="elec-([^"]+)"/g)].map((m) => m[1]))
}
const BODY = new Set(['box', 'cylinder', 'wedge', 'half_sphere', 'wheel', 'csg'])
/** Parts of a robot that are neither body shapes nor a card in the Electronics panel. */
const notInLibrary = (objects, cards) => objects.filter((o) => !BODY.has(o.type) && !cards.has(o.variant ?? o.type)).map((o) => o.variant ?? o.type)

// One or two weapons each, and no two robots with the same set.
const LOADOUT = {
  wedge: ['grabber-claws'],
  'vertical-spinner': ['vertical-spinner'],
  'horizontal-spinner': ['horizontal-bar-spinner'],
  lifter: ['lifter-forks', 'hammer-saw'],
  flipper: ['flipper', 'hammer'],
  drum: ['drum-spinner', 'eggbeater'],
  tracked: ['drum-spinner', 'hammer'],
  'four-wheel': ['eggbeater', 'pickaxe-sting'],
}
// What makes each robot play differently: its real motors and what its body is made of.
const BUILD = {
  wedge: ['hightorque', 'plastic'],
  'vertical-spinner': ['standard', 'plastic'],
  'horizontal-spinner': ['hightorque', 'aluminium'],
  lifter: ['standard', 'aluminium'],
  flipper: ['turbo', 'plastic'],
  drum: ['standard', 'plastic'],
  tracked: ['standard', 'aluminium'],
  'four-wheel': ['turbo', 'plastic'],
}
const slugOf = (file) => file.replace('battle-robot-', '')

describe('Battle Robots starters', () => {
  it('hides no bonuses: every profile is x1', () => {
    expect(Object.keys(BATTLE_PROFILES).sort()).toEqual(Object.keys(LOADOUT).sort())
    for (const [id, p] of Object.entries(BATTLE_PROFILES)) for (const k of ['hp', 'attack', 'speed', 'defence']) expect(p[k], `${id} ${k}`).toBeCloseTo(1, 1)
  })

  it('makes them different with real parts: motors, material and weapons', () => {
    const sets = Object.values(LOADOUT).map((w) => [...w].sort().join('+'))
    expect(new Set(sets).size).toBe(sets.length)                  // no two robots share a weapon set
    for (const n of Object.values(LOADOUT)) expect(n.length).toBeGreaterThanOrEqual(1)
    for (const n of Object.values(LOADOUT)) expect(n.length).toBeLessThanOrEqual(2)
    for (const { file } of BATTLE_ROBOT_PRESETS) {
      const { objects } = load(file), [motor, material] = BUILD[slugOf(file)]
      const motors = objects.filter((o) => o.type === 'motor_bo')
      expect(motors.map((m) => m.physics?.motor ?? 'standard'), file).toEqual(motors.map(() => motor))
      expect(objects[0].physics?.material, file).toBe(material)
      expect(objects.length, file).toBeLessThanOrEqual(23)       // fewer than 24 pieces, weapon pieces included
    }
  })

  it('shows each robot with its measured numbers', () => {
    for (const p of BATTLE_ROBOT_PRESETS) {
      expect(p.type, p.file).toMatch(/\w/)
      expect(p.blurb, p.file).not.toMatch(/%/)
      for (const k of ['speed', 'health', 'weight']) expect(p[k], `${p.file} ${k}`).toBeGreaterThan(0)
      expect(p.weapons, p.file).toHaveLength(LOADOUT[slugOf(p.file)].length)
    }
    const by = Object.fromEntries(BATTLE_ROBOT_PRESETS.map((p) => [slugOf(p.file), p]))
    const heaviest = Object.entries(by).sort((a, b) => b[1].weight - a[1].weight)[0][0]
    expect(heaviest).toBe('horizontal-spinner')
    expect(Math.min(...Object.values(by).map((p) => p.speed))).toBe(by['horizontal-spinner'].speed)
    expect(Math.max(...Object.values(by).map((p) => p.speed))).toBe(by['four-wheel'].speed)
  })

  it('applies attack and defence in the damage funnel', () => {
    const actors = { a: { attack: 1.5 }, b: { defence: 1.25, armor: 100, core: 100, state: 'active' } }
    const dm = new DamageManager().configure({ getActor: (id) => actors[id] })
    dm.apply({ targetId: 'b', sourceId: 'a', amounts: { armor: 20 } })
    expect(actors.b.armor).toBe(76)
    dm.apply({ targetId: 'b', amounts: { armor: 20 } })      // no attacker: defence only
    expect(actors.b.armor).toBe(60)
  })

  it('lists the eight robots, apart from the other starter projects', () => {
    expect(BATTLE_ROBOT_PRESETS.map((p) => p.label)).toEqual([
      'Wedge Bot', 'Vertical Spinner Bot', 'Horizontal Spinner Bot', 'Lifter Bot',
      'Flipper Bot', 'Drum Bot', 'Tracked Battle Bot', 'Four-Wheel Battle Bot',
    ])
    for (const p of BATTLE_ROBOT_PRESETS) {
      expect(findPreset(p.file)).toBe(p)
      expect(PRESETS.some((q) => q.file === p.file)).toBe(false)
    }
  })

  it('reads the library from the panel itself, and rejects parts it hides', async () => {
    const cards = await libraryCards()
    for (const t of ['esp32', 'l298n', 'n20', 'light_bulb']) expect(cards.has(t), t).toBe(true)
    const hidden = allParts().filter((p) => p.category === 'power').map((p) => p.type)
    expect(hidden).toContain('battery_9v')                    // it exists in the code ...
    expect(notInLibrary(hidden.map((type) => ({ type })), cards)).toEqual(hidden)   // ... but nobody can pick it
  })

  // The Electronics library is the only source of electronic parts.
  it.each(BATTLE_ROBOT_PRESETS)('$label uses only parts from the Electronics library', async ({ file }) => {
    const { objects, electronics } = load(file)
    expect(notInLibrary(objects, await libraryCards())).toEqual([])
    for (const o of objects) {
      if (BODY.has(o.type)) {
        // a plain shape must not stand in for an electronic part
        for (const p of [o, ...(o.groupMembers ?? [])]) expect(p.name).not.toMatch(/light|led|antenna|sensor|camera|lens|battery|motor|arduino|esp32|driver|buzzer/i)
        continue
      }
      expect(o.scale, o.name).toEqual({ x: 1, y: 1, z: 1 })     // real size
    }
    // every wire ends on a pin the part really has
    const byId = new Map(objects.map((o) => [o.id, o]))
    for (const c of Object.values(electronics.connections)) for (const end of [c.fromPinId, c.toPinId]) {
      const [id, pin] = end.split(':'), { type } = byId.get(id)
      const pins = PIN_DEFS[type] ?? allParts().find((p) => p.type === type)?.pins
      expect(pins.some((p) => (p.name ?? p.id ?? p) === pin), `${type}:${pin}`).toBe(true)
    }
  })

  // Without the variant an online opponent would be shown a different motor model.
  it.each(BATTLE_ROBOT_PRESETS)('$label keeps its motor model when sent online', ({ file }) => {
    const sent = JSON.parse(readFileSync(resolve(__dirname, '../net/fixtures/battle-robots', `${file.replace('battle-robot-', '')}.json`), 'utf8'))
    const { ok, robot } = sanitizeRobotPayload(sent)
    expect(ok).toBe(true)
    const motors = robot.parts.filter((p) => p.type === 'motor_bo')
    expect(motors.map((m) => m.variant)).toEqual(motors.map(() => 'n20'))
  })

  // Bonded is not enough: the bond would hold a weapon hanging in the air just as well.
  it.each(BATTLE_ROBOT_PRESETS.map((p) => p.file))('%s has every weapon fixed to the part it stands on', (file) => {
    const { objects, rigid } = load(file)
    const holderOf = (hub) => objects.find((o) => o.id === Object.values(rigid.bonds).find((b) => b.childId === hub.id)?.parentId)
    const solid = (o) => {
      const src = o.geometryJSON ? new THREE.BufferAttribute(new Float32Array(o.geometryJSON.data.attributes.position.array), 3)
        : createGeometry(o.type).toNonIndexed().attributes.position
      const at = new THREE.Matrix4().compose(new THREE.Vector3(...Object.values(o.position)), new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)), new THREE.Vector3(...Object.values(o.scale)))
      const pts = Array.from({ length: src.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(src, i).applyMatrix4(at))
      return { pts, tris: pts.flatMap((p, i) => i % 3 ? [] : [new THREE.Triangle(p, pts[i + 1], pts[i + 2])]).filter((q) => q.getArea() > 1e-6) }
    }
    const v = new THREE.Vector3()
    const gap = (a, b) => Math.min(...[[a, b], [b, a]].map(([p, q]) => Math.min(...p.pts.map((x) => Math.min(...q.tris.map((t) => t.closestPointToPoint(x, v).distanceTo(x)))))))
    const hubs = objects.filter((o) => o.weaponId)
    expect(hubs).toHaveLength(LOADOUT[slugOf(file)].length)
    const inside = new THREE.Raycaster()
    for (const hub of hubs) {
      const front = holderOf(hub)
      expect(front && !front.weaponAssembly && !front.weaponId, hub.weaponId).toBe(true)      // a solid part of the robot
      const wedge = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(solid(front).pts), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
      // the weapon stands on its holder through one of its own pieces (a spinner's hub post, not its bar)
      const plate = front.type === 'box' && new THREE.Box3().setFromPoints(solid(front).pts)
      const held = (piece) => {
        const base = solid(piece)
        // either it touches the holder, or part of its base is sunk into it
        const sunk = base.pts.some((p) => { inside.set(p, new THREE.Vector3(0.0123, 1, 0.0071).normalize()); return new Set(inside.intersectObject(wedge).map((h) => h.distance.toFixed(3))).size % 2 === 1 })
        // ... or a flat face of it is pushed into the edge of a plate, with no corner of either inside the other
        const pushedIn = plate && base.tris.some((t) => plate.intersectsTriangle(t))
        return sunk || pushedIn || gap(base, solid(front)) < 0.05
      }
      expect([hub, ...objects.filter((o) => o.weaponAssembly === hub.id)].some(held), hub.weaponId).toBe(true)
      expect(Object.values(rigid.bonds).find((b) => b.childId === hub.id)?.parentId, hub.weaponId).toBe(front.id)
    }
  })

  it('Vertical Spinner Bot has its spinner low on the front, on a bracket, with room for the teeth to turn', () => {
    const { objects, rigid } = load('battle-robot-vertical-spinner')
    const box = (o) => (o.geometryJSON
      ? new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(new Float32Array(o.geometryJSON.data.attributes.position.array), 3))
      : new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)))
      .applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...Object.values(o.position)), new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)), new THREE.Vector3(...Object.values(o.scale))))
    const parentOf = (o) => Object.values(rigid.bonds).find((b) => b.childId === o.id)?.parentId
    const hull = box(objects.find((o) => o.name === 'Hull armour')), frame = objects.find((o) => o.weaponId === 'vertical-spinner'), at = box(frame)
    const teeth = objects.find((o) => o.weaponAssembly === frame.id && o.weaponPart === 'teeth')
    expect(objects.filter((o) => o.weaponId).map((o) => o.weaponId)).toEqual(['vertical-spinner'])   // no hammer saw on it
    // held by a steel bracket that runs back under the floor
    const mount = objects.find((o) => o.id === parentOf(frame))
    expect(mount.name).toMatch(/mount$/)
    expect(parentOf(mount)).toBe(objects[0].id)
    const m = box(mount)
    expect(m.max.z).toBeGreaterThan(hull.min.z)              // reaches in under the body ...
    expect(m.min.z).toBeLessThan(at.max.z)                   // ... and into the back of the frame
    expect(at.min.y).toBeLessThan(hull.min.y)                // the spinner sits low, below the hull
    // the disc turns about [0, 5.6] in the weapon's own frame: clear of the body in front, clear of the floor below
    const a = teeth.geometryJSON.data.attributes.position.array
    let r = 0
    for (let i = 0; i < a.length; i += 3) r = Math.max(r, Math.hypot(a[i], a[i + 1] - 5.6) * teeth.scale.x)
    expect(teeth.position.z + r).toBeLessThan(hull.min.z)
    expect(teeth.position.y + 5.6 * teeth.scale.y - r).toBeGreaterThan(0.05)
  })

  it.each(BATTLE_ROBOT_PRESETS)('$label is a complete, working robot', ({ file }) => {
    expect(existsSync(pub('thumbs', `preset_${file}.webp`))).toBe(true)
    const data = load(file)
    const { objects } = data
    const byId = new Map(objects.map((o) => [o.id, o]))
    expect(byId.size).toBe(objects.length)
    expect(new Set(objects.map((o) => o.name)).size).toBe(objects.length)
    expect(objects[0].name).toMatch(/^Chassis floor/)
    expect(objects[0].front).toBe('-z')                       // modelled facing −Z
    for (const o of objects) expect(o.locked, o.name).toBeFalsy()

    // real, wired electronics, same architecture as the Starter robots
    const of = (t) => objects.filter((o) => o.type === t)
    const wheels = of('wheel'), motors = of('motor_bo')
    expect(of('esp32')).toHaveLength(1)
    expect(of('l298n')).toHaveLength(1)
    for (const m of motors) expect(m.variant, m.name).toBe('n20')
    expect(motors.length).toBe(wheels.length)                 // every wheel is driven by its own motor
    const conns = Object.values(data.electronics.connections)
    const pins = new Set(conns.flatMap((c) => [c.fromPinId, c.toPinId]))
    const [esp, drv] = [of('esp32')[0].id, of('l298n')[0].id]
    const wired = (a, b) => conns.some((c) => (c.fromPinId === a && c.toPinId === b) || (c.fromPinId === b && c.toPinId === a))
    for (const [a, b] of [
      [`${drv}:5V`, `${esp}:VIN`], [`${esp}:GND1`, `${drv}:GND`],       // the driver feeds the board, common ground
      [`${esp}:GPIO25`, `${drv}:IN1`], [`${esp}:GPIO26`, `${drv}:IN2`], [`${esp}:GPIO27`, `${drv}:IN3`], [`${esp}:GPIO33`, `${drv}:IN4`],
    ]) expect(wired(a, b), `${a} - ${b}`).toBe(true)
    // the sketch drives exactly the pins that are wired
    for (const [n, g] of [['IN1', 25], ['IN2', 26], ['IN3', 27], ['IN4', 33]]) expect(data.electronics.code).toContain(`const int ${n} = ${g};`)
    expect(analyzeArduino(data.electronics.code, { board: 'esp32' }).errors).toEqual([])
    for (const m of motors) {
      expect(pins.has(`${m.id}:TERM_A`), m.name).toBe(true)
      expect(pins.has(`${m.id}:TERM_B`), m.name).toBe(true)
    }
    for (const c of conns) for (const pin of [c.fromPinId, c.toPinId]) expect(byId.has(pin.split(':')[0]), pin).toBe(true)
    expect(data.electronics.code).toContain('analogWrite')
    // wheel -> motor: stored both ways, as the editor does
    const att = data.electronics.attachments
    for (const w of wheels) {
      expect(byId.get(att[w.id])?.type, w.name).toBe('motor_bo')
      expect(w.attach?.motorId).toBe(att[w.id])
    }
    // its catalogue weapons (one or two, the Standard limit is two), tagged and bonded exactly as "Add to robot" does it
    const slug = slugOf(file)
    const hubs = objects.filter((o) => o.weaponId)
    expect(hubs.map((h) => h.weaponId).sort()).toEqual([...LOADOUT[slug]].sort())
    for (const hub of hubs) {
      const members = [hub, ...objects.filter((o) => o.weaponAssembly === hub.id)]
      // the library's own model, part for part: nothing redrawn or left out
      const library = load(weaponById(hub.weaponId).model.file).objects
      expect(members.length, hub.weaponId).toBe(library.length)
      const shape = (o) => o.geometryJSON?.data?.attributes?.position?.array?.length ?? o.type
      expect(members.map(shape).sort()).toEqual(library.map(shape).sort())
    }
    expect(objects[0].battleProfile).toBe(slug)
    // everything is one robot: bonds + wheel attachments reach every part from the chassis
    const adj = new Map()
    const link = (a, b) => { (adj.get(a) || adj.set(a, []).get(a)).push(b); (adj.get(b) || adj.set(b, []).get(b)).push(a) }
    for (const b of Object.values(data.rigid.bonds)) { link(b.parentId, b.childId); expect(b.relativeMatrix).toHaveLength(16) }
    for (const [w, m] of Object.entries(att)) link(w, m)
    const seen = new Set([objects[0].id]), todo = [objects[0].id]
    while (todo.length) for (const n of adj.get(todo.pop()) || []) if (!seen.has(n)) { seen.add(n); todo.push(n) }
    expect(seen.size).toBe(objects.length)
  })
})
