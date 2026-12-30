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
import { computeRobotStats } from '../../src/combat/CombatStats.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useElectronicsStore } from '../../src/stores/electronicsStore.js'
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

const LOADOUT = {
  wedge: ['grabber-claws', 'pickaxe-sting'],
  'vertical-spinner': ['vertical-spinner', 'hammer-saw'],
  'horizontal-spinner': ['horizontal-bar-spinner', 'horizontal-disc-spinner'],
  lifter: ['lifter-forks', 'hammer'],
  flipper: ['flipper', 'pickaxe-sting'],
  drum: ['drum-spinner', 'hammer'],
  tracked: ['crusher-jaw', 'hammer-saw'],
  'four-wheel': ['eggbeater', 'hammer'],
}
// Type, and the motors that go with it (a card of the Electronics panel + its rating).
const TYPE = {
  Heavy: { robots: ['horizontal-spinner', 'drum', 'tracked'], kg: [40, 60], motor: ['metal_gear', 'hightorque'] },
  Medium: { robots: ['wedge', 'vertical-spinner', 'lifter'], kg: [20, 40], motor: ['n20', 'standard'] },
  Light: { robots: ['flipper', 'four-wheel'], kg: [0, 20], motor: ['n20', 'turbo'] },
}
const typeOf = (slug) => Object.keys(TYPE).find((t) => TYPE[t].robots.includes(slug))
/** The stats a battle gives the robot in this project file. */
const statsOf = ({ objects, rigid, electronics }) => {
  useSceneStore.setState({ objects }); useRigidStore.setState({ bonds: rigid.bonds }); useElectronicsStore.setState({ attachments: electronics.attachments })
  return computeRobotStats(objects[0].id)
}

describe('Battle Robots starters', () => {
  it('gives no robot a hidden bonus', () => {
    expect(Object.keys(BATTLE_PROFILES)).toHaveLength(8)
    for (const [slug, { hp, attack, speed, defence }] of Object.entries(BATTLE_PROFILES)) expect([hp, attack, speed, defence], slug).toEqual([1, 1, 1, 1])
  })

  it.each(BATTLE_ROBOT_PRESETS)('$label card shows what the saved robot really has', ({ file, card }) => {
    const data = load(file), slug = file.replace('battle-robot-', ''), s = statsOf(data)
    expect(card).toEqual({
      type: typeOf(slug), speed: Math.round(s.maxSpeed), health: s.armorMax + s.coreMax, weapons: data.objects.filter((o) => o.weaponId).map((o) => weaponById(o.weaponId).name),
      parts: data.objects.length, massKg: Math.round(s.mass * 10) / 10,
    })
    expect(s.class).toBe(card.type.toLowerCase())
    const [min, max] = TYPE[card.type].kg
    expect(s.mass).toBeGreaterThan(min)
    expect(s.mass).toBeLessThan(max)
    expect(data.objects.length).toBeLessThanOrEqual(23)
  })

  it('makes heavier types tougher, slower and bigger', () => {
    const rows = BATTLE_ROBOT_PRESETS.map(({ file, card }) => {
      const body = JSON.parse(readFileSync(resolve(__dirname, '../net/fixtures/battle-robots', `${file.replace('battle-robot-', '')}.json`), 'utf8')).body.half
      return { ...card, size: body.x * body.y * body.z }
    })
    const of = (t, k) => rows.filter((r) => r.type === t).map((r) => r[k])
    for (const [a, b] of [['Heavy', 'Medium'], ['Medium', 'Light']]) {
      for (const k of ['health', 'massKg', 'size']) expect(Math.min(...of(a, k)), k).toBeGreaterThan(Math.max(...of(b, k)))
      expect(Math.max(...of(a, 'speed'))).toBeLessThan(Math.min(...of(b, 'speed')))
    }
  })

  it('has a different picture for every robot', () => {
    const pics = BATTLE_ROBOT_PRESETS.map((p) => readFileSync(pub('thumbs', `preset_${p.file}.webp`)).toString('base64'))
    expect(new Set(pics).size).toBe(8)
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
    expect(motors.map((m) => m.variant)).toEqual(motors.map(() => TYPE[typeOf(file.replace('battle-robot-', ''))].motor[0]))
    expect(motors.map((m) => m.physics.motor)).toEqual(motors.map(() => TYPE[typeOf(file.replace('battle-robot-', ''))].motor[1]))
  })

  // Bonded is not enough: the bond would hold a weapon hanging in the air just as well.
  it.each([
    ['battle-robot-wedge', { 'grabber-claws': 'Front wedge', 'pickaxe-sting': 'Top armour deck' }],
    ['battle-robot-vertical-spinner', { 'vertical-spinner': 'Hull armour', 'hammer-saw': 'Top armour deck' }],
    ['battle-robot-lifter', { 'lifter-forks': 'Fork carriage', hammer: 'Top armour deck' }],
    ['battle-robot-flipper', { flipper: 'Hull armour', 'pickaxe-sting': 'Top armour deck' }],
    ['battle-robot-drum', { 'drum-spinner': 'Hull armour', hammer: 'Top armour deck' }],
    ['battle-robot-tracked', { 'crusher-jaw': 'Hull armour', 'hammer-saw': 'Top armour deck and turret' }],
    ['battle-robot-four-wheel', { eggbeater: 'Hull armour', hammer: 'Bonnet and deck' }],
  ])('%s has both weapons fixed to the part they stand on', (file, holders) => {
    const { objects, rigid } = load(file)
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
    expect(hubs).toHaveLength(2)
    const inside = new THREE.Raycaster()
    for (const hub of hubs) {
      const front = objects.find((o) => o.name === holders[hub.weaponId])
      const wedge = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(solid(front).pts), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
      const base = solid(hub)
      // either it touches the wedge, or part of its base is sunk into it
      const sunk = base.pts.some((p) => { inside.set(p, new THREE.Vector3(0.0123, 1, 0.0071).normalize()); return new Set(inside.intersectObject(wedge).map((h) => h.distance.toFixed(3))).size % 2 === 1 })
      // ... or a flat face of it is pushed into the edge of a plate, with no corner of either inside the other
      const plate = front.type === 'box' && new THREE.Box3().setFromPoints(solid(front).pts)
      const pushedIn = plate && base.tris.some((t) => plate.intersectsTriangle(t))
      expect(sunk || pushedIn || gap(base, solid(front)) < 0.05, hub.weaponId).toBe(true)
      expect(Object.values(rigid.bonds).find((b) => b.childId === hub.id)?.parentId, hub.weaponId).toBe(front.id)
    }
  })

  it('Vertical Spinner Bot has its spinner let into the front of the body, with room for the teeth to turn', () => {
    const { objects, rigid } = load('battle-robot-vertical-spinner')
    const box = (o) => new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(new Float32Array(o.geometryJSON.data.attributes.position.array), 3)
      .applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...Object.values(o.position)), new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)), new THREE.Vector3(...Object.values(o.scale)))))
    const hull = box(objects.find((o) => o.name === 'Hull armour')), frame = objects.find((o) => o.weaponId === 'vertical-spinner'), at = box(frame)
    const teeth = objects.find((o) => o.weaponAssembly === frame.id && o.weaponPart === 'teeth')
    expect(at.max.z).toBeGreaterThan(hull.min.z)              // reaches into the front armour ...
    expect(at.max.z).toBeLessThan(hull.min.z + 0.5)           // ... and not out of the back of it
    expect(at.min.y + 0.5).toBeGreaterThan(hull.min.y)        // the foot of the frame is 0.5 tall
    expect(rigid.bonds && Object.values(rigid.bonds).some((b) => b.childId === frame.id)).toBe(true)
    // the disc turns about [0, 5.6] in the weapon's own frame
    const a = teeth.geometryJSON.data.attributes.position.array
    let r = 0
    for (let i = 0; i < a.length; i += 3) r = Math.max(r, Math.hypot(a[i], a[i + 1] - 5.6) * teeth.scale.x)
    expect(teeth.position.z + r).toBeLessThan(hull.min.z)
    expect(teeth.position.y + 5.6 * teeth.scale.y - r).toBeGreaterThan(0.2)
  })

  it.each(BATTLE_ROBOT_PRESETS)('$label is a complete, working robot', ({ file }) => {
    expect(existsSync(pub('thumbs', `preset_${file}.webp`))).toBe(true)
    const data = load(file)
    const { objects } = data
    const byId = new Map(objects.map((o) => [o.id, o]))
    expect(byId.size).toBe(objects.length)
    expect(new Set(objects.map((o) => o.name)).size).toBe(objects.length)
    expect(objects[0].name).toBe('Chassis floor')
    expect(objects[0].front).toBe('-z')                       // modelled facing −Z
    for (const o of objects) expect(o.locked, o.name).toBeFalsy()

    // real, wired electronics, same architecture as the Starter robots
    const of = (t) => objects.filter((o) => o.type === t)
    const wheels = of('wheel'), motors = of('motor_bo')
    expect(of('esp32')).toHaveLength(1)
    expect(of('l298n')).toHaveLength(1)
    const drive = TYPE[typeOf(file.replace('battle-robot-', ''))].motor
    for (const m of motors) expect([m.variant, m.physics.motor], m.name).toEqual(drive)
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
    // two catalogue weapons (the Standard limit), tagged and bonded exactly as "Add to robot" does it
    const slug = file.replace('battle-robot-', '')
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
