// Writes the part kits (Design > Ready-made parts): public/presets/kit-<slug>.json.
// Sizes are centimetres (1 scene unit = 1 cm) and were measured off the real part
// models: servo shaft tip 1.23 above its centre, HC-SR04 eyes at x ±1.3 / y 0.285, …
//
//   node tools/presets/make-part-kits.mjs
//   node tools/thumbs/render-preset-thumbs.cjs kit-gate-barrier kit-hungry-mouth …
//
// Kits face +Z. Every id starts with the kit's slug, so utils/partKits.js can give a
// copy fresh ids by renaming them. An object flagged `kitProp` is something to try
// the kit with (a toy car, a hand): it is never fixed to the kit. `fixture` = it stands
// on its own, so a robot in the same project drives past it (robotAssembly.standaloneIdSet).
import { writeFileSync } from 'node:fs'
import * as THREE from 'three'
import { assemble } from '../../src/utils/kitSketch.js'
import { SKETCHES } from './kit-sketches.mjs'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

const H = Math.PI / 2
const C = { dark: '#334155', grey: '#94a3b8', white: '#f8fafc', orange: '#f97316', red: '#ef4444', green: '#22c55e', blue: '#3b82f6', yellow: '#facc15', black: '#1e293b', skin: '#f2b48c', teal: '#14b8a6' }

// ── Geometry (three.js shapes, so a hole is a real hole and prints as one) ───
const rounded = (w, d, r) => {
  const s = new THREE.Shape(), x = w / 2, y = d / 2
  s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -H, 0); s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, H)
  s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, H, Math.PI); s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5)
  return s
}
const poly = (pts) => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath(); return s }
const circle = (x, y, r) => { const p = new THREE.Path(); p.absarc(x, y, r, 0, Math.PI * 2, true); return p }
const rectHole = (x, y, w, h) => { const p = new THREE.Path(); p.moveTo(x - w / 2, y - h / 2); p.lineTo(x - w / 2, y + h / 2); p.lineTo(x + w / 2, y + h / 2); p.lineTo(x + w / 2, y - h / 2); p.closePath(); return p }
const cut = (shape, holes) => { shape.holes.push(...holes); return shape }
/** Extrude a shape drawn in X/Y towards +Z. */
const extrude = (shape, t) => new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 10 })
/** A flat plate lying on the floor: the shape's Y becomes −Z, thickness goes up. */
const flat = (shape, t) => extrude(shape, t).rotateX(-H)
const join = (...geos) => mergeGeometries(geos.map((g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n }))
/** An open band of thickness t following a polyline, on its right-hand side. */
const band = (pts, t) => {
  const n = pts.map((p, i) => {
    const dir = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l] }
    const a = i ? dir(pts[i - 1], p) : null, b = i < pts.length - 1 ? dir(p, pts[i + 1]) : null
    if (!a || !b) { const d = a || b; return [p[0] + d[0] * t, p[1] + d[1] * t] }
    const k = t / (1 + a[0] * b[0] + a[1] * b[1])
    return [p[0] + (a[0] + b[0]) * k, p[1] + (a[1] + b[1]) * k]
  })
  return poly([...pts, ...n.reverse()])
}

// ── Kit builder ──────────────────────────────────────────────────────────────
class Kit {
  constructor(slug, name) { this.slug = slug; this.name = name; this.objects = []; this.bonds = {}; this.att = {}; this.wires = {}; this.code = ''; this.pins = {}; this.root = null }
  id(k) { return `kit-${this.slug}__${k}` }
  add(k, name, type, pos, rot, scale, extra = {}) {
    const r = (v) => +v.toFixed(5)
    const o = { id: this.id(k), name, type, position: { x: r(pos[0]), y: r(pos[1]), z: r(pos[2]) }, rotation: { x: r(rot[0]), y: r(rot[1]), z: r(rot[2]) }, scale: { x: r(scale[0]), y: r(scale[1]), z: r(scale[2]) }, color: '#556677', material: 'standard', visible: true, ...extra }
    this.objects.push(o)
    return o
  }
  box(k, name, c, size, color, rot = [0, 0, 0], extra) { return this.add(k, name, 'box', c, rot, size.map((v) => v / 2), { color, ...extra }) }
  cyl(k, name, c, r, h, color, rot = [0, 0, 0], extra) { return this.add(k, name, 'cylinder', c, rot, [r, h / 2, r], { color, ...extra }) }
  ball(k, name, c, r, color, extra) { return this.add(k, name, 'sphere', c, [0, 0, 0], [r, r, r], { color, ...extra }) }
  part(k, name, type, c, rot = [0, 0, 0], extra) { return this.add(k, name, type, c, rot, [1, 1, 1], extra) }
  /** A solid from a geometry given in place; the object sits at its middle. */
  solid(k, name, geo, color, at = [0, 0, 0], extra) {
    geo.computeBoundingBox()
    const m = geo.boundingBox.getCenter(new THREE.Vector3())
    geo.translate(-m.x, -m.y, -m.z)
    if (geo.attributes.uv) geo.deleteAttribute('uv')
    const flatGeo = geo.index ? geo.toNonIndexed() : geo
    const list = (a) => Array.from(a.array, (v) => +v.toFixed(4))
    const geometryJSON = { metadata: { version: 4.6, type: 'BufferGeometry', generator: 'BufferGeometry.toJSON' }, uuid: this.id(`${k}-geo`), type: 'BufferGeometry', data: { attributes: {
      position: { itemSize: 3, type: 'Float32Array', array: list(flatGeo.attributes.position), normalized: false },
      normal: { itemSize: 3, type: 'Float32Array', array: list(flatGeo.attributes.normal), normalized: false } } } }
    return this.add(k, name, 'csg', [at[0] + m.x, at[1] + m.y, at[2] + m.z], [0, 0, 0], [1, 1, 1], { color, geometryJSON, ...extra })
  }
  /** Fix parts onto `parent` (rigid). */
  bond(parent, ...kids) {
    const mat = (o) => new THREE.Matrix4().compose(new THREE.Vector3(o.position.x, o.position.y, o.position.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)), new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
    for (const c of kids.flat()) {
      const id = this.id(`b${Object.keys(this.bonds).length}`)
      this.bonds[id] = { id, parentId: parent.id, childId: c.id, relativeMatrix: mat(parent).invert().multiply(mat(c)).toArray().map((v) => +v.toFixed(6)) }
    }
  }
  /** Put parts on a servo's horn: they turn with it. */
  ride(servo, ...kids) { for (const c of kids.flat()) this.att[c.id] = servo.id }
  wire(a, ap, b, bp) { this.wires[this.id(`w${Object.keys(this.wires).length}`)] = { fromPinId: `${a.id}:${ap}`, toPinId: `${b.id}:${bp}` } }
  uno(c, turned) { return (this.board = this.part('uno', 'Arduino Uno', 'arduino', c, turned ? [-H, 0, H] : [-H, 0, 0])) }
  servoWires(s, pin) { this.wire(this.board, pin, s, 'SIGNAL'); this.wire(this.board, '5V', s, 'VCC'); this.wire(this.board, 'GND1', s, 'GND') }
  sonarWires(s, trig, echo) { this.wire(this.board, '5V', s, 'VCC'); this.wire(this.board, trig, s, 'TRIG'); this.wire(this.board, echo, s, 'ECHO'); this.wire(this.board, 'GND2', s, 'GND') }
  save() {
    if (this.fixture) for (const o of this.objects) if (!o.loose) o.fixture ??= true
    const sketch = this.sketch && { ...this.sketch, pins: this.pins }
    if (sketch) this.code = assemble([sketch])
    const t = '2026-12-31T00:00:00.000Z'
    const data = { projectId: `kit-${this.slug}`, name: this.name, version: '1.1', created: t, modified: t,
      kit: { root: this.root.id, pins: this.pins, ...(sketch && { sketch }) },
      objects: this.objects, settings: { gridVisible: true, axesVisible: true },
      electronics: { connections: this.wires, ...(this.code ? { code: this.code } : {}), attachments: this.att },
      surface: { patches: {} }, rigid: { bonds: this.bonds }, joints: { joints: {} }, robots: { blueprints: {} } }
    const s = JSON.stringify(data)
    writeFileSync(new URL(`../../public/presets/kit-${this.slug}.json`, import.meta.url), s)
    console.log(`kit-${this.slug}.json`, this.objects.length, 'parts', Math.round(s.length / 1024), 'KB')
  }
}


// ── 1. Gate barrier ──────────────────────────────────────────────────────────
{
  const k = new Kit('gate-barrier', 'Gate barrier')
  k.fixture = true
  const base = k.solid('base', 'Base', flat(rounded(11.5, 13, 1), 0.6), C.dark, [-8.75, 0, 1])
  const post = k.box('post', 'Gate post', [-5.2, 5.3, 0], [3.4, 9.4, 3], C.yellow)
  const cap = k.box('cap', 'Post cap', [-5.2, 10.2, 0], [3.9, 0.4, 3.5], C.dark)
  const servo = k.part('servo', 'Gate servo', 'servo', [-5.2, 7.9, 2.73], [H, 0, 0])      // shaft points at you (+Z), 0.11 lower
  const y = 7.79, z = 4.05, x0 = -5.2
  const hub = k.cyl('hub', 'Arm hub', [x0, y, z], 1, 0.6, C.dark, [H, 0, 0])
  const arm = k.box('arm', 'Gate arm', [x0 + 7.4, y, z], [18.6, 1, 0.4], C.white)
  const tail = k.box('tail', 'Counterweight', [x0 - 2.4, y, z], [1.8, 1.8, 0.8], C.dark)
  const stripes = [0, 1, 2, 3].map((i) => k.box(`stripe${i}`, 'Red stripe', [x0 + 3.2 + i * 4, y, z], [2, 1.04, 0.46], C.red))
  const road = k.box('road', 'Road', [5, 0.1, 1], [16, 0.2, 13], '#64748b', undefined, { fixture: 'floor' })
  const dashes = [-1, 0, 1].map((i) => k.box(`dash${i + 1}`, 'Road line', [5, 0.21, 1 + i * 4.2], [0.4, 0.06, 2], C.white, undefined, { fixture: 'floor' }))
  const rest = k.box('rest', 'Arm rest', [11.6, 3.7, z], [1, 7.1, 1], C.yellow)
  const stand = k.box('stand', 'Sensor stand', [-4.9, 1.9, 5.2], [0.9, 2.6, 3], C.dark)
  const eye = k.part('eye', 'Car sensor', 'ultrasonic', [-3.56, 2.6, 5.2], [0, H, 0])
  const uno = k.uno([-11.2, 1.2, 0.8], true)
  k.bond(base, post, road, stand, uno); k.bond(post, cap, servo); k.bond(road, dashes, rest); k.bond(stand, eye)
  k.ride(servo, hub, arm, tail, stripes)
  // The car to try it with.
  const cx = 5, cz = 21
  const body = k.box('car', 'Toy car', [cx, 1.7, cz], [4.6, 1.5, 8], C.blue, undefined, { kitProp: true })
  const cabin = k.box('cabin', 'Toy car roof', [cx, 3.1, cz + 0.6], [3.8, 1.4, 4], '#bfdbfe', undefined, { kitProp: true })
  const wheels = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b], i) => k.cyl(`wheel${i}`, 'Toy wheel', [cx + a * 2.3, 0.95, cz + b * 2.5], 0.95, 0.7, C.black, [0, 0, H], { kitProp: true }))
  k.bond(body, cabin, wheels)
  k.servoWires(servo, 'D3'); k.sonarWires(eye, 'D2', 'D4')
  k.pins = { GATE_SERVO: 'D3', GATE_TRIG: 'D2', GATE_ECHO: 'D4' }; k.root = base
  k.sketch = SKETCHES.gate
  k.save()
}

// ── 2. Hungry mouth ──────────────────────────────────────────────────────────
{
  const k = new Kit('hungry-mouth', 'Hungry mouth')
  k.fixture = true
  const base = k.solid('base', 'Base', flat(rounded(17, 19.5, 1), 0.6), C.dark, [1, 0, -3.25])
  const G = C.green
  const wallsOuter = rounded(10, 9.4, 1.2), inner = rounded(9.2, 8.6, 0.9)
  const bin = k.solid('bin', 'Tummy', join(flat(cut(wallsOuter, [new THREE.Path(inner.getPoints(10).reverse())]), 7.2), flat(rounded(9.4, 8.8, 0.9), 0.4)), G, [0, 0.6, 0])
  const tongue = k.box('tongue', 'Tongue', [0, 6.6, 3], [4, 0.3, 2.6], '#fb7185')
  const low = [-3, -1, 1, 3].map((x, i) => k.box(`low${i}`, 'Bottom tooth', [x, 8.05, 4.5], [0.9, 0.6, 0.35], C.white))
  const eye = k.part('eye', 'Food sensor', 'ultrasonic', [0, 3.4, 4.95])
  // Hinge line at the back of the tummy; the servo lies on a shelf beside it.
  const hy = 8, hz = -4.5
  const shelf = k.box('shelf', 'Servo shelf', [7.1, 3.9, -4.9], [2.4, 7.2, 3.6], C.dark)
  const servo = k.part('servo', 'Jaw servo', 'servo', [7.2, hy, hz - 0.11], [0, 0, H])     // shaft points at the head (−X)
  const ear = k.box('hinge', 'Hinge arm', [5.6, 8.35, -3.4], [0.8, 1.4, 3], G)
  const headGeo = extrude(rounded(10, 4, 1.4), 9.4).translate(0, 0, -4.7)
  const head = k.solid('head', 'Head', headGeo, G, [0, 10.45, 0])
  const eyes = [-2.3, 2.3].flatMap((x, i) => [k.ball(`white${i}`, 'Eye', [x, 12.7, 2.6], 1.5, C.white), k.ball(`pupil${i}`, 'Pupil', [x * 0.95, 12.9, 3.75], 0.7, C.black)])
  const up = [-2, 0, 2].map((x, i) => k.box(`up${i}`, 'Top tooth', [x, 8.15, 4.5], [0.9, 0.6, 0.35], C.white))
  const uno = k.uno([0, 1.2, -9.4])
  k.bond(base, bin, shelf, uno); k.bond(bin, tongue, low, eye); k.bond(shelf, servo)
  k.ride(servo, ear, head, eyes, up)
  const apple = k.ball('apple', 'Apple', [0, 1.6, 27], 1.6, C.red, { kitProp: true })
  const stalk = k.cyl('stalk', 'Apple stalk', [0, 3.4, 27], 0.14, 0.9, '#78350f', undefined, { kitProp: true })
  k.bond(apple, stalk)
  k.servoWires(servo, 'D5'); k.sonarWires(eye, 'D7', 'D8')
  k.pins = { MOUTH_SERVO: 'D5', MOUTH_TRIG: 'D7', MOUTH_ECHO: 'D8' }; k.root = base
  k.sketch = SKETCHES.mouth
  k.save()
}

// ── 3. Hand-sensing presser ──────────────────────────────────────────────────
{
  const k = new Kit('hand-presser', 'Hand-sensing presser')
  k.fixture = true
  const base = k.solid('base', 'Base', flat(rounded(11, 20, 1), 0.6), C.dark, [0, 0, -3.4])
  const ring = k.solid('ring', 'Bottle holder', flat(cut(rounded(6.4, 6.4, 1.4), [circle(0, 0, 2.7)]), 1.6), C.teal, [0, 0.6, 1])
  const bottle = k.solid('bottle', 'Bottle', new THREE.LatheGeometry([[0, 0], [2.5, 0], [2.6, 0.2], [2.6, 7.2], [2.2, 8.2], [1.1, 8.8], [1.1, 9.4], [0, 9.4]].map(([a, b]) => new THREE.Vector2(a, b)), 28), '#7dd3fc', [0, 0.6, 1])
  const collar = k.cyl('collar', 'Bottle cap', [0, 10.4, 1], 1.25, 0.9, C.white)
  const stem = k.cyl('stem', 'Pump stem', [0, 11.3, 1], 0.3, 1.1, C.white)
  const pump = k.cyl('pump', 'Pump head', [0, 12.1, 1], 0.95, 0.7, C.white)
  const nozzle = k.box('nozzle', 'Nozzle', [0, 12.1, 2.9], [0.7, 0.5, 2.6], C.white)
  const tower = k.box('tower', 'Tower', [1.9, 7.5, -4.4], [2.6, 13.8, 3.4], C.teal)
  const servo = k.part('servo', 'Presser servo', 'servo', [1.85, 14.88, -4.51], [0, 0, H])
  const hub = k.cyl('hub', 'Arm hub', [0.35, 14.88, -4.4], 0.75, 0.7, C.orange, [0, 0, H])
  const arm = k.box('arm', 'Presser arm', [0, 14.88, -1.6], [0.7, 0.8, 6.4], C.orange)
  const pad = k.cyl('pad', 'Presser pad', [0, 14.2, 1], 0.8, 0.6, C.black)
  const mast = k.box('mast', 'Sensor stand', [0, 3.4, 4.9], [1.4, 5.6, 0.5], C.dark)
  const eye = k.part('eye', 'Hand sensor', 'ir_sensor', [0, 5.6, 5.4])
  const uno = k.uno([0, 1.2, -9.6])
  k.bond(base, ring, tower, mast, uno); k.bond(ring, bottle); k.bond(bottle, collar, stem, pump, nozzle); k.bond(tower, servo); k.bond(mast, eye)
  k.ride(servo, hub, arm, pad)
  // A hand to try it with, waiting off to the side where the sensor cannot see it.
  const hx = 17, hyy = 5, hzz = 7, p = { kitProp: true }
  const palm = k.box('hand', 'Hand', [hx, hyy, hzz], [4, 1, 4], C.skin, undefined, p)
  const fingers = [-1.5, -0.5, 0.5, 1.5].map((x, i) => k.box(`finger${i}`, 'Finger', [hx + x, hyy, hzz - 3.1], [0.8, 0.8, i === 1 || i === 2 ? 3 : 2.4], C.skin, undefined, p))
  const thumb = k.box('thumb', 'Thumb', [hx + 2.5, hyy, hzz - 0.6], [2, 0.8, 0.9], C.skin, [0, 0.6, 0], p)
  const sleeve = k.box('sleeve', 'Sleeve', [hx, hyy, hzz + 3.2], [4.6, 1.8, 2.6], C.blue, undefined, p)
  // On a stand: a part let go in mid-air settles on the floor, below the sensor.
  const stand = k.box('stand', 'Hand stand', [hx, hyy / 2 - 0.45, hzz + 3.2], [3, hyy - 0.9, 2], C.dark, undefined, p)
  k.bond(palm, fingers, thumb, sleeve); k.bond(sleeve, stand)
  k.servoWires(servo, 'D6'); k.wire(uno, '5V', eye, 'VCC'); k.wire(uno, 'GND2', eye, 'GND'); k.wire(uno, 'D12', eye, 'OUT')
  k.pins = { PRESSER_SERVO: 'D6', PRESSER_SENSOR: 'D12' }; k.root = base
  k.sketch = SKETCHES.presser
  k.save()
}

// ── 4. Turning face ──────────────────────────────────────────────────────────
{
  const k = new Kit('turning-face', 'Turning face')
  k.fixture = true
  const base = k.solid('base', 'Base', flat(rounded(11, 14.5, 1), 0.6), C.dark, [0, 0, -3.2])
  const chestShape = cut(rounded(7, 5, 1), [rectHole(0, 0.24, 1.1, 2)])
  const chest = k.solid('chest', 'Body', join(flat(chestShape, 2.4)), C.blue, [0, 0.6, 0])
  const servo = k.part('servo', 'Neck servo', 'servo', [0, 2.87, 0])      // ears rest on the body, shaft up
  const badge = k.cyl('badge', 'Badge', [0, 1.8, 2.5], 0.6, 0.2, C.orange, [H, 0, 0])
  const neck = k.cyl('neck', 'Neck', [0, 4.2, 0.11], 1, 0.5, C.dark)
  const head = k.solid('head', 'Head', extrude(rounded(5.6, 4.8, 1), 3.6).translate(0, 0, -1.8), C.white, [0, 6.85, 0.11])
  const bezel = k.solid('bezel', 'Screen frame', extrude(cut(rounded(3.6, 3.6, 0.5), [rectHole(0, 0, 2.7, 2.7)]), 0.9), C.black, [0, 6.85, 1.85])
  const oled = k.part('oled', 'Face screen', 'oled', [0, 6.85, 2.35], [H, 0, 0])
  const ears = [-1, 1].map((s, i) => k.cyl(`ear${i}`, 'Ear', [s * 3.05, 6.85, 0.11], 0.9, 0.5, C.orange, [0, 0, H]))
  const rod = k.cyl('rod', 'Antenna', [0, 9.9, 0.11], 0.12, 1.5, C.grey)
  const tip = k.ball('tip', 'Antenna tip', [0, 10.8, 0.11], 0.45, C.red)
  const uno = k.uno([0, 1.2, -6.9])
  k.bond(base, chest, uno); k.bond(chest, servo, badge)
  k.ride(servo, neck, head, bezel, oled, ears, rod, tip)
  k.servoWires(servo, 'D9'); k.wire(uno, '5V', oled, 'VCC'); k.wire(uno, 'GND2', oled, 'GND'); k.wire(uno, 'SCL', oled, 'SCL'); k.wire(uno, 'SDA', oled, 'SDA')
  k.pins = { FACE_SERVO: 'D9' }; k.root = base
  k.sketch = SKETCHES.face
  k.save()
}

// ── 5. Distance dial ─────────────────────────────────────────────────────────
{
  const k = new Kit('distance-dial', 'Distance dial')
  k.fixture = true
  const py = 5.4, px = 0                       // needle pivot
  const base = k.solid('base', 'Base', flat(rounded(16.5, 13.5, 1), 0.6), C.dark, [0, 0, -2.4])
  const s = new THREE.Shape(); s.moveTo(-7.6, 0.6 - py); s.lineTo(7.6, 0.6 - py); s.lineTo(7.6, 0); s.absarc(0, 0, 7.6, 0, Math.PI); s.closePath()
  const panel = k.solid('panel', 'Dial', extrude(cut(s, [circle(0, 0.11, 0.75)]), 0.4), C.white, [px, py, 0])
  const arc = (a0, a1, r0, r1) => { const q = new THREE.Shape(); q.absarc(0, 0, r1, a0, a1); q.absarc(0, 0, r0, a1, a0, true); q.closePath(); return q }
  const D = Math.PI / 180
  // 0 cm is on the left (180°), 30 cm on the right (0°).
  const zones = [['near', 'Near zone', 120, 180, C.red], ['mid', 'Middle zone', 60, 120, C.yellow], ['far', 'Far zone', 0, 60, C.green]]
    .map(([id, name, a, b, col]) => k.solid(id, name, extrude(arc(a * D, b * D, 4.1, 5), 0.1), col, [px, py, 0.4]))
  const nums = [0, 5, 10, 15, 20, 25, 30].map((n, i) => { const a = (180 - i * 30) * D
    return k.part(`n${n}`, `Number ${n}`, 'text', [px + Math.cos(a) * 6.2, py + 0.2 + Math.sin(a) * 6.2 + (i === 0 || i === 6 ? 0.15 : 0), 0.46], [0, 0, 0], { color: C.black, textContent: String(n), textSize: 0.95, textHeight: 0.12 }) })
  const mount = k.box('mount', 'Servo mount', [0, 2.35, -1.2], [2.6, 3.5, 1.8], C.dark)
  const servo = k.part('servo', 'Needle servo', 'servo', [px, py + 0.11, -0.78], [H, 0, 0])
  const hub = k.cyl('hub', 'Needle hub', [px, py, 0.72], 0.7, 0.4, C.black, [H, 0, 0])
  const needle = k.solid('needle', 'Needle', extrude(poly([[-0.32, -1], [0.32, -1], [0.07, 4.6], [-0.07, 4.6]]), 0.25), C.orange, [px, py, 0.7])
  const eye = k.part('eye', 'Distance sensor', 'ultrasonic', [0, 2.5, 1.6])
  const foot = k.box('foot', 'Sensor stand', [0, 0.95, 1.5], [4.4, 0.7, 0.9], C.dark)
  const uno = k.uno([0, 1.2, -5.7])
  k.bond(base, panel, mount, foot, uno); k.bond(panel, zones, nums); k.bond(mount, servo); k.bond(foot, eye)
  k.ride(servo, hub, needle)
  k.box('block', 'Block to measure', [0, 2.5, 19.4], [5, 5, 5], C.blue, undefined, { kitProp: true })
  k.servoWires(servo, 'D10'); k.sonarWires(eye, 'D11', 'D13')
  k.pins = { DIAL_SERVO: 'D10', DIAL_TRIG: 'D11', DIAL_ECHO: 'D13' }; k.root = base
  k.sketch = SKETCHES.dial
  k.save()
}

// ── 6. Lights and horn ───────────────────────────────────────────────────────
{
  const k = new Kit('lights-horn', 'Lights and horn')
  k.fixture = true
  const tray = k.solid('tray', 'Board tray', flat(cut(rounded(9.5, 7.5, 0.8), [[-4.1, -3.1], [4.1, -3.1], [-4.1, 3.1], [4.1, 3.1]].map(([x, y]) => circle(x, y, 0.17))), 0.5), C.dark, [0, 0, -3.4])
  const bar = k.box('bar', 'Light bar', [0, 2.2, 1.3], [13, 1.8, 1.6], C.orange)
  const legs = [-3.4, 3.4].map((x, i) => k.box(`clip${i}`, 'Clip', [x, 0.65, 0.95], [1.2, 1.3, 1.9], C.dark))
  const cups = [-4.9, 4.9].map((x, i) => k.solid(`cup${i}`, 'Lamp ring', extrude(cut(new THREE.Shape(new THREE.EllipseCurve(0, 0, 1.15, 1.15).getPoints(28)), [circle(0, 0, 0.64)]), 1.1), C.black, [x, 2.2, 2.1]))
  const leds = [-4.9, 4.9].map((x, i) => k.add(`led${i}`, i ? 'Right light' : 'Left light', 'led', [x, 2.2, 2.4], [H, 0, 0], [2.2, 2.2, 2.2], { color: '#ff0000' }))
  const horn = k.part('horn', 'Horn (buzzer)', 'buzzer', [0, 3.75, 1.3])
  const res = [-2.6, 2.6].map((x, i) => k.part(`res${i}`, '220 ohm resistor', 'resistor', [x, 3.25, 1.3], [0, 0, 0], { resistance: 220 }))
  const uno = k.uno([0, 1.1, -3.4])
  k.bond(tray, uno, legs); k.bond(legs[0], bar); k.bond(bar, cups, leds, horn, res)
  leds.forEach((l, i) => { k.wire(uno, i ? 'A1' : 'A0', res[i], '1'); k.wire(res[i], '2', l, 'ANODE'); k.wire(uno, 'GND1', l, 'CATHODE') })
  k.wire(uno, 'A2', horn, 'SIGNAL'); k.wire(uno, 'GND2', horn, 'GND')
  k.pins = { LIGHTS_LEFT: 'A0', LIGHTS_RIGHT: 'A1', LIGHTS_HORN: 'A2' }; k.root = tray
  k.sketch = SKETCHES.lights
  k.save()
}

// ── CAD only ─────────────────────────────────────────────────────────────────
const M3 = 0.17   // 3.4 mm hole: an M3 screw goes through

{ // 7. Chassis plates: 12 wide × 16 long is the size the robot covers fit.
  const k = new Kit('chassis-plates', 'Chassis plates')
  const plate = (id, name, w, d, x, col) => {
    const holes = [], nx = Math.floor((w - 1.6) / 2), nz = Math.floor((d - 1.6) / 2)
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) if (i === 0 || j === 0 || i === nx || j === nz) holes.push(circle((i - nx / 2) * 2, (j - nz / 2) * 2, M3))
    for (const s of [-1, 1]) holes.push(rectHole(0, s * d * 0.2, w * 0.36, 0.9))      // slots for wires
    return k.solid(id, name, flat(cut(rounded(w, d, 1), holes), 0.4), col, [x, 0, 0])
  }
  k.root = plate('medium', 'Medium plate (12 x 16 cm)', 12, 16, 0, C.blue)
  plate('small', 'Small plate (8 x 10 cm)', 8, 10, -12, C.green)
  plate('large', 'Large plate (14 x 22 cm)', 14, 22, 15, C.orange)
  k.save()
}

{ // 8. Brackets: openings follow the servo and BO motor models (tests/parts/partKits.test.js).
  const k = new Kit('brackets', 'Servo and motor brackets')
  const foot = (w) => flat(cut(rounded(w, 2.4, 0.3), [circle(-w / 2 + 0.7, -0.4, M3), circle(w / 2 - 0.7, -0.4, M3)]), 0.3).translate(0, 0, 1.2 - 0.3)
  // Servo lies on its side, shaft forward: body 1.86 × 0.96 through the opening, ears on the plate.
  const servoB = () => join(extrude(cut(rounded(4.4, 2.6, 0.25), [rectHole(0, 0.2, 1.96, 1.04), circle(-1.15, 0.2, 0.11), circle(1.15, 0.2, 0.11)]), 0.3).translate(0, 1.3, -0.3), foot(4.4))
  // BO (TT) gear motor: shaft hole, and two screws 17.5 mm apart, 20 mm from the shaft.
  const motorB = () => join(extrude(cut(rounded(4.8, 3.2, 0.25), [circle(1.3, 0.1, 0.42), circle(-0.7, 0.1 + 0.875, M3), circle(-0.7, 0.1 - 0.875, M3)]), 0.3).translate(0, 1.6, -0.3), foot(4.8))
  k.root = k.solid('servo1', 'Servo bracket', servoB(), C.teal, [-9.6, 0, 0])
  k.solid('servo2', 'Servo bracket', servoB(), C.teal, [-3.4, 0, 0])
  k.solid('motor1', 'Motor bracket', motorB(), C.orange, [3, 0, 0])
  k.solid('motor2', 'Motor bracket', motorB(), C.orange, [9.6, 0, 0])
  k.save()
}

{ // 9. Sensor mast: the head takes an HC-SR04's two eyes, or an IR module in the slot.
  const k = new Kit('sensor-mast', 'Sensor mast')
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]]
  const foot = k.solid('foot', 'Mast foot', flat(cut(rounded(5, 5, 0.8), corners.map(([x, y]) => circle(x * 1.8, y * 1.8, M3))), 0.4), C.dark)
  const pole = k.solid('pole', 'Mast', flat(cut(rounded(1.6, 1.2, 0.3), [circle(0, 0, 0.3)]), 9), C.grey, [0, 0.4, 0])
  const ribs = [0, 1].map((i) => k.solid(`rib${i}`, 'Rib', extrude(poly([[0.8, 0], [2.2, 0], [0.8, 2.4]]), 0.3).translate(0, 0, -0.15).rotateY(i * Math.PI), C.dark, [0, 0.4, 0]))
  const head = k.solid('head', 'Sensor plate', extrude(cut(rounded(5.6, 5.6, 0.5), [circle(-1.325, 0.9, 0.85), circle(1.255, 0.9, 0.85), rectHole(0, 2.25, 2.4, 0.4), ...corners.map(([x, y]) => circle(x * 2.45, y * 2.45, 0.12))]), 0.3), C.teal, [0, 11.4, 0.6])
  const neck = k.box('neck', 'Mast neck', [0, 9.4, 0.1], [1.6, 0.8, 1.2], C.grey)
  k.bond(foot, pole, ribs); k.bond(pole, neck); k.bond(neck, head)
  k.root = foot; k.save()
}

{ // 10. Robot covers: three hollow shells, open underneath, over the 12 × 16 plate.
  const k = new Kit('robot-covers', 'Robot covers')
  const T = 0.3
  { // Car. Profile runs back to front along +Z, drawn in (−z, y) and turned to face +Z.
    const prof = [[-8.4, 0], [-8.4, 4.4], [-6.4, 7.8], [1.4, 7.8], [4.4, 4.8], [8.4, 3.8], [8.4, 0]]
    const toZ = (g) => g.translate(0, 0, -6.4).rotateY(-H), W = 12.8
    const side = () => { // side wall with two wheel arches cut into its bottom edge
      const q = new THREE.Shape(); q.moveTo(-8.4, 0); prof.slice(1, 6).forEach(([x, y]) => q.lineTo(x, y)); q.lineTo(8.4, 0)
      q.lineTo(7.1, 0); q.absarc(5, 0, 2.1, 0, Math.PI); q.lineTo(-2.9, 0); q.absarc(-5, 0, 2.1, 0, Math.PI); q.closePath(); return q }
    const shell = k.solid('car', 'Car cover', join(toZ(extrude(band(prof, T), W)), toZ(extrude(side(), T)), toZ(extrude(side(), T).translate(0, 0, W - T))), C.red, [-20, 0, 0])
    const win = poly([[-6, 4.9], [-5, 7.1], [1, 7.1], [3.1, 4.9]])
    const glass = [0, W + 0.1].map((o, i) => k.solid(`glass${i}`, 'Car window', toZ(extrude(win, 0.1).translate(0, 0, o - 0.1)), '#bfdbfe', [-20, 0, 0]))
    const lamps = [-4, 4].map((x, i) => k.cyl(`lamp${i}`, 'Headlight', [-20 + x, 2.4, 8.45], 0.9, 0.3, C.yellow, [H, 0, 0]))
    k.bond(shell, glass, lamps); k.root = shell
  }
  { // Cat.
    const arch = [[-6.4, 0], [-6.4, 4.6]]; for (let i = 1; i < 12; i++) { const a = Math.PI - (i * Math.PI) / 12; arch.push([Math.cos(a) * 6.4, 4.6 + Math.sin(a) * 3.4]) } arch.push([6.4, 4.6], [6.4, 0])
    const face = () => extrude(poly(arch), T)
    const shell = k.solid('cat', 'Cat cover', join(extrude(band(arch, T), 16.8).translate(0, 0, -8.4), face().translate(0, 0, 8.4 - T), face().translate(0, 0, -8.4)), '#fb923c')
    const ears = [-1, 1].map((s, i) => k.solid(`catear${i}`, 'Cat ear', extrude(poly([[-1.4, 0], [1.4, 0], [0.5 * s, 3]]), 1), '#fb923c', [s * 3.4, 7, 6.6]))
    const eyes = [-1, 1].flatMap((s, i) => [k.ball(`cateye${i}`, 'Cat eye', [s * 2.4, 5, 8.2], 1, C.white), k.ball(`catpupil${i}`, 'Cat pupil', [s * 2.3, 5, 9], 0.45, C.black)])
    const nose = k.ball('nose', 'Cat nose', [0, 3.5, 8.5], 0.5, '#fb7185')
    const wh = [-1, 1].flatMap((s) => [0.18, -0.18].map((t, i) => k.box(`whisker${s > 0 ? 'r' : 'l'}${i}`, 'Whisker', [s * 3, 3.1 - Math.sign(t) * -0.3, 8.5], [3.4, 0.12, 0.12], C.black, [0, 0, s * t])))
    const tail = k.cyl('cattail', 'Cat tail', [0, 6.4, -9.8], 0.55, 6, '#fb923c', [-0.6, 0, 0])
    k.bond(shell, ears, eyes, nose, wh, tail)
  }
  { // Flying saucer: a lathe shell wide enough for the plate's corners.
    const L = (pts) => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 40)
    const hull = k.solid('saucer', 'Space cover', L([[10.4, 0], [11.6, 1.2], [10.4, 2.6], [5, 5.6], [0, 6], [0, 5.7], [4.9, 5.3], [10, 2.4], [11.1, 1.2], [10.1, 0], [10.4, 0]]), '#a78bfa', [23, 0, 0])
    const dome = k.solid('dome', 'Glass dome', L([[4.6, 0], [4.3, 1.7], [3.2, 3.2], [1.6, 4], [0, 4.2], [0, 3.9], [1.5, 3.7], [3, 3], [4, 1.6], [4.3, 0], [4.6, 0]]), '#7dd3fc', [23, 5.5, 0])
    const lights = Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4 + 0.39; return k.ball(`beam${i}`, 'Saucer light', [23 + Math.sin(a) * 8.6, 3.75, Math.cos(a) * 8.6], 0.65, i % 2 ? C.yellow : C.green) })
    k.bond(hull, dome, lights)
  }
  k.save()
}

{ // 11. Challenge set: loose blocks a claw can lift, a parking bay for each colour, slalom cones.
  const k = new Kit('challenge-set', 'Challenge set')
  k.fixture = true
  for (const [n, N, col, s] of [['red', 'Red', C.red, -1], ['blue', 'Blue', C.blue, 1]]) {
    // Three separate walls, open at the front: each one is its own obstacle, so a robot can drive in.
    const x = s * 12, back = k.box(`back-${n}`, `${N} bay`, [x, 2, -20], [19, 4, 0.8], col)
    const sides = [-1, 1].map((d, i) => k.box(`side-${n}${i}`, `${N} bay wall`, [x + d * 9.1, 2, -11.1], [0.8, 4, 17], col))
    const sign = k.box(`sign-${n}`, 'Bay sign', [x, 5.6, -20], [5, 3.2, 0.5], C.white)
    const dot = k.cyl(`dot-${n}`, 'Bay sign colour', [x, 5.6, -19.7], 1.1, 0.2, col, [H, 0, 0])
    k.bond(back, sides, sign, dot); k.root ??= back
    for (const j of [0, 1]) k.box(`block-${n}${j}`, `${N} block`, [s * (5 + j * 9), 1.25, 5 + ((s > 0) === !!j ? 6 : 0)], [2.5, 2.5, 2.5], col, undefined, { loose: true, physics: { mass: 0.012 } })
  }
  for (let i = 0; i < 3; i++) {
    const at = [30, 0, -16 + i * 14]
    const cone = k.solid(`cone${i}`, 'Slalom cone', new THREE.LatheGeometry([[0, 0], [2.4, 0], [2.4, 0.5], [1.5, 0.5], [0.35, 6.5], [0, 6.5]].map(([p, q]) => new THREE.Vector2(p, q)), 24), C.orange, at)
    k.bond(cone, k.cyl(`stripe${i}`, 'Cone stripe', [at[0], 3, at[2]], 1.12, 0.9, C.white))
  }
  k.save()
}
