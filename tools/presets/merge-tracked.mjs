// Stage 4 of the Battle Robots build: joins the Tracked Bot's same-coloured body pieces
// into solid parts, so the robot is 24 components instead of 36.
//
//   node tools/presets/make-battle-robots.mjs
//   node tools/presets/upgrade-drivetrain.mjs
//   node tools/presets/upgrade-battle-robots.cjs [slug]      (needs `npm run dev`)
//   node tools/presets/merge-tracked.mjs
//
// Every triangle stays where it was, so the shape and the weight do not change. A joined
// part is saved the way the editor's Group saves one (type csg + groupMembers), so
// Ungroup gives the original pieces back. Running it twice changes nothing.
//
// Pieces are joined only where the result is a compact shape: the battle server treats a
// part as a box when it decides what a hit landed on (src/combat/partModel.js).
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const file = root + 'public/presets/battle-robot-tracked.json'
const STAMP = '2026-12-21T00:00:00.000Z'

// The names matter. "track" makes a hit on it slow the robot down (isTyre in
// src/combat/partRules.js), as it did for the separate pieces; "roller" and "guard" keep it
// from being counted as another wheel (WHEEL_FITTING in src/combat/wheelSpec.js).
const GROUPS = [
  { key: 'hull', name: 'Hull armour', match: /^(Left side armour|Right side armour|Front wall|Rear wall|Front glacis)$/, n: 5 },
  { key: 'guards', name: 'Track guard pair', match: /^(Left|Right) track guard$/, n: 2 },
  { key: 'deck', name: 'Top armour deck and turret', match: /^(Top armour deck|Sensor turret)$/, n: 2 },
  { key: 'left-track', name: 'Left track and roller set', match: /^Left (track (top|bottom|front roller|rear roller)|(top|bottom) cleat \d)$/, n: 22 },
  { key: 'right-track', name: 'Right track and roller set', match: /^Right (track (top|bottom|front roller|rear roller)|(top|bottom) cleat \d)$/, n: 22 },
]

const body = JSON.parse(fs.readFileSync(file, 'utf8'))
if (body.objects.some((o) => o.id === 'battle-robot-tracked-hull')) { console.log('already joined'); process.exit(0) }

// geometryFactory imports a JSON font, which only Vite resolves.
const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' })
const { createGeometry } = await vite.ssrLoadModule('/src/utils/geometryFactory.js')

const matrixOf = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
  new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
const round = (v) => Math.round(v * 1e5) / 1e5

const base = body.objects[0]
const toBase = matrixOf(base).invert()
for (const g of GROUPS) {
  const members = body.objects.filter((o) => g.match.test(o.name))
  if (members.length !== g.n) throw new Error(`${g.name}: found ${members.length} pieces, expected ${g.n}`)
  const pos = [], nor = []
  for (const m of members) {
    let geo = createGeometry(m.type)
    if (geo.index) geo = geo.toNonIndexed()
    geo.applyMatrix4(matrixOf(m))
    pos.push(...geo.attributes.position.array)
    nor.push(...geo.attributes.normal.array)
  }
  const box = new THREE.Box3().setFromArray(pos), c = box.getCenter(new THREE.Vector3())
  const position = { x: round(c.x), y: round(c.y), z: round(c.z) }
  const off = [position.x, position.y, position.z]
  const attr = (array) => ({ itemSize: 3, type: 'Float32Array', array, normalized: false })
  const id = `battle-robot-tracked-${g.key}`
  // The joined colour is the biggest piece's: the belt's, not its cleats'.
  const lead = members.find((m) => !/cleat/.test(m.name))
  const part = {
    id, name: g.name, type: 'csg', position, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    color: lead.color, material: lead.material, visible: true,
    geometryJSON: {
      metadata: { version: 4.6, type: 'BufferGeometry', generator: 'BufferGeometry.toJSON' }, uuid: id, type: 'BufferGeometry',
      data: { attributes: { position: attr(pos.map((v, i) => round(v - off[i % 3]))), normal: attr(nor.map(round)) } },
    },
    groupMembers: members,
    metadata: { createdAt: STAMP, updatedAt: STAMP },
  }
  const gone = new Set(members.map((m) => m.id))
  const at = body.objects.findIndex((o) => gone.has(o.id))
  body.objects = body.objects.flatMap((o, i) => (i === at ? [part] : gone.has(o.id) ? [] : [o]))
  for (const [k, b] of Object.entries(body.rigid.bonds)) {
    if (gone.has(b.parentId)) throw new Error(`${b.childId} is attached to a joined piece`)
    if (gone.has(b.childId)) delete body.rigid.bonds[k]
  }
  body.rigid.bonds[`${id}-bond`] = {
    id: `${id}-bond`, parentId: base.id, childId: id,
    relativeMatrix: toBase.clone().multiply(matrixOf(part)).toArray(), contactLocalNormal: null, contactLocalCenter: null,
  }
  console.log(`${g.name}: ${members.length} pieces, ${pos.length / 9} triangles`)
}
await vite.close()
// Triangle lists on one line: spread over lines they would be most of the file.
const text = JSON.stringify(body, null, 2).replace(/"array": \[[^\]]*\]/g, (s) => s.replace(/\s+/g, ''))
fs.writeFileSync(file, (text + '\n').replace(/\r?\n/g, '\r\n'))
console.log('objects:', body.objects.length)
process.exit(0)
