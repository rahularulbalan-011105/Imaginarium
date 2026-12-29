import { contactWeapon, partRole } from './contactWeapons.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { combatMass as effectiveMass } from '../managers/physics/MassCalculator.js'
import { isWeaponType, weaponForType } from './weaponRegistry.js'
import { isDrivePart } from './wheelSpec.js'
import { SIDES, SIDE_LABEL, armorProfile, assemblyExtent } from './armorSides.js'

// ─────────────────────────────────────────────────────────────────────────────
// Fairness rules — the competitive limits a robot has to fit inside, and the
// one place that decides whether a given build is legal.
//
// Weight alone does not make a fight fair. A feather-light robot carrying three
// rocket pods is not a fair match for a heavy with a hammer; a robot made of
// 300 parts is not a robot, it is a frame-rate attack; a 40-su wall parked
// across the arena is not a competitor. So a ruleset caps EIGHT things, and
// every one of them is a hard gate at the start line:
//
//   massKg                 physical weight
//   points                 firepower (weapons dominate the scale)
//   maxWeapons             mounted weapons, and duplicates of one kind
//   maxTotalParts          working components (see componentIds for what counts)
//   maxObjects             every solid piece, trim included — no lag-boxes
//   maxArmorPlatesPerSide  no armour stacking
//   maxWheels / maxMotors  no twenty-wheel traction exploit
//   maxDimensions          no arena-blocking walls
//
// THE EDITOR ONLY WARNS. Building is a sandbox and the same editor is used for
// robots that never fight. `arenaReadiness` turns a violation into a blocking
// issue, so an illegal build cannot enter a match — the enforcement lives in
// exactly one place, and the lobby, an imported opponent and any future host
// check all run through this file.
//
// `measureBuild` is PURE (plain scene objects in, counters out) which is why an
// imported JSON bot can be judged by the same rules as the robot in the scene,
// without being loaded into the editor first.
// ─────────────────────────────────────────────────────────────────────────────

// What a part costs against the points cap. Weapons dominate; everything else
// is near-free, so points measure firepower rather than part count (parts have
// their own cap).
const WEAPON_POINTS = { autocannon: 30, shotgun: 24, rocket: 36, flame: 26 }
const PART_POINTS = 1

export function pointsForPart(obj) {
  if (!obj) return 0
  if (isWeaponType(obj.type)) {
    const def = weaponForType(obj.type)
    return WEAPON_POINTS[def?.key] ?? 25
  }
  return PART_POINTS
}

// `null` on any cap means "not capped by this ruleset".
const NO_CAPS = {
  massKg: null, points: null, maxWeapons: null, maxDuplicateWeapon: null,
  maxTotalParts: null, maxObjects: null, maxArmorPlatesPerSide: null, maxWheels: null, maxMotors: null,
  maxDimensions: null,
}

// ── The rulesets ─────────────────────────────────────────────────────────────
//
// IMPORTANT, and measured rather than assumed: on the scale combat actually
// weighs robots (real mesh volume x material density, 1 su = 5 cm), the shipped
// 9-part 4-Wheel Chassis preset comes out at roughly 35 kg. So the named weight
// classes below — which use the same thresholds as the CombatStats class labels
// (light < 2 kg, medium < 8 kg) — sit FAR below an ordinary build.
//
// That is why `standard` is the default and not `middleweight`, and why it has
// no weight cap at all: a cap that blocks an ordinary robot makes the feature
// worse than useless. The
// class presets are for an event that deliberately builds to them, and the UI
// says so. Reconciling the two mass scales is a real job, noted in
// docs/BATTLE-ARENA.md rather than quietly papered over here.
export const RULESETS = {
  open: {
    key: 'open', label: 'Open', hint: 'No limits. Anything you can build can fight.',
    caps: { ...NO_CAPS },
  },
  standard: {
    key: 'standard', label: 'Standard', hint: 'The house rules. Roomy for an ordinary build, but stops lag-boxes and armour stacking.',
    caps: {
      massKg: 60, points: null,
      maxWeapons: 2, maxDuplicateWeapon: 2,
      maxTotalParts: 50, maxObjects: 100, maxArmorPlatesPerSide: 2,
      maxWheels: 8, maxMotors: 8,
      // The arena is sized to the robots in it (combat/arenaPlan.js), so this is
      // only the size past which no arena is made.
      maxDimensions: { x: 46, y: 24, z: 46 },
    },
  },
  featherweight: {
    key: 'featherweight', label: 'Featherweight', hint: 'Max 2 kg. Tiny and fast. Most builds are too heavy for this.',
    caps: {
      massKg: 2, points: 60,
      maxWeapons: 1, maxDuplicateWeapon: 1,
      maxTotalParts: 14, maxObjects: 28, maxArmorPlatesPerSide: 1,
      maxWheels: 4, maxMotors: 4,
      maxDimensions: { x: 12, y: 9, z: 12 },
    },
  },
  middleweight: {
    key: 'middleweight', label: 'Middleweight', hint: 'Max 8 kg. The classic competition class.',
    caps: {
      massKg: 8, points: 80,
      maxWeapons: 2, maxDuplicateWeapon: 2,
      maxTotalParts: 20, maxObjects: 40, maxArmorPlatesPerSide: 2,
      maxWheels: 6, maxMotors: 6,
      maxDimensions: { x: 18, y: 13, z: 18 },
    },
  },
  heavyweight: {
    key: 'heavyweight', label: 'Heavyweight', hint: 'Max 15 kg. Big, slow, and it hits like a truck.',
    caps: {
      massKg: 15, points: 110,
      maxWeapons: 3, maxDuplicateWeapon: 2,
      maxTotalParts: 28, maxObjects: 56, maxArmorPlatesPerSide: 3,
      maxWheels: 8, maxMotors: 8,
      maxDimensions: { x: 24, y: 16, z: 24 },
    },
  },
}

export const RULESET_KEYS = Object.keys(RULESETS)
export const DEFAULT_RULESET = 'standard'

/** The ruleset record for a key, falling back to the default. */
export function rulesetFor(key) { return RULESETS[key] || RULESETS[DEFAULT_RULESET] }

// Which ruleset is in force right now. Held here rather than read out of a
// store, so pure build code (CombatStats, the tests) can ask without importing
// React state; combatStore pushes every change in through setActiveRuleset.
let _activeKey = DEFAULT_RULESET
export function setActiveRuleset(key) { _activeKey = RULESETS[key] ? key : DEFAULT_RULESET; return _activeKey }
export function currentRulesetKey() { return _activeKey }

/**
 * The caps that apply to one robot: the active ruleset, with the robot's own
 * `root.budget = { massKg, points }` override (an event or class with different
 * rules) laid on top.
 */
export function capsFor(rootId, rulesetKey = null) {
  const rs = rulesetFor(rulesetKey ?? _activeKey)
  const root = rootId ? useSceneStore.getState().objects.find(o => o.id === rootId) : null
  const b = root?.budget
  const caps = { ...rs.caps }
  if (Number.isFinite(b?.massKg) && b.massKg > 0) caps.massKg = b.massKg
  if (Number.isFinite(b?.points) && b.points > 0) caps.points = b.points
  return { ...caps, ruleset: rs.key, rulesetLabel: rs.label, custom: !!(b && (b.massKg || b.points)) }
}

const MOTOR = /^motor(_bo|_dc)?$/

// ── What counts as a part ────────────────────────────────────────────────────
//
// The scene stores MESHES; the rules are about COMPONENTS, and the two are not
// the same number. A catalogue weapon is one thing you mount but three to five
// meshes, and a deck screw or a track cleat is a mesh nobody would call a part.
// Counting meshes put the shipped Tracked Battle Bot at 90 "parts".
//
//   · one mounted weapon      = 1, however many pieces it is modelled in
//   · trim                    = 0: a tiny plain shape that carries nothing
//   · everything else         = 1: chassis, armour, wheels, motors, boards…
//
// Nothing here trusts a label. Both rules are worked out from the shape itself,
// so a robot sent by another player cannot call its armour "decorative", and one
// saved before this rule existed is counted the same way. Every piece, trim
// included, still counts towards `maxObjects`.
const TRIM_SHAPES = new Set(['box', 'cylinder', 'half_sphere', 'sphere', 'cone', 'wedge', 'pyramid', 'tetrahedron', 'torus', 'text'])
// Biggest bounding volume (cubic scene units) still read as trim. Plain shapes
// are 2 units across at scale 1 (geometryFactory), hence the 8.
const TRIM_MAX_VOLUME = 0.6
const boundingVolume = (o) => 8 * Math.abs((o.scale?.x ?? 1) * (o.scale?.y ?? 1) * (o.scale?.z ?? 1))

function isTrim(o, carriers, attachments) {
  return TRIM_SHAPES.has(o.type) && !o.weaponId && !o.weaponAssembly && !o.critical && !o.isHole
    && boundingVolume(o) <= TRIM_MAX_VOLUME && !carriers.has(o.id) && !isDrivePart(o, attachments)
}

/**
 * The ids that count as components, out of one robot's pieces.
 *
 * `bonds` says what is bolted onto what: a small bracket holding a bumper is
 * structure, not trim.
 */
export function componentIds(byId, memberIds, { bonds = [], attachments = null } = {}) {
  const ids = [...new Set(memberIds || [])].filter(id => byId.has(id))
  const mine = new Set(ids)
  const carriers = new Set(Object.values(attachments || {}))
  for (const b of bonds) if (mine.has(b.childId)) carriers.add(b.parentId)
  const rolesSeen = new Set()
  return ids.filter((id) => {
    const o = byId.get(id)
    // A piece of a weapon that is on this robot is covered by the weapon itself.
    // Only the pieces that weapon really has, once each, or a robot could hide
    // its armour by tagging it as part of a hammer.
    const hub = !o.weaponId && mine.has(o.weaponAssembly) ? byId.get(o.weaponAssembly) : null
    const def = hub && o.type === 'csg' ? contactWeapon(hub.weaponId) : null
    if (def) {
      const role = partRole(o), key = `${hub.id}|${role}`
      if (role !== partRole(hub) && !rolesSeen.has(key) && (def.fixed.includes(role) || def.groups.some(g => g.parts.includes(role)))) {
        rolesSeen.add(key)
        return false
      }
    }
    return !isTrim(o, carriers, attachments)
  })
}

/**
 * Count everything a ruleset caps, from plain scene objects.
 *
 * @param objects   every object in the project (array or Map by id)
 * @param memberIds the ids that make up this one robot
 * @param opts      { attachments, bonds, rootId, dims, platesPerSide } — all optional;
 *                  absent data simply means the cap that needs it is not
 *                  measured, which is always safer than a false block.
 *
 * `platesPerSide` is passed IN rather than derived here: working out which side
 * a plate sits on needs the robot's live meshes, its frame and its half-extents
 * (armorSides.armorProfile does all three). An imported JSON bot has no meshes,
 * so its armour-stacking cap is simply not measured — and the lobby says so
 * rather than guessing and blocking a legal robot.
 */
export function measureBuild(objects, memberIds, opts = {}) {
  const byId = objects instanceof Map ? objects : new Map((objects || []).map(o => [o.id, o]))
  const attachments = opts.attachments || null
  // One piece listed twice is one piece, and something the arena spawned for a
  // match (`transient`) is not part of a player's own robot.
  const own = (id) => !byId.get(id)?.transient || byId.get(opts.rootId)?.transient
  const ids = [...new Set(memberIds || [])].filter(own)
  const m = {
    mass: 0, points: 0,
    parts: componentIds(byId, ids, { bonds: opts.bonds, attachments }).length,
    objects: 0,                           // every solid piece, trim included
    weapons: 0, weaponKinds: {},          // weapon registry key → count
    wheels: 0, motors: 0,
    platesPerSide: opts.platesPerSide || null,   // side → plate count, or null = not measured
    dims: opts.dims || null,                     // full size in su
  }
  for (const id of ids) {
    const o = byId.get(id)
    if (!o) continue
    m.objects++
    m.mass += effectiveMass(o)
    m.points += pointsForPart(o)
    if (isWeaponType(o.type)) {
      m.weapons++
      const k = weaponForType(o.type)?.key || o.type
      m.weaponKinds[k] = (m.weaponKinds[k] || 0) + 1
    } else if (o.weaponId && contactWeapon(o.weaponId)) {
      m.weapons++
      m.points += 24
      m.weaponKinds[o.weaponId] = (m.weaponKinds[o.weaponId] || 0) + 1
    }
    // A motor IS a drive part, so counting both under "wheels" doubles every
    // powered wheel: the shipped 4-Wheel Chassis measured 8 wheels against an
    // 8-wheel cap and sat permanently on the line. Wheels are the drive parts
    // that are not motors; motors have their own cap.
    if (MOTOR.test(o.type || '')) m.motors++
    else if (isDrivePart(o, attachments)) m.wheels++
  }
  return m
}

/** Bounding size (su) of a robot from its saved transforms alone — no meshes. */
export function dimsFromObjects(objects, memberIds) {
  const byId = objects instanceof Map ? objects : new Map((objects || []).map(o => [o.id, o]))
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  let any = false
  for (const id of memberIds || []) {
    const o = byId.get(id)
    if (!o) continue
    const p = o.position || { x: 0, y: 0, z: 0 }
    const s = o.scale || { x: 1, y: 1, z: 1 }
    if (![p.x, p.y, p.z, s.x, s.y, s.z].every(Number.isFinite)) continue
    any = true
    // Scene primitives are unit-ish about their own origin, so the half-extent
    // is about the scale. Crude, but it only has to catch an arena-wide wall.
    minX = Math.min(minX, p.x - Math.abs(s.x)); maxX = Math.max(maxX, p.x + Math.abs(s.x))
    minY = Math.min(minY, p.y - Math.abs(s.y)); maxY = Math.max(maxY, p.y + Math.abs(s.y))
    minZ = Math.min(minZ, p.z - Math.abs(s.z)); maxZ = Math.max(maxZ, p.z + Math.abs(s.z))
  }
  if (!any) return null
  return { x: maxX - minX, y: maxY - minY, z: maxZ - minZ }
}

const n1 = (v) => (Math.round(v * 10) / 10).toFixed(1)

/**
 * Judge a measurement against a set of caps.
 *
 * Every violation carries the exact numbers, because "too heavy" is not
 * actionable and "9.2 kg / 8.0 kg" is.
 */
export function checkCaps(measure, caps) {
  const v = []
  const over = []
  const add = (cap, msg) => { v.push({ cap, msg }); over.push(cap) }
  const c = caps || {}
  const who = c.rulesetLabel ? `the ${c.rulesetLabel}` : 'the'

  if (c.massKg != null && measure.mass > c.massKg) {
    add('mass', `Exceeds ${who} mass cap: ${n1(measure.mass)} kg / ${n1(c.massKg)} kg. Remove parts, or plate it in a lighter material.`)
  }
  if (c.points != null && measure.points > c.points) {
    add('points', `Over the loadout limit: ${measure.points} points / ${c.points}. Drop a weapon.`)
  }
  if (c.maxWeapons != null && measure.weapons > c.maxWeapons) {
    add('weapons', `Too many weapons mounted: ${measure.weapons} / ${c.maxWeapons}.`)
  }
  if (c.maxDuplicateWeapon != null) {
    for (const k in measure.weaponKinds) {
      if (measure.weaponKinds[k] > c.maxDuplicateWeapon) {
        add('duplicateWeapon', `Too many of one weapon: ${measure.weaponKinds[k]} x ${k} / ${c.maxDuplicateWeapon} allowed.`)
        break
      }
    }
  }
  if (c.maxTotalParts != null && measure.parts > c.maxTotalParts) {
    add('parts', `Too many parts: ${measure.parts} / ${c.maxTotalParts}. A huge part count slows the physics for both robots.`)
  }
  if (c.maxObjects != null && measure.objects > c.maxObjects) {
    add('objects', `Too many pieces, small trim included: ${measure.objects} / ${c.maxObjects}. A huge piece count slows the physics for both robots.`)
  }
  if (c.maxArmorPlatesPerSide != null && measure.platesPerSide) {
    for (const s of SIDES) {
      const n = measure.platesPerSide?.[s] || 0
      if (n > c.maxArmorPlatesPerSide) {
        add('armorPlates', `Armour stacked on the ${SIDE_LABEL[s].toLowerCase()}: ${n} plates / ${c.maxArmorPlatesPerSide} allowed per side.`)
        break
      }
    }
  }
  if (c.maxWheels != null && measure.wheels > c.maxWheels) {
    add('wheels', `Too many wheels: ${measure.wheels} / ${c.maxWheels}.`)
  }
  if (c.maxMotors != null && measure.motors > c.maxMotors) {
    add('motors', `Too many motors: ${measure.motors} / ${c.maxMotors}.`)
  }
  if (c.maxDimensions && measure.dims) {
    const d = measure.dims, L = c.maxDimensions
    const axis = ['x', 'y', 'z'].find(k => L[k] != null && Number.isFinite(d[k]) && d[k] > L[k])
    if (axis) {
      add('dimensions', `Too big to enter: ${n1(d[axis])} units ${axis === 'y' ? 'tall' : 'across'}, and ${n1(L[axis])} is the most. Make it smaller, or take off a long weapon.`)
    }
  }
  return { violations: v, over, legal: v.length === 0 }
}

const frac = (v, cap) => (cap != null && cap > 0 ? v / cap : 0)

function shapeVerdict(measure, caps, verdict) {
  return {
    caps, measure,
    ruleset: caps.ruleset, rulesetLabel: caps.rulesetLabel,
    mass: measure.mass, points: measure.points, parts: measure.parts, objects: measure.objects,
    weapons: measure.weapons, wheels: measure.wheels, motors: measure.motors,
    dims: measure.dims, platesPerSide: measure.platesPerSide,
    massFrac: frac(measure.mass, caps.massKg),
    pointsFrac: frac(measure.points, caps.points),
    partsFrac: frac(measure.parts, caps.maxTotalParts),
    weaponsFrac: frac(measure.weapons, caps.maxWeapons),
    violations: verdict.violations,
    over: verdict.over,
    legal: verdict.legal,
  }
}

/**
 * The full fairness verdict for a robot in the scene.
 *
 * Shaped so the Builder stats card, the lobby card and arenaReadiness all read
 * the same object: live values, the caps they are measured against, the
 * fractions for the meters, and the violations to print.
 */
export function assessFairness(rootId, rulesetKey = null) {
  const caps = capsFor(rootId, rulesetKey)
  const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
  const ids = assemblyMembers(rootId)
  const attachments = useElectronicsStore.getState().attachments || {}
  // Measure from the real meshes when they exist — that is what actually
  // fights — and from the saved transforms otherwise.
  let dims = null
  try {
    const h = assemblyExtent(rootId)
    if (h && Number.isFinite(h.x)) dims = { x: h.x * 2, y: h.y * 2, z: h.z * 2 }
  } catch { /* fall through to the transform estimate */ }
  if (!dims) dims = dimsFromObjects(byId, ids)
  // Plate counts come from armorProfile, which is the one place that knows how
  // to decide which side a plate is on (frame + centre + half-extents).
  let platesPerSide = null
  try {
    const prof = armorProfile(rootId)
    platesPerSide = {}
    for (const s of SIDES) platesPerSide[s] = prof.sides[s]?.plates || 0
  } catch { platesPerSide = null }
  const measure = measureBuild(byId, ids, { attachments, bonds: Object.values(useRigidStore.getState().bonds || {}), rootId, dims, platesPerSide })
  return shapeVerdict(measure, caps, checkCaps(measure, caps))
}

/**
 * The same verdict for a robot that only exists as an exported JSON file, so an
 * imported opponent is judged by the ruleset before it is ever spawned.
 */
export function assessFairnessJSON(data, rulesetKey = null) {
  const rs = rulesetFor(rulesetKey ?? _activeKey)
  const caps = { ...rs.caps, ruleset: rs.key, rulesetLabel: rs.label, custom: false }
  const objects = Array.isArray(data?.objects) ? data.objects : []
  const byId = new Map(objects.map(o => [o.id, o]))
  const bonds = Object.values(data?.rigid?.bonds || {})
  const attachments = data?.electronics?.attachments || {}
  // A file can hold several assemblies; the robot that fights is the biggest
  // one, which is also how BattlePanel names it.
  const ids = biggestAssembly(objects, bonds, attachments)
  const rootId = ids.find(id => bonds.some(b => b.parentId === id)) || ids[0] || null
  const dims = dimsFromObjects(byId, ids)
  const measure = measureBuild(byId, ids, { attachments, bonds, rootId, dims })
  return shapeVerdict(measure, caps, checkCaps(measure, caps))
}

// Union-find over the file's bonds + attachments, mirroring robotAssembly.js —
// but reading raw JSON, which the store-based version cannot do.
function biggestAssembly(objects, bonds, attachments) {
  const parent = new Map(objects.map(o => [o.id, o.id]))
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x) } return x }
  const join = (a, b) => {
    if (!parent.has(a) || !parent.has(b)) return
    const ra = find(a), rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  for (const b of bonds) join(b.parentId, b.childId)
  for (const child in attachments) join(child, attachments[child])
  const groups = new Map()
  for (const id of parent.keys()) {            // by id, so a doubled object is one member
    const r = find(id)
    if (!groups.has(r)) groups.set(r, [])
    groups.get(r).push(id)
  }
  return [...groups.values()].sort((a, b) => b.length - a.length)[0] || []
}

/**
 * The live capacity meters the Builder stats card shows while you build:
 * only the caps the active ruleset actually sets.
 */
export function capacityMeters(v) {
  if (!v) return []
  const rows = [
    { key: 'mass',    label: 'Mass',    value: +n1(v.mass), cap: v.caps.massKg, unit: ' kg' },
    { key: 'points',  label: 'Points',  value: v.points,    cap: v.caps.points, unit: '' },
    { key: 'weapons', label: 'Weapons', value: v.weapons,   cap: v.caps.maxWeapons, unit: '' },
    { key: 'parts',   label: 'Parts',   value: v.parts,     cap: v.caps.maxTotalParts, unit: '' },
    { key: 'wheels',  label: 'Wheels',  value: v.wheels,    cap: v.caps.maxWheels, unit: '' },
  ]
  return rows.filter(r => r.cap != null).map(r => ({
    ...r,
    frac: Math.max(0, Math.min(1, r.value / r.cap)),
    over: r.value > r.cap,
    text: `${r.value}${r.unit} / ${r.cap}${r.unit}`,
  }))
}
