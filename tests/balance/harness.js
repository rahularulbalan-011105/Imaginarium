// ─────────────────────────────────────────────────────────────────────────────
// Battle balance harness: real matches between two robots, on the battle server's
// own simulation (server/match.js — the same physics, damage, parts and rules
// every online match uses), each robot driven by a simple bot that closes in and
// uses its weapon the way the game's AI does (contactWeapons.aiCommands).
//
// Used by tests/balance/*.test.js. Run the long report with:
//   BALANCE=1 npx vitest run tests/balance
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three'
import { Match } from '../../server/match.js'
import { PHASE, ROBOT_SCHEMA_VERSION } from '../../src/net/protocol.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import HULLS from '../../src/combat/weaponHulls.json'
import { CONTACT_WEAPONS, aiCommands } from '../../src/combat/contactWeapons.js'
import { axisOf } from '../../src/combat/robotDynamics.js'

const STEP_S = 1 / 60

/**
 * A robot: a box chassis, optional armour plates on its sides, optional weapon
 * on its nose. Everything in the chassis' frame (+Z = front).
 * opts: { name, weapon, material, plates: 0..4 (front, left, right, back), size: 1 }
 */
export function robot({ name = 'Bot', weapon = null, material = 'aluminium', plates = 0, size = 1 } = {}) {
  const half = { x: 2.6 * size, y: 0.9 * size, z: 3 * size }
  const mat = { physics: { material } }
  const parts = [{ id: 'c', name, type: 'box', position: { x: 0, y: half.y, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { ...half }, ...mat }]
  const boxes = [{ id: 'c', c: { x: 0, y: 0, z: 0 }, h: { ...half }, parent: null }]
  const bonds = []
  const sides = [['pf', 0, half.z + 0.15, half.x * 0.9, 0.15], ['pl', half.x + 0.15, 0, 0.15, half.z * 0.9], ['pr', -half.x - 0.15, 0, 0.15, half.z * 0.9], ['pb', 0, -half.z - 0.15, half.x * 0.9, 0.15]]
  for (const [id, x, z, hx, hz] of sides.slice(0, plates)) {
    const h = { x: hx, y: half.y * 0.8, z: hz }
    parts.push({ id, name: 'Armour plate', type: 'box', position: { x, y: half.y, z }, rotation: { x: 0, y: 0, z: 0 }, scale: h, ...mat })
    boxes.push({ id, c: { x, y: 0, z }, h, parent: 'c' })
    bonds.push({ parentId: 'c', childId: id })
  }
  const weapons = []
  if (weapon) {
    let rear = -Infinity
    for (const r of Object.values(HULLS[weapon])) for (const h of r) for (let i = 0; i < h.length; i += 3) rear = Math.max(rear, h[i])
    const nose = half.z + (plates ? 0.3 : 0)
    const F = new THREE.Matrix4().makeTranslation(0, -half.y + 0.12, nose + rear * 0.5).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2)).multiply(new THREE.Matrix4().makeScale(0.5 * size, 0.5 * size, 0.5 * size))
    const ids = {}
    for (const role of Object.keys(HULLS[weapon])) {
      const id = `w_${role}`
      ids[role] = id
      parts.push({ id, name: `${weapon} - ${role}`, type: 'csg', position: { x: 0, y: half.y, z: nose + 1 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 0.5, y: 0.5, z: 0.5 }, weaponId: role === Object.keys(HULLS[weapon])[0] ? weapon : undefined, weaponAssembly: `w_${Object.keys(HULLS[weapon])[0]}`, weaponPart: role, ...mat })
      boxes.push({ id, c: { x: 0, y: -half.y * 0.3, z: nose + 1.2 * size }, h: { x: 0.9 * size, y: 0.5 * size, z: 1.2 * size }, parent: 'c' })
    }
    const hub = `w_${Object.keys(HULLS[weapon])[0]}`
    bonds.push({ parentId: plates ? 'pf' : 'c', childId: hub })
    for (const id of Object.values(ids)) if (id !== hub) bonds.push({ parentId: hub, childId: id })
    weapons.push({ weaponId: weapon, ids, frames: Object.fromEntries(Object.keys(HULLS[weapon]).map(r => [r, F.toArray()])) })
  }
  return { schema: ROBOT_SCHEMA_VERSION, rootId: 'c', name, parts, bonds, attachments: {}, body: { half, comY: 0, weapons, parts: boxes } }
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

/** One bot's inputs for this step. Same shape a player's keys make. */
function botInput(m, id, foeId, t) {
  const r = m.robots.get(id), o = m.robots.get(foeId)
  const P = r.body.translation(), T = o.body.translation(), f = axisOf(r.body.rotation(), 0, 0, 1)
  const yaw = Math.atan2(f.x, f.z)
  // With pits, a player lines up behind the opponent and shoves it toward the
  // nearest one; without, it just goes for the opponent.
  let aim = { x: T.x, z: T.z }
  if (m.plan.pits && m.mode.pitWin) {
    const c = m.plan.half - m.plan.pitSize / 2, pit = { x: Math.sign(T.x || 1) * c, z: Math.sign(T.z || 1) * c }
    const ux = pit.x - T.x, uz = pit.z - T.z, n = Math.hypot(ux, uz) || 1, behind = r.half.z + o.half.z + 1
    const gx = T.x - (ux / n) * behind, gz = T.z - (uz / n) * behind
    if (Math.hypot(gx - P.x, gz - P.z) > 3) aim = { x: gx, z: gz }
  }
  const want = Math.atan2(aim.x - P.x, aim.z - P.z), err = wrap(want - yaw)
  const dist = Math.max(0, Math.hypot(T.x - P.x, T.z - P.z) - r.half.z - o.half.z)
  // Back off now and then so it is a fight, not one long shove.
  const phase = (t + (id === 'A' ? 0 : 1.7)) % 6
  const fwd = Math.abs(err) > 1.2 ? 0.2 : phase > 5 ? -0.8 : 0.9
  return { fwd, turn: Math.max(-1, Math.min(1, -err * 2.5)), recover: true, dist, facing: Math.abs(err) }
}

/**
 * Play one match. Returns { seconds, method, winner, damage, firstDamageAt, partsLost, weaponsLost, events }.
 * @param a, b   robot() payloads
 * @param onMatch  called with the match before it starts, to watch it
 * @param mode   'PIT_ELIMINATION' | 'KNOCKOUT_ONLY' | 'COMBINED'
 */
export async function play(a, b, { mode = 'COMBINED', maxSeconds = 180, skill = 0.6, onMatch = null } = {}) {
  const sent = []
  const players = [['A', a], ['B', b]].map(([id, p]) => { const c = sanitizeRobotPayload(p); if (!c.ok) throw new Error(c.reason); return { id, robot: c.robot } })
  const m = new Match(players, (e, d) => sent.push([e, d]), { mode, matchMs: maxSeconds * 1000 })
  await m.build()
  onMatch?.(m)
  m.phase = PHASE.active
  let seq = 0, firstDamageAt = null
  const hp0 = { A: hp(m, 'A'), B: hp(m, 'B') }
  const steps = Math.ceil(maxSeconds / STEP_S) + 60
  for (let i = 0; i < steps && m.phase === PHASE.active; i++) {
    const t = i * STEP_S
    seq++
    for (const [id, foe] of [['A', 'B'], ['B', 'A']]) {
      const inp = botInput(m, id, foe, t)
      m.setInput(id, { fwd: inp.fwd, turn: inp.turn, primary: false, secondary: false, recover: inp.recover, seq })
      // The weapon, as the AI would use it, a few times a second.
      if (i % 6 === 0) {
        const r = m.robots.get(id)
        r.units.forEach((u, slot) => {
          if (u.gone || !u.def) return
          const reach = r.half.z + 2.5
          for (const { id: action, phase } of aiCommands(u.weaponId, u.channels, { dist: inp.dist, reach, facing: inp.facing, hit: u.touching === foe, t, skill })) m.action(id, { slot, action, phase })
        })
      }
    }
    m.step()
    if (firstDamageAt == null && (hp(m, 'A') < hp0.A || hp(m, 'B') < hp0.B)) firstDamageAt = t
  }
  m.snapshot()
  const res = m.result || { method: 'unfinished', winner: null, elapsed: m.activeMs }
  const events = sent.filter(([e]) => e === 'event').map(([, d]) => d)
  const out = {
    seconds: Math.round((res.elapsed ?? m.activeMs) / 100) / 10,
    method: res.method, winner: res.winner,
    damage: { A: Math.round(hp0.A - hp(m, 'A')), B: Math.round(hp0.B - hp(m, 'B')) },
    hp0, firstDamageAt: firstDamageAt == null ? null : Math.round(firstDamageAt * 10) / 10,
    partsLost: events.filter(e => e.kind === 'detach').length,
    weaponsLost: [...m.robots.values()].reduce((n, r) => n + r.units.filter(u => u.gone).length, 0),
    hits: events.filter(e => e.kind === "damage").length, events,
    m, snapshots: sent.filter(([e]) => e === 'snapshot').map(([, d]) => d),
  }
  m.stop?.()
  return out
}

function hp(m, id) { const a = m.actors.get(id); return Math.max(0, a.armor) + Math.max(0, a.core) }

export const WEAPONS = Object.keys(CONTACT_WEAPONS)
