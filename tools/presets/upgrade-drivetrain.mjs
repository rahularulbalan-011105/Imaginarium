// Stage 2 of the Battle Robots build: gives each body real, wired electronics.
//
//   node tools/presets/make-battle-robots.mjs      (stage 1: the bodies)
//   node tools/presets/upgrade-drivetrain.mjs      (this file: motors, battery, brain, wiring)
//   node tools/presets/upgrade-battle-robots.cjs   (stage 3: catalogue weapons, needs the dev server)
//
// It uses the SAME parts and wiring as the Starter robots (battle-bot.json):
//   Arduino Uno  ->  L298N driver  ->  BO motors  ->  wheels riding the motor shafts
// plus a battery pack on the driver's supply pins (the Starters leave it out).
// Every motor is a real `motor_bo`; every wheel is in `electronics.attachments`
// (wheel -> motor), exactly how the editor stores a wheel clipped onto a motor.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'presets')
const STAMP = '2026-12-21T00:00:00.000Z'
const ROBOTS = ['wedge', 'vertical-spinner', 'horizontal-spinner', 'lifter', 'flipper', 'drum', 'tracked', 'four-wheel']

// motor_bo, measured in the editor (scene units): the shaft runs along the part's local Y and the
// wheel's rotor group sits at this point of the part's own frame.
const ROTOR = new THREE.Vector3(2.559, 2.079, -0.055)
const SHAFT_IN = 0              // the shaft tip (the rotor point) sits at the wheel centre; the can lies inside the hull
const r4 = (n) => Math.round(n * 10000) / 10000
const xyz = (v) => ({ x: r4(v.x), y: r4(v.y), z: r4(v.z) })
const eulerOf = (q) => { const e = new THREE.Euler().setFromQuaternion(q, 'XYZ'); return { x: r4(e.x), y: r4(e.y), z: r4(e.z) } }
const compose = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation?.x || 0, o.rotation?.y || 0, o.rotation?.z || 0)),
  new THREE.Vector3(o.scale?.x ?? 1, o.scale?.y ?? 1, o.scale?.z ?? 1))
const bondOf = (parent, child) => ({
  id: `${child.id}-bond`, parentId: parent.id, childId: child.id,
  relativeMatrix: compose(parent).invert().multiply(compose(child)).toArray(),
  contactLocalNormal: null, contactLocalCenter: null,
})

for (const slug of ROBOTS) {
  const file = join(DIR, `battle-robot-${slug}.json`)
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const chassis = data.objects[0]
  const id = (n) => `battle-robot-${slug}-${n}`
  const bonds = data.rigid.bonds
  const wheels = data.objects.filter(o => o.type === 'wheel')
  const attachments = {}

  // ── one BO motor per wheel, shaft along the wheel's axle ────────────────
  let m = 0
  const motors = { left: [], right: [] }
  for (const w of wheels) {
    const side = w.position.x < 0 ? 'left' : 'right'
    const out = side === 'left' ? -1 : 1                               // the way the wheel faces
    // local X -> world Z (the motor lies along the robot), local Y (shaft, tip = rotor point) -> world ±X outward.
    // The can runs from the shaft point toward local −X, so point that toward the robot's middle.
    const toMiddle = w.position.z < 0 ? -1 : 1
    const cx = new THREE.Vector3(0, 0, toMiddle), cy = new THREE.Vector3(out, 0, 0), cz = new THREE.Vector3().crossVectors(cx, cy)
    const R = new THREE.Matrix4().makeBasis(cx, cy, cz)
    const q = new THREE.Quaternion().setFromRotationMatrix(R)
    const rotorWorld = new THREE.Vector3(w.position.x - out * SHAFT_IN, w.position.y, w.position.z)
    const pos = rotorWorld.clone().sub(ROTOR.clone().applyQuaternion(q))
    const motor = {
      id: id(`motor-${++m}`), name: `${side === 'left' ? 'Left' : 'Right'} drive motor ${motors[side].length + 1}`,
      type: 'motor_bo', position: xyz(pos), rotation: eulerOf(q), scale: { x: 1, y: 1, z: 1 },
      color: '#556677', material: 'standard', visible: true, metadata: { createdAt: STAMP, updatedAt: STAMP },
    }
    data.objects.push(motor); motors[side].push(motor)
    bonds[`${motor.id}-bond`] = bondOf(chassis, motor)
    // wheel -> motor: the wheel keeps its world pose, stored in the rotor's frame
    const inv = q.clone().invert()
    const local = w.position ? new THREE.Vector3(w.position.x, w.position.y, w.position.z).sub(rotorWorld).applyQuaternion(inv) : new THREE.Vector3()
    w.attach = { motorId: motor.id, position: xyz(local), quaternion: { x: inv.x, y: inv.y, z: inv.z, w: inv.w }, scale: { x: 1, y: 1, z: 1 } }
    attachments[w.id] = motor.id
    delete bonds[`${w.id}-bond`]                                      // a wheel rides its motor, not the hull
  }

  // ── brain, driver, battery ──────────────────────────────────────────────
  const part = (n, name, type, position, rotation) => {
    const o = { id: id(n), name, type, position: xyz(position), rotation: { x: r4(rotation.x), y: r4(rotation.y), z: r4(rotation.z) },
      scale: { x: 1, y: 1, z: 1 }, color: '#556677', material: 'standard', visible: true, metadata: { createdAt: STAMP, updatedAt: STAMP } }
    data.objects.push(o); bonds[`${o.id}-bond`] = bondOf(chassis, o); return o
  }
  const arduino = part('arduino', 'Brain (Arduino Uno)', 'arduino', new THREE.Vector3(0, 1.75, 0.3), { x: -1.5708, y: 0, z: 1.5708 })
  const driver = part('driver', 'Motor driver (L298N)', 'l298n', new THREE.Vector3(0, 0.75, -2.6), { x: 0, y: 0, z: 0 })
  const battery = part('battery', 'Battery pack (4×AA)', 'battery_pack_4aa', new THREE.Vector3(0, 1.45, 0.4), { x: 0, y: Math.PI / 2, z: 0 })

  // ── wiring: same pins as the Starter robots, plus the battery ───────────
  const conns = {}
  const wire = (n, from, to) => { conns[id(`wire-${n}`)] = { fromPinId: from, toPinId: to } }
  const A = (p) => `${arduino.id}:${p}`, D = (p) => `${driver.id}:${p}`, M = (o, p) => `${o.id}:${p}`, B = (p) => `${battery.id}:${p}`
  let n = 0
  wire(++n, A('D5'), D('IN1')); wire(++n, A('D6'), D('IN2')); wire(++n, A('D10'), D('IN3')); wire(++n, A('D11'), D('IN4'))
  wire(++n, A('GND1'), D('GND'))
  wire(++n, B('POS'), D('12V')); wire(++n, B('NEG'), D('GND'))
  for (const mo of motors.left) { wire(++n, D('OUT1'), M(mo, 'TERM_A')); wire(++n, D('OUT2'), M(mo, 'TERM_B')) }
  for (const mo of motors.right) { wire(++n, D('OUT3'), M(mo, 'TERM_A')); wire(++n, D('OUT4'), M(mo, 'TERM_B')) }

  const starter = JSON.parse(readFileSync(join(DIR, 'battle-bot.json'), 'utf8'))
  data.electronics = { connections: conns, code: starter.electronics.code, attachments, blocksJson: null, blocksCode: null }
  chassis.front = '-z'                                                // these bodies are modelled facing −Z
  data.rigid.bonds = bonds
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
  console.log(`${slug}: ${data.objects.length} parts, ${motors.left.length + motors.right.length} motors, ${Object.keys(conns).length} wires`)
}
