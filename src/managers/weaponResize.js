// ─────────────────────────────────────────────────────────────────────────────
// Resizing any part of an imported weapon resizes the WHOLE weapon.
//
// Every interactive resize path (Tinkercad handles, the scale gizmo, typed
// sizes in the panels, the on-canvas size labels) asks `beginWeaponResize`
// first. For a weapon part it returns a context, and the path turns its own
// per-axis change into ONE uniform factor and hands it to `scaleAssembly`,
// which resizes every part of that weapon about the weapon's root. The robot
// the weapon is bolted to is never touched.
// ─────────────────────────────────────────────────────────────────────────────

import { useSceneStore } from '../stores/sceneStore.js'
import { objectManager } from './ObjectManager.js'
import { weaponRootFor, weaponMembers } from '../utils/weaponAssembly.js'
import { scaleAssembly, assemblyScaleOf } from '../utils/scaleAssembly.js'

/** For a part of an imported weapon: where the resize starts. Otherwise null. */
export function beginWeaponResize(partId) {
  const hub = weaponRootFor(partId)
  if (!hub) return null
  const o = useSceneStore.getState().objects.find((x) => x.id === partId)
  if (!o) return null
  const s = o.scale || { x: 1, y: 1, z: 1 }
  return { hub, partId, s0: { x: s.x || 1, y: s.y || 1, z: s.z || 1 }, asm0: assemblyScaleOf(hub) }
}

/**
 * One uniform factor from per-axis ratios: the axis that changed the most
 * (bigger or smaller) decides, so dragging a single side still resizes.
 */
export function uniformFactor(f) {
  let best = 1, far = 0
  for (const k of ['x', 'y', 'z']) {
    const v = f?.[k]
    if (!Number.isFinite(v) || v <= 0) continue
    const d = Math.abs(Math.log(v))
    if (d > far) { far = d; best = v }
  }
  return best
}

/** The factor a new scale for the resized part means, relative to the start. */
export function factorFromScale(ctx, scale) {
  return uniformFactor({ x: scale.x / ctx.s0.x, y: scale.y / ctx.s0.y, z: scale.z / ctx.s0.z })
}

/**
 * Resize the whole weapon to `u` × its size when the resize began. Silent by
 * default (no history entry): the caller records one when the edit is done.
 */
export function applyWeaponResize(ctx, u, opts = {}) {
  const r = scaleAssembly(ctx.hub, ctx.asm0 * u, { silent: opts.silent !== false })
  syncMeshes(ctx.hub)
  return r
}

/** Typed size for a weapon part: resize the whole weapon instead. True if it was one. */
export function resizeWeaponFromScale(partId, scale, opts = {}) {
  const ctx = beginWeaponResize(partId)
  if (!ctx) return false
  applyWeaponResize(ctx, factorFromScale(ctx, scale), opts)
  return true
}

/** The weapon's size as a percentage of how it was imported (for labels). */
export const weaponSizeLabel = (ctx) => `Weapon size ${Math.round(assemblyScaleOf(ctx.hub) * 100)}%`

function syncMeshes(hub) {
  const byId = new Map(useSceneStore.getState().objects.map((o) => [o.id, o]))
  for (const id of weaponMembers(hub)) {
    const o = byId.get(id), m = objectManager.getMesh(id)
    if (!o || !m) continue
    m.position.set(o.position.x, o.position.y, o.position.z)
    m.rotation.set(o.rotation.x, o.rotation.y, o.rotation.z)
    m.scale.set(o.scale.x, o.scale.y, o.scale.z)
    m.updateMatrixWorld(true)
  }
}
