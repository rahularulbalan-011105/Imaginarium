// Stage 8 of the Battle Robots build: seats the Vertical Spinner Bot's spinner on its nose.
//
//   node tools/presets/fit-library-electronics.mjs     (stage 6)
//   node tools/presets/seat-vertical-spinner.mjs       (this; running it twice changes nothing)
//   node tools/presets/capture-battle-fixtures.cjs vertical-spinner        (needs `npm run dev`)
//   node tools/thumbs/render-preset-thumbs.cjs battle-robot-vertical-spinner
//
// "Add to robot" stood the spinner on the floor two units ahead of the body, held by nothing.
// Here the back of its frame is let into the front of the body, across the joint between the
// chassis floor and the front armour, and the disc is high enough for its teeth to clear the floor.
// Do not sink it deeper: the teeth pass 0.13 in front of the armour.
// Only position and the bond change: the model and its size are the library's own.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'

const file = fileURLToPath(new URL('../../public/presets/battle-robot-vertical-spinner.json', import.meta.url))
const body = JSON.parse(fs.readFileSync(file, 'utf8'))
const SINK = 0.1            // how far the frame goes into the body
const FRAME_BOTTOM = 0.9    // the chassis floor's edge runs from 0.7 to 1.1
const r5 = (n) => Math.round(n * 1e5) / 1e5 || 0
const matrixOf = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
  new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
const boxOf = (o) => new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(new Float32Array(o.geometryJSON.data.attributes.position.array), 3).applyMatrix4(matrixOf(o)))

const hull = body.objects.find((o) => o.name === 'Hull armour')
const frame = body.objects.find((o) => o.weaponId === 'vertical-spinner')
const parts = body.objects.filter((o) => o === frame || o.weaponAssembly === frame.id)
const at = boxOf(frame), dy = FRAME_BOTTOM - at.min.y, dz = boxOf(hull).min.z + SINK - at.max.z
for (const o of parts) { o.position.y = r5(o.position.y + dy); o.position.z = r5(o.position.z + dz) }

const byId = new Map(body.objects.map((o) => [o.id, o]))
const bond = Object.values(body.rigid.bonds).find((b) => b.childId === frame.id)
bond.relativeMatrix = matrixOf(byId.get(bond.parentId)).invert().multiply(matrixOf(frame)).toArray()
console.log(parts.length, 'parts moved: up', r5(dy), ', back', r5(dz))

const text = JSON.stringify(body, null, 2).replace(/"array": \[[^\]]*\]/g, (s) => s.replace(/\s+/g, ''))
fs.writeFileSync(file, (text + '\n').replace(/\r?\n/g, '\r\n'))
