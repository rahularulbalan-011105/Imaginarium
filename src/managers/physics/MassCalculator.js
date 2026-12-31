import * as THREE from 'three'
import { SCENE_TO_M } from './EnvironmentConfig.js'
import { MATERIALS } from './robotics/materials.js'
import { objectManager } from '../ObjectManager.js'
import { createGeometry } from '../../utils/geometryFactory.js'
import { onPartsRegistered } from '../../parts/registry.js'
import { motorMassDelta } from '../../utils/motors.js'

// kg/m³
const DENSITY = { plastic: 1200, metal: 7800, rubber: 1200, default: 1000 }

// A part's REAL material is `obj.physics.material` — the same field the
// articulated-physics system uses, so one steel plate weighs the same to the
// robotics runtime and to combat. `obj.material` is the RENDER material
// ('standard' | 'metallic' | 'transparent'); it is not a substance and must not
// pick a density, or every untouched part would silently change weight.
// Unset → the legacy default (1000), exactly as before.
function densityOf(o) {
  const phys = o?.physics?.material
  if (phys && MATERIALS[phys]?.density > 0) return MATERIALS[phys].density
  return DENSITY[o?.material] ?? DENSITY.default
}

// Fixed masses for electronics (kg) — real module weights. A part listed here
// never falls through to the volume estimate (which would treat it as a solid block).
const ELEC_MASS = {
  arduino: 0.025, subo: 0.020, esp32: 0.010, motor: 0.120, motor_bo: 0.100, motor_dc: 0.080,
  servo: 0.021, led: 0.003,
  ultrasonic: 0.0085, ir_sensor: 0.003, gas_sensor: 0.010, color_sensor: 0.005,
  ldr_sensor: 0.003, dht11: 0.004, oled: 0.006, buzzer: 0.003,
  tft28: 0.042,   // Waveshare 2.8" touch LCD (42 g, product page)
  l298n: 0.030,   // L298N module incl. heatsink
  motor_enc: 0.032, // TT motor + encoder board
  servo_cr: 0.011, // FS90R continuous servo
  stepper: 0.037, // 28BYJ-48 incl. gearbox + cable
  uln2003: 0.008, // ULN2003 driver board
  pca9685: 0.009, // PCA9685 16-channel servo driver
  gripper: 0.045, // acrylic parallel claw incl. its SG90-class servo
  // Module sensors (typical module weights)
  pir_sensor: 0.0065,    // HC-SR501 incl. Fresnel lens
  flame_sensor: 0.003, sound_sensor: 0.004, touch_sensor: 0.001, hall_sensor: 0.002,
  soil_moisture: 0.008,  // YL-69 probe + YL-38 board + lead
  rain_sensor: 0.010,    // FC-37 plate + comparator + lead
  bmp280: 0.001, accelerometer: 0.002, gyroscope: 0.002,   // GY-BMP280 · GY-521
  wheel: 0.040,   // a robot wheel with rubber tyre (hollow hub — not a solid disc)
  caster: 0.015,  // ball caster
}

// ── Motors: housing material ─────────────────────────────────────────────────
// A motor's mass is its INTERNALS (windings, magnets, gears, bearings — fixed)
// plus its HOUSING, a shell of the chosen material:
//     mass = ELEC_MASS − V_shell·ρ_plastic  +  V_shell·ρ_material
// ELEC_MASS is the catalogue (plastic-housed) weight, so a motor left on plastic
// weighs exactly what it always did; aluminium / iron housings add
// V_shell·(ρ − ρ_plastic). V_shell is the volume of housing material (cm³),
// from the catalogue outline of each motor. Rated rpm and torque are untouched:
// material changes MASS only (see utils/motors.js, utils/gearMotor.js).
const SHELL_CM3 = { motor_bo: 24, motor: 30, motor_dc: 22, dc_motor: 22, motor_enc: 9, servo: 5, servo_cr: 3 }
export const shellVolumeM3 = (type) => (SHELL_CM3[type] ?? 0) * 1e-6
const RHO_PLASTIC = MATERIALS.plastic.density
/** Extra kg of a motor's housing vs the plastic one (0 for plastic / unset / non-motors). */
export function housingMassDelta(type, materialKey) {
  const v = shellVolumeM3(type)
  const rho = MATERIALS[materialKey]?.density
  return v > 0 && rho > 0 ? v * (rho - RHO_PLASTIC) : 0
}

// Returns geometry volume in m³, using scene-unit scale (scale.x etc. = dimensionless
// multiplier applied to the base geometry defined in geometryFactory.js).
// Base sizes: box/rectprism=2×2×2, sphere r=1, cylinder r=1 h=2, cone r=1 h=2,
// torus R=1 tube=0.4, polyhedra ≈ sphere with 0.4 fill.
function volumeM3(type, scale) {
  const sx = scale?.x ?? 1
  const sy = scale?.y ?? 1
  const sz = scale?.z ?? 1
  const m  = SCENE_TO_M

  switch (type) {
    case 'box':
    case 'rectprism':
    case 'csg':
      return (sx * 2 * m) * (sy * 2 * m) * (sz * 2 * m)
    // A wedge is exactly half its bounding box. Only reached if the real mesh
    // volume is unavailable, but falling through to `default` would weigh one
    // as a solid cube — twice what it is.
    case 'wedge':
      return (sx * 2 * m) * (sy * 2 * m) * (sz * 2 * m) / 2
    case 'sphere':
      return (4 / 3) * Math.PI * Math.pow(sx * 1 * m, 3)
    case 'cylinder':
    case 'prism':
    case 'hexagon':
      return Math.PI * Math.pow(sx * 1 * m, 2) * (sy * 2 * m)
    case 'cone':
    case 'pyramid':
    case 'pentpyramid':
      return (1 / 3) * Math.PI * Math.pow(sx * 1 * m, 2) * (sy * 2 * m)
    case 'torus':
      return 2 * Math.PI ** 2 * Math.pow(sx * 0.4 * m, 2) * (sx * 1 * m)
    case 'tetrahedron':
    case 'octahedron':
    case 'dodecahedron':
    case 'diamond':
      return (4 / 3) * Math.PI * Math.pow(sx * 1.3 * m, 3) * 0.4
    case 'plane':
      return (sx * 2 * m) * (0.01 * m) * (sz * 2 * m)
    default:
      return Math.pow(sx * 2 * m, 3)
  }
}

// True signed volume of a geometry in scene-units³ (cached on the geometry).
// A union/CSG is an irregular solid — its real volume is far smaller than its
// bounding box, so this gives a mass that reflects the actual shape, not a full
// block. Works for any closed mesh.
const _v0 = new THREE.Vector3(), _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _cr = new THREE.Vector3()
function geomVolumeSU3(geometry) {
  if (!geometry?.attributes?.position) return 0
  const pos = geometry.attributes.position
  // Cache keyed on the position buffer's version: bend/extrude/fillet edit the
  // geometry in place, so a stale cached volume would survive the edit.
  const c = geometry.userData?.__vol
  if (c && c.ver === pos.version && c.count === pos.count) return c.v
  const idx = geometry.index
  const n = idx ? idx.count : pos.count
  let vol = 0
  for (let i = 0; i + 2 < n; i += 3) {
    const a = idx ? idx.getX(i) : i, b = idx ? idx.getX(i + 1) : i + 1, c = idx ? idx.getX(i + 2) : i + 2
    _v0.fromBufferAttribute(pos, a); _v1.fromBufferAttribute(pos, b); _v2.fromBufferAttribute(pos, c)
    vol += _v0.dot(_cr.crossVectors(_v1, _v2))
  }
  vol = Math.abs(vol) / 6
  try { (geometry.userData ||= {}).__vol = { v: vol, ver: pos.version, count: pos.count } } catch { /* frozen geo */ }
  return vol
}

// Editor overlays that live inside an object's hierarchy but aren't part of it
// (same rule as the physics collider builder in robotics/sceneGraph.js).
const NON_PHYSICAL_FLAGS = [
  'isPin', 'isPinSphere', 'isPinLabel', 'isWire', 'isWireLine', 'isWireHandle',
  'isSelectionOutline', 'isPatchMesh', 'isJointHelper', 'isHandle', 'isGuide',
  'isAttachMarker', 'isHelper', 'isPrintBed', 'isBattleProxy',
]
const isNonPhysical = (n) => { const u = n.userData; return !!u && (u.pinId != null || NON_PHYSICAL_FLAGS.some(f => u[f])) }

// Volume of an object's OWN meshes in its unscaled local frame (su³): skips
// parts attached into it and editor overlays, and applies nested node scales
// (GLB hierarchies) but not the root's — the caller applies obj.scale, so the
// result never lags the mesh sync by a render.
function ownVolumeSU3(root) {
  const id = root.userData?.id
  let su3 = 0
  const visit = (n, k) => {
    if (n !== root && n.userData?.id && n.userData.id !== id) return
    if (isNonPhysical(n)) return
    const kk = n === root ? 1 : k * Math.abs(n.scale.x * n.scale.y * n.scale.z)
    if (n.isMesh && n.geometry && !n.isInstancedMesh) su3 += geomVolumeSU3(n.geometry) * kk
    for (const c of n.children) visit(c, kk)
  }
  visit(root, 1)
  return su3
}

// Real mesh volume (m³) for a scene object, scaled by its stored scale.
function meshVolumeM3(id, scale) {
  const mesh = objectManager.getMesh?.(id)
  if (!mesh) return null
  const su3 = ownVolumeSU3(mesh)
  if (!(su3 > 0)) return null
  const s = (scale?.x ?? 1) * (scale?.y ?? 1) * (scale?.z ?? 1)
  return su3 * Math.abs(s) * (SCENE_TO_M ** 3)
}

// The same volume read from a solid's saved shape (su³ at scale 1). The battle server
// has no meshes, so without this a grouped part weighed a plain 2×2×2 block there and
// its real shape in the editor. Cached per saved shape: an edit saves a new one.
const _savedVol = new WeakMap()
function savedVolumeSU3(json) {
  const p = json?.data?.attributes?.position?.array
  if (!p?.length) return 0
  if (_savedVol.has(json)) return _savedVol.get(json)
  const idx = json.data.index?.array, n = idx ? idx.length : p.length / 3
  let vol = 0
  for (let i = 0; i + 2 < n; i += 3) {
    const a = 3 * (idx ? idx[i] : i), b = 3 * (idx ? idx[i + 1] : i + 1), c = 3 * (idx ? idx[i + 2] : i + 2)
    vol += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
         + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2])
         + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
  }
  vol = Math.abs(vol) / 6
  if (!Number.isFinite(vol)) vol = 0
  _savedVol.set(json, vol)
  return vol
}

// Exact volume of a primitive's factory geometry at scale 1 (su³), per type.
const _baseVol = new Map()
function baseVolumeSU3(type) {
  if (_baseVol.has(type)) return _baseVol.get(type)
  let v = 0
  try { const g = createGeometry(type); v = geomVolumeSU3(g); g.dispose() } catch { v = 0 }
  _baseVol.set(type, v)
  return v
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Mass in kg for a single scene object (type/scale only — no real-geometry lookup). */
// Catalogue parts (src/parts) carry their real mass in spec.mass_kg.
onPartsRegistered((p) => { if (!(p.type in ELEC_MASS)) ELEC_MASS[p.type] = p.spec.mass_kg })

export function getMass(type, scale, material) {
  if (type in ELEC_MASS) return ELEC_MASS[type] + housingMassDelta(type, material)
  const density = (MATERIALS[material]?.density > 0 ? MATERIALS[material].density : null) ?? DENSITY[material] ?? DENSITY.default
  const base = type !== 'plane' && !String(type).startsWith('weapon_') ? baseVolumeSU3(type) : 0
  if (base > 0) return Math.max(0.001, base * Math.abs((scale?.x ?? 1) * (scale?.y ?? 1) * (scale?.z ?? 1)) * SCENE_TO_M ** 3 * density)
  return Math.max(0.001, volumeM3(type, scale) * density)
}

/**
 * Mass in kg for a scene object = real volume × density. The volume is the
 * object's ACTUAL mesh (so unions, extrudes, fillets, bends, text and imported
 * models weigh what their shape weighs), else the exact volume of the
 * primitive's factory geometry (capsule, star, gear, pyramids…), else the
 * analytic estimate. Open surfaces (plane) keep their thin-sheet estimate.
 */
export function getMassForObject(o) {
  if (!o) return 0.001
  if (o.type === 'note') return 0          // an annotation, not a body
  if (o.type in ELEC_MASS) return ELEC_MASS[o.type] + housingMassDelta(o.type, o.physics?.material)
  const density = densityOf(o)
  // Weapons keep their tuned block estimate (combat classes are balanced on it).
  if (o.type !== 'plane' && !String(o.type).startsWith('weapon_')) {
    const v = meshVolumeM3(o.id, o.scale)
    if (v != null && v > 0) return Math.max(0.001, v * density)
    const saved = savedVolumeSU3(o.geometryJSON), base = saved || (o.type === 'csg' ? 0 : baseVolumeSU3(o.type))
    if (saved > 0 || (base > 0 && o.type !== 'model')) {
      const s = Math.abs((o.scale?.x ?? 1) * (o.scale?.y ?? 1) * (o.scale?.z ?? 1))
      return Math.max(0.001, base * s * SCENE_TO_M ** 3 * density)
    }
  }
  return Math.max(0.001, volumeM3(o.type, o.scale) * density)
}

// ── Casing: parts with a catalogue weight ────────────────────────────────────
// Boards, sensors, wheels and weapons weigh what their catalogue says. Building
// one in aluminium or iron (obj.physics.casing) scales that by the density
// ratio. Motors with a housing above use housingMassDelta instead. Only the part
// popup writes `casing`, so projects saved before it weigh what they did.
export const isCatalogueWeight = (o) =>
  !!o && !shellVolumeM3(o.type) && (o.type in ELEC_MASS || !!o.weaponId || !!o.weaponAssembly || String(o.type).startsWith('weapon_'))
const casingFactor = (o) => {
  const rho = MATERIALS[o?.physics?.casing]?.density
  return rho > 0 && isCatalogueWeight(o) ? rho / RHO_PLASTIC : 1
}

// ── Solid parts: what the robot's HP comes from ─────────────────────────────
/** A CAD shape or block the player built with — not electronics, motors or weapons. */
export const isSolidPart = (o) =>
  !!o && o.type !== 'note' && !o.isHole && !(o.type in ELEC_MASS) && !o.weaponId && !o.weaponAssembly && !String(o.type).startsWith('weapon_')
/** The part's size, as the kg it would weigh in plastic. */
export const plasticKg = (o) => combatMass(o) * RHO_PLASTIC / densityOf(o)

/**
 * Mass actually used by the simulators: the user's Physics → Body mass when
 * set (obj.physics.mass), else the volume × density estimate above.
 */
export function effectiveMass(o) {
  const m = o?.physics?.mass
  // + the chosen motor's weight (utils/motors.js; 0 for the Standard and for non-motor parts)
  return Math.max(0.001, (Number.isFinite(m) && m > 0 ? m : getMassForObject(o)) * casingFactor(o) + motorMassDelta(o))
}

/**
 * Mass as the battle arena counts it. The arena was tuned when 1 scene unit was
 * 5 cm, and its health, classes, speeds and weight limits all assume that. The
 * editor now draws 1 unit = 1 cm, so a solid part's real-size mass would be
 * 125× lighter than the battle rules expect. Solid parts are weighed at the
 * arena's scale; parts with a fixed mass (electronics, weapons, a mass the user
 * typed) weigh what they weigh.
 */
export const ARENA_UNIT_M = 0.05
export const ARENA_MASS_SCALE = (ARENA_UNIT_M / SCENE_TO_M) ** 3
export function combatMass(o) {
  const m = o?.physics?.mass
  const d = motorMassDelta(o)
  if (Number.isFinite(m) && m > 0) return Math.max(0.001, m * casingFactor(o) + d)
  if (!o || o.type in ELEC_MASS) return Math.max(0.001, getMassForObject(o) * casingFactor(o) + d)
  return getMassForObject(o) * casingFactor(o) * ARENA_MASS_SCALE
}
export function combatTotalMass(objects) { return objects.reduce((sum, o) => sum + combatMass(o), 0) }

/** Total mass (kg) for an array of scene objects */
export function totalMass(objects) {
  return objects.reduce((sum, o) => sum + effectiveMass(o), 0)
}

/**
 * Aggregate moment of inertia about the world-Y axis through the pivot point.
 * Uses parallel-axis theorem: I = I_self + m × d²
 */
export function totalMomentOfInertia(objects, pivotX = 0, pivotZ = 0) {
  return objects.reduce((sum, o) => {
    const m   = effectiveMass(o)
    const dx  = ((o.position?.x ?? 0) - pivotX) * SCENE_TO_M
    const dz  = ((o.position?.z ?? 0) - pivotZ) * SCENE_TO_M
    const r2  = dx * dx + dz * dz
    const r_s = (o.scale?.x ?? 1) * SCENE_TO_M   // self-radius estimate
    return sum + m * r2 + 0.5 * m * r_s * r_s
  }, 0)
}

/** Largest frontal area (m²) in the scene — used for drag */
export function maxFrontalArea(objects) {
  let max = 0.001
  for (const o of objects) {
    const sx = o.scale?.x ?? 1
    const sy = o.scale?.y ?? 1
    const sz = o.scale?.z ?? 1
    // Use the larger of XZ and YZ projected areas
    const a = Math.max(sx * 2, sz * 2) * SCENE_TO_M * (sy * 2 * SCENE_TO_M)
    if (a > max) max = a
  }
  return max
}
