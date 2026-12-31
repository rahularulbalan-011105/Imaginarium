// Ready-made parts (Design > Library): the kit files are complete, their sketches
// compile, they join a project without touching it, and the holders fit what they hold.
import { frameIn, screenBounds } from '../../src/managers/propView.js'
import { ultrasonicCm, ultrasonicEchoUs } from '../../src/arduino/sensorSim.js'
import * as THREE from 'three'
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { PART_KITS, prepareKit } from '../../src/utils/partKits.js'
import { assemble, renamed, addToSketch } from '../../src/utils/kitSketch.js'
import { analyzeArduino } from '../../src/utils/arduinoDiagnostics.js'

const load = (file) => JSON.parse(readFileSync(`public/presets/${file}.json`, 'utf8'))
const none = { objects: [], connections: {} }
const pinOf = (id) => id.slice(id.lastIndexOf(':') + 1)
const hostOf = (id) => id.slice(0, id.lastIndexOf(':'))
const part = (d, name) => d.objects.find((o) => o.id.endsWith(`__${name}`))
const points = (o) => {
  const a = o.geometryJSON.data.attributes.position.array, out = []
  for (let i = 0; i < a.length; i += 3) out.push([a[i], a[i + 1], a[i + 2]])
  return out
}

describe.each(PART_KITS)('$file', (kit) => {
  const d = load(kit.file)

  it('is complete: unique ids, every reference exists, a picture', () => {
    const ids = d.objects.map((o) => o.id), has = new Set(ids)
    expect(has.size).toBe(ids.length)
    expect(ids.every((i) => i.startsWith(`${d.projectId}__`))).toBe(true)
    expect(has.has(d.kit.root)).toBe(true)
    for (const b of Object.values(d.rigid.bonds)) expect(has.has(b.parentId) && has.has(b.childId)).toBe(true)
    for (const w of Object.values(d.electronics.connections)) expect(has.has(hostOf(w.fromPinId)) && has.has(hostOf(w.toPinId))).toBe(true)
    expect(existsSync(`public/thumbs/preset_${kit.file}.webp`)).toBe(true)
  })

  it('has a sketch that compiles, or no electronics at all', () => {
    if (kit.group === 'shapes') { expect(d.electronics.code || '').toBe(''); return }
    const r = analyzeArduino(d.electronics.code, { board: 'arduino' })
    expect(r.errors.map((e) => e.message)).toEqual([])
    // The pins named in the sketch are the pins that are wired.
    const wired = new Set(Object.values(d.electronics.connections).map((w) => pinOf(w.fromPinId)))
    for (const [name, pin] of Object.entries(d.kit.pins)) {
      expect(wired.has(pin)).toBe(true)
      expect(d.electronics.code).toContain(`const int ${name} = ${pin.replace(/^D/, '')};`)
    }
  })

  it('gives every copy fresh ids and lands where it was put', () => {
    const a = prepareKit(d, none, { x: 30, z: -8 }), b = prepareKit(d, none)
    const ids = new Set(a.parts.map((o) => o.id))
    expect(b.parts.some((o) => ids.has(o.id))).toBe(false)
    const xs = a.parts.filter((o) => !o.kitProp).map((o) => o.position.x)
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(30)
  })
})

describe('joining a project that has a board', () => {
  const d = load('kit-gate-barrier')
  const mine = { id: 'mine', type: 'arduino' }

  it('uses the board already there and moves taken pins, in the wires and the sketch', () => {
    const r = prepareKit(d, { objects: [mine], connections: { w: { fromPinId: 'x:SIG', toPinId: 'mine:D3' } } })
    expect(r.parts.some((o) => o.type === 'arduino')).toBe(false)
    const pins = Object.values(r.wires).filter((w) => hostOf(w.fromPinId) === 'mine').map((w) => pinOf(w.fromPinId))
    expect(pins).not.toContain('D3')
    const servo = Number(r.sketch.body.match(/const int GATE_SERVO = (\d+);/)[1])
    expect(servo).not.toBe(3)
    expect(pins).toContain(`D${servo}`)
    expect(analyzeArduino(assemble([r.sketch]), { board: 'arduino' }).errors).toEqual([])
  })

  it.each(PART_KITS.filter((k) => k.group === 'electronics'))('$file keeps every wire between the same parts', ({ file }) => {
    const kit = load(file), r = prepareKit(kit, { objects: [mine], connections: {} })
    const name = (id) => id.replace(/^kit-.*__/, '')
    const list = (wires) => Object.values(wires).map((w) => `${name(w.fromPinId)}>${name(w.toPinId)}`.replace(/^(uno|mine):/, 'board:')).sort()
    expect(list(r.wires)).toEqual(list(kit.electronics.connections))
  })

  it('leaves another kind of board unwired and says so', () => {
    const r = prepareKit(d, { objects: [{ id: 'e', type: 'esp32' }], connections: {} })
    expect(r.unwired).toBe(true)
    expect(Object.values(r.wires).some((w) => hostOf(w.fromPinId) === 'e')).toBe(false)
  })
})

describe('sketches side by side', () => {
  const blocks = PART_KITS.map((k) => load(k.file).kit.sketch).filter(Boolean)
  const errors = (code) => analyzeArduino(code, { board: 'arduino' }).errors.map((e) => e.message)

  it('all six run from one loop, and none of them ever waits', () => {
    expect(blocks).toHaveLength(6)
    expect(errors(assemble(blocks))).toEqual([])
    for (const b of blocks) expect(b.body).not.toMatch(/\bdelay\(/)
  })
  it('a second copy gets its own names', () => {
    for (const b of blocks) {
      const two = renamed(b, assemble([b]))
      expect(two.prefix).toBe(`${b.prefix}2`)
      expect(errors(assemble([b, two]))).toEqual([])
      expect(renamed(b, assemble([b, two])).prefix).toBe(`${b.prefix}3`)
    }
  })
  it("joins a person's own sketch and keeps every line of it", () => {
    const mine = '#include <Servo.h>\nServo arm;\n\nvoid setup() {\n  arm.attach(9);\n}\n\nvoid loop()\n{\n  arm.write(20);\n  delay(20);\n}\n'
    for (const b of blocks) {
      const code = addToSketch(mine, b)
      expect(errors(code)).toEqual([])
      expect(code.match(/#include <Servo\.h>/g)).toHaveLength(1)
      for (const line of mine.split('\n')) expect(code).toContain(line.replace('delay(', 'waitFor('))
      expect(code).toMatch(new RegExp(`while [^\\n]*\\n    ${b.prefix}Loop\\(\\);`))   // runs during the wait
      const both = addToSketch(code, blocks[(blocks.indexOf(b) + 1) % blocks.length])
      expect(errors(both)).toEqual([])
      expect(both.match(/void waitFor/g)).toHaveLength(1)
      expect(code).toContain(`${b.prefix}Loop();`)
    }
    expect(addToSketch('int x;', blocks[0])).toBe(null)
  })
})

describe('shapes fit', () => {
  it('car and cat covers go over the 12 x 16 cm plate', () => {
    const plate = points(part(load('kit-chassis-plates'), 'medium'))
    const half = (pts, ax) => Math.max(...pts.map((p) => Math.abs(p[ax])))
    expect(half(plate, 0)).toBeCloseTo(6); expect(half(plate, 2)).toBeCloseTo(8)
    const covers = load('kit-robot-covers')
    for (const name of ['car', 'cat']) {
      // Inner faces near the bottom edge: the points nearest the plate, on each axis.
      const pts = points(part(covers, name)), low = Math.min(...pts.map((p) => p[1])), rim = pts.filter((p) => p[1] < low + 0.01)
      const width = (Math.max(...rim.map((p) => p[0])) - Math.min(...rim.map((p) => p[0]))) - 0.6
      const depth = (Math.max(...rim.map((p) => p[2])) - Math.min(...rim.map((p) => p[2]))) - 0.6
      expect(width).toBeGreaterThan(12); expect(depth).toBeGreaterThan(16)
    }
  })
  it('challenge blocks are loose and fit the 4 cm claw; the set stands on its own', () => {
    const d = load('kit-challenge-set'), blocks = d.objects.filter((o) => o.loose)
    expect(blocks).toHaveLength(4)
    for (const b of blocks) expect(b.scale.x * 2).toBeLessThan(4)
    expect(d.objects.filter((o) => !o.loose).every((o) => o.fixture)).toBe(true)
  })
})

describe('what a kit does when something is right against its sensor', () => {
  it('still gets an echo: 0 would read as "nothing there"', () => {
    expect(ultrasonicCm(0)).toBe(2)
    expect(ultrasonicEchoUs(ultrasonicCm(0))).toBe(116)
    expect(ultrasonicEchoUs(0)).toBe(116)
    expect(ultrasonicCm(null)).toBe(400)
  })
})

describe('keeping the dial and its block above the simulation panel', () => {
  it.each([[1, 'square'], [2.2, 'wide'], [0.5, 'narrow']])('fits a view %s times as wide as high', (aspect) => {
    const camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 1000)
    const box = new THREE.Box3(new THREE.Vector3(-8, 0, -9), new THREE.Vector3(8, 13, 45))
    const area = { left: -0.88, right: 0.88, bottom: -0.3, top: 0.9 }
    frameIn(camera, new THREE.Vector3(1, 0.7, 1.3).normalize(), box, area)
    const s = screenBounds(box, camera)
    expect(s.left).toBeGreaterThan(area.left - 0.03); expect(s.right).toBeLessThan(area.right + 0.03)
    expect(s.bottom).toBeGreaterThan(area.bottom - 0.03); expect(s.top).toBeLessThan(area.top + 0.03)
  })
})
