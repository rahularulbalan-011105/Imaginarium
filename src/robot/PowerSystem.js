import { getComponentDef } from './componentRegistry.js'
import { motorPowerMul } from '../utils/motors.js'

// ── Power system (Stage 6) ───────────────────────────────────────────────────
// Sums the current draw of a blueprint's components (from the Component
// Registry's electrical specs) and checks it against the declared battery
// budget. Purely advisory for now — it powers a readout in the wizard and a
// future "battery can't supply this" warning.

/** Total current draw (mA) of a blueprint's actuators + sensors + controller. */
export function computePowerDraw(blueprint, byId = null) {
  if (!blueprint) return 0
  const parts = [
    ...(blueprint.actuators ?? []),
    ...(blueprint.sensors ?? []),
    ...(blueprint.controller ? [blueprint.controller] : []),
  ]
  let total = 0
  for (const p of parts) {
    // A stronger motor draws more (utils/motors.js): scale by the chosen motor.
    total += (getComponentDef(p.type)?.electrical?.currentDraw_mA ?? 0) * (byId ? motorPowerMul(byId.get ? byId.get(p.componentId) : byId[p.componentId]) : 1)
  }
  return total
}

/** { draw_mA, budget_mA, ok } — ok=true when no budget is set or draw fits. */
export function validatePower(blueprint, byId = null) {
  const draw_mA   = Math.round(computePowerDraw(blueprint, byId))
  const budget_mA = blueprint?.power?.budget_mA ?? 0
  return { draw_mA, budget_mA, ok: budget_mA <= 0 || draw_mA <= budget_mA }
}
