// Stage 6 of the Battle Robots build: every electronic part is one from the Electronics
// library, drawn at its real size, and none of them passes through another part.
//
//   node tools/presets/slim-battle-robots.mjs          (stage 5)
//   node tools/presets/fit-library-electronics.mjs     (this; running it twice changes nothing)
//   node tools/presets/capture-battle-fixtures.cjs     (needs `npm run dev`)
//   node tools/thumbs/render-preset-thumbs.cjs battle-robot-<name>
//
// The Uno, 4xAA pack and 7 cm BO motors of stage 2 are too big for these bodies: they sat
// inside each other. Their places are taken by smaller library parts that do fit:
//   ESP32 DevKit V1 -> L298N -> N20 gear motors -> wheels.
// There is no battery on purpose: the Electronics panel hides the whole `power` category, so it offers
// none. "In the library" means a card in that panel, not just a type registered in src/parts.
// The L298N is 2.6 tall, so the armour deck (and what stands on it) goes up by RAISE.
// Shapes that only imitated electronics (status light, antenna) are taken out.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const STAMP = '2026-12-21T00:00:00.000Z'
const SLUGS = ['wedge', 'vertical-spinner', 'horizontal-spinner', 'lifter', 'flipper', 'drum', 'tracked', 'four-wheel']
const IMITATIONS = /^(Status light|Antenna)$/
const RENAME = { 'Rear motor cover': 'Rear armour block', 'Sensor turret': 'Turret' }   // plain armour: no electronics inside
const RAISE = 0.85
const FLOOR = 1.1, DECK = 3.1            // top of the chassis floor, underside of the deck before RAISE
const N20_TIP = 2.42, N20_FRONT = 1.42   // along the motor's local X: shaft tip (the wheel's mount), front of the body
const GEAR = 48                          // same ratio as the motors it replaces, so every robot drives as before
// No mass is set on the motors: the battle server ignores claimed masses, so both sides must use the default.

// Where things go. Boards: centre x/z and the height of their underside (parts are measured in the
// editor; `lift` = how far a model's origin is above its underside in that pose).
// `axle` moves the wheels so the 4.3-long driver fits between the motors.
const STANDARD = { axle: 3, motorFront: 3.5, driver: [-1.13, 0.3], esp: { at: [-0.93, -3.65], on: 'motors' } }
const LAYOUT = {
  'vertical-spinner': { ...STANDARD, axle: 3.1, driver: [-1.13, 0.41], esp: { at: [-0.93, -3.13], on: 'motors' } },
  'horizontal-spinner': { ...STANDARD, axle: 3.1, motorFront: 4, driver: [-1.13, 0.41], esp: { at: [-0.93, -3.13], on: 'motors' } },
  drum: { ...STANDARD, axle: 3.1, motorFront: 4, driver: [-1.13, 0.41], esp: { at: [-0.93, -3.13], on: 'motors' } },
  flipper: { ...STANDARD, motorFront: 4 },
  tracked: { ...STANDARD, motorFront: 3.9 },
  // Narrow body, wide wheelbase: the ESP32 stands on its long edge beside the driver.
  'four-wheel': { axle: 4, motorFront: 3.1, driver: [-0.73, -1.28], esp: { at: [2.23, -0.9], on: 'edge' } },
}

const SKETCH_PINS = { IN1: 'GPIO25', IN2: 'GPIO26', IN3: 'GPIO27', IN4: 'GPIO33' }

const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' })
const { createGeometry } = await vite.ssrLoadModule('/src/utils/geometryFactory.js')

const r4 = (n) => Math.round(n * 1e4) / 1e4 || 0
const r5 = (n) => Math.round(n * 1e5) / 1e5 || 0
const xyz = (v) => ({ x: r4(v.x), y: r4(v.y), z: r4(v.z) })
const matrixOf = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
  new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
const quatOf = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
const eulerOf = (q) => xyz(new THREE.Euler().setFromQuaternion(q, 'XYZ'))
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1)

function piecesGeometry(pieces) {
  const pos = [], nor = []
  for (const p of pieces) {
    let g = createGeometry(p.type)
    if (g.index) g = g.toNonIndexed()
    g.applyMatrix4(matrixOf(p))
    for (const v of g.attributes.position.array) pos.push(v)
    for (const v of g.attributes.normal.array) nor.push(v)
  }
  return { pos, nor, box: new THREE.Box3().setFromArray(pos) }
}

/** Walls grow by RAISE (their foot stays put); whatever stands on the deck goes up. */
function raise(body) {
  for (const o of body.objects) {
    if (o.type === 'wheel' || o.attach) continue
    if (o.groupMembers) {
      let changed = false
      for (const p of o.groupMembers) {
        const { box } = piecesGeometry([p])
        const wall = o.name === 'Hull armour' && box.max.y <= DECK + 0.15
        if (wall) { const h = box.max.y - box.min.y; p.scale.y = r5(p.scale.y * (h + RAISE) / h); p.position.y = r5(p.position.y + RAISE / 2); changed = true }
        else if (box.min.y >= DECK - 0.01 && !/track (top|front|rear|bottom)|cleat/.test(p.name)) { p.position.y = r5(p.position.y + RAISE); changed = true }
      }
      if (!changed) continue
      const { pos, nor, box } = piecesGeometry(o.groupMembers), c = box.getCenter(new THREE.Vector3())
      const off = [r5(c.x), r5(c.y), r5(c.z)]
      o.position = { x: off[0], y: off[1], z: off[2] }
      o.geometryJSON.data.attributes.position.array = pos.map((v, i) => r5(v - off[i % 3]))
      o.geometryJSON.data.attributes.normal.array = nor.map(r5)
    } else if (o.position.y >= DECK) o.position.y = r5(o.position.y + RAISE)
  }
}

for (const slug of SLUGS) {
  const file = `${root}public/presets/battle-robot-${slug}.json`
  const body = JSON.parse(fs.readFileSync(file, 'utf8')), id = (n) => `battle-robot-${slug}-${n}`
  if (body.objects.some((o) => o.type === 'esp32')) { console.log(slug, 'already fitted'); continue }
  const L = LAYOUT[slug] ?? STANDARD, chassis = body.objects[0], bonds = body.rigid.bonds

  // Old electronics and imitations out. Wheels hang on the old motors, so they are remounted below.
  const old = body.objects.filter((o) => IMITATIONS.test(o.name) || ['motor_bo', 'arduino', 'l298n', 'battery_pack_4aa'].includes(o.type))
  const gone = new Set(old.map((o) => o.id)), oldMotor = new Map(old.map((o) => [o.id, o]))
  for (const [k, b] of Object.entries(bonds)) if (gone.has(b.childId)) delete bonds[k]
  const at = body.objects.findIndex((o) => o.type === 'motor_bo')
  const slot = body.objects.slice(0, at).filter((o) => !gone.has(o.id)).length
  body.objects = body.objects.filter((o) => !gone.has(o.id))
  for (const o of body.objects) for (const p of [o, ...(o.groupMembers ?? [])]) if (RENAME[p.name]) p.name = RENAME[p.name]
  raise(body)

  const fresh = []
  const add = (o) => { fresh.push({ ...o, scale: { x: 1, y: 1, z: 1 }, color: '#556677', material: 'standard', visible: true, metadata: { createdAt: STAMP, updatedAt: STAMP } }); return fresh.at(-1) }

  // One N20 behind every wheel: flat across the robot, 10 mm side along it, front face at the hull wall.
  const sides = { left: [], right: [] }, attachments = {}
  for (const w of body.objects.filter((o) => o.type === 'wheel')) {
    const out = w.position.x < 0 ? -1 : 1, side = out < 0 ? 'left' : 'right'
    w.position.z = Math.sign(w.position.z) * L.axle
    const x = new THREE.Vector3(out, 0, 0), q = quatOf(x, new THREE.Vector3(0, 0, -out), Y)
    const tip = new THREE.Vector3(out * (L.motorFront + N20_TIP - N20_FRONT), w.position.y, w.position.z)
    const was = oldMotor.get(w.attach.motorId)
    const motor = add({ id: was.id, name: was.name, type: 'motor_bo', variant: 'n20', gearRatio: GEAR,
      position: xyz(tip.clone().addScaledVector(x, -N20_TIP)), rotation: eulerOf(q) })
    sides[side].push(motor)
    const inv = q.clone().invert()
    const local = new THREE.Vector3(w.position.x, w.position.y, w.position.z).sub(tip).applyQuaternion(inv)
    w.attach = { motorId: motor.id, position: xyz(local), quaternion: { x: inv.x, y: inv.y, z: inv.z, w: inv.w }, scale: { x: 1, y: 1, z: 1 } }
    attachments[w.id] = motor.id
  }

  const axleY = body.objects.find((o) => o.type === 'wheel').position.y
  const edge = L.esp.on === 'edge'
  const esp = add({ id: id('esp32'), name: 'Brain (ESP32)', type: 'esp32',
    position: xyz(edge ? new THREE.Vector3(L.esp.at[0], FLOOR + 1.35, L.esp.at[1]) : new THREE.Vector3(L.esp.at[0], axleY + 0.65 + 0.68, L.esp.at[1])),
    rotation: eulerOf(edge ? quatOf(Z, X, Y) : new THREE.Quaternion()) })
  const driver = add({ id: id('driver'), name: 'Motor driver (L298N)', type: 'l298n', position: xyz(new THREE.Vector3(L.driver[0], FLOOR + 0.08, L.driver[1])), rotation: { x: 0, y: 0, z: 0 } })
  body.objects.splice(slot, 0, ...fresh)

  // Bonds: everything that moved, plus the new parts (a wheel rides its motor instead).
  for (const o of fresh) bonds[`${o.id}-bond`] = { id: `${o.id}-bond`, parentId: chassis.id, childId: o.id, contactLocalNormal: null, contactLocalCenter: null }
  const byId = new Map(body.objects.map((o) => [o.id, o]))
  for (const b of Object.values(bonds)) b.relativeMatrix = matrixOf(byId.get(b.parentId)).invert().multiply(matrixOf(byId.get(b.childId))).toArray()

  // Wiring: the driver's 5 V output feeds the board; one common ground; four signal wires; two per motor.
  const E = (p) => `${esp.id}:${p}`, D = (p) => `${driver.id}:${p}`
  const wires = [
    [D('5V'), E('VIN')], [E('GND1'), D('GND')],
    ...Object.entries(SKETCH_PINS).map(([inp, pin]) => [E(pin), D(inp)]),
    ...sides.left.flatMap((m) => [[D('OUT1'), `${m.id}:TERM_A`], [D('OUT2'), `${m.id}:TERM_B`]]),
    ...sides.right.flatMap((m) => [[D('OUT3'), `${m.id}:TERM_A`], [D('OUT4'), `${m.id}:TERM_B`]]),
  ]
  const pinNo = (n) => SKETCH_PINS[n].replace('GPIO', '')
  let code = body.electronics.code
  for (const n of Object.keys(SKETCH_PINS)) code = code.replace(new RegExp(`const int ${n} = \\d+;`), `const int ${n} = ${pinNo(n)};`)
  code = code.replace(/IN1 = pin 5,  IN2 = pin 6/, `IN1 = GPIO ${pinNo('IN1')}, IN2 = GPIO ${pinNo('IN2')}`)
    .replace(/IN3 = pin 10, IN4 = pin 11/, `IN3 = GPIO ${pinNo('IN3')}, IN4 = GPIO ${pinNo('IN4')}`)
  Object.assign(body.electronics, { code, attachments,
    connections: Object.fromEntries(wires.map(([fromPinId, toPinId], i) => [id(`wire-${i + 1}`), { fromPinId, toPinId }])) })

  const text = JSON.stringify(body, null, 2).replace(/"array": \[[^\]]*\]/g, (s) => s.replace(/\s+/g, ''))
  fs.writeFileSync(file, (text + '\n').replace(/\r?\n/g, '\r\n'))
  console.log(slug, body.objects.length, 'objects,', wires.length, 'wires')
}
await vite.close()
process.exit(0)
