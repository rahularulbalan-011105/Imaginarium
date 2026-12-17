import { describe, it, expect, beforeEach } from 'vitest'
import * as THREE from 'three'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { mergePresetIntoScene, pinsUsedBy } from '../../src/utils/mergePreset.js'
import {
  WEAPONS_CATALOGUE, CATEGORY_ORDER, WEAPON_CATEGORIES, WEAPON_STATUS,
  cataloguePresetFiles, catalogueThumbFiles, weaponsIn, weaponById,
} from '../../src/combat/weaponCatalogue.js'
import { useSceneStore } from '../../src/stores/sceneStore.js'
import { useRigidStore } from '../../src/stores/rigidStore.js'
import { useElectronicsStore } from '../../src/stores/electronicsStore.js'
import { undo, redo, resetBaseline } from '../../src/managers/history/editorDispatch.js'

const presetPath = (f) => resolve(process.cwd(), 'public/presets/weapons', `${f}.json`)
const loadPreset = (f) => JSON.parse(readFileSync(presetPath(f), 'utf8'))

// A small existing robot: chassis + an Arduino, bonded.
function seedRobot() {
  const objects = [
    { id: 'chassis', name: 'Chassis', type: 'box', position: { x: 0, y: 0.6, z: 0 },
      rotation: { x: 0, y: 0, z: 0 }, scale: { x: 2, y: 0.5, z: 3 }, color: '#888', visible: true },
    { id: 'brain', name: 'Arduino', type: 'arduino', position: { x: 0, y: 1.1, z: 0 },
      rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, color: '#0a6', visible: true },
  ]
  useSceneStore.setState({ objects, projectId: 'MY-PROJECT', projectName: 'My Robot' })
  useRigidStore.setState({ bonds: { b1: { id: 'b1', parentId: 'chassis', childId: 'brain', relativeMatrix: null } } })
  useElectronicsStore.setState({ attachments: {}, code: '// my own program\nvoid setup(){}\nvoid loop(){}' })
  resetBaseline()
}

beforeEach(seedRobot)

describe('supplied weapon assets', () => {
  it('ships a preset file for every catalogue entry', () => {
    for (const f of cataloguePresetFiles()) {
      expect(existsSync(presetPath(f)), `public/presets/weapons/${f}.json`).toBe(true)
    }
  })

  it('ships a thumbnail for every catalogue entry', () => {
    for (const t of catalogueThumbFiles()) {
      const p = resolve(process.cwd(), 'public/thumbs', `${t}.webp`)
      expect(existsSync(p), `public/thumbs/${t}.webp`).toBe(true)
    }
  })

  it('lists all twelve supplied weapons, once each', () => {
    expect(WEAPONS_CATALOGUE).toHaveLength(12)
    expect(new Set(WEAPONS_CATALOGUE.map(w => w.id)).size).toBe(12)
  })

  it('covers every category, and every entry is in a known one', () => {
    const used = new Set(WEAPONS_CATALOGUE.map(w => w.category))
    expect([...used].sort()).toEqual([...CATEGORY_ORDER].sort())
    for (const w of WEAPONS_CATALOGUE) expect(WEAPON_CATEGORIES[w.category], w.id).toBeTruthy()
  })

  it('keeps powered and static variants as ONE entry, not two weapons', () => {
    const powered = WEAPONS_CATALOGUE.filter(w => w.powered)
    expect(powered.map(w => w.id).sort()).toEqual(['hammer', 'hammer-saw', 'vertical-spinner'])
    // 12 entries covering 15 files is the proof they were folded together.
    expect(cataloguePresetFiles()).toHaveLength(15)
  })

  // A card may only say "Battle ready" when a controller really drives it.
  it('claims battle-ready only for weapons that have a controller', async () => {
    const { CONTACT_WEAPONS } = await import('../../src/combat/contactWeapons.js')
    for (const w of WEAPONS_CATALOGUE) {
      expect(w.status).toBe('battle')
      expect(CONTACT_WEAPONS[w.id], w.id).toBeTruthy()
    }
  })

  it('describes every status it uses, in plain words', () => {
    for (const w of WEAPONS_CATALOGUE) {
      const s = WEAPON_STATUS[w.status]
      expect(s, w.id).toBeTruthy()
      expect(s.hint.length).toBeGreaterThan(20)
    }
    // The 'model' wording must be honest about doing no damage.
    expect(WEAPON_STATUS.model.hint).toMatch(/no damage|does no/i)
  })

  it('filters by category', () => {
    expect(weaponsIn('all')).toHaveLength(12)
    expect(weaponsIn('spinner')).toHaveLength(5)
    expect(weaponsIn('gripping')).toHaveLength(2)
    expect(weaponById('hammer').name).toBe('Hammer')
    expect(weaponById('nope')).toBe(null)
  })
})

describe('adding a weapon does not replace the project', () => {
  it('keeps the project, the robot and the code', () => {
    const before = useSceneStore.getState()
    const r = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis', label: 'Hammer' })
    expect(r.ok, r.reason).toBe(true)

    const after = useSceneStore.getState()
    expect(after.projectId).toBe('MY-PROJECT')          // same project
    expect(after.projectName).toBe('My Robot')
    expect(after.objects.find(o => o.id === 'chassis')).toBeTruthy()   // robot intact
    expect(after.objects.find(o => o.id === 'brain')).toBeTruthy()
    expect(after.objects.length).toBe(before.objects.length + r.parts)
    // The player's own program is untouched.
    expect(useElectronicsStore.getState().code).toMatch(/my own program/)
    // The pre-existing bond survives.
    expect(useRigidStore.getState().bonds.b1).toBeTruthy()
  })

  it('gives every imported part a fresh id', () => {
    const preset = loadPreset('model-hammer')
    const srcIds = new Set(preset.objects.map(o => o.id))
    const r = mergePresetIntoScene(preset, { targetRootId: 'chassis' })
    for (const id of r.ids) expect(srcIds.has(id), 'reused a preset id').toBe(false)
    const all = useSceneStore.getState().objects.map(o => o.id)
    expect(new Set(all).size).toBe(all.length)          // no duplicates anywhere
  })

  // Two hammers must not collide — the stale-attachment bug the handoff warns about.
  it('can add the same weapon twice without id collisions', () => {
    const a = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis' })
    const b = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis' })
    expect(a.ok && b.ok).toBe(true)
    const overlap = a.ids.filter(id => b.ids.includes(id))
    expect(overlap).toEqual([])
    const all = useSceneStore.getState().objects.map(o => o.id)
    expect(new Set(all).size).toBe(all.length)
  })

  it('one undo takes the whole weapon back, and redo returns it', () => {
    const n0 = useSceneStore.getState().objects.length
    const r = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis', label: 'Hammer' })
    expect(useSceneStore.getState().objects.length).toBe(n0 + r.parts)
    expect(undo()).toBe(true)
    expect(useSceneStore.getState().objects.length).toBe(n0)
    expect(useSceneStore.getState().objects.find(o => o.id === 'chassis')).toBeTruthy()
    redo()
    expect(useSceneStore.getState().objects.length).toBe(n0 + r.parts)
  })

  it('refuses a file with no parts, changing nothing', () => {
    const n0 = useSceneStore.getState().objects.length
    const r = mergePresetIntoScene({ objects: [] }, { targetRootId: 'chassis' })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/no parts/i)
    expect(useSceneStore.getState().objects.length).toBe(n0)
  })

  it('places the weapon clear of the robot, so a face can be picked to mount it', () => {
    const r = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis' })
    const imported = useSceneStore.getState().objects.filter(o => r.ids.includes(o.id))
    // Every imported part sits to the +x side of the chassis, not inside it.
    for (const o of imported) expect(o.position.x).toBeGreaterThan(1)
  })
})

describe('powered presets', () => {
  it('leaves out a second Arduino and says so', () => {
    const r = mergePresetIntoScene(loadPreset('weapon-hammer'), { targetRootId: 'chassis', label: 'Hammer' })
    expect(r.ok, r.reason).toBe(true)
    const imported = useSceneStore.getState().objects.filter(o => r.ids.includes(o.id))
    expect(imported.some(o => o.type === 'arduino'), 'imported a duplicate board').toBe(false)
    // There is still exactly one board in the scene: the player's own.
    expect(useSceneStore.getState().objects.filter(o => o.type === 'arduino')).toHaveLength(1)
    expect(r.warnings.join(' ')).toMatch(/already has a arduino|already has an arduino/i)
  })

  it('brings the servo that makes it move', () => {
    const r = mergePresetIntoScene(loadPreset('weapon-hammer'), { targetRootId: 'chassis' })
    const imported = useSceneStore.getState().objects.filter(o => r.ids.includes(o.id))
    expect(imported.some(o => o.type === 'servo')).toBe(true)
  })

  it('brings the board when the robot has none', () => {
    useSceneStore.setState({
      objects: [{ id: 'chassis', name: 'C', type: 'box', position: { x: 0, y: 0.6, z: 0 },
        rotation: { x: 0, y: 0, z: 0 }, scale: { x: 2, y: 0.5, z: 3 }, color: '#888', visible: true }],
      projectId: 'P', projectName: 'N',
    })
    useRigidStore.setState({ bonds: {} })
    resetBaseline()
    const r = mergePresetIntoScene(loadPreset('weapon-hammer'), { targetRootId: 'chassis' })
    const imported = useSceneStore.getState().objects.filter(o => r.ids.includes(o.id))
    expect(imported.some(o => o.type === 'arduino')).toBe(true)
  })

  // Rather than rewriting the player's sketch, report what the weapon wanted.
  it('reports the pins its own program used instead of importing the code', () => {
    const preset = loadPreset('weapon-hammer')
    const pins = pinsUsedBy(preset)
    expect(pins.length).toBeGreaterThan(0)
    expect(pins).toContain(9)            // the README documents D9 for the hammer servo
    const r = mergePresetIntoScene(preset, { targetRootId: 'chassis' })
    expect(r.pins).toEqual(pins)
    // …and the player's program is still theirs.
    expect(useElectronicsStore.getState().code).toMatch(/my own program/)
    expect(useElectronicsStore.getState().code).not.toMatch(/servo/i)
  })

  it('remaps the bonds inside the weapon so its parts stay together', () => {
    const before = Object.keys(useRigidStore.getState().bonds).length
    const r = mergePresetIntoScene(loadPreset('weapon-hammer'), { targetRootId: 'chassis' })
    const bonds = Object.values(useRigidStore.getState().bonds)
    expect(bonds.length).toBeGreaterThan(before)
    const importedIds = new Set(r.ids)
    // Every new bond joins two imported parts, and references nothing stale.
    const allIds = new Set(useSceneStore.getState().objects.map(o => o.id))
    for (const b of bonds) {
      expect(allIds.has(b.parentId), `dangling parent ${b.parentId}`).toBe(true)
      expect(allIds.has(b.childId), `dangling child ${b.childId}`).toBe(true)
    }
    expect(bonds.some(b => importedIds.has(b.parentId) && importedIds.has(b.childId))).toBe(true)
  })
})

describe('every supplied preset is actually loadable', () => {
  it('merges all fifteen without error', () => {
    for (const f of cataloguePresetFiles()) {
      seedRobot()
      const r = mergePresetIntoScene(loadPreset(f), { targetRootId: 'chassis', label: f })
      expect(r.ok, `${f}: ${r.reason}`).toBe(true)
      expect(r.parts).toBeGreaterThan(0)
      const all = useSceneStore.getState().objects.map(o => o.id)
      expect(new Set(all).size, `${f} produced duplicate ids`).toBe(all.length)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Size normalisation and assembly bonding — the two reported defects.
// ─────────────────────────────────────────────────────────────────────────────
import { WEAPON_IMPORT_SCALE } from '../../src/combat/weaponCatalogue.js'
import { buildAssemblies, assemblyMembers } from '../../src/utils/robotAssembly.js'

// Bounding box of a set of scene objects, in scene units.
//
// It MUST read geometryJSON where present: the weapon parts are CSG solids
// with scale 1, whose real size lives entirely in their vertex data. Measuring
//  alone reports every weapon as 1 su and makes this whole file lie.
function geomSize(o) {
  const g = o.geometryJSON
  const pos = g && (g.data?.attributes?.position?.array || g.attributes?.position?.array)
  if (!pos) return [Math.abs(o.scale.x), Math.abs(o.scale.y), Math.abs(o.scale.z)]
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) { const v = pos[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v }
  }
  return [(mx[0] - mn[0]) * Math.abs(o.scale.x), (mx[1] - mn[1]) * Math.abs(o.scale.y), (mx[2] - mn[2]) * Math.abs(o.scale.z)]
}
function extent(objs) {
  let mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9]
  for (const o of objs) {
    const sz = geomSize({ ...o, scale: o.scale || { x: 1, y: 1, z: 1 } })
    const c = [o.position.x, o.position.y, o.position.z]
    for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], c[k] - sz[k] / 2); mx[k] = Math.max(mx[k], c[k] + sz[k] / 2) }
  }
  return [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]]
}
const imported = (r) => useSceneStore.getState().objects.filter(o => r.ids.includes(o.id))

describe('weapons arrive at a usable size', () => {
  it('applies ONE shared factor, not a per-weapon normalisation', () => {
    // Proportions must survive: a bar spinner is long and a drum is fat, and
    // squashing both to the same box would erase what makes them different.
    const ratios = []
    for (const f of ['model-horizontal-bar-spinner', 'model-drum-spinner', 'model-hammer']) {
      seedRobot()
      const raw = loadPreset(f)
      const before = extent(raw.objects.map(o => ({ ...o, scale: o.scale || { x: 1, y: 1, z: 1 } })))
      const r = mergePresetIntoScene(raw, { targetRootId: 'chassis' })
      const after = extent(imported(r))
      // Each axis shrank by the same factor.
      for (let k = 0; k < 3; k++) {
        if (before[k] < 0.01) continue
        expect(after[k] / before[k]).toBeCloseTo(WEAPON_IMPORT_SCALE, 1)
      }
      ratios.push(before[0] / before[2])
      // …and the weapon's own shape ratio is unchanged.
      expect(after[0] / after[2]).toBeCloseTo(before[0] / before[2], 1)
    }
    // The three weapons still differ from each other.
    expect(new Set(ratios.map(r => r.toFixed(1))).size).toBeGreaterThan(1)
  })

  it('brings every weapon into the range the editor already uses for parts', () => {
    // Reference points measured from this repo: existing mountable weapons are
    // 2.6–3.2 su, an Arduino is 6.8, the shipped chassis is 18.1 across.
    for (const f of cataloguePresetFiles()) {
      seedRobot()
      const r = mergePresetIntoScene(loadPreset(f), { targetRootId: 'chassis' })
      const [x, y, z] = extent(imported(r))
      const longest = Math.max(x, y, z)
      expect(longest, `${f} is still bigger than the robot`).toBeLessThan(14)
      expect(longest, `${f} shrank to nothing`).toBeGreaterThan(1)
    }
  })

  it('does not re-apply the factor when the same weapon is added again', () => {
    const a = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis' })
    const sizeA = extent(imported(a))
    const b = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis' })
    const sizeB = extent(useSceneStore.getState().objects.filter(o => b.ids.includes(o.id)))
    for (let k = 0; k < 3; k++) expect(sizeB[k]).toBeCloseTo(sizeA[k], 3)
  })

  it('can be overridden per insert without touching the shared default', () => {
    const half = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis', scale: 1 })
    expect(half.scale).toBe(1)
    expect(WEAPON_IMPORT_SCALE).toBe(0.5)
  })
})

describe('an inserted weapon is ONE assembly', () => {
  // The defect: all twelve model presets ship with zero bonds, so their parts
  // were loose objects and a click selected a single plate.
  it('bonds the loose parts of a model preset together', () => {
    const raw = loadPreset('model-hammer')
    expect(Object.keys(raw.rigid?.bonds || {})).toHaveLength(0)   // as supplied
    const r = mergePresetIntoScene(raw, { targetRootId: 'chassis' })
    expect(r.autoBonds).toBeGreaterThan(0)
    // Every imported part resolves to the same assembly root.
    const roots = new Set(r.ids.map(id => {
      const a = buildAssemblies().find(g => g.memberIds.includes(id))
      return a?.rootId
    }))
    expect(roots.size, 'the weapon is still more than one object').toBe(1)
  })

  it('makes every weapon a single assembly, all twelve of them', () => {
    for (const f of cataloguePresetFiles()) {
      seedRobot()
      const r = mergePresetIntoScene(loadPreset(f), { targetRootId: 'chassis' })
      const members = assemblyMembers(r.rootId)
      for (const id of r.ids) expect(members, `${f}: part outside the assembly`).toContain(id)
    }
  })

  it('does not drag the robot into the weapon assembly', () => {
    const r = mergePresetIntoScene(loadPreset('model-hammer'), { targetRootId: 'chassis' })
    const members = assemblyMembers(r.rootId)
    expect(members).not.toContain('chassis')
    expect(members).not.toContain('brain')
  })

  it('leaves a powered preset its own bonds rather than re-bonding over them', () => {
    const raw = loadPreset('weapon-hammer')
    const supplied = Object.keys(raw.rigid.bonds).length
    expect(supplied).toBeGreaterThan(0)
    const r = mergePresetIntoScene(raw, { targetRootId: 'chassis' })
    // Parts already bonded by the preset are not bonded a second time.
    expect(r.bonds).toBeGreaterThanOrEqual(supplied - 3)
    expect(assemblyMembers(r.rootId).length).toBeGreaterThan(1)
  })

  it('every bond points at a part that exists', () => {
    const r = mergePresetIntoScene(loadPreset('model-flipper'), { targetRootId: 'chassis' })
    const ids = new Set(useSceneStore.getState().objects.map(o => o.id))
    const weaponBonds = Object.values(useRigidStore.getState().bonds).filter(b => r.ids.includes(b.childId))
    expect(weaponBonds.length).toBeGreaterThan(0)
    for (const b of weaponBonds) {
      expect(ids.has(b.parentId), `dangling parent ${b.parentId}`).toBe(true)
      expect(ids.has(b.childId), `dangling child ${b.childId}`).toBe(true)
      expect(Array.isArray(b.relativeMatrix) && b.relativeMatrix.length === 16).toBe(true)
    }
    expect(r.ok).toBe(true)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Proportional assembly scaling.
// ─────────────────────────────────────────────────────────────────────────────
import { scaleAssembly, resetAssemblyScale, assemblyScaleOf, weaponRootFor } from '../../src/utils/scaleAssembly.js'
import { WEAPON_SCALE_RANGE } from '../../src/combat/weaponCatalogue.js'

const add = (f = 'model-hammer') =>
  mergePresetIntoScene(loadPreset(f), { targetRootId: 'chassis', weaponId: 'hammer', label: 'Hammer' })

describe('scaling a weapon scales the whole weapon', () => {
  it('starts at 100% = the size it was imported at', () => {
    const r = add()
    expect(assemblyScaleOf(r.rootId)).toBe(1)
  })

  it('halves every part AND every gap between parts', () => {
    const r = add()
    const sizeBefore = extent(imported(r))
    const posBefore = new Map(imported(r).map(o => [o.id, { ...o.position }]))
    const scaleBefore = new Map(imported(r).map(o => [o.id, { ...o.scale }]))

    expect(scaleAssembly(r.rootId, 0.5).ok).toBe(true)

    const after = imported(r)
    const sizeAfter = extent(after)
    for (let k = 0; k < 3; k++) expect(sizeAfter[k]).toBeCloseTo(sizeBefore[k] * 0.5, 1)
    // Each individual part halved too — not just the overall box.
    for (const o of after) {
      const b = scaleBefore.get(o.id)
      expect(o.scale.x).toBeCloseTo(b.x * 0.5, 4)
      expect(o.scale.y).toBeCloseTo(b.y * 0.5, 4)
      expect(o.scale.z).toBeCloseTo(b.z * 0.5, 4)
    }
    // No part was left behind at its old offset.
    const root = after.find(o => o.id === r.rootId)
    for (const o of after) {
      if (o.id === r.rootId) continue
      const was = posBefore.get(o.id)
      const expX = root.position.x + (was.x - posBefore.get(r.rootId).x) * 0.5
      expect(o.position.x).toBeCloseTo(expX, 4)
    }
  })

  it('leaves rotations alone', () => {
    const r = add('model-flipper')
    const before = new Map(imported(r).map(o => [o.id, { ...o.rotation }]))
    scaleAssembly(r.rootId, 1.5)
    for (const o of imported(r)) {
      const b = before.get(o.id)
      expect(o.rotation.x).toBeCloseTo(b.x, 6)
      expect(o.rotation.y).toBeCloseTo(b.y, 6)
      expect(o.rotation.z).toBeCloseTo(b.z, 6)
    }
  })

  it('keeps the root where it is, so an attached weapon does not jump off', () => {
    const r = add()
    const root = () => useSceneStore.getState().objects.find(o => o.id === r.rootId)
    const p0 = { ...root().position }
    scaleAssembly(r.rootId, 0.5)
    expect(root().position.x).toBeCloseTo(p0.x, 6)
    expect(root().position.y).toBeCloseTo(p0.y, 6)
    expect(root().position.z).toBeCloseTo(p0.z, 6)
  })

  it('never touches the robot it is attached to', () => {
    const r = add()
    const chassisBefore = JSON.stringify(useSceneStore.getState().objects.find(o => o.id === 'chassis'))
    const brainBefore = JSON.stringify(useSceneStore.getState().objects.find(o => o.id === 'brain'))
    scaleAssembly(r.rootId, 0.5)
    expect(JSON.stringify(useSceneStore.getState().objects.find(o => o.id === 'chassis'))).toBe(chassisBefore)
    expect(JSON.stringify(useSceneStore.getState().objects.find(o => o.id === 'brain'))).toBe(brainBefore)
  })

  // Absolute, not relative: repeated relative steps drift and can never get
  // back to exactly 100%.
  it('is absolute, so repeated resizes do not drift', () => {
    const r = add()
    const size0 = extent(imported(r))
    scaleAssembly(r.rootId, 0.5)
    scaleAssembly(r.rootId, 1.5)
    scaleAssembly(r.rootId, 0.75)
    scaleAssembly(r.rootId, 1)
    expect(assemblyScaleOf(r.rootId)).toBe(1)
    const size1 = extent(imported(r))
    for (let k = 0; k < 3; k++) expect(size1[k]).toBeCloseTo(size0[k], 3)
  })

  it('resets to the imported size', () => {
    const r = add()
    const size0 = extent(imported(r))
    scaleAssembly(r.rootId, 1.5)
    resetAssemblyScale(r.rootId)
    const size1 = extent(imported(r))
    for (let k = 0; k < 3; k++) expect(size1[k]).toBeCloseTo(size0[k], 3)
  })

  // With the pivot AT the root, the scale factor cancels in
  // parent⁻¹ × child, so these matrices are invariant under a uniform resize.
  // That is the correct result, not a missing update — what must hold is that
  // the stored matrix still describes the NEW layout, or the next propagation
  // frame would snap the parts back to where they were.
  it('leaves the bond matrices consistent with the resized layout', () => {
    const r = add()
    scaleAssembly(r.rootId, 0.5)
    const objs = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
    const mat = (o) => new THREE.Matrix4().compose(
      new THREE.Vector3(o.position.x, o.position.y, o.position.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
      new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
    const bonds = Object.values(useRigidStore.getState().bonds).filter(b => r.ids.includes(b.childId))
    expect(bonds.length).toBeGreaterThan(0)
    for (const b of bonds) {
      const expected = mat(objs.get(b.parentId)).invert().multiply(mat(objs.get(b.childId))).toArray()
      for (let i = 0; i < 16; i++) {
        expect(b.relativeMatrix[i], ).toBeCloseTo(expected[i], 4)
      }
    }
  })

  it('refuses nonsense and clamps extremes instead of making a broken collider', () => {
    const r = add()
    expect(scaleAssembly(r.rootId, NaN).ok).toBe(false)
    expect(scaleAssembly(r.rootId, 'big').ok).toBe(false)
    scaleAssembly(r.rootId, 0)
    expect(assemblyScaleOf(r.rootId)).toBe(WEAPON_SCALE_RANGE.min)
    scaleAssembly(r.rootId, 9999)
    expect(assemblyScaleOf(r.rootId)).toBe(WEAPON_SCALE_RANGE.max)
    scaleAssembly(r.rootId, -2)
    expect(assemblyScaleOf(r.rootId)).toBeGreaterThan(0)
  })

  // One entry per completed resize, not one per part and not one per drag frame.
  it('is a single undo step, and silent mode adds none', () => {
    const r = add()
    scaleAssembly(r.rootId, 0.5)
    expect(undo()).toBe(true)
    expect(assemblyScaleOf(r.rootId)).toBe(1)
    redo()
    expect(assemblyScaleOf(r.rootId)).toBe(0.5)

    const n = useSceneStore.getState().objects.length
    scaleAssembly(r.rootId, 0.75, { silent: true })
    expect(useSceneStore.getState().objects.length).toBe(n)
    expect(assemblyScaleOf(r.rootId)).toBe(0.75)
  })

  it('finds the weapon root from any part that was clicked', () => {
    const r = add()
    for (const id of r.ids) expect(weaponRootFor(id)).toBe(r.rootId)
    // …and reports nothing for an ordinary CAD object.
    expect(weaponRootFor('chassis')).toBe(null)
  })

  it('works on every weapon, at every preset size', () => {
    for (const f of cataloguePresetFiles()) {
      seedRobot()
      const r = mergePresetIntoScene(loadPreset(f), { targetRootId: 'chassis', weaponId: f })
      for (const s of [0.5, 0.75, 1.25, 1.5, 1]) {
        const out = scaleAssembly(r.rootId, s)
        expect(out.ok, `${f} at ${s}: ${out.reason}`).toBe(true)
      }
      // Back at 100%, and every part still finite.
      expect(assemblyScaleOf(r.rootId)).toBe(1)
      for (const o of imported(r)) {
        for (const k of ['x', 'y', 'z']) {
          expect(Number.isFinite(o.scale[k]) && o.scale[k] > 0, `${f} bad scale`).toBe(true)
          expect(Number.isFinite(o.position[k]), `${f} bad position`).toBe(true)
        }
      }
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Explicit ownership, and deleting a weapon as one object.
// ─────────────────────────────────────────────────────────────────────────────
import { weaponMembers, weaponsInScene, isWeaponPart, deleteWeaponAssembly, deleteSelectionAsWeapon } from '../../src/utils/weaponAssembly.js'

/** Bolt an inserted weapon onto the chassis, as Surface attach does. */
function mountTo(chassisId, rootId) {
  const r = useRigidStore.getState()
  r.setBonds({ ...r.bonds, mount: { id: 'mount', parentId: chassisId, childId: rootId, relativeMatrix: new Array(16).fill(0) } })
}

describe('ownership is explicit, not inferred from the bond graph', () => {
  it('does not treat the robot as part of the weapon once mounted', () => {
    const r = add()
    mountTo('chassis', r.rootId)
    // The bond graph now says the chassis is in the same assembly…
    expect(assemblyMembers(r.rootId)).toContain('chassis')
    // …but ownership does not.
    expect(weaponMembers(r.rootId)).not.toContain('chassis')
    expect(weaponMembers(r.rootId).sort()).toEqual([...r.ids].sort())
  })

  // The bug this replaced: selecting the chassis offered "Weapon size", and
  // resizing from there scaled the whole robot.
  it('does not claim the chassis belongs to a weapon', () => {
    const r = add()
    mountTo('chassis', r.rootId)
    expect(weaponRootFor('chassis')).toBe(null)
    expect(weaponRootFor('brain')).toBe(null)
    expect(isWeaponPart('chassis')).toBe(false)
    for (const id of r.ids) expect(weaponRootFor(id)).toBe(r.rootId)
  })

  it('does not resize the robot when a MOUNTED weapon is scaled', () => {
    const r = add()
    mountTo('chassis', r.rootId)
    const before = JSON.stringify(useSceneStore.getState().objects.filter(o => !r.ids.includes(o.id)))
    scaleAssembly(r.rootId, 0.5)
    expect(JSON.stringify(useSceneStore.getState().objects.filter(o => !r.ids.includes(o.id)))).toBe(before)
  })

  it('keeps two weapons on one robot apart', () => {
    const a = add('model-hammer')
    const b = add('model-flipper')
    mountTo('chassis', a.rootId)
    mountTo('chassis', b.rootId)
    expect(weaponsInScene().sort()).toEqual([a.rootId, b.rootId].sort())
    for (const id of a.ids) expect(weaponRootFor(id)).toBe(a.rootId)
    for (const id of b.ids) expect(weaponRootFor(id)).toBe(b.rootId)
    expect(weaponMembers(a.rootId).some(id => b.ids.includes(id))).toBe(false)
  })
})

describe('Delete removes the whole weapon', () => {
  it('removes every owned part, not just the clicked one', () => {
    const r = add()
    const n0 = useSceneStore.getState().objects.length
    const out = deleteWeaponAssembly(r.rootId)
    expect(out.ok).toBe(true)
    expect(out.removed).toBe(r.ids.length)
    expect(useSceneStore.getState().objects.length).toBe(n0 - r.ids.length)
    for (const id of r.ids) expect(useSceneStore.getState().objects.find(o => o.id === id)).toBeUndefined()
  })

  it('leaves the robot completely alone', () => {
    const r = add()
    mountTo('chassis', r.rootId)
    deleteWeaponAssembly(r.rootId)
    expect(useSceneStore.getState().objects.find(o => o.id === 'chassis')).toBeTruthy()
    expect(useSceneStore.getState().objects.find(o => o.id === 'brain')).toBeTruthy()
    // The player's own program is untouched too.
    expect(useElectronicsStore.getState().code).toMatch(/my own program/)
  })

  it('takes the mounting bond with it and leaves no dangling bond', () => {
    const r = add()
    mountTo('chassis', r.rootId)
    deleteWeaponAssembly(r.rootId)
    const ids = new Set(useSceneStore.getState().objects.map(o => o.id))
    for (const b of Object.values(useRigidStore.getState().bonds)) {
      expect(ids.has(b.parentId), `dangling parent ${b.parentId}`).toBe(true)
      expect(ids.has(b.childId), `dangling child ${b.childId}`).toBe(true)
    }
  })

  it('deletes only the weapon that was asked for', () => {
    const a = add('model-hammer')
    const b = add('model-flipper')
    deleteWeaponAssembly(a.rootId)
    for (const id of a.ids) expect(useSceneStore.getState().objects.find(o => o.id === id)).toBeUndefined()
    for (const id of b.ids) expect(useSceneStore.getState().objects.find(o => o.id === id)).toBeTruthy()
  })

  it('works from ANY internal part, as a click would', () => {
    for (const idx of [0, 1, 2]) {
      seedRobot()
      const r = add()
      if (idx >= r.ids.length) continue
      const out = deleteSelectionAsWeapon(r.ids[idx])
      expect(out?.ok, `clicking part ${idx}`).toBe(true)
      for (const id of r.ids) expect(useSceneStore.getState().objects.find(o => o.id === id)).toBeUndefined()
    }
  })

  it('falls through for an ordinary CAD object so normal delete still works', () => {
    add()
    expect(deleteSelectionAsWeapon('chassis')).toBe(null)
    expect(deleteSelectionAsWeapon(null)).toBe(null)
  })

  it('is one undo step that brings the whole weapon back', () => {
    const r = add()
    const n0 = useSceneStore.getState().objects.length
    deleteWeaponAssembly(r.rootId)
    expect(undo()).toBe(true)
    expect(useSceneStore.getState().objects.length).toBe(n0)
    for (const id of r.ids) expect(useSceneStore.getState().objects.find(o => o.id === id)).toBeTruthy()
    // …and its scale and ownership came back with it.
    expect(assemblyScaleOf(r.rootId)).toBe(1)
    expect(weaponMembers(r.rootId).sort()).toEqual([...r.ids].sort())
    redo()
    for (const id of r.ids) expect(useSceneStore.getState().objects.find(o => o.id === id)).toBeUndefined()
  })

  it('clears a selection that pointed at the deleted weapon', () => {
    const r = add()
    useSceneStore.getState().selectObject(r.ids[1])
    deleteWeaponAssembly(r.rootId)
    expect(useSceneStore.getState().selectedId).toBe(null)
  })

  it('still works after the weapon has been resized', () => {
    const r = add()
    scaleAssembly(r.rootId, 0.5)
    const out = deleteWeaponAssembly(r.rootId)
    expect(out.ok).toBe(true)
    expect(out.removed).toBe(r.ids.length)
  })

  it('deletes every one of the twelve weapons completely', () => {
    for (const f of cataloguePresetFiles()) {
      seedRobot()
      const r = mergePresetIntoScene(loadPreset(f), { targetRootId: 'chassis', weaponId: f })
      mountTo('chassis', r.rootId)
      const out = deleteWeaponAssembly(r.rootId)
      expect(out.ok, `${f}: ${out.reason}`).toBe(true)
      expect(out.removed, f).toBe(r.ids.length)
      // The robot survived, every time.
      expect(useSceneStore.getState().objects.find(o => o.id === 'chassis'), f).toBeTruthy()
      expect(useSceneStore.getState().objects.find(o => o.id === 'brain'), f).toBeTruthy()
    }
  })

  it('refuses cleanly when the weapon is already gone', () => {
    const r = add()
    deleteWeaponAssembly(r.rootId)
    const again = deleteWeaponAssembly(r.rootId)
    expect(again.ok).toBe(false)
    expect(again.reason).toMatch(/no longer/i)
  })
})
