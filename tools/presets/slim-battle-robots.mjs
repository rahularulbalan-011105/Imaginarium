// Stage 5 of the Battle Robots build: no starter has more than 24 objects, counted as
// plainly as possible (every mesh in the file, weapon pieces included).
//
//   node tools/presets/merge-tracked.mjs            (stage 4)
//   node tools/presets/slim-battle-robots.mjs       (this; running it twice changes nothing)
//   node tools/presets/capture-battle-fixtures.cjs  (needs `npm run dev`)
//
// Weapons, electronics and the motor behind every wheel are never touched. What goes:
//   drop   trim that does nothing (deck screws, hub caps, lights)
//   join   neighbouring body pieces become ONE solid, saved the way the editor's Group
//          saves it (type csg + groupMembers), so Ungroup gives the pieces back
//   fixed  tracked bot only: the middle road wheel of each track becomes a plain roller
//          inside the track part, and its motor comes out
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { createServer } from 'vite'

export const MAX_OBJECTS = 24
const root = fileURLToPath(new URL('../../', import.meta.url))
const STAMP = '2026-12-21T00:00:00.000Z'

const SCREWS = /^Deck screw \d$/, CAPS = /wheel hub cap$/, LIGHT = /^Status light$/
const WALLS = '(Left|Right) side armour|Front wall|Rear wall'
const hull = (more = '', n = 4) => ({ key: 'hull', name: 'Hull armour', match: new RegExp(`^(${WALLS}${more})$`), n })
const PLAN = {
  wedge: { drop: [SCREWS, CAPS, LIGHT], join: [
    hull('|Rear slope', 5),
    { key: 'front-wedge', name: 'Front wedge and lip', match: /^(Front wedge|Wedge lip)$/, n: 2 },
    { key: 'guards', name: 'Wheel guard pair', match: /^(Left|Right) (wheel guard|deck stripe)$/, n: 4 },
  ] },
  'vertical-spinner': { drop: [SCREWS, CAPS, LIGHT], join: [
    hull(), { key: 'skirts', name: 'Front skirt pair', match: /^(Left|Right) front skirt$/, n: 2 },
  ] },
  'horizontal-spinner': { drop: [SCREWS, CAPS], join: [hull()] },
  lifter: { drop: [SCREWS, CAPS], join: [hull()] },
  flipper: { drop: [SCREWS, CAPS, LIGHT], join: [
    hull(), { key: 'wedges', name: 'Front wedge pair', match: /^(Left|Right) front wedge$/, n: 2 },
  ] },
  drum: { drop: [SCREWS, CAPS], join: [hull()] },
  tracked: { drop: [SCREWS, LIGHT, /roller cap$/, /^Camera lens$/], fixed: /^(Left|Right) road wheel 2$/, join: [
    { key: 'deck', name: 'Top armour deck and turret', match: /^(Top armour deck and turret|Turret dome)$/, n: 2 },
    { key: 'left-track', name: 'Left track and roller set', match: /^Left (track and roller set|road wheel 2)$/, n: 2 },
    { key: 'right-track', name: 'Right track and roller set', match: /^Right (track and roller set|road wheel 2)$/, n: 2 },
  ] },
  'four-wheel': { drop: [SCREWS, CAPS, LIGHT, /headlight$/], join: [
    hull('|Nose armour|Cabin armour', 6),
    { key: 'front-bumper', name: 'Front bumper', match: /^Front (left |right )?bumper( mount)?$/, n: 3 },
    { key: 'rear-bumper', name: 'Rear bumper', match: /^Rear (left |right )?bumper( mount)?$/, n: 3 },
    { key: 'windows', name: 'Window pair', match: /^(Left|Right) window$/, n: 2 },
    { key: 'roll-bar', name: 'Roll bar', match: /^(Roll bar|(Left|Right) roll bar post)$/, n: 3 },
  ] },
}

// geometryFactory imports a JSON font, which only Vite resolves.
const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' })
const { createGeometry } = await vite.ssrLoadModule('/src/utils/geometryFactory.js')

const matrixOf = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
  new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
const round = (v) => Math.round(v * 1e5) / 1e5
const attr = (array) => ({ itemSize: 3, type: 'Float32Array', array, normalized: false })
const flat = (o) => (o.groupMembers ? o.groupMembers.flatMap(flat) : [o])

/** Take parts out, with everything that points at them. */
function remove(body, ids) {
  for (const b of Object.values(body.rigid.bonds)) {
    if (ids.has(b.parentId) && !ids.has(b.childId)) throw new Error(`${b.childId} is attached to ${b.parentId}`)
  }
  const drop = (rec, hit) => { for (const [k, v] of Object.entries(rec)) if (hit(k, v)) delete rec[k] }
  drop(body.rigid.bonds, (_, b) => ids.has(b.childId))
  drop(body.electronics.attachments, (k, v) => ids.has(k) || ids.has(v))
  drop(body.electronics.connections, (_, c) => [c.fromPinId, c.toPinId].some((p) => ids.has(p.split(':')[0])))
  body.objects = body.objects.filter((o) => !ids.has(o.id))
}

function join(body, slug, g) {
  const members = body.objects.filter((o) => g.match.test(o.name))
  if (members.length !== g.n) throw new Error(`${slug} ${g.name}: found ${members.length} pieces, expected ${g.n}`)
  const pieces = members.flatMap(flat), pos = [], nor = []
  for (const p of pieces) {
    let geo = createGeometry(p.type)
    if (geo.index) geo = geo.toNonIndexed()
    geo.applyMatrix4(matrixOf(p))
    pos.push(...geo.attributes.position.array)
    nor.push(...geo.attributes.normal.array)
  }
  const c = new THREE.Box3().setFromArray(pos).getCenter(new THREE.Vector3())
  const off = [round(c.x), round(c.y), round(c.z)]
  const id = `battle-robot-${slug}-${g.key}`
  const part = {
    id, name: g.name, type: 'csg', position: { x: off[0], y: off[1], z: off[2] }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    color: members[0].color, material: members[0].material, visible: true,
    geometryJSON: {
      metadata: { version: 4.6, type: 'BufferGeometry', generator: 'BufferGeometry.toJSON' }, uuid: id, type: 'BufferGeometry',
      data: { attributes: { position: attr(pos.map((v, i) => round(v - off[i % 3]))), normal: attr(nor.map(round)) } },
    },
    groupMembers: pieces,
    metadata: { createdAt: STAMP, updatedAt: STAMP },
  }
  const at = body.objects.indexOf(members[0]), base = body.objects[0]
  remove(body, new Set(members.map((m) => m.id)))
  body.objects.splice(at, 0, part)
  body.rigid.bonds[`${id}-bond`] = {
    id: `${id}-bond`, parentId: base.id, childId: id,
    relativeMatrix: matrixOf(base).invert().multiply(matrixOf(part)).toArray(), contactLocalNormal: null, contactLocalCenter: null,
  }
}

for (const [slug, plan] of Object.entries(PLAN)) {
  const file = `${root}public/presets/battle-robot-${slug}.json`
  const body = JSON.parse(fs.readFileSync(file, 'utf8')), before = body.objects.length
  if (before <= MAX_OBJECTS) { console.log(slug, 'already', before); continue }
  remove(body, new Set(body.objects.filter((o) => plan.drop.some((r) => r.test(o.name))).map((o) => o.id)))
  for (const w of body.objects.filter((o) => plan.fixed?.test(o.name))) {
    const motor = w.attach.motorId
    // Same place, diameter and width as the wheel it was, as a round bar across the track.
    const roller = { ...w, name: w.name.replace('road wheel 2', 'middle roller'), type: 'cylinder', rotation: { x: 0, y: 0, z: Math.PI / 2 },
      scale: { x: w.wheelDiameter / 2, y: w.wheelWidth / 2, z: w.wheelDiameter / 2 }, color: w.tyreColor }
    for (const k of ['attach', 'wheelDiameter', 'wheelWidth', 'tyreColor']) delete roller[k]
    delete body.electronics.attachments[w.id]
    remove(body, new Set([motor]))
    Object.assign(w, { groupMembers: [roller] })
  }
  for (const g of plan.join) join(body, slug, g)
  if (body.objects.length > MAX_OBJECTS) throw new Error(`${slug}: still ${body.objects.length}`)
  // Triangle lists on one line: spread over lines they would be most of the file.
  const text = JSON.stringify(body, null, 2).replace(/"array": \[[^\]]*\]/g, (s) => s.replace(/\s+/g, ''))
  fs.writeFileSync(file, (text + '\n').replace(/\r?\n/g, '\r\n'))
  console.log(slug, before, '->', body.objects.length)
}
await vite.close()
process.exit(0)
