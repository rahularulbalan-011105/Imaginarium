import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { objectManager } from '../managers/ObjectManager.js'
import { loadWeaponModel } from '../utils/modelLoader.js'
import { mountSpecFor } from '../managers/SurfaceMountManager.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { v4 as uuidv4 } from 'uuid'
import { mergePresetParts } from '../utils/mergePreset.js'
import { mountFrameFor } from '../utils/weaponMount.js'
import { weaponById, WEAPON_PRESET_DIR } from './weaponCatalogue.js'

// The training bots. Each carries a real weapon a player could mount too.
export const OPPONENTS = [
  { id: 'brawler', name: 'Scrapper', hint: 'Autocannon' },
  { id: 'vertical-spinner', name: 'Cyclone', hint: 'Vertical spinner' },
  { id: 'hammer', name: 'Pounder', hint: 'Hammer' },
  { id: 'flipper', name: 'Tosser', hint: 'Flipper' },
  { id: 'hammer-saw', name: 'Ripper', hint: 'Hammer saw' },
]

// ─────────────────────────────────────────────────────────────────────────────
// Stock opponent — a ready-made AI robot for players whose project holds only
// their own robot (the usual case after "Import JSON"). It is built from the
// SAME scene objects + bonds every other robot is made of, so CombatManager,
// damage, weapons and the AI treat it exactly like a user design.
//
// Its parts are flagged `transient: 'arena'`: buildProjectSnapshot leaves them
// out of save / autosave / export / share, and removeStockOpponent() deletes
// them when the match ends. The user's design is never touched.
// ─────────────────────────────────────────────────────────────────────────────

const STOCK = {
  brawler: {
    name: 'Scrapper', weapon: 'weapon_autocannon', color: '#7f1d1d',
    chassis: { x: 1.8, y: 0.7, z: 2.3 },
    plates: [
      { off: [0, 0.85, -0.9], scale: [1.4, 0.16, 0.9], color: '#991b1b' },     // rear deck
      { off: [1.95, 0.0, 0], scale: [0.14, 0.55, 1.9], color: '#450a0a' },     // side armour
      { off: [-1.95, 0.0, 0], scale: [0.14, 0.55, 1.9], color: '#450a0a' },
    ],
  },
}

// The AI bots with a contact weapon (hammer, spinner, saw…). Same body and
// plates as the Scrapper, so they weigh and handle the same; each is painted
// like its lobby picture (components/battle/OpponentPreview.jsx LOOKS) so the
// bot you are shown is the bot you fight.
const BOT_LOOKS = {
  hammer:             { body: '#0f6f69', trim: '#1b242c', deck: '#2dd4bf' },
  'vertical-spinner': { body: '#b4430f', trim: '#1b242c', deck: '#fb923c' },
  'hammer-saw':       { body: '#8f1d1d', trim: '#15191e', deck: '#ff5a4f' },
  flipper:            { body: '#3f3f8f', trim: '#1b242c', deck: '#818cf8' },
}
function contactBot(kind) {
  const o = OPPONENTS.find(x => x.id === kind)
  if (!o) return null
  const L = BOT_LOOKS[kind] || { body: '#115e59', trim: '#1f2937', deck: '#1f2937' }
  return {
    ...STOCK.brawler, name: o.name, weapon: null, contact: kind, color: L.body,
    plates: STOCK.brawler.plates.map((p, i) => ({ ...p, color: i === 0 ? L.deck : L.trim })),
  }
}

// ── Practice dummy ───────────────────────────────────────────────────────────
// The Test Arena's target. Same construction as the Scrapper, but its size,
// plating material and weapon are chosen by the player so they can try a build
// against the thing they expect to fight.
//
// Weight class comes from real mass, so the chassis is simply scaled: a bigger
// box of the same material weighs more and CombatStats classes it accordingly
// (combat/CombatStats.js) — no special-casing anywhere in combat.
export const DUMMY_BEHAVIOURS = {
  stationary: { key: 'stationary', label: 'Stationary', hint: 'Stands still. Good for checking a weapon hits at all.' },
  moving:     { key: 'moving',     label: 'Moving',     hint: 'Strafes and circles. Tests whether you can lead a target.' },
  fighting:   { key: 'fighting',   label: 'Fires back', hint: 'A real opponent. Tests the whole build under pressure.' },
}
export const DUMMY_CLASSES = {
  light:  { key: 'light',  label: 'Light',  chassis: { x: 1.1, y: 0.5, z: 1.4 } },
  medium: { key: 'medium', label: 'Medium', chassis: { x: 1.8, y: 0.7, z: 2.3 } },
  heavy:  { key: 'heavy',  label: 'Heavy',  chassis: { x: 2.6, y: 0.95, z: 3.1 } },
}
export const DUMMY_MATERIALS = ['plastic', 'aluminium', 'steel']

/** Build a STOCK-shaped spec for a configured practice dummy. */
export function dummySpec({ cls = 'medium', material = 'aluminium', behaviour = 'stationary' } = {}) {
  const C = DUMMY_CLASSES[cls] || DUMMY_CLASSES.medium
  const colour = { plastic: '#6366f1', aluminium: '#64748b', steel: '#334155' }[material] || '#64748b'
  const h = C.chassis
  return {
    name: `Dummy (${DUMMY_CLASSES[cls]?.label || cls})`,
    weapon: behaviour === 'fighting' ? 'weapon_autocannon' : null,
    color: colour,
    chassis: { ...h },
    material,
    plates: [
      { off: [0, h.y + 0.15, -h.z * 0.4], scale: [h.x * 0.8, 0.16, h.z * 0.4], color: colour },
      { off: [h.x + 0.15, 0, 0], scale: [0.14, h.y * 0.8, h.z * 0.85], color: colour },
      { off: [-(h.x + 0.15), 0, 0], scale: [0.14, h.y * 0.8, h.z * 0.85], color: colour },
    ],
  }
}

const frames = (n) => new Promise(r => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f) })
async function meshReady(id, maxFrames = 240) {
  for (let i = 0; i < maxFrames; i++) {
    const m = objectManager.getMesh(id)
    if (m && m.children.length + (m.geometry ? 1 : 0) > 0) return m
    await frames(1)
  }
  return objectManager.getMesh(id) || null
}

// A spoke and hub on each face, so a turning wheel is seen to turn. The flag
// tells the arena to roll it (managers/arena/WheelRoll.js).
function asRoller(mesh) {
  mesh.userData.roller = true
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa1ab, metalness: 0.7, roughness: 0.35 })
  for (const face of [-1.03, 1.03]) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.08, 0.26), metal)
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.14, 16), metal)
    spoke.position.y = hub.position.y = face
    mesh.add(spoke, hub)
  }
}

function bond(parentId, childId) {
  const pm = objectManager.getMesh(parentId), cm = objectManager.getMesh(childId)
  if (!pm || !cm) return
  pm.updateMatrixWorld(true); cm.updateMatrixWorld(true)
  useRigidStore.getState().addBond(parentId, childId, pm.matrixWorld.clone().invert().multiply(cm.matrixWorld).toArray(), null, null, { attach: 'surface', transient: 'arena' })
}

// Build the stock robot well away from the user's design (the arena re-places
// every combatant at its spawn anyway). Resolves to the chassis (root) id.
export async function spawnStockOpponent(kind = 'brawler', at = { x: 60, z: 60 }) {
  // `kind` is a STOCK key, or a ready-made spec (see dummySpec) for practice.
  const spec = typeof kind === 'object' && kind ? kind : (STOCK[kind] || contactBot(kind) || STOCK.brawler)
  const scene = useSceneStore.getState()
  if (spec.weapon) await loadWeaponModel(spec.weapon)

  const ch = scene.addObject('box', { x: at.x, y: spec.chassis.y, z: at.z })
  scene.updateObject(ch.id, { name: spec.name, color: spec.color, transient: 'arena', scale: { ...spec.chassis } })
  await meshReady(ch.id)
  const ids = [ch.id]

  for (const p of spec.plates) {
    const pl = scene.addObject('box', { x: at.x + p.off[0], y: spec.chassis.y + p.off[1], z: at.z + p.off[2] })
    scene.updateObject(pl.id, {
      name: `${spec.name} plate`, color: p.color, transient: 'arena',
      scale: { x: p.scale[0], y: p.scale[1], z: p.scale[2] },
      // A practice dummy's plating is real armour: the material decides both
      // what it weighs and what it stops, exactly as on a player's robot.
      ...(spec.material ? { physics: { material: spec.material } } : {}),
    })
    await meshReady(pl.id)
    bond(ch.id, pl.id)
    ids.push(pl.id)
  }

  // Four wheels it stands and drives on. Real parts: a hit can knock one off.
  const half = spec.chassis
  const radius = half.y * 1.45, tread = half.y * 0.45
  const out = Math.max(half.x, ...spec.plates.map(p => Math.abs(p.off[0]) + p.scale[0])) + tread
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const wh = scene.addObject('cylinder', { x: at.x + sx * out, y: spec.chassis.y, z: at.z + sz * half.z * 0.58 })
    scene.updateObject(wh.id, {
      name: `${spec.name} wheel`, color: '#17191d', transient: 'arena',
      scale: { x: radius, y: tread, z: radius }, rotation: { x: 0, y: 0, z: Math.PI / 2 },
    })
    const mesh = await meshReady(wh.id)
    if (mesh) asRoller(mesh)
    bond(ch.id, wh.id)
    ids.push(wh.id)
  }

  // Weapon on top, nose along +Z like the chassis (the arena fires along facing).
  // An unarmed practice dummy skips this entirely — it is a target, not a threat.
  if (spec.contact) {
    const w = weaponById(spec.contact)
    const res = await fetch(`${import.meta.env.BASE_URL}${WEAPON_PRESET_DIR}/${w.model.file}.json`)
    if (!res.ok) throw new Error('weapon file missing')
    const made = mergePresetParts(await res.json(), { targetRootId: ch.id, label: w.name, weaponId: w.id, mountFrame: mountFrameFor(ch.id), scale: 0.4 })
    if (made.ok) {
      for (const c of made.copies) c.transient = 'arena'
      useSceneStore.setState(s => ({ objects: [...s.objects, ...made.copies] }))
      const rigid = useRigidStore.getState()
      for (const b of made.bonds) rigid.addBond(b.parentId, b.childId, b.relativeMatrix, null, null, { attach: b.attach, transient: 'arena' })
      for (const c of made.copies) { await meshReady(c.id); ids.push(c.id) }
      await frames(2)
    }
  }
  if (!spec.weapon) return { rootId: ch.id, ids }
  const w = scene.addObject(spec.weapon, { x: at.x, y: spec.chassis.y * 2 + 0.3, z: at.z + 0.2 })
  // Barrel down the nose (+Z): yaw the model so its own forward axis maps to +Z.
  const f = mountSpecFor(spec.weapon)?.forward
  const gunYaw = f ? -Math.atan2(f.x, f.z) : 0
  scene.updateObject(w.id, { name: `${spec.name} gun`, transient: 'arena', rotation: { x: 0, y: gunYaw, z: 0 } })
  const wm = await meshReady(w.id)
  if (wm) {
    // Rest it on the chassis top.
    wm.updateMatrixWorld(true)
    const b = new THREE.Box3().setFromObject(wm, true)
    const drop = b.min.y - spec.chassis.y * 2
    scene.updateObject(w.id, { position: { x: at.x, y: wm.position.y - drop + 0.01, z: at.z + 0.2 } })
    wm.position.y = wm.position.y - drop + 0.01
    wm.updateMatrixWorld(true)
    bond(ch.id, w.id)
  }
  ids.push(w.id)
  await frames(2)
  return { rootId: ch.id, ids }
}

// ── An opponent loaded from a robot / project JSON file ────────────────────
// The SAME files File → Import JSON reads (Robot Builder exports). Instead of
// replacing the user's project, the file's parts are added for this match only:
// fresh ids, flagged `transient: 'arena'` (never saved / exported, removed by
// removeStockOpponent on stop), moved away from the user's design (the arena
// re-places every combatant anyway). Bonds keep their parent-local matrices +
// contact frames; motor-riding parts (wheels) keep their rotor attachment and
// exact local `attach` transform. The file is read, never modified.
// Resolves to { rootId, ids, name } — rootId = the file's largest robot.
export async function spawnOpponentFromProject(data, at = { x: -60, z: 60 }) {
  const src = (Array.isArray(data?.objects) ? data.objects : []).filter(o => o && o.id && o.position && !o.transient)
  if (!src.length) throw new Error('the file has no parts')
  const idMap = new Map(src.map(o => [o.id, uuidv4()]))
  let cx = 0, cz = 0
  for (const o of src) { cx += o.position.x; cz += o.position.z }
  cx /= src.length; cz /= src.length
  const dx = at.x - cx, dz = at.z - cz
  const copies = src.map(o => {
    const c = { ...o, id: idMap.get(o.id), transient: 'arena', position: { x: o.position.x + dx, y: o.position.y, z: o.position.z + dz } }
    if (c.attach?.motorId) c.attach = { ...c.attach, motorId: idMap.get(c.attach.motorId) }
    if (c.weaponAssembly) c.weaponAssembly = idMap.get(c.weaponAssembly)
    return c
  })
  // Weapon models first, so every weapon part shows its real barrel at once.
  await Promise.all([...new Set(copies.map(c => c.type).filter(t => typeof t === 'string' && t.startsWith('weapon_')))].map(t => loadWeaponModel(t).catch(() => null)))
  useSceneStore.setState(s => ({ objects: [...s.objects, ...copies] }))   // one update, selection untouched
  const rigid = useRigidStore.getState()
  for (const b of Object.values(data?.rigid?.bonds || {})) {
    const p = idMap.get(b.parentId), ch = idMap.get(b.childId)
    if (!p || !ch || !Array.isArray(b.relativeMatrix)) continue
    rigid.addBond(p, ch, b.relativeMatrix, b.contactLocalNormal ?? null, b.contactLocalCenter ?? null, { attach: b.attach, transient: 'arena' })
  }
  const el = useElectronicsStore.getState()
  const riders = []
  for (const [obj, motor] of Object.entries(data?.electronics?.attachments || {})) {
    const o = idMap.get(obj), m = idMap.get(motor)
    if (o && m) { el.attachToMotor(o, m); riders.push(o) }
  }
  const ids = copies.map(c => c.id)
  for (const id of ids) await meshReady(id)
  // The editor re-seats rotor riders from their saved `attach` (Viewport effect).
  for (let i = 0; i < 240 && riders.some(id => !objectManager.attachedObjects.has(id)); i++) await frames(1)
  await frames(2)
  const asm = buildAssemblies().filter(a => ids.includes(a.rootId)).sort((a, b) => b.memberIds.length - a.memberIds.length)[0]
  const rootId = asm?.rootId ?? ids[0]
  return { rootId, ids, idMap, name: useSceneStore.getState().objects.find(o => o.id === rootId)?.name || data?.name || 'Opponent' }
}

export function removeStockOpponent(ids) {
  if (!ids?.length) return
  const scene = useSceneStore.getState(), rigid = useRigidStore.getState(), el = useElectronicsStore.getState()
  for (const id of ids) if (el.attachments?.[id]) el.detachFromMotor(id)
  for (const id of ids) { rigid.removeBondsForObject(id); scene.removeObject(id) }
}

export function isTransient(o) { return !!o?.transient }
