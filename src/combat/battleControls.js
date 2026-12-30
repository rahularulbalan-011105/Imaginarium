// ─────────────────────────────────────────────────────────────────────────────
// Battle controls — which key does what. Pure; gameStore persists it.
//
// The three weapon keys (Space / Q / E) always drive the SELECTED weapon, so
// Space never fires every weapon at once. Giving one weapon's action its own
// key makes that key work whichever weapon is selected.
// ─────────────────────────────────────────────────────────────────────────────

import { CONTACT_WEAPONS } from './contactWeapons.js'
import { weaponById } from './weaponCatalogue.js'

export const DEFAULT_BATTLE_KEYS = {
  up: 'w', down: 's', left: 'a', right: 'd',
  A: ' ', B: 'q', C: 'e',
  recover: 'r', camera: 'c',
}
export const BASE_LABELS = {
  up: 'Forward', down: 'Back', left: 'Turn left', right: 'Turn right',
  A: 'Main attack', B: 'Second action', C: 'Third action', recover: 'Recover', camera: 'Change camera',
}
/** Keys that always belong to the game. */
export const RESERVED = new Set(['Escape', 'Tab', 'F1', 'F2', 'F3', 'F4', 'F5', 'F9', 'F11', 'F12', '1', '2', '3', '4'])

export const normKey = (k) => (typeof k === 'string' && k.length === 1 ? k.toLowerCase() : k)
const NAMES = { ' ': 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Control: 'Ctrl' }
export const keyLabel = (k) => (k == null || k === '' ? '—' : NAMES[k] || (k.length === 1 ? k.toUpperCase() : k))

/** Merge the older saved config (movement + self-right) into the battle keys. */
export function battleKeys(controls) {
  const p1 = controls?.p1 || {}
  return {
    ...DEFAULT_BATTLE_KEYS,
    ...Object.fromEntries(['up', 'down', 'left', 'right'].filter(k => p1[k]).map(k => [k, p1[k]])),
    A: p1.fire || ' ', recover: p1.flip || 'r',
    ...(controls?.battle || {}),
  }
}

const own = (controls, weaponId, actionId) => controls?.weaponKeys?.[weaponId]?.[actionId]

/** The key for one action of one weapon, and whether it is that weapon's own. */
export function keyFor(controls, weaponId, action) {
  const o = own(controls, weaponId, action.id)
  if (o !== undefined) return { key: o, direct: true }
  return { key: battleKeys(controls)[action.key], direct: false }
}

/** press | hold | toggle — the player's choice, else the weapon's default. */
export function modeFor(controls, weaponId, action) {
  // A choice saved when there was one (spinners used to be on/off) no longer counts.
  const own = controls?.weaponModes?.[weaponId]?.[action.id]
  return own && modesFor(weaponId, action).includes(own) ? own : action.mode
}

/** Which modes make sense for an action (an empty list = no choice to offer). */
export function modesFor(weaponId, action) {
  const c = CONTACT_WEAPONS[weaponId]?.channels[action.channel]
  if (c?.type === 'move') return ['hold', 'press']
  return []
}

/**
 * What a key press means right now: [{ weapon, action }].
 * `mounted` = [{ slot, weaponId }], `selected` = slot index.
 */
export function actionsForKey(controls, key, mounted, selected) {
  const k = normKey(key), out = []
  for (const m of mounted) {
    for (const action of CONTACT_WEAPONS[m.weaponId]?.actions || []) {
      const b = keyFor(controls, m.weaponId, action)
      if (normKey(b.key) !== k) continue
      if (b.direct || m.slot === selected) out.push({ weapon: m, action })
    }
  }
  return out
}

/** Keys used for two jobs at once. Only looks at weapons that are mounted. */
export function conflicts(controls, weaponIds = []) {
  const keys = battleKeys(controls)
  const uses = new Map()
  const add = (k, label, scope) => {
    if (!k) return
    const n = normKey(k)
    if (!uses.has(n)) uses.set(n, [])
    uses.get(n).push({ label, scope })
  }
  for (const [id, k] of Object.entries(keys)) add(k, BASE_LABELS[id] || id, 'base')
  for (const w of new Set(weaponIds)) {
    for (const a of CONTACT_WEAPONS[w]?.actions || []) {
      const b = keyFor(controls, w, a)
      if (b.direct) add(b.key, `${weaponById(w)?.name || w}: ${a.label}`, 'direct')
    }
  }
  const out = []
  for (const [key, list] of uses) if (list.length > 1) out.push({ key, labels: list.map(u => u.label) })
  return out
}

/** Why a key cannot be used, or null if it can. */
export function rejectKey(key) {
  if (RESERVED.has(key)) return `${keyLabel(key)} is used by the game itself`
  if (['Meta', 'ContextMenu', 'CapsLock', 'Dead', 'Unidentified', 'Process'].includes(key)) return 'That key cannot be used'
  return null
}
