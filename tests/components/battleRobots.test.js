// Battle Robots starter projects: every card has its own project file and picture,
// built only from editable shapes and wheels, standing on the workplane.
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { BATTLE_ROBOT_PRESETS, PRESETS, findPreset } from '../../src/utils/presets.js'
import { BATTLE_PROFILES } from '../../src/combat/battleProfiles.js'
import { DamageManager } from '../../src/combat/DamageManager.js'
import { weaponById } from '../../src/combat/weaponCatalogue.js'
import { createGeometry } from '../../src/utils/geometryFactory.js'

const pub = (...p) => resolve(__dirname, '../../public', ...p)
const load = (file) => JSON.parse(readFileSync(pub('presets', `${file}.json`), 'utf8'))

const LOADOUT = {
  wedge: ['vertical-spinner', 'crusher-jaw', 'lifter-forks'],
  'vertical-spinner': ['vertical-spinner', 'hammer-saw', 'grabber-claws'],
  'horizontal-spinner': ['horizontal-bar-spinner', 'horizontal-disc-spinner', 'flipper'],
  lifter: ['lifter-forks', 'hammer', 'grabber-claws'],
  flipper: ['flipper', 'vertical-spinner', 'pickaxe-sting'],
  drum: ['drum-spinner', 'eggbeater', 'crusher-jaw'],
  tracked: ['hammer', 'horizontal-disc-spinner', 'lifter-forks'],
  'four-wheel': ['eggbeater', 'hammer-saw', 'grabber-claws'],
}

describe('Battle Robots starters', () => {
  it('gives every robot different stats', () => {
    const all = Object.values(BATTLE_PROFILES)
    for (const k of ['hp', 'attack', 'speed', 'defence']) expect(new Set(all.map((p) => p[k])).size, k).toBeGreaterThanOrEqual(5)
    expect(new Set(all.map((p) => [p.hp, p.attack, p.speed, p.defence].join())).size).toBe(8)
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
    expect(of('arduino')).toHaveLength(1)
    expect(of('l298n')).toHaveLength(1)
    expect(of('battery_pack_4aa')).toHaveLength(1)
    expect(motors.length).toBe(wheels.length)                 // every wheel is driven by its own motor
    const conns = Object.values(data.electronics.connections)
    const pins = new Set(conns.flatMap((c) => [c.fromPinId, c.toPinId]))
    const [ard, drv, bat] = [of('arduino')[0].id, of('l298n')[0].id, of('battery_pack_4aa')[0].id]
    for (const p of ['D5', 'D6', 'D10', 'D11']) expect(pins.has(`${ard}:${p}`), p).toBe(true)
    expect(pins.has(`${bat}:POS`)).toBe(true)
    expect(pins.has(`${drv}:12V`)).toBe(true)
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
    // three catalogue weapons, tagged and bonded exactly as "Add to robot" does it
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
