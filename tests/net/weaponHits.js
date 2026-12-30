// Does a weapon really hit? Fights on the battle server's own simulation (server/match.js), where a
// hit counts only when the damage system is handed one from that weapon, on the other robot. Touching
// is not enough: a still blade or a raised hammer leaning on somebody does nothing.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { Match } from '../../server/match.js'
import { PHASE } from '../../src/net/protocol.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { aiCommands } from '../../src/combat/contactWeapons.js'

export const BATTLE_ROBOTS = ['wedge', 'vertical-spinner', 'horizontal-spinner', 'lifter', 'flipper', 'drum', 'tracked', 'four-wheel']
export const fixture = (n) => JSON.parse(readFileSync(resolve(__dirname, 'fixtures/battle-robots', `${n}.json`), 'utf8'))
export const loadRobot = (n) => sanitizeRobotPayload(fixture(n)).robot
export const weaponsOf = (n) => loadRobot(n).parts.filter((p) => p.weaponId).map((p) => p.weaponId)

/** Every weapon hit a match hands to its damage system, from now on. */
export function recordHits(m) {
  const hits = [], apply = m.damage.apply.bind(m.damage)
  m.damage.apply = (e) => {
    if (e.weaponKey?.startsWith('contact:') && e.targetId !== e.sourceId) hits.push({ by: e.sourceId, on: e.targetId, weapon: e.weaponKey.slice(8), tick: m.tick, at: e.hitPoint, impact: e.impact })
    return apply(e)
  }
  return hits
}

export async function duel(a, b) {
  const m = new Match([{ id: 'a', robot: loadRobot(a) }, { id: 'b', robot: loadRobot(b) }], () => {}, { mode: 'KNOCKOUT_ONLY' })
  await m.build()
  m.phase = PHASE.active
  const A = m.robots.get('a'), B = m.robots.get('b')
  let seq = 0
  const drive = (fwd = 0, turn = 0) => {
    seq++
    for (const id of ['a', 'b']) m.setInput(id, { fwd: id === 'a' ? fwd : 0, turn: id === 'a' ? turn : 0, primary: false, secondary: false, recover: false, aim: null, seq })
    m.step()
  }
  /** Stand the other robot in front, `gap` apart: nose to nose, or turned `side`-on. */
  const face = (gap, side = false) => {
    const p = A.body.translation(), q = A.body.rotation(), n = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)).setY(0).normalize()
    // back to the middle first, so no wall is ever in the way
    const yaw = Math.atan2(n.x, n.z), quat = (y) => ({ x: 0, y: Math.sin(y / 2), z: 0, w: Math.cos(y / 2) }), d = A.half.z + (side ? B.half.x : B.half.z) + gap
    const put = (r, x, z, y) => { r.body.setTranslation({ x, y: r.half.y + 0.05, z }, true); r.body.setRotation(quat(y), true); r.body.setLinvel({ x: 0, y: 0, z: 0 }, true); r.body.setAngvel({ x: 0, y: 0, z: 0 }, true); r.recover = null; r.units.forEach((u) => u.phys.snap()) }
    put(A, -n.x * d / 2, -n.z * d / 2, yaw); put(B, n.x * d / 2, n.z * d / 2, yaw + (side ? Math.PI / 2 : Math.PI))
  }
  return { m, A, B, hits: recordHits(m), drive, face }
}

/**
 * One weapon of robot `a` used alone against `b`, the way the game's own AI uses it: drive in, attack,
 * back off, four times over. The other weapon stays switched off, and in the way if it is in the way.
 */
export async function solo(a, b, weaponId, { rounds = 4 } = {}) {
  const { m, A, B, hits, drive, face } = await duel(a, b)
  const slot = A.units.findIndex((u) => u.weaponId === weaponId), u = A.units[slot]
  let t = 0
  for (let k = 0; k < rounds && m.phase === PHASE.active; k++) {
    face(9)
    for (let i = 0; i < 150 && m.phase === PHASE.active; i++, t += 1 / 60) {
      if (i % 6 === 0) {
        const P = A.body.translation(), T = B.body.translation(), dist = Math.max(0, Math.hypot(T.x - P.x, T.z - P.z) - A.half.z - B.half.z)
        for (const { id: action, phase } of aiCommands(weaponId, u.channels, { dist, reach: A.half.z + 2.5, facing: 0, hit: u.touching === 'b', t: t + 2, skill: 0.6 })) m.action('a', { slot, action, phase })
      }
      drive(i < 120 ? 0.8 : -0.8)
    }
  }
  const mine = hits.filter((h) => h.by === 'a' && h.weapon === weaponId)
  m.stop?.()
  return { hits: mine.length, strays: hits.filter((h) => h.by === 'a' && h.weapon !== weaponId).length, impact: Math.round(mine.reduce((n, h) => n + (h.impact || 0), 0)) }
}

/**
 * A robot sitting on the lifter's forks: drive them under its side, `lift` or leave them down, then
 * bring the hammer down. Returns how many of the `swings` landed while the forks were touching it.
 */
export async function hammerOnForks(b, { lift = true, swings = 4 } = {}) {
  const { m, A, hits, drive, face } = await duel('lifter', b)
  const slot = (id) => A.units.findIndex((u) => u.weaponId === id), act = (id, action) => m.action('a', { slot: slot(id), action, phase: 'press' })
  let landed = 0
  for (let k = 0; k < swings && m.phase === PHASE.active; k++) {
    face(9, true)
    act('lifter-forks', 'lower'); act('hammer', 'raise')
    for (let i = 0; i < 70; i++) drive(0.8)
    if (lift) { act('lifter-forks', 'lift'); for (let i = 0; i < 25; i++) drive(0.3) }
    const before = hits.length
    let on = false
    act('hammer', 'strike')
    for (let i = 0; i < 40; i++) { drive(0.3); on ||= A.units[slot('lifter-forks')].touching === 'b' }
    if (on && hits.slice(before).some((h) => h.by === 'a' && h.weapon === 'hammer')) landed++
  }
  m.stop?.()
  return landed
}
