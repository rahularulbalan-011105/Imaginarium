// ─────────────────────────────────────────────────────────────────────────────
// Part weight options for the selected-part popup (components/ComponentPopup.jsx).
// Weight cards set the part's REAL mass: obj.physics.mass (kg) — the field
// Physics → Body edits and `effectiveMass()` reads. Speed and torque do NOT live
// here: they come from the part's motor (utils/motors.js). No imports.
// ─────────────────────────────────────────────────────────────────────────────

export const WEIGHT_OPTIONS = [
  { id: 'light',  label: 'Light',  kg: 0.5 },
  { id: 'normal', label: 'Normal', kg: 1.0 },
  { id: 'heavy',  label: 'Heavy',  kg: 1.5 },
  { id: 'ultra',  label: 'Ultra',  kg: 2.0 },
]

/** Weight option whose mass matches the part's explicit mass (±0.5 %), else null. */
export function weightOptionOf(obj) {
  const m = obj?.physics?.mass
  if (!Number.isFinite(m)) return null
  return WEIGHT_OPTIONS.find((w) => Math.abs(w.kg - m) <= w.kg * 0.005) ?? null
}

/**
 * Patch for obj.physics: new part weight, motor and/or material (undefined = leave alone).
 * Choosing a material drops a typed mass override unless a weight is chosen with it, so the
 * part then weighs material density × volume. Also drops the retired speedLevel.
 */
export function physicsPatch(obj, { weightKg, motor, material } = {}) {
  const { speedLevel, ...phys } = obj?.physics ?? {}   // eslint-disable-line no-unused-vars
  if (material != null) { phys.material = material; if (weightKg == null) delete phys.mass }
  if (weightKg != null) phys.mass = weightKg
  if (motor != null) phys.motor = motor
  return { physics: phys }
}
