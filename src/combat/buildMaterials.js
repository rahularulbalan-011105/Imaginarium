// ─────────────────────────────────────────────────────────────────────────────
// Build materials — what a part is MADE OF.
//
// One registry, read by everything: the component library's picker, the mass
// calculation, part durability, mount strength, armour resistance and the
// damage look. There is deliberately no second list of densities anywhere.
//
// It stores on `obj.physics.material`, the field the articulated-physics
// runtime and combat ALREADY use, so an iron plate weighs the same to the
// legged-robot solver, the sumo ring and the arena — and so material rides the
// existing save/load, undo/redo and duplicate paths with no new persistence.
//
// WHY THE NUMBERS LOOK LIKE THIS
// `density` is real (kg/m³) and is the ONLY physical quantity here; it is
// imported from robotics/materials.js rather than restated, because a plate
// that weighs one thing to the solver and another to the builder is the bug
// this module exists to prevent.
//
// The four multipliers are GAMEPLAY BALANCE, not engineering. Real iron is not
// 4.5× "more durable" than real plastic in any measurable sense — the figure is
// chosen so that choosing iron feels decisively tougher while still losing to a
// well-built aluminium robot. They are tuning knobs; change them freely.
//
// Movement is NOT in this table on purpose. Speed and acceleration must emerge
// from mass, motor torque and traction, so a heavy robot with strong motors can
// out-drive a light one with weak motors. Nothing here may set a speed.
// ─────────────────────────────────────────────────────────────────────────────

import { MATERIALS } from '../managers/physics/robotics/materials.js'

const density = (key) => {
  const d = MATERIALS[key]?.density
  if (!(d > 0)) throw new Error(`buildMaterials: no density for "${key}" in robotics/materials.js`)
  return d
}

export const BUILD_MATERIALS = {
  plastic: {
    key: 'plastic',
    label: 'Plastic',
    blurb: 'Light and fast',
    hint: 'Easy to push around, breaks sooner.',
    density: density('plastic'),
    durability: 1.0,        // part HP multiplier
    impactResist: 1.0,      // divides incoming impact damage
    attachStrength: 1.0,    // mount strength multiplier — how well it stays bolted on
    deformResist: 1.0,      // resistance to visible denting/cracking
    // 1–3 pips for the child-facing UI. Weight is a FACT of the density;
    // the other two follow the multipliers above.
    pips: { weight: 1, strength: 1, protection: 1 },
    swatch: '#c7d2fe',
    damageLook: 'crack',    // plastic cracks
  },
  aluminium: {
    key: 'aluminium',
    label: 'Aluminium',
    blurb: 'Balanced',
    hint: 'A good all-rounder.',
    density: density('aluminium'),
    durability: 2.5,
    impactResist: 2.2,
    attachStrength: 2.0,
    deformResist: 2.0,
    pips: { weight: 2, strength: 2, protection: 2 },
    swatch: '#cbd5e1',
    damageLook: 'dent',     // aluminium dents and scratches
  },
  iron: {
    key: 'iron',
    label: 'Iron',
    blurb: 'Heavy and strong',
    hint: 'Hard to shift, slower to get going.',
    density: density('iron'),
    durability: 4.5,
    impactResist: 4.0,
    attachStrength: 3.5,
    deformResist: 3.8,
    pips: { weight: 3, strength: 3, protection: 3 },
    swatch: '#94a3b8',
    damageLook: 'batter',   // iron takes heavy impact marks
  },
}

export const BUILD_MATERIAL_KEYS = Object.keys(BUILD_MATERIALS)

// Projects saved before `iron` existed used `steel` for the heavy plate. It is
// still a valid material in the physics registry, so those files keep loading
// and keep their mass; for gameplay it reads as iron. Never remove this.
const LEGACY = { steel: 'iron', metal: 'iron' }

/** The neutral default: what an unspecified part is treated as. */
export const DEFAULT_BUILD_MATERIAL = 'plastic'

/** Resolve any stored key (including legacy) to a build material, or null. */
export function buildMaterial(key) {
  if (!key) return null
  return BUILD_MATERIALS[key] || BUILD_MATERIALS[LEGACY[key]] || null
}

/** The build material of a scene object, or null when it has none set. */
export function buildMaterialOf(obj) {
  return buildMaterial(obj?.physics?.material)
}

/**
 * What a part behaves as when nothing is set. Returning the DEFAULT rather than
 * null keeps the damage maths branch-free, but callers that need to know
 * whether the player actually CHOSE a material must use buildMaterialOf.
 */
export function effectiveBuildMaterial(obj) {
  return buildMaterialOf(obj) || BUILD_MATERIALS[DEFAULT_BUILD_MATERIAL]
}

// ── Which parts may have their material changed ─────────────────────────────
// A battery, a board, a motor or a sensor is a manufactured object with a fixed
// physical definition: "aluminium Arduino" is meaningless, and letting a player
// make a battery out of plastic to save weight is a loophole, not a choice.
// Weapons carry their own mass from the weapon registry for the same reason.
//
// Everything else — the shapes people actually build a chassis and armour from —
// is selectable.
const FIXED_TYPES = /^(arduino|subo|esp32|servo|motor_bo|motor_dc|motor|led|buzzer|oled|ultrasonic|ir_sensor|gas_sensor|ldr|dht11|color_sensor|free_wheels|weapon_)/

export function materialSelectable(typeOrObj) {
  const t = typeof typeOrObj === 'string' ? typeOrObj : typeOrObj?.type
  if (!t) return false
  return !FIXED_TYPES.test(t)
}

/**
 * The patch to apply to a scene object to set (or clear) its material.
 * Returns `{ physics }` ready for updateObject — it preserves every other
 * physics field, because `physics` also carries mass overrides, collider
 * choice, servo config and joint limits.
 */
export function materialPatch(obj, key) {
  const physics = { ...(obj?.physics || {}) }
  if (key && BUILD_MATERIALS[key]) physics.material = key
  else delete physics.material
  return { physics: Object.keys(physics).length ? physics : undefined }
}

/** Sum of pips across an assembly, for the builder's weight/strength readout. */
export function materialMixOf(objects) {
  const mix = {}
  for (const o of objects || []) {
    const m = buildMaterialOf(o)
    if (m) mix[m.key] = (mix[m.key] || 0) + 1
  }
  return mix
}

/**
 * The physics patch a part MADE FROM other parts keeps (Combine, group, cut
 * holes, extrude, fillet, round, slice). Only the build material carries over —
 * a mass override or collider choice described the old shape, not the new one.
 * The first solid source with a material wins (in a subtract that is the solid
 * being cut, never the hole); with none set the result stays unset, exactly as
 * before. Returns {} or { physics: { material } }, ready to spread into a part.
 */
export function inheritedMaterial(...sources) {
  const list = sources.flat().filter(Boolean)
  const pick = list.find(o => !o.isHole && buildMaterialOf(o)) || list.find(o => buildMaterialOf(o))
  const m = buildMaterialOf(pick)
  return m ? { physics: { material: m.key } } : {}
}
