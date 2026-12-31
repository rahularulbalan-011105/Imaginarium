// The Battle Robots line-up (docs: BATTLE-ROBOTS.md, corrections 1 and 2).
//
//   node tools/presets/rebuild-battle-robots.mjs [slug,slug]   (writes public/presets/battle-robot-*.json)
//   node tools/presets/capture-battle-fixtures.cjs [slug]       (needs a dev server: the server's copies)
//   node tools/thumbs/render-preset-thumbs.cjs battle-robot-<slug>
//
// Eight robots that play differently because of REAL parts, not hidden bonuses:
//   motor     obj.physics.motor on every drive motor (utils/motors.js): High-torque ×0.7, Standard, Geared turbo ×1.4
//   material  obj.physics.material on every body shape (combat/buildMaterials.js): plastic or aluminium
//   size      the body is drawn here, and its plates are made thicker or thinner until the robot
//             weighs its target (`kg`); health comes from that same plating (CombatStats.blockStrength)
// Weapons sit where they hit (correction 2): spinners, drums, eggbeaters, flippers, forks and claws low on
// the front, sticking out past the body; hammers, pickaxes and the hammer saw at the front edge of the top.
//
// Re-runnable: the wheels, motors, boards, wiring and sketch of each robot, and every weapon model, are read
// from commit a330b27 (the robots before this rebuild), so running it twice gives the same files. Weapon parts
// keep the library's own model, size (the 0.5 import scale), tags and bonds exactly as "Add to robot" leaves
// them (utils/mergePreset.js): every piece bonded to the weapon's hub, the hub bonded to the part it stands on.
import fs from 'node:fs'
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { createServer } from 'vite'
import { matrixOf, relMatrix, boxOf, weaponParts, unionBox, writeProject, r5, xyz } from './battle-geom.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const SOURCE = 'a330b27'
const STAMP = '2026-12-21T00:00:00.000Z'
const HALF_PI = Math.PI / 2
const DARK = '#2b303a', STEEL = '#c3cad3', TYRE = '#1f2328'

const fromGit = (path) => JSON.parse(execSync(`git show ${SOURCE}:${path}`, { cwd: root, maxBuffer: 64 << 20 }).toString())
const SLUGS = ['wedge', 'vertical-spinner', 'horizontal-spinner', 'lifter', 'flipper', 'drum', 'tracked', 'four-wheel']
const OLD = Object.fromEntries(SLUGS.map((s) => [s, fromGit(`public/presets/battle-robot-${s}.json`)]))

// Every weapon a robot can carry, as one of the old robots carried it (the library's model at 0.5).
const TEMPLATE = {}
/** The names the lobby shows. */
export const TEMPLATE_LABEL = {
  'drum-spinner': 'Drum spinner', hammer: 'Hammer', 'horizontal-bar-spinner': 'Bar spinner', 'lifter-forks': 'Lifter forks', 'hammer-saw': 'Hammer saw',
  eggbeater: 'Eggbeater', flipper: 'Flipper', 'vertical-spinner': 'Vertical spinner', 'pickaxe-sting': 'Pickaxe sting', 'grabber-claws': 'Grabber claws',
}
for (const d of Object.values(OLD)) for (const hub of d.objects.filter((o) => o.weaponId)) TEMPLATE[hub.weaponId] ??= weaponParts(d.objects, hub.weaponId)

// geometryFactory imports a JSON font, which only Vite resolves; the mass code is the game's own.
const vite = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true }, appType: 'custom' })
const { createGeometry } = await vite.ssrLoadModule('/src/utils/geometryFactory.js')
const { combatTotalMass, isSolidPart, plasticKg } = await vite.ssrLoadModule('/src/managers/physics/MassCalculator.js')
const { effectiveBuildMaterial } = await vite.ssrLoadModule('/src/combat/buildMaterials.js')
const { battleSpeed, motorSpeedOf } = await vite.ssrLoadModule('/src/combat/battleSpec.js')
const { HP_SCALE, CORE_HP, FRAME_HP, HP_PER_BLOCK_KG, MAX_ARMOR_HP } = await vite.ssrLoadModule('/src/combat/CombatStats.js')

// ── Shapes ───────────────────────────────────────────────────────────────────
const vec = ([x, y, z]) => ({ x: r5(x), y: r5(y), z: r5(z) })
const shape = (type, name, at, scale, color, rotation = [0, 0, 0]) => ({ name, type, position: vec(at), rotation: vec(rotation), scale: vec(scale), color, material: 'standard', visible: true })
/** Full width / height / length; a shape at scale 1 is 2 units across. */
const box = (name, at, [w, h, d], color) => shape('box', name, at, [w / 2, h / 2, d / 2], color)
/** Slope whose low edge points to the front (−Z). */
const wedge = (name, at, [w, h, d], color, back = false) => shape('wedge', name, at, [d / 2, h / 2, w / 2], color, [0, back ? -HALF_PI : HALF_PI, 0])
const TURN = { x: [0, 0, HALF_PI], y: [0, 0, 0], z: [HALF_PI, 0, 0] }
const cyl = (name, at, radius, length, axis, color) => shape('cylinder', name, at, [radius, length / 2, radius], color, TURN[axis])

const attr = (array) => ({ itemSize: 3, type: 'Float32Array', array, normalized: false })
/** Pieces joined into ONE solid, saved the way the editor's Group saves it (csg + groupMembers). */
function group(id, name, pieces, color = pieces[0].color) {
  const pos = [], nor = []
  for (const p of pieces) {
    let geo = createGeometry(p.type)
    if (geo.index) geo = geo.toNonIndexed()
    geo.applyMatrix4(matrixOf(p))
    pos.push(...geo.attributes.position.array)
    nor.push(...geo.attributes.normal.array)
  }
  const c = new THREE.Box3().setFromArray(pos).getCenter(new THREE.Vector3())
  const off = [r5(c.x), r5(c.y), r5(c.z)]
  return {
    id, name, type: 'csg', position: { x: off[0], y: off[1], z: off[2] }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    color, material: 'standard', visible: true,
    geometryJSON: {
      metadata: { version: 4.6, type: 'BufferGeometry', generator: 'BufferGeometry.toJSON' }, uuid: id, type: 'BufferGeometry',
      data: { attributes: { position: attr(pos.map((v, i) => r5(v - off[i % 3]))), normal: attr(nor.map(r5)) } },
    },
    groupMembers: pieces.map((p, i) => ({ id: `${id}-m${i + 1}`, ...p, metadata: { createdAt: STAMP, updatedAt: STAMP } })),
  }
}
const SIDES = [['Left', -1], ['Right', 1]]

// ── The robots ───────────────────────────────────────────────────────────────
// Each body is a function of `k`, the plate thickness: the script finds the k that gives the robot its weight.
// Robots are drawn facing −Z on the floor (y = 0). The chassis floor is 0.4 thick, its underside 0.7 up.
// `wheel`: x of the wheel centres, z of the front and rear axle. `weapons`: where each one goes
//   front  { face: z of the holder's front face, sink: how far its back goes into the holder, x, y: height of its foot }
//   deck   { edge: z where the front of its base stands, top: the deck's top, x }
const FLOOR_TOP = 1.1

const ROBOTS = {
  // THE BEST: a strong all-rounder. Aluminium hull on two tracks, a drum low in front, a hammer on the nose of the deck.
  tracked: {
    kg: 40, material: 'aluminium', motor: 'standard', type: 'Best all-rounder',
    blurb: 'An aluminium tank on tracks: a drum spinner in front and a hammer on its nose. Strong all round.',
    weapons: ['drum-spinner', 'hammer'],
    wheel: { x: 5.6, z: [-3.4, 3.4] },
    body(k, b) {
      const hw = 4.4, hl = 7, t = 0.35 * k, h = 2.0, top = FLOOR_TOP + h, nose = 1.6
      const hull = '#4d7c0f', deck = '#365314'
      b.floor([2 * hw, 0.25, 2 * hl], { name: 'Chassis floor and hull', color: hull, pieces: [
        ...SIDES.map(([s, x]) => box(`${s} side armour`, [x * (hw - t / 2), FLOOR_TOP + h / 2, 0], [t, h, 2 * hl], hull)),
        box('Rear wall', [0, FLOOR_TOP + h / 2, hl - t / 2], [2 * hw - 2 * t, h, t], hull),
        box('Front wall', [0, FLOOR_TOP + h / 2, -hl + t / 2], [2 * hw - 2 * t, h, t], hull),
        // skirts over the outside of the tracks: hits land on armour, not on the belts
        ...SIDES.map(([s, x]) => box(`${s} track skirt`, [x * (6.75 + t / 2), 2.2, 0], [t, 3.2, 2 * (hl - 2.0) + 3.2], hull)),
        ...SIDES.map(([s, x]) => box(`${s} skirt bracket`, [x * (hw + 1.2), top - 0.15, -1.5], [2.6, 0.3, 1.2], hull)),
      ] })
      b.espY = top - 0.72
      b.add(group('deck', 'Top armour deck and turret', [
        box('Top armour deck', [0, top + t / 2, -nose / 2], [2 * hw, t, 2 * hl + nose], deck),
        cyl('Turret', [0, top + t + 0.35, 3.2], 1.4, 0.7, 'y', deck),
      ]))
      for (const [s, x] of SIDES) b.add(track(`${s} track and roller set`, s.toLowerCase() + '-track', x * 5.6, hl - 2.0, k))
      return {
        drum: { at: 'front', face: -hl, sink: 0.3, x: 0, y: 0.15, holder: 'Chassis floor and hull' },
        hammer: { at: 'deck', edge: -hl - nose, top: top + t, x: 0, holder: 'Top armour deck and turret' },
      }
    },
  },
  // Heaviest and slowest: a wide aluminium slab on High-torque motors, a bar spinning low out in front of it.
  'horizontal-spinner': {
    kg: 42.5, material: 'aluminium', motor: 'hightorque', type: 'Heaviest and slowest',
    blurb: 'A wide aluminium slab on strong slow motors, with a long bar spinning low out in front. Huge hits.',
    weapons: ['horizontal-bar-spinner'],
    wheel: { x: 6.3, z: [-3.4, 3.6] },
    body(k, b) {
      const hw = 5.5, hl = 6.6, t = 0.36 * k, h = 2.1, top = FLOOR_TOP + h
      const hull = '#2563eb', deck = '#1e3a8a'
      b.floor([2 * hw, 0.25, 2 * hl])
      b.add(group('hull', 'Hull armour', [
        ...SIDES.map(([s, x]) => box(`${s} side armour`, [x * (hw - t / 2), FLOOR_TOP + h / 2, 0], [t, h, 2 * hl], hull)),
        box('Rear wall', [0, FLOOR_TOP + h / 2, hl - t / 2], [2 * hw - 2 * t, h, t], hull),
        box('Front wall', [0, FLOOR_TOP + h / 2, -hl + t / 2], [2 * hw - 2 * t, h, t], hull),
      ]))
      b.espY = top - 0.72
      b.add(box('Top armour deck', [0, top + t / 2, 0], [2 * hw, t, 2 * hl], deck))
      // side skirts over the wheels: big and armoured
      b.add(group('skirts', 'Side skirt pair', SIDES.map(([s, x]) => box(`${s} side skirt`, [x * (hw + 1.6), 2.2, 0], [0.5 * k, 2.4, 2 * hl - 1], hull))))
      b.add(group('bridges', 'Skirt bridge pair', SIDES.map(([s, x]) => box(`${s} skirt bridge`, [x * (hw + 0.8), top + t / 2, 0], [1.6, t, 2 * hl - 1], deck))))
      // the arm that carries the bar out past the wheels, low under the bar's sweep
      // the boom: an arm low over the floor, on a riser bolted up into the chassis floor
      b.add(group('spinner-boom', 'Spinner boom', [
        box('Spinner boom arm', [0, 0.3, -hl - 2.7], [1.0, 0.36, 5.8], DARK),
        box('Spinner boom riser', [0, (0.2 + FLOOR_TOP - 0.1) / 2, -hl + 0.5], [1.0, FLOOR_TOP - 0.3, 1.2], DARK),
      ]))
      return { 'horizontal-bar-spinner': { at: 'front', centerZ: -hl - 4.9, x: 0, y: 0.36, holder: 'Spinner boom' } }
    },
  },
  // Heavy: holds you on its forks, then lowers a spinning saw onto you.
  lifter: {
    kg: 30, material: 'aluminium', motor: 'standard', type: 'Heavy grappler',
    blurb: 'Aluminium armour. Its forks lift and hold the other robot while the hammer saw comes down on it.',
    weapons: ['lifter-forks', 'hammer-saw'],
    wheel: { x: 5.2, z: [-3.1, 3.1] },
    body(k, b) {
      const hw = 4.4, hl = 5.6, t = 0.33 * k, h = 2.5, top = FLOOR_TOP + h
      const hull = '#16a34a', deck = '#14532d'
      // the hull is welded to the floor, with guards over the outside of the wheels
      b.floor([2 * hw, 0.25, 2 * hl], { name: 'Chassis floor and hull', color: hull, pieces: [
        ...SIDES.map(([s, x]) => box(`${s} side armour`, [x * (hw - t / 2), FLOOR_TOP + h / 2, 0], [t, h, 2 * hl], hull)),
        box('Rear wall', [0, FLOOR_TOP + h / 2, hl - t / 2], [2 * hw - 2 * t, h, t], hull),
        box('Front wall', [0, FLOOR_TOP + h / 2, -hl + t / 2], [2 * hw - 2 * t, h, t], hull),
        ...SIDES.map(([s, x]) => box(`${s} wheel guard`, [x * (6.1 + t / 2), (0.7 + top + 0.3) / 2, 0], [t, top - 0.4, 2 * hl - 0.4], hull)),
        ...SIDES.map(([s, x]) => box(`${s} guard rail`, [x * (hw + 0.85 + t / 2), top + 0.15, 0], [1.7 + t, 0.3, 2 * hl - 0.4], hull)),
      ] })
      b.espY = top - 0.72
      b.add(box('Top armour deck', [0, top + t / 2, 0], [2 * hw, t, 2 * hl], deck))
      b.add(box('Rear counterweight', [0, top + t + 0.4, hl - 1.6], [2 * hw - 1, 0.8, 2.4], DARK))
      return {
        'lifter-forks': { at: 'front', face: -hl, sink: 0.4, x: 0, y: 0.12, holder: 'Chassis floor and hull' },
        'hammer-saw': { at: 'deck', edge: -hl - 1, top: top + t, x: 0, holder: 'Top armour deck' },
      }
    },
  },
  // Medium: always attacking with two spinners side by side.
  drum: {
    kg: 20, material: 'plastic', motor: 'standard', type: 'Always attacking',
    blurb: 'A plastic brawler with a drum and an eggbeater side by side in front, both spinning.',
    weapons: ['drum-spinner', 'eggbeater'],
    wheel: { x: 5.35, z: [-3.1, 3.1] },
    body(k, b) {
      const hw = 4.6, hl = 5, t = 0.48 * k, h = 2.8, top = FLOOR_TOP + h
      const hull = '#7c3aed', deck = '#3b0764'
      b.floor([2 * hw, 0.4, 2 * hl])
      b.add(group('hull', 'Hull armour', [
        ...SIDES.map(([s, x]) => box(`${s} side armour`, [x * (hw - t / 2), FLOOR_TOP + h / 2, 0], [t, h, 2 * hl], hull)),
        box('Rear wall', [0, FLOOR_TOP + h / 2, hl - t / 2], [2 * hw - 2 * t, h, t], hull),
        box('Front wall', [0, FLOOR_TOP + h / 2, -hl + t / 2], [2 * hw - 2 * t, h, t], hull),
      ]))
      b.espY = top - 0.72
      b.add(box('Top armour deck', [0, top + t / 2, 0], [2 * hw, t, 2 * hl], deck))
      return {
        'drum-spinner': { at: 'front', face: -hl, sink: 0.3, x: 2.15, y: 0.15, holder: 'Hull armour' },
        eggbeater: { at: 'front', face: -hl, sink: 0.3, x: -2.45, y: 0.3, holder: 'Hull armour' },
      }
    },
  },
  // Light and fast: flip, then hit.
  flipper: {
    kg: 16, material: 'plastic', motor: 'turbo', type: 'Light and fast',
    blurb: 'Light plastic on fast geared motors. It flips the other robot, then the hammer hits it.',
    weapons: ['flipper', 'hammer'],
    wheel: { x: 5.1, z: [-2.9, 2.9] },
    body(k, b) {
      const hw = 4.2, hl = 5, t = 0.42 * k, h = 2.4, top = FLOOR_TOP + h
      const hull = '#ea580c', deck = '#431407'
      b.floor([2 * hw, 0.4, 2 * hl])
      b.add(group('hull', 'Hull armour', [
        ...SIDES.map(([s, x]) => box(`${s} side armour`, [x * (hw - t / 2), FLOOR_TOP + h / 2, 0], [t, h, 2 * hl], hull)),
        box('Rear wall', [0, FLOOR_TOP + h / 2, hl - t / 2], [2 * hw - 2 * t, h, t], hull),
        box('Front wall', [0, FLOOR_TOP + h / 2, -hl + t / 2], [2 * hw - 2 * t, h, t], hull),
      ]))
      b.espY = top - 0.72
      b.add(box('Top armour deck', [0, top + t / 2, 0], [2 * hw, t, 2 * hl], deck))
      return {
        flipper: { at: 'front', face: -hl, sink: 0.4, x: 0, y: 0.1, holder: 'Hull armour' },
        hammer: { at: 'deck', edge: -hl - 1, top: top + t, x: 0, holder: 'Top armour deck' },
      }
    },
  },
  // Hits very hard, breaks easily: a big disc on a small, thin body.
  'vertical-spinner': {
    kg: 14, material: 'plastic', motor: 'standard', type: 'Hits hard, breaks easily',
    blurb: 'A big vertical disc on a small, thinly armoured plastic body. Hits very hard, breaks easily.',
    weapons: ['vertical-spinner'],
    wheel: { x: 4.75, z: [-3, 3] },
    body(k, b) {
      const hw = 3.9, hl = 5, t = 0.45 * k, h = 2.6, top = FLOOR_TOP + h
      const hull = '#dc2626', deck = '#7f1d1d'
      b.floor([2 * hw, 0.4, 2 * hl])
      b.add(group('hull', 'Hull armour', [
        ...SIDES.map(([s, x]) => box(`${s} side armour`, [x * (hw - t / 2), FLOOR_TOP + h / 2, 0], [t, h, 2 * hl], hull)),
        box('Rear wall', [0, FLOOR_TOP + h / 2, hl - t / 2], [2 * hw - 2 * t, h, t], hull),
        box('Front wall', [0, FLOOR_TOP + h / 2, -hl + t / 2], [2 * hw - 2 * t, h, t], hull),
      ]))
      b.espY = top - 0.72
      b.add(box('Top armour deck', [0, top + t / 2, 0], [2 * hw, t, 2 * hl], deck))
      return { 'vertical-spinner': { at: 'front', face: -hl, sink: 0.1, x: 0, y: 0.3, holder: 'Hull armour' } }
    },
  },
  // The lightest fighter and the fastest: big wheels, an open frame, an eggbeater and a pickaxe.
  'four-wheel': {
    kg: 10, material: 'plastic', motor: 'turbo', type: 'Lightest and fastest',
    blurb: 'A small open plastic frame on big wheels and fast motors, with an eggbeater and a pickaxe sting.',
    weapons: ['eggbeater', 'pickaxe-sting'],
    wheel: { x: 4.75, z: [-3.4, 3.4] },
    body(k, b) {
      const hw = 3.4, hl = 4.9, t = 0.4 * k, h = 0.9, top = FLOOR_TOP + h, nose = 2.5
      const hull = '#0891b2', deck = '#164e63'
      b.floor([2 * hw, 0.4, 2 * hl])
      b.add(group('hull', 'Hull armour', [
        ...SIDES.map(([s, x]) => box(`${s} side armour`, [x * (hw - t / 2), FLOOR_TOP + h / 2, 0], [t, h, 2 * hl], hull)),
        box('Front wall', [0, FLOOR_TOP + h / 2, -hl + t / 2], [2 * hw - 2 * t, h, t], hull),
      ]))
      // open frame: only a plate on the right of the nose, reaching out over the floor in front for the pickaxe
      b.add(box('Top armour deck', [1.9, top + t / 2, -hl + (2.7 - nose) / 2], [3, t, 2.7 + nose], deck))
      b.add(group('roll-bar', 'Roll bar', [
        box('Roll bar', [0, top + 1.6, 2.6], [2 * hw, 0.3, 0.3], STEEL),
        ...SIDES.map(([s, x]) => box(`${s} roll bar post`, [x * (hw - 0.15), top + 0.8, 2.6], [0.3, 1.6, 0.3], STEEL)),
      ], STEEL))
      b.esp = [-0.6, FLOOR_TOP + 1.2, 0.4]
      return {
        eggbeater: { at: 'front', face: -hl, sink: 0.3, x: -1.6, y: 0.3, holder: 'Hull armour' },
        'pickaxe-sting': { at: 'deck', edge: -hl - nose, top: top + t, x: 1.9, holder: 'Top armour deck' },
      }
    },
  },
  // THE WORST: small, weak and slow, for a challenge. Grabber claws on a plastic wedge, High-torque motors.
  wedge: {
    kg: 9, material: 'plastic', motor: 'hightorque', type: 'Weak and slow: a challenge',
    blurb: 'A small, slow plastic wedge with grabber claws. The hardest robot to win with.',
    weapons: ['grabber-claws'],
    wheel: { x: 4.45, z: [-2.7, 2.7] },
    body(k, b) {
      // a classic wedge: one shell over the wheels, its ramp running down to just above the floor
      const hw = 3.6, hl = 4.5, t = 0.35 * k, h = 1.5, top = FLOOR_TOP + h, sx = 5.2, ramp = 2.6
      const hull = '#f2b705', rise = top - 0.3, slope = Math.hypot(ramp, rise), tilt = -Math.atan2(rise, ramp)
      b.floor([2 * hw, 0.4, 2 * hl])
      const plate = { ...box('Front ramp', [0, (0.3 + top) / 2, -hl + ramp / 2], [2 * sx + t, t, slope], hull), rotation: vec([tilt, 0, 0]) }
      b.add(group('hull', 'Hull armour', [
        ...SIDES.map(([s, x]) => box(`${s} wheel shield`, [x * (sx - t / 2), (0.6 + top) / 2, 0.6], [t, top - 0.6, 2 * hl - 1.2], hull)),
        box('Rear wall', [0, FLOOR_TOP + h / 2, hl - t / 2], [2 * sx, h, t], hull),
        box('Top rail', [0, top - t / 2, hl - 1.2], [2 * sx, t, 2.4], hull),
        plate,
      ]))
      b.esp = [-0.6, FLOOR_TOP + 1.2, 0.4]
      return { 'grabber-claws': { at: 'front', face: -hl, sink: 0.35, x: 0, y: 0.15, holder: 'Hull armour' } }
    },
  },
}

/** A track: top and bottom runs, three rollers, cleats; ONE solid, the road wheels turn inside it. */
function track(name, key, x, hl, k) {
  const run = 0.4 * k
  const c = '#1f2328', pieces = [
    box(`${name.split(' ')[0]} track top`, [x, 3.6, 0], [2.2, run, 2 * hl], c),
    box(`${name.split(' ')[0]} track bottom`, [x, 0.2 + run / 2, 0], [2.2, run, 2 * hl], c),
    cyl(`${name.split(' ')[0]} track front roller`, [x, 1.9, -hl], 1.7, 1.2, 'x', c),
    cyl(`${name.split(' ')[0]} track rear roller`, [x, 1.9, hl], 1.7, 1.2, 'x', c),
  ]
  return group(key, name, pieces, c)     // steel-cored belts: the hull's own aluminium, so they stay on
}

// ── Building one robot ───────────────────────────────────────────────────────
function build(slug, spec, k) {
  const old = OLD[slug]
  const id = (s) => `battle-robot-${slug}-${s}`
  const objects = [], bonds = {}
  const b = {
    add(o) { if (!o.id) o.id = id(o.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')); else o.id = id(o.id); objects.push(o); return o },
    // `welded`: pieces welded to the floor as ONE solid (the editor's Group), so they can never be knocked off it
    floor([w, ft, d], welded = null) {
      const plate = box('Chassis floor', [0, FLOOR_TOP - ft / 2, 0], [w, ft, d], DARK)
      const f = welded ? group(`battle-robot-${slug}-1`, welded.name, [plate, ...welded.pieces], welded.color) : plate
      objects.unshift({ id: `battle-robot-${slug}-1`, ...f, front: '-z', battleProfile: slug })
    },
  }
  const places = spec.body(k, b)
  for (const o of objects) { o.physics = { material: o.madeOf ?? spec.material }; delete o.madeOf; o.metadata = { createdAt: STAMP, updatedAt: STAMP } }
  const base = objects[0]

  // Electronics: the old robot's own, moved with their wheels.
  const wheels = old.objects.filter((o) => o.type === 'wheel')
  const elec = old.objects.filter((o) => ['motor_bo', 'esp32', 'l298n', 'wheel'].includes(o.type)).map((o) => structuredClone(o))
  const byId = new Map(elec.map((o) => [o.id, o]))
  for (const w of wheels) {
    const nw = byId.get(w.id), m = byId.get(w.attach.motorId)
    const sx = Math.sign(w.position.x), sz = Math.sign(w.position.z)
    const to = { x: sx * spec.wheel.x, y: w.position.y, z: sz < 0 ? spec.wheel.z[0] : spec.wheel.z[1] }
    const d = { x: to.x - w.position.x, y: 0, z: to.z - w.position.z }
    for (const o of [nw, m]) o.position = vec([o.position.x + d.x, o.position.y + d.y, o.position.z + d.z])
    if (spec.motor !== 'standard') m.physics = { ...m.physics, motor: spec.motor }
  }
  const esp = elec.find((o) => o.type === 'esp32'), drv = elec.find((o) => o.type === 'l298n')
  esp.position = vec([-0.93, Math.min(FLOOR_TOP + 1.93, b.espY ?? Infinity), slug === 'tracked' ? -3.65 : -3.13])
  // open robots: the board lies crosswise on the driver, inside the hull, not up on the nose
  if (b.esp) { esp.position = vec(b.esp); esp.rotation = vec([0, HALF_PI, 0]) }
  drv.position = vec([-1.13, FLOOR_TOP + 0.08, 0.41])
  // same order as before: body first, then wheels, motors, boards
  const order = (o) => ({ wheel: 1, motor_bo: 2, esp32: 3, l298n: 4 }[o.type])
  objects.push(...elec.sort((a, c) => order(a) - order(c) || old.objects.indexOf(a) - old.objects.indexOf(c)).map((o) => {
    const { metadata, ...rest } = o
    return { ...rest, metadata: { createdAt: STAMP, updatedAt: STAMP } }
  }))
  for (const o of objects.slice(1)) {
    if (o.type === 'wheel') continue                       // a wheel rides its motor (electronics.attachments)
    bonds[`${o.id}-bond`] = { id: `${o.id}-bond`, parentId: base.id, childId: o.id, relativeMatrix: relMatrix(base, o), contactLocalNormal: null, contactLocalCenter: null }
  }

  // Weapons: the library's model, placed and bolted on.
  for (const wid of spec.weapons) {
    const p = places[wid] ?? places[wid.split('-')[0]]
    if (!p) throw new Error(`${slug}: no place for ${wid}`)
    const tpl = TEMPLATE[wid]
    const fresh = new Map(tpl.map((o, i) => [o.id, `${id(wid)}-${o.weaponPart ?? i}`]))
    const parts = tpl.map((o) => {
      const c = structuredClone(o)
      c.id = fresh.get(o.id)
      if (c.weaponAssembly) c.weaponAssembly = fresh.get(c.weaponAssembly)
      c.position = { x: 0, y: 0, z: 0 }
      c.rotation = { x: 0, y: r5(-HALF_PI), z: 0 }
      c.metadata = { createdAt: STAMP, updatedAt: STAMP }
      return c
    })
    const hub = parts[0]
    const all = unionBox(parts), foot = boxOf(hub)
    let at
    if (p.at === 'front') at = [p.x, p.y - all.min.y, p.centerZ ?? p.face + p.sink - all.max.z]
    else at = [p.x, p.top - foot.min.y, p.edge - foot.min.z]
    for (const o of parts) o.position = vec(at)
    let holder = objects.find((o) => o.name === p.holder)
    if (!holder) throw new Error(`${slug}: no ${p.holder}`)
    if (p.at === 'front' && !p.centerZ) {
      // A front weapon sits low, below the hull: a mounting bracket runs from under the floor
      // forward into the back of its frame, so the weapon is held by solid metal, not by a bond in the air.
      const f = boxOf(hub), w = Math.min(f.max.x - f.min.x, 3.2), x0 = (f.min.x + f.max.x) / 2
      const y0 = f.min.y + 0.1, y1 = FLOOR_TOP + 0.05, z0 = f.max.z - 0.3, z1 = p.face + 1.6
      const mount = box(`${TEMPLATE_LABEL[wid] ?? wid} mount`, [x0, (y0 + y1) / 2, (z0 + z1) / 2], [w, y1 - y0, z1 - z0], STEEL)
      mount.id = id(`${wid}-mount`)
      mount.physics = { material: spec.material }
      mount.metadata = { createdAt: STAMP, updatedAt: STAMP }
      objects.push(mount)
      bonds[`${mount.id}-bond`] = { id: `${mount.id}-bond`, parentId: base.id, childId: mount.id, relativeMatrix: relMatrix(base, mount), contactLocalNormal: null, contactLocalCenter: null }
      holder = mount
    }
    objects.push(...parts)
    bonds[`${hub.id}-bond`] = { id: `${hub.id}-bond`, parentId: holder.id, childId: hub.id, relativeMatrix: relMatrix(holder, hub), contactLocalNormal: null, contactLocalCenter: null, attach: 'surface' }
    for (const o of parts.slice(1)) bonds[`${o.id}-bond`] = { id: `${o.id}-bond`, parentId: hub.id, childId: o.id, relativeMatrix: relMatrix(hub, o), contactLocalNormal: null, contactLocalCenter: null }
  }

  const ids = new Set(objects.map((o) => o.id))
  const keep = (pin) => ids.has(pin.split(':')[0])
  const connections = Object.fromEntries(Object.entries(old.electronics.connections).filter(([, c]) => keep(c.fromPinId) && keep(c.toPinId)))
  const attachments = Object.fromEntries(Object.entries(old.electronics.attachments).filter(([w, m]) => ids.has(w) && ids.has(m)))
  return {
    ...old, objects, modified: STAMP, created: STAMP,
    electronics: { ...old.electronics, connections, attachments },
    rigid: { bonds },
  }
}

/** What the game will make of it (the same functions the battle uses). */
function stats(project, spec) {
  const objs = project.objects.map((o) => o)
  const mass = combatTotalMass(objs)
  const strength = objs.filter(isSolidPart).reduce((n, o) => n + plasticKg(o) * effectiveBuildMaterial(o).durability, 0)
  const armor = Math.round(Math.max(FRAME_HP, Math.min(MAX_ARMOR_HP, FRAME_HP + strength * HP_PER_BLOCK_KG)) * HP_SCALE)
  return { mass, health: armor + Math.round(CORE_HP * HP_SCALE), speed: battleSpeed(mass, motorSpeedOf(objs)), objects: objs.length }
}

const only = process.argv[2]?.split(',')
for (const [slug, spec] of Object.entries(ROBOTS)) {
  if (only && !only.includes(slug)) continue
  // plate thickness for the target weight (mass rises with k)
  let lo = 0.2, hi = 4
  for (let i = 0; i < 40; i++) { const k = (lo + hi) / 2; if (stats(build(slug, spec, k), spec).mass < spec.kg) lo = k; else hi = k }
  const k = r5((lo + hi) / 2), project = build(slug, spec, k), s = stats(project, spec)
  if (s.objects > 23) throw new Error(`${slug}: ${s.objects} objects`)
  writeProject(fs, `${root}public/presets/battle-robot-${slug}.json`, project)
  console.log(slug.padEnd(20), `k ${k.toFixed(2)}  ${s.objects} objects  ${s.mass.toFixed(1)} kg  health ${s.health}  speed ${s.speed.toFixed(1)}`)
}
await vite.close()
process.exit(0)
