// Builds all eight Battle Robots starters from scratch: body, motors, wheels, boards, wiring, weapons, bonds.
//
//   node tools/presets/build-battle-robots.mjs          (this; running it twice changes nothing)
//   node tools/presets/capture-battle-fixtures.cjs      (needs `npm run dev`)
//   node tools/thumbs/render-battle-robots.cjs          (needs `npm run dev`)
//   npm run build:server
//
// It replaces the older staged scripts in this folder (make-, upgrade-, merge-, slim-, fit-, seat-).
// Rules every robot keeps:
//   - at most 23 objects, weapon pieces, motors, wheels and boards included. A grouped solid is ONE
//     object, saved as the editor's Group saves it, so Ungroup gives the pieces back;
//   - electronics are cards of the Electronics panel only (ESP32, L298N, the N20 and metal gear motors);
//   - weapons are the library's own models, only placed and sized;
//   - armour covers the front, top and rear of every robot (a grouped solid counts for one `side`); only the
//     tank's tracks add the left and right;
//   - weight decides the type (classForMass): Light < 20 kg, Medium < 40 kg, Heavy up to the 60 kg limit.
// 1 unit = 1 cm, y up, robots face -z and stand on y = 0. Sizes below are HALF sizes, like `scale`.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { createServer } from 'vite'

const MAX_OBJECTS = 23
const root = fileURLToPath(new URL('../../', import.meta.url))
const STAMP = '2026-12-30T00:00:00.000Z'
const META = { createdAt: STAMP, updatedAt: STAMP }

// The app's own modules, so the numbers are the ones a battle uses.
const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' })
const load = (p) => vite.ssrLoadModule(p)
const { createGeometry } = await load('/src/utils/geometryFactory.js')
const { weaponById } = await load('/src/combat/weaponCatalogue.js')
const { computeRobotStats } = await load('/src/combat/CombatStats.js')
const { useSceneStore } = await load('/src/stores/sceneStore.js')
const { useRigidStore } = await load('/src/stores/rigidStore.js')
const { useElectronicsStore } = await load('/src/stores/electronicsStore.js')

const V = (x, y, z) => new THREE.Vector3(x, y, z)
const r5 = (n) => Math.round(n * 1e5) / 1e5 || 0
const xyz = (v) => ({ x: r5(v.x), y: r5(v.y), z: r5(v.z) })
const matrixOf = (o) => new THREE.Matrix4().compose(
  V(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
  V(o.scale.x, o.scale.y, o.scale.z))

// ── Body pieces ─────────────────────────────────────────────────────────────
const piece = (type) => (name, at, half, rot = [0, 0, 0]) => ({ name, type, position: xyz(V(...at)), rotation: xyz(V(...rot)), scale: xyz(V(...half)) })
const box = piece('box'), rod = piece('cylinder'), dome = piece('half_sphere')
/** A flat plate from one edge (z1, y1) to the other (z2, y2), seen from the side. */
const plate = (name, x, halfW, [z1, y1], [z2, y2], t) =>
  box(name, [x, (y1 + y2) / 2, (z1 + z2) / 2], [halfW, t, Math.hypot(z2 - z1, y2 - y1) / 2], [-Math.atan2(y2 - y1, z2 - z1), 0, 0])
/** The same seen from above: an upright plate from (x1, z1) to (x2, z2). */
const wall = (name, y, halfH, [x1, z1], [x2, z2], t) =>
  box(name, [(x1 + x2) / 2, y, (z1 + z2) / 2], [t, halfH, Math.hypot(x2 - x1, z2 - z1) / 2], [0, Math.atan2(x2 - x1, z2 - z1), 0])
/** An axle-way disc (its axis along x). */
const disc = (name, at, r, halfW) => rod(name, at, [r, halfW, r], [0, 0, Math.PI / 2])
/** A bar along the robot (its axis along z). */
const bar = (name, at, r, half) => rod(name, at, [r, half, r], [Math.PI / 2, 0, 0])
/** A flat three-cornered plate: its square corner at (x, z), reaching dx and dz from there. */
const corner = (name, y, x, z, dx, dz, t) => ({ ...piece('wedge')(name, [x + dx / 2, y, z + dz / 2], [Math.abs(dx) / 2, Math.abs(dz) / 2, t],
  [(dx > 0) === (dz > 0) ? Math.PI / 2 : -Math.PI / 2, 0, dx > 0 ? 0 : Math.PI]) })
/** Left and right copies. `make(side, 'Left' | 'Right')` returns one piece or several. */
const pair = (make) => [[-1, 'Left'], [1, 'Right']].flatMap(([s, w]) => make(s, w))

const attr = (array) => ({ itemSize: 3, type: 'Float32Array', array, normalized: false })
/** Pieces → one grouped solid, as the editor's Group saves it. */
function solid(id, name, color, material, armorSide, pieces) {
  const members = pieces.map((p, i) => ({ id: `${id}-${i + 1}`, ...p, color, material: 'standard', visible: true, physics: { material }, metadata: META }))
  const pos = [], nor = []
  for (const p of members) {
    let g = createGeometry(p.type)
    if (g.index) g = g.toNonIndexed()
    g.applyMatrix4(matrixOf(p))
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array)
  }
  const c = xyz(new THREE.Box3().setFromArray(pos).getCenter(V(0, 0, 0))), off = [c.x, c.y, c.z]
  return {
    id, name, type: 'csg', position: c, rotation: xyz(V(0, 0, 0)), scale: xyz(V(1, 1, 1)), color, material: 'standard', visible: true,
    physics: { material }, armorSide,
    geometryJSON: { metadata: { version: 4.6, type: 'BufferGeometry', generator: 'BufferGeometry.toJSON' }, uuid: id, type: 'BufferGeometry',
      data: { attributes: { position: attr(pos.map((v, i) => r5(v - off[i % 3]))), normal: attr(nor.map(r5)) } } },
    groupMembers: members, metadata: META,
  }
}

// ── Motors ──────────────────────────────────────────────────────────────────
// Measured on the library models: `tip` is where a wheel goes on, along the motor's own x.
const MOTORS = {
  n20: { variant: 'n20', tip: V(2.42, 0, 0.03) },
  metal_gear: { variant: 'metal_gear', tip: V(3.75, 0, 0.04) },
}

const SKETCH = JSON.parse(fs.readFileSync(`${root}public/presets/battle-robot-tracked.json`, 'utf8')).electronics.code

function build(slug, name, spec) {
  const pre = `battle-robot-${slug}`
  const objects = [], bonds = {}, attachments = {}, connections = {}
  const add = (o) => { objects.push(o); return o }
  const bond = (parent, child) => {
    const id = `${child.id}-bond`
    bonds[id] = { id, parentId: parent.id, childId: child.id, relativeMatrix: matrixOf(parent).invert().multiply(matrixOf(child)).toArray(), contactLocalNormal: null, contactLocalCenter: null }
  }
  const wire = (a, b) => { const id = `${pre}-wire-${Object.keys(connections).length + 1}`; connections[id] = { fromPinId: a, toPinId: b } }

  // Floor first: it is the robot's root, and carries its front and its profile.
  const { material: floorMaterial = 'plastic', color: floorColor = '#2b303a', y: fy, half: fh, z: fz = 0 } = spec.floor
  const floor = add({ id: `${pre}-1`, ...box('Chassis floor', [0, fy, fz], fh), color: floorColor, material: 'standard', visible: true, physics: { material: floorMaterial }, metadata: META, front: '-z', battleProfile: slug })
  const top = fy + fh[1]

  const parts = {}
  for (const [key, { name: n, color, material = 'aluminium', side, on, pieces }] of Object.entries(spec.body)) {
    parts[key] = add(solid(`${pre}-${key}`, n, color, material, side, pieces))
    // The hull is the frame everything else stands on: one hard hit on its mount must not shed the whole robot.
    // Same for all eight. What is bolted to it (deck, ramp, weapons, wheels) can still be knocked off.
    if (key === 'hull') parts[key].breakable = false
    bond(on ? parts[on] : floor, parts[key])
  }

  // A motor behind every wheel, its shaft through the side wall.
  const M = MOTORS[spec.motor.kind], sides = [[-1, 'Left'], [1, 'Right']], motors = { Left: [], Right: [] }
  const up = V(0, 1, 0)
  for (const [s, side] of sides) for (const [i, z] of spec.wheels.z.entries()) {
    const x = V(s, 0, 0), R = new THREE.Matrix4().makeBasis(x, up.clone().cross(x), up)          // own x out, own z up
    const q = new THREE.Quaternion().setFromRotationMatrix(R)
    const tip = V(s * spec.wheels.tip, spec.wheels.r, z), at = tip.clone().sub(M.tip.clone().applyQuaternion(q))
    const which = spec.wheels.z.length > 1 ? ` ${i ? 'rear' : 'front'}` : ''
    const motor = add({ id: `${pre}-motor-${side.toLowerCase()}-${i + 1}`, name: `${side}${which} drive motor`, type: 'motor_bo', variant: M.variant, gearRatio: spec.motor.gear,
      position: xyz(at), rotation: xyz(new THREE.Euler().setFromQuaternion(q)), scale: xyz(V(1, 1, 1)), color: '#556677', material: 'standard', visible: true,
      physics: { motor: spec.motor.rating }, metadata: META })
    bond(floor, motor)
    motors[side].push(motor)
    const qi = q.clone().invert(), out = s * spec.wheels.out
    const wheel = add({ id: `${pre}-wheel-${side.toLowerCase()}-${i + 1}`, name: `${side}${which} ${spec.wheels.name ?? 'wheel'}`, type: 'wheel',
      position: xyz(tip.clone().add(V(out, 0, 0))), rotation: xyz(V(0, 0, 0)), scale: xyz(V(1, 1, 1)), color: spec.wheels.color, material: 'standard', visible: true,
      wheelDiameter: spec.wheels.d ?? spec.wheels.r * 2, wheelWidth: spec.wheels.w, tyreColor: spec.wheels.tyre ?? '#1f2328', metadata: META,
      attach: { motorId: motor.id, position: xyz(V(out, 0, 0).applyQuaternion(qi)), quaternion: { x: qi.x, y: qi.y, z: qi.z, w: qi.w }, scale: { x: 1, y: 1, z: 1 } } })
    attachments[wheel.id] = motor.id
  }

  // Boards. The L298N stands on the floor; the ESP32 on the floor beside it, or on the shelf over the rear motors, away from the hits.
  const board = (id, n, type, at, rotY = 0) => add({ id: `${pre}-${id}`, name: n, type, position: xyz(V(...at)), rotation: xyz(V(0, rotY, 0)), scale: xyz(V(1, 1, 1)), color: '#556677', material: 'standard', visible: true, metadata: META })
  const esp = board('esp32', 'Brain (ESP32)', 'esp32', spec.esp.on ? spec.esp.at : [spec.esp.at[0], top + 0.68, spec.esp.at[1]], spec.esp.on ? 0 : Math.PI / 2)
  bond(spec.esp.on ? parts[spec.esp.on] : floor, esp)
  const drv = board('driver', 'Motor driver (L298N)', 'l298n', [spec.driver[0], top + 0.08, spec.driver[1]])
  bond(floor, drv)

  wire(`${drv.id}:5V`, `${esp.id}:VIN`); wire(`${esp.id}:GND1`, `${drv.id}:GND`)
  for (const [g, n] of [[25, 1], [26, 2], [27, 3], [33, 4]]) wire(`${esp.id}:GPIO${g}`, `${drv.id}:IN${n}`)
  for (const [side, a, b] of [['Left', 1, 2], ['Right', 3, 4]]) for (const m of motors[side]) { wire(`${drv.id}:OUT${a}`, `${m.id}:TERM_A`); wire(`${drv.id}:OUT${b}`, `${m.id}:TERM_B`) }

  // Weapons: the library's model, `size` × its own units, facing forward. All its pieces share one origin.
  for (const [k, w] of spec.weapons.entries()) {
    const entry = weaponById(w.id), model = JSON.parse(fs.readFileSync(`${root}public/presets/${entry.model.file}.json`, 'utf8')).objects
    const role = (o) => o.name.split(' - ').pop()
    const hubId = `${pre}-weapon-${k + 1}-${w.hub}`
    const made = model.map((o) => ({
      id: `${pre}-weapon-${k + 1}-${role(o)}`, name: `${entry.name} · ${o.name}`, type: 'csg', position: xyz(V(...w.at)), rotation: xyz(V(0, -Math.PI / 2, 0)),
      scale: xyz(V(w.size, w.size, w.size)), color: o.color, material: o.material, visible: true, metadata: META, physics: o.physics, geometryJSON: o.geometryJSON,
      weaponPart: role(o), ...(role(o) === w.hub ? { assemblyScale: r5(w.size / 0.5), weaponId: w.id } : { weaponAssembly: hubId }),
    }))
    const hub = made.find((o) => o.id === hubId)
    made.forEach(add)
    bond(parts[w.on], hub)
    for (const o of made) if (o !== hub) bond(hub, o)
  }

  if (objects.length > MAX_OBJECTS) throw new Error(`${slug}: ${objects.length} objects`)
  return {
    projectId: pre, name, version: '1.1', created: STAMP, modified: STAMP, objects,
    settings: { gridVisible: true, axesVisible: true },
    electronics: { connections, code: SKETCH, attachments, blocksJson: null, blocksCode: null, sensorValues: {} },
    surface: { patches: {} }, rigid: { bonds }, joints: { joints: {} }, robots: { blueprints: {} }, gears: { meshPairs: [] },
    physics: { version: 1, customGravity: -9.80665 },
  }
}

// ── The eight robots ────────────────────────────────────────────────────────
const JGA = { kind: 'metal_gear', gear: 120, rating: 'hightorque' }     // heavy: slow, strong
const N20 = { kind: 'n20', gear: 120, rating: 'standard' }              // medium
const N20_FAST = { kind: 'n20', gear: 48, rating: 'turbo' }             // light
const BIG_BOARDS = { esp: { at: [3, 0] }, driver: [-2.6, 0] }

/** One side of a tank track: belt with cleats, front idler, road rollers. The rear sprocket is a real driven wheel. */
function track(s, side) {
  const x = s * 7.6, y = 2.3, z = 5.2, r = 2.1, w = 1, out = []
  for (const [n, h] of [['bottom', y - r], ['top', y + r]]) out.push(box(`${side} track ${n}`, [x, h, 0], [w, 0.15, z]))
  for (const e of [-1, 1]) for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI
    out.push(box(`${side} track ${e < 0 ? 'front' : 'rear'} bend ${i + 1}`, [x, y + r * Math.cos(a), e * (z + r * Math.sin(a))], [w, 0.15, 0.46], [e * a, 0, 0]))
  }
  for (let i = 0; i < 8; i++) for (const [n, h] of [['lower', y - r - 0.08], ['upper', y + r + 0.12]]) out.push(box(`${side} track ${n} cleat ${i + 1}`, [x, n === 'lower' ? h + 0.08 : h, -4.9 + i * 1.4], [w + 0.08, 0.14, 0.18]))
  out.push(disc(`${side} front idler`, [x, y, -z], 1.95, 0.45))
  for (const [i, rz] of [-2.4, 0.1, 2.5].entries()) out.push(disc(`${side} road roller ${i + 1}`, [x, 1.2, rz], 0.95, 0.5))
  out.push(box(`${side} roller beam`, [s * 6.65, 1.4, 0], [0.55, 0.2, 5]))
  return out
}

const ROBOTS = {
  // MEDIUM. A full-width ramp gets under the other robot, the claws hold it, the pickaxe comes down on it.
  wedge: { name: 'Wedge Bot', motor: N20, wheels: { r: 2.4, z: [-3.7, 4.2], tip: 5.72, out: 0.45, w: 1.6, color: '#d6d3d1' }, ...BIG_BOARDS, esp: { at: [1.9, 0.4] }, driver: [-2.3, 0.4],
    floor: { y: 0.8, half: [4.7, 0.15, 5.4], z: 0.4 },
    body: {
      hull: { name: 'Hull armour', side: 'rear', color: '#374151', material: 'plastic', pieces: [
        ...pair((s, w) => box(`${w} side armour`, [s * 4.85, 2.25, 0.4], [0.18, 1.6, 5.5])),
        box('Front wall', [0, 2.25, -4.95], [4.7, 1.6, 0.15]), plate('Rear slope', 0, 4.7, [6.7, 0.75], [5.7, 3.8], 0.18)] },
      ramp: { name: 'Front wedge', side: 'front', color: '#ea580c', on: 'hull', pieces: [
        plate('Ramp plate', 0, 5.3, [-8.6, 0.25], [-4.9, 3.95], 0.18), box('Ramp base', [0, 0.45, -6.7], [5.1, 0.12, 1.7]),
        ...pair((s, w) => ({ ...piece('wedge')(`${w} ramp cheek`, [s * 5.2, 2.05, -6.75], [1.85, 1.8, 0.12], [0, Math.PI / 2, 0]) })),
        ...[-2.7, 2.7].map((x, i) => plate(`Ramp rib ${i + 1}`, x, 0.18, [-7.95, 1.15], [-5, 4.1], 0.14))] },
      deck: { name: 'Top armour deck', side: 'top', color: '#ea580c', material: 'plastic', on: 'hull', pieces: [
        box('Deck plate', [0, 4, 0.5], [5, 0.15, 5.4]), box('Engine cover', [0, 4.45, 3.6], [2.6, 0.35, 1.7]), ...[-1, 0, 1].map((i) => box(`Cooling slat ${i + 2}`, [0, 4.85, 3.6 + i], [2.2, 0.1, 0.25]))] },
      guards: { name: 'Side fender pair', side: 'top', color: '#1f2937', material: 'plastic', on: 'hull', pieces: pair((s, w) => [
        box(`${w} wheel guard`, [s * 5.95, 5.05, 0.3], [1.05, 0.12, 5]), plate(`${w} guard nose`, s * 5.95, 1.05, [-6.4, 3.9], [-4.65, 5.05], 0.12), plate(`${w} guard tail`, s * 5.95, 1.05, [5.25, 5.05], [6.7, 3.9], 0.12),
        box(`${w} guard web`, [s * 4.98, 4.5, 0.3], [0.12, 0.6, 4.9])]) },
      spoiler: { name: 'Rear spoiler', side: 'rear', color: '#fbbf24', on: 'deck', material: 'plastic', pieces: [
        plate('Spoiler blade', 0, 4.6, [4.6, 6.3], [6.4, 6.8], 0.12), ...pair((s, w) => box(`${w} spoiler post`, [s * 3.4, 5.3, 5.3], [0.14, 1.2, 0.45]))] },
    },
    weapons: [{ id: 'grabber-claws', hub: 'pivots', on: 'ramp', size: 0.42, at: [0, 0.25, -9.3] }, { id: 'pickaxe-sting', hub: 'base', on: 'deck', size: 1.1, at: [0, 4.15, -6.7] }] },

  // MEDIUM. An arrowhead body behind one big upright disc.
  'vertical-spinner': { name: 'Vertical Spinner Bot', motor: N20, wheels: { r: 2.4, z: [-3.4, 3.9], tip: 5.72, out: 0.45, w: 1.7, color: '#c4b5fd' }, esp: { at: [1.9, 0.3] }, driver: [-2.3, 0.3],
    floor: { y: 0.8, half: [4.7, 0.15, 5.2], z: 0.2 },
    body: {
      hull: { name: 'Hull armour', side: 'rear', color: '#6d28d9', pieces: [
        ...pair((s, w) => box(`${w} side armour`, [s * 4.85, 2.15, 0.2], [0.18, 1.5, 5.2])),
        box('Front wall', [0, 2.15, -5.1], [4.85, 1.5, 0.18]), box('Spinner block', [0, 1.7, -4.7], [1.3, 1, 0.4]),
        ...pair((s, w) => wall(`${w} tail plate`, 2.15, 1.5, [s * 4.85, 5.3], [s * 2.2, 7.4], 0.18)), box('Tail wall', [0, 2.15, 7.35], [2.3, 1.5, 0.18])] },
      deck: { name: 'Top armour deck', side: 'top', color: '#ede9fe', material: 'plastic', on: 'hull', pieces: [
        box('Deck plate', [0, 3.8, 0.1], [5, 0.15, 5.3]), box('Tail deck', [0, 3.8, 6.45], [2.3, 0.15, 1.05]), ...pair((s, w) => corner(`${w} tail corner`, 3.8, s * 2.3, 5.4, s * 2.6, 2.1, 0.15)),
        plate('Left cooling ramp', -2.6, 1.2, [-3.6, 4], [-0.4, 5], 0.12), box('Left intake', [-2.6, 4.4, 0.7], [1.2, 0.5, 1.1])] },
      skirts: { name: 'Front skirt pair', side: 'front', color: '#1e1b4b', on: 'hull', pieces: pair((s, w) => [
        plate(`${w} skirt`, s * 3.3, 1.95, [-8.3, 0.25], [-5.2, 3.2], 0.16), box(`${w} skirt web`, [s * 1.5, 1.1, -6.2], [0.12, 0.75, 1.1]), box(`${w} skirt side`, [s * 5.1, 1.1, -6.2], [0.12, 0.75, 1.1])]) },
      fins: { name: 'Tail fin pair', side: 'rear', color: '#a78bfa', on: 'deck', material: 'plastic', pieces: pair((s, w) => [
        box(`${w} fin`, [s * 4.3, 5.1, 4], [0.14, 1.15, 1.2], [0, 0, 0]), plate(`${w} fin brace`, s * 4.3, 0.14, [0.6, 4], [3.2, 6.1], 0.25)]) },
    },
    weapons: [{ id: 'vertical-spinner', hub: 'frame', on: 'hull', size: 0.65, at: [0, 0.42, -8.88] }, { id: 'hammer-saw', hub: 'base', on: 'deck', size: 0.8, at: [2.6, 3.95, -6.6] }] },

  // HEAVY. Eight-sided armour under a wide bar, with a second disc slung under the nose.
  'horizontal-spinner': { name: 'Horizontal Spinner Bot', motor: JGA, wheels: { r: 2.7, z: [-4.2, 4.2], tip: 7.1, out: 0.55, w: 1.9, color: '#93c5fd' }, ...BIG_BOARDS,
    floor: { y: 0.8, half: [6, 0.18, 6.2] },
    body: {
      hull: { name: 'Hull armour', side: 'rear', color: '#1d4ed8', pieces: [
        ...pair((s, w) => [box(`${w} side armour`, [s * 6.15, 2.6, 0], [0.22, 1.8, 5.6]),
          wall(`${w} front corner`, 2.6, 1.8, [s * 6.15, -5.5], [s * 3.4, -7.7], 0.22), wall(`${w} rear corner`, 2.6, 1.8, [s * 6.15, 5.5], [s * 3.4, 7.7], 0.22)]),
        box('Front wall', [0, 2.6, -7.65], [3.5, 1.8, 0.22]), box('Rear wall', [0, 2.6, 7.65], [3.5, 1.8, 0.22])] },
      deck: { name: 'Top armour deck', side: 'top', color: '#cbd5e1', material: 'plastic', on: 'hull', pieces: [
        box('Deck plate', [0, 4.57, 0], [6.35, 0.17, 5.5]),
        ...[[-1, 'Front'], [1, 'Rear']].flatMap(([e, n]) => [box(`${n} deck`, [0, 4.57, e * 6.7], [3.5, 0.17, 1.2]), ...pair((s, w) => corner(`${w} ${n.toLowerCase()} deck corner`, 4.57, s * 3.5, e * 5.5, s * 2.85, e * 2.4, 0.17))]), rod('Spinner turntable', [0, 4.76, -6.6], [1.5, 0.06, 1.5]),
        ...[0, 1, 2, 3, 4, 5].map((i) => { const a = (i / 6) * Math.PI * 2; return rod(`Turntable bolt ${i + 1}`, [1.3 * Math.cos(a), 4.84, -6.6 + 1.3 * Math.sin(a)], [0.12, 0.05, 0.12]) })] },
      boom: { name: 'Nose boom', side: 'front', color: '#1e3a8a', on: 'hull', pieces: [
        box('Boom plate', [0, 1.97, -9.45], [1.1, 0.22, 1.95]), rod('Boom end', [0, 1.97, -11.4], [0.9, 0.22, 0.9]),
        ...pair((s, w) => box(`${w} boom rib`, [s * 0.85, 2.32, -9.45], [0.18, 0.2, 1.8]))] },
      bumpers: { name: 'Side bumper pair', side: 'rear', color: '#f8fafc', on: 'hull', material: 'plastic', pieces: pair((s, w) => [
        bar(`${w} bumper bar`, [s * 9.3, 2.7, 0], 0.32, 6.4), ...[-6.3, 0, 6.3].map((z, i) => box(`${w} bumper arm ${i + 1}`, [s * (Math.abs(z) > 1 ? 7.3 : 7.8), 2.7, z], [Math.abs(z) > 1 ? 2.1 : 1.6, 0.2, 0.25]))]) },
    },
    weapons: [{ id: 'horizontal-bar-spinner', hub: 'bar', on: 'deck', size: 1.08, at: [0, 4.53, -6.6] }, { id: 'horizontal-disc-spinner', hub: 'disc', on: 'boom', size: 0.48, at: [0, 0.3, -11.4] }] },

  // MEDIUM. A forklift: long forks low in front, a cab and a counterweight behind.
  lifter: { name: 'Lifter Bot', motor: N20, wheels: { r: 2.5, z: [-3.6, 4], tip: 5.72, out: 0.5, w: 1.8, color: '#facc15' }, esp: { at: [1.9, 0.3] }, driver: [-2.3, 0.3],
    floor: { y: 0.8, half: [4.7, 0.15, 5.6] },
    body: {
      hull: { name: 'Hull armour', side: 'rear', color: '#ca8a04', pieces: [
        ...pair((s, w) => box(`${w} side armour`, [s * 4.87, 2.4, 0], [0.14, 1.7, 5.6])), box('Front wall', [0, 2.4, -5.6], [4.85, 1.7, 0.16]), box('Rear wall', [0, 2.4, 5.6], [4.85, 1.7, 0.14])] },
      deck: { name: 'Top armour deck', side: 'top', color: '#facc15', material: 'plastic', on: 'hull', pieces: [box('Deck plate', [0, 4.25, 0], [5, 0.15, 5.7]), ...pair((s, w) => box(`${w} step`, [s * 5.9, 5.15, 0.2], [1.05, 0.12, 5])), ...pair((s, w) => box(`${w} step web`, [s * 4.95, 4.75, 0.2], [0.12, 0.5, 4.9]))] },
      cab: { name: 'Operator cab', side: 'top', color: '#111827', on: 'deck', material: 'plastic', pieces: [
        ...pair((s, w) => [box(`${w} front post`, [s * 2.7, 6.2, 0.2], [0.18, 1.8, 0.18]), box(`${w} rear post`, [s * 2.7, 6.2, 3.6], [0.18, 1.8, 0.18])]),
        box('Cab roof', [0, 8.1, 1.9], [3.1, 0.14, 2.2]), box('Seat', [0, 4.9, 2.5], [1.2, 0.5, 0.9]), box('Seat back', [0, 6, 3.3], [1.2, 0.9, 0.15])] },
      weight: { name: 'Rear counterweight', side: 'rear', color: '#1f2937', material: 'plastic', on: 'hull', pieces: [
        box('Weight block', [0, 2.5, 6.4], [3.9, 1.3, 0.7]), ...pair((s, w) => rod(`${w} weight corner`, [s * 3.9, 2.5, 6.4], [0.7, 1.3, 0.7]))] },
      mast: { name: 'Fork carriage', side: 'front', color: '#4b5563', on: 'hull', pieces: [
        ...pair((s, w) => box(`${w} mast rail`, [s * 3.7, 3.4, -6.1], [0.3, 3.1, 0.35])), box('Mast top bar', [0, 4, -6.1], [4, 0.22, 0.3]), box('Carriage plate', [0, 1.5, -6.1], [3.5, 1, 0.3])] },
    },
    weapons: [{ id: 'lifter-forks', hub: 'mounts', on: 'mast', size: 0.42, at: [0, 0.15, -8.6] }, { id: 'hammer', hub: 'base', on: 'deck', size: 0.8, at: [0, 4.4, -6.85] }] },

  // LIGHT. A low dart: thin plastic shell, all nose.
  flipper: { name: 'Flipper Bot', motor: N20_FAST, wheels: { r: 1.9, z: [-3.2, 3.4], tip: 4.32, out: 0.4, w: 1.2, color: '#a5f3fc' }, esp: { on: 'hull', at: [0, 3.36, 3] }, driver: [0, -0.5],
    floor: { y: 0.78, half: [3.4, 0.1, 4.6], z: -0.1 },
    body: {
      hull: { name: 'Hull armour', side: 'front', color: '#0891b2', material: 'plastic', pieces: [
        ...pair((s, w) => box(`${w} side armour`, [s * 3.5, 2.35, -0.1], [0.15, 1.65, 4.7])), box('Front wall', [0, 2.35, -4.75], [3.5, 1.65, 0.15]), plate('Rear slope', 0, 3.4, [5.9, 0.75], [4.5, 4], 0.15),
        ...pair((s, w) => [plate(`${w} nose slope`, s * 2.85, 0.78, [-7.6, 0.25], [-4.7, 4.05], 0.12), box(`${w} nose keel`, [s * 2.85, 0.55, -5.8], [0.7, 0.1, 1.2])]),
        box('Flipper mount', [0, 0.42, -5.9], [0.6, 0.16, 1.3]), box('Controller shelf', [0, 2.6, 3], [3.4, 0.07, 1.25])] },
      deck: { name: 'Top armour deck', side: 'top', color: '#ecfeff', on: 'hull', material: 'plastic', pieces: [box('Deck plate', [0, 4.14, -0.1], [3.65, 0.14, 4.75]), box('Centre stripe', [0, 4.32, 1.9], [0.6, 0.06, 2.5])] },
      fins: { name: 'Swept fin pair', side: 'rear', color: '#164e63', on: 'deck', material: 'plastic', pieces: pair((s, w) => [
        plate(`${w} fin`, s * 3.2, 0.1, [1, 4.3], [4.6, 5.9], 0.5), wall(`${w} side strake`, 1.3, 0.35, [s * 3.6, -4.7], [s * 5.4, 0.1], 0.08), box(`${w} strake arm`, [s * 4.4, 1.3, 0.1], [1, 0.12, 0.3]), box(`${w} strake post`, [s * 3.68, 2.7, 0.1], [0.08, 1.6, 0.3])]) },
    },
    weapons: [{ id: 'flipper', hub: 'ram', on: 'hull', size: 0.5, at: [0, 0.15, -7.4] }, { id: 'pickaxe-sting', hub: 'base', on: 'deck', size: 0.85, at: [0, 4.28, -6.2] }] },

  // HEAVY. A wide slab behind a big toothed drum.
  drum: { name: 'Drum Bot', motor: JGA, wheels: { r: 2.7, z: [-4.1, 4.5], tip: 7.1, out: 0.55, w: 2, color: '#e7e5e4' }, ...BIG_BOARDS, esp: { at: [3, 0.2] }, driver: [-2.6, 0.2],
    floor: { y: 0.8, half: [6, 0.18, 6.4], z: 0.1 },
    body: {
      hull: { name: 'Hull armour', side: 'front', color: '#b91c1c', pieces: [
        ...pair((s, w) => box(`${w} side armour`, [s * 6.2, 2.6, 0.1], [0.2, 1.8, 6.4])), box('Front wall', [0, 2.6, -6.35], [6.2, 1.8, 0.26]), plate('Rear slope', 0, 6, [7.9, 0.8], [6.5, 4.3], 0.18),
        ...pair((s, w) => box(`${w} drum mount`, [s * 4.6, 1.9, -7.2], [0.35, 1.1, 0.8]))] },
      deck: { name: 'Top armour deck', side: 'top', color: '#7f1d1d', material: 'plastic', on: 'hull', pieces: [box('Deck plate', [0, 4.6, 0.1], [6.4, 0.2, 6.5]), box('Power hump', [0, 5.2, 3.6], [2.6, 0.45, 2.4]), plate('Hump slope', 0, 2.6, [0.1, 4.8], [1.4, 5.6], 0.14)] },
      fenders: { name: 'Fender set', side: 'top', color: '#1c1917', material: 'plastic', on: 'hull', pieces: pair((s, w) => [['front', -4.1], ['rear', 4.5]].flatMap(([n, z]) => [
        box(`${w} ${n} fender`, [s * 7.6, 5.7, z], [1.25, 0.18, 1.9]), plate(`${w} ${n} fender nose`, s * 7.6, 1.25, [z - 3.1, 4.4], [z - 1.8, 5.7], 0.18), plate(`${w} ${n} fender tail`, s * 7.6, 1.25, [z + 1.8, 5.7], [z + 3.1, 4.4], 0.18),
        box(`${w} ${n} fender web`, [s * 6.4, 5, z], [0.15, 0.85, 1.9])])) },
      pipes: { name: 'Exhaust set', side: 'rear', color: '#d6d3d1', on: 'deck', material: 'plastic', pieces: pair((s, w) => [0, 1].map((i) => bar(`${w} exhaust ${i + 1}`, [s * (3.4 + i * 1), 5.25, 4.4], 0.42, 3))) },
    },
    weapons: [{ id: 'drum-spinner', hub: 'cheeks', on: 'hull', size: 1, at: [0, 0.2, -10.55] }, { id: 'hammer', hub: 'base', on: 'deck', size: 1, at: [0, 4.8, -7.85] }] },

  // HEAVY. A tank: driven rear sprockets inside real track loops, sloped nose, turret.
  tracked: { name: 'Tracked Battle Bot', motor: JGA, wheels: { r: 2.3, d: 3.9, z: [5.2], tip: 7.1, out: 0.5, w: 1.5, color: '#a3a380', name: 'drive sprocket' }, ...BIG_BOARDS, esp: { at: [3, -1.5] }, driver: [-2.6, -1.5],
    floor: { y: 0.78, half: [5.9, 0.1, 7.2] },
    body: {
      hull: { name: 'Hull armour', side: 'front', color: '#4d7c0f', pieces: [
        ...pair((s, w) => box(`${w} side armour`, [s * 5.98, 2.65, 0], [0.12, 1.8, 7.2])), box('Rear wall', [0, 2.65, 7.2], [5.9, 1.8, 0.14]),
        plate('Lower nose', 0, 5.9, [-9, 2.5], [-7, 0.7], 0.14), plate('Upper nose', 0, 5.9, [-9, 2.5], [-5.9, 4.6], 0.16)] },
      deck: { name: 'Top armour deck and turret', side: 'top', color: '#365314', material: 'plastic', on: 'hull', pieces: [
        box('Deck plate', [0, 4.69, 0.7], [6.1, 0.14, 6.7]), rod('Turret ring', [0, 4.98, 2.8], [2.9, 0.18, 2.9]), box('Turret', [0, 5.8, 3.2], [2.4, 0.65, 2.1]),
        ...pair((s, w) => wall(`${w} turret cheek`, 5.8, 0.65, [s * 2.3, 1.2], [s * 1.1, 0.2], 0.2)), box('Turret face', [0, 5.8, 0.6], [1.2, 0.65, 0.6]), rod('Hatch', [0, 6.6, 3.4], [1.2, 0.18, 1.2])] },
      'left-track': { name: 'Left track and roller set', side: 'left', color: '#1f2328', material: 'plastic', on: 'hull', pieces: track(-1, 'Left') },
      'right-track': { name: 'Right track and roller set', side: 'right', color: '#1f2328', material: 'plastic', on: 'hull', pieces: track(1, 'Right') },
      guards: { name: 'Mudguard pair', side: 'top', color: '#4d7c0f', material: 'plastic', on: 'deck', pieces: pair((s, w) => [
        box(`${w} track guard`, [s * 7.3, 4.95, 0], [1.6, 0.1, 6.2]), plate(`${w} guard nose`, s * 7.3, 1.6, [-7.9, 3.9], [-6.1, 4.95], 0.1), plate(`${w} guard tail`, s * 7.3, 1.6, [6.1, 4.95], [7.9, 3.9], 0.1)]) },
      skirts: { name: 'Side skirt pair', side: 'rear', color: '#78716c', material: 'plastic', on: 'guards', pieces: pair((s, w) => [-3.9, 0, 3.9].map((z, i) => box(`${w} skirt plate ${i + 1}`, [s * 8.95, 4.1, z], [0.14, 0.9, 1.8]))) },
    },
    weapons: [{ id: 'crusher-jaw', hub: 'lower', on: 'hull', size: 0.65, at: [0, 0.6, -10.2] }, { id: 'hammer-saw', hub: 'base', on: 'deck', size: 0.75, at: [0, 4.83, -7.25] }] },

  // LIGHT. A buggy on big wheels: open cage, high belly, small weapons.
  'four-wheel': { name: 'Four-Wheel Battle Bot', motor: N20_FAST, wheels: { r: 2.5, z: [-3.4, 3.5], tip: 4.32, out: 0.6, w: 1.5, color: '#fde047' }, esp: { on: 'hull', at: [0, 3.96, 3] }, driver: [0, -0.5],
    floor: { y: 1.5, half: [3.3, 0.1, 4.5] },
    body: {
      hull: { name: 'Hull armour', side: 'front', color: '#65a30d', material: 'plastic', pieces: [
        ...pair((s, w) => box(`${w} side armour`, [s * 3.45, 3.02, 0], [0.15, 1.6, 4.6])), box('Front wall', [0, 3.02, -4.65], [3.45, 1.6, 0.15]), box('Rear wall', [0, 3.02, 4.65], [3.45, 1.6, 0.15]),
        box('Weapon mount', [0, 1.35, -4.8], [2.2, 0.55, 0.35]), box('Controller shelf', [0, 3.2, 3], [3.35, 0.07, 1.2])] },
      deck: { name: 'Bonnet and deck', side: 'top', color: '#a3e635', on: 'hull', material: 'plastic', pieces: [box('Deck plate', [0, 4.72, 0], [3.55, 0.1, 4.6]), box('Engine block', [0, 5.2, 3.5], [1.6, 0.4, 0.9]), ...[-0.9, 0, 0.9].map((x, i) => rod(`Air trumpet ${i + 1}`, [x, 5.9, 3.5], [0.28, 0.32, 0.28]))] },
      cage: { name: 'Roll cage', side: 'top', color: '#18181b', on: 'deck', material: 'plastic', pieces: [
        ...pair((s, w) => [box(`${w} cage post`, [s * 2.6, 6, 0.2], [0.13, 1.25, 0.13]), plate(`${w} cage brace`, s * 2.6, 0.13, [0.2, 7.2], [3.9, 4.8], 0.13), box(`${w} cage rail`, [s * 2.6, 7.25, 0.9], [0.13, 0.13, 0.8])]),
        box('Cage front bar', [0, 7.25, 0.2], [2.6, 0.13, 0.13]), box('Cage rear bar', [0, 7.25, 1.6], [2.6, 0.13, 0.13])] },
      bumper: { name: 'Bumper set', side: 'rear', color: '#27272a', on: 'hull', material: 'plastic', pieces: [
        rod('Rear bumper', [0, 2.2, 5.7], [0.26, 3.9, 0.26], [0, 0, Math.PI / 2]), ...pair((s, w) => [box(`${w} rear bumper arm`, [s * 2.4, 2.2, 5.1], [0.18, 0.18, 0.5]),
          box(`${w} nose bar`, [s * 2.9, 2.2, -5.2], [0.18, 0.18, 0.6]), rod(`${w} nose bumper`, [s * 3, 2.2, -5.8], [0.24, 0.75, 0.24], [0, 0, Math.PI / 2])])] },
    },
    weapons: [{ id: 'eggbeater', hub: 'supports', on: 'hull', size: 0.55, at: [0, 0.45, -7.35] }, { id: 'hammer', hub: 'base', on: 'deck', size: 0.65, at: [0, 4.82, -5.55] }] },
}

const TYPE = { light: 'Light', medium: 'Medium', heavy: 'Heavy' }
const cards = {}
for (const [slug, spec] of Object.entries(ROBOTS)) {
  const data = build(slug, spec.name, spec)
  // Triangle lists on one line: spread over lines they would be most of the file.
  const text = JSON.stringify(data, null, 2).replace(/"array": \[[^\]]*\]/g, (s) => s.replace(/\s+/g, ''))
  fs.writeFileSync(`${root}public/presets/battle-robot-${slug}.json`, (text + '\n').replace(/\r?\n/g, '\r\n'))
  // What the card says is what the battle works out from the saved file.
  const saved = JSON.parse(text)
  useSceneStore.setState({ objects: saved.objects })
  useRigidStore.setState({ bonds: saved.rigid.bonds })
  useElectronicsStore.setState({ attachments: saved.electronics.attachments })
  const s = computeRobotStats(saved.objects[0].id)
  cards[slug] = { type: TYPE[s.class], speed: Math.round(s.maxSpeed), health: s.armorMax + s.coreMax, weapons: saved.objects.filter((o) => o.weaponId).map((o) => weaponById(o.weaponId).name), parts: saved.objects.length, massKg: Math.round(s.mass * 10) / 10 }
  console.log(slug.padEnd(20), JSON.stringify(cards[slug]))
}
fs.writeFileSync(`${root}src/utils/battleRobotCards.json`, JSON.stringify(cards, null, 2) + '\n')
await vite.close()
process.exit(0)
