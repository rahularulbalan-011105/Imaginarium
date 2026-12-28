// Stage 7 of the Battle Robots build: stands weapons on the part of the robot that carries them.
//
//   node tools/presets/fit-library-electronics.mjs     (stage 6)
//   node tools/presets/seat-weapons.mjs                (this; running it twice changes nothing)
//   node tools/presets/capture-battle-fixtures.cjs <name>       (needs `npm run dev`)
//   node tools/thumbs/render-preset-thumbs.cjs battle-robot-<name>
//
// "Add to robot" left these weapons in the air or on the floor just ahead of the body.
// Wedge Bot
//   Lifter Forks  its base plate reaches back through the wedge's lip.
//   Crusher Jaw   level at the top of the wedge, its heel let into the front edge of the deck, which holds it.
// Tracked Battle Bot
//   Lifter Forks  its brackets are set into the foot of the sloped nose.
//   Hammer        its base stands flat on the deck, between the turret and the front edge.
// Only position, rotation and bonds change: the models and their size are the library's own.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'

const r5 = (n) => Math.round(n * 1e5) / 1e5 || 0
const xyz = (v) => ({ x: r5(v.x), y: r5(v.y), z: r5(v.z) })
const matrixOf = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
  new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
const boxOf = (o) => new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(new Float32Array(o.geometryJSON.data.attributes.position.array), 3).applyMatrix4(matrixOf(o)))

const FORWARD = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2)   // weapons are modelled facing +x

/** Put the back bottom edge of a weapon's base at `y`, `z`, level and facing forward, bolted to `holder`. All its parts share one origin. */
function seat(body, weaponId, holder, y, z) {
  const hub = body.objects.find((o) => o.weaponId === weaponId)
  const parts = body.objects.filter((o) => o === hub || o.weaponAssembly === hub.id)
  const level = { position: { x: 0, y: 0, z: 0 }, rotation: xyz(new THREE.Euler().setFromQuaternion(FORWARD)), scale: hub.scale, geometryJSON: hub.geometryJSON }
  const base = boxOf(level)
  for (const o of parts) { o.position = xyz(new THREE.Vector3(0, y - base.min.y, z - base.max.z)); o.rotation = { ...level.rotation } }
  // Bolted to the part it stands on, not to the chassis floor behind it.
  const byId = new Map(body.objects.map((o) => [o.id, o])), ids = new Set(parts.map((o) => o.id))
  for (const b of Object.values(body.rigid.bonds)) {
    if (!ids.has(b.childId)) continue
    if (!ids.has(b.parentId)) b.parentId = holder.id
    b.relativeMatrix = matrixOf(byId.get(b.parentId)).invert().multiply(matrixOf(byId.get(b.childId))).toArray()
  }
  const box = parts.reduce((b, o) => b.union(boxOf(o)), new THREE.Box3())
  console.log(weaponId, parts.length, 'parts, z', r5(box.min.z), 'to', r5(box.max.z), ', y', r5(box.min.y), 'to', r5(box.max.y))
  return box
}

const ROBOTS = {
  wedge(body) {
    const LIP_OVERLAP = 0.6      // the whole depth of the lip
    const JAW_SINK = 0.05        // how far the jaw's heel goes into the deck's edge, and its base into the wedge
    const front = body.objects.find((o) => o.name === 'Front wedge and lip')
    const deck = body.objects.find((o) => o.name === 'Top armour deck')
    seat(body, 'lifter-forks', front, 0.12, boxOf(front).min.z + LIP_OVERLAP)
    seat(body, 'crusher-jaw', deck, boxOf(front).max.y - JAW_SINK, deck.position.z - deck.scale.z + JAW_SINK)
    // Bolted to the hull they sit on. Bolted to the chassis floor, which they do not touch, the arena
    // joins them to everything inside their shared outline, the jaw included.
    const hull = body.objects.find((o) => o.name === 'Hull armour'), guards = body.objects.find((o) => o.name === 'Wheel guard pair')
    const bond = Object.values(body.rigid.bonds).find((b) => b.childId === guards.id)
    bond.parentId = hull.id
    bond.relativeMatrix = matrixOf(hull).invert().multiply(matrixOf(guards)).toArray()
  },
  tracked(body) {
    const NOSE_OVERLAP = 1       // the brackets stand in from the edge of their plate, so the plate goes further under
    const TURRET_GAP = 1.1       // leaves 0.4 of deck in front of the hammer's base
    const hull = body.objects.find((o) => o.name === 'Hull armour')
    const top = body.objects.find((o) => o.name === 'Top armour deck and turret')
    const part = (n) => top.groupMembers.find((p) => p.name === n)
    const deck = part('Top armour deck'), turret = part('Turret')
    seat(body, 'lifter-forks', hull, 0.12, boxOf(hull).min.z + NOSE_OVERLAP)
    seat(body, 'hammer', top, deck.position.y + deck.scale.y, turret.position.z - turret.scale.z - TURRET_GAP)
  },
}

for (const [slug, seatAll] of Object.entries(ROBOTS)) {
  const file = fileURLToPath(new URL(`../../public/presets/battle-robot-${slug}.json`, import.meta.url))
  const body = JSON.parse(fs.readFileSync(file, 'utf8'))
  console.log(slug)
  seatAll(body)
  const text = JSON.stringify(body, null, 2).replace(/"array": \[[^\]]*\]/g, (s) => s.replace(/\s+/g, ''))
  fs.writeFileSync(file, (text + '\n').replace(/\r?\n/g, '\r\n'))
}
