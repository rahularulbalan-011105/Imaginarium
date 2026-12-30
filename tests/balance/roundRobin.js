// ─────────────────────────────────────────────────────────────────────────────
// Battle Robots round-robin: the eight shipped robots (tests/net/fixtures/battle-robots,
// exactly what a browser sends to a match) fight each other on the battle server's own
// simulation (server/match.js), each driven by a simple bot that closes in and uses its
// weapons the way the game's AI does (contactWeapons.aiCommands: a spinner is started once
// and never let go, the hammer saw held, strikers fired when in reach).
//
// The same simulation is deterministic, so each game of a pairing changes the fight a
// little: who starts on which side, how eager each bot is, when it backs off, how it
// steers. Used by tests/balance/round-robin.test.js (BALANCE=1).
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Match } from '../../server/match.js'
import { PHASE } from '../../src/net/protocol.js'
import { sanitizeRobotPayload } from '../../src/net/robotPayload.js'
import { aiCommands } from '../../src/combat/contactWeapons.js'
import { axisOf } from '../../src/combat/robotDynamics.js'
import { mulberry32 } from '../../src/combat/rng.js'

export const BATTLE_ROBOTS = ['tracked', 'horizontal-spinner', 'lifter', 'drum', 'flipper', 'vertical-spinner', 'four-wheel', 'wedge']
const STEP_S = 1 / 60
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

export const loadBattleRobot = (slug) => {
  const c = sanitizeRobotPayload(JSON.parse(readFileSync(resolve(__dirname, '../net/fixtures/battle-robots', `${slug}.json`), 'utf8')))
  if (!c.ok) throw new Error(`${slug}: ${c.reason}`)
  return c.robot
}

/** One bot's driving for this step (the same shape a player's keys make). */
function botInput(m, id, foeId, t, style) {
  const r = m.robots.get(id), o = m.robots.get(foeId)
  const P = r.body.translation(), T = o.body.translation(), f = axisOf(r.body.rotation(), 0, 0, 1)
  const yaw = Math.atan2(f.x, f.z)
  let aim = { x: T.x, z: T.z }
  // With pits, line up behind the opponent and shove it toward the nearest one.
  if (m.plan.pits && m.mode.pitWin) {
    const c = m.plan.half - m.plan.pitSize / 2, pit = { x: Math.sign(T.x || 1) * c, z: Math.sign(T.z || 1) * c }
    const ux = pit.x - T.x, uz = pit.z - T.z, n = Math.hypot(ux, uz) || 1, behind = r.half.z + o.half.z + 1
    const gx = T.x - (ux / n) * behind, gz = T.z - (uz / n) * behind
    if (Math.hypot(gx - P.x, gz - P.z) > 3) aim = { x: gx, z: gz }
  }
  const want = Math.atan2(aim.x - P.x, aim.z - P.z) + style.lead * Math.sin(t * 0.7 + style.phase), err = wrap(want - yaw)
  const dist = Math.max(0, Math.hypot(T.x - P.x, T.z - P.z) - r.half.z - o.half.z)
  // Back off now and then so it is a fight, not one long shove.
  const phase = (t + style.phase) % style.period
  const fwd = Math.abs(err) > 1.2 ? 0.2 : phase > style.period - 1 ? -0.8 : style.push
  return { fwd, turn: Math.max(-1, Math.min(1, -err * 2.5)), recover: true, dist, facing: Math.abs(err) }
}

const hp = (m, id) => { const a = m.actors.get(id); return Math.max(0, a.armor) + Math.max(0, a.core) }

/**
 * One match between two Battle Robots. `game` picks the variation (sides and bot styles).
 * Returns { winner: slug | null, method, seconds, damage: { [slug]: dealt } }.
 */
export async function fight(slugA, slugB, { game = 0, mode = 'COMBINED', maxSeconds = 180, trace = null } = {}) {
  const rnd = mulberry32(0x9e3779b9 ^ (game * 7919 + slugA.length * 131 + slugB.length))
  const style = () => ({ phase: rnd() * 6, period: 5 + rnd() * 3, push: 0.8 + rnd() * 0.2, lead: (rnd() - 0.5) * 0.3, skill: 0.45 + rnd() * 0.35 })
  const swap = game % 2 === 1
  const [first, second] = swap ? [slugB, slugA] : [slugA, slugB]
  const m = new Match([{ id: 'A', robot: loadBattleRobot(first) }, { id: 'B', robot: loadBattleRobot(second) }], (e, d) => { if (trace && e === 'event') trace(d, m) }, { mode, matchMs: maxSeconds * 1000 })
  await m.build()
  m.phase = PHASE.active
  const styles = { A: style(), B: style() }, hp0 = { A: hp(m, 'A'), B: hp(m, 'B') }
  let seq = 0
  const steps = Math.ceil(maxSeconds / STEP_S) + 60
  for (let i = 0; i < steps && m.phase === PHASE.active; i++) {
    const t = i * STEP_S
    seq++
    for (const [id, foe] of [['A', 'B'], ['B', 'A']]) {
      const inp = botInput(m, id, foe, t, styles[id])
      m.setInput(id, { fwd: inp.fwd, turn: inp.turn, primary: false, secondary: false, recover: inp.recover, seq })
      if (i % 6 === 0) {
        const r = m.robots.get(id)
        r.units.forEach((u, slot) => {
          if (u.gone || !u.def) return
          for (const act of aiCommands(u.weaponId, u.channels, { dist: inp.dist, reach: r.half.z + 2.5, facing: inp.facing, hit: u.touching === foe, t, skill: styles[id].skill })) m.action(id, { slot, action: act, phase: 'press' })
        })
      }
    }
    m.step()
  }
  const live = m.phase === PHASE.active
  if (live) m.snapshot()
  const res = m.result || { method: 'unfinished', winner: null, elapsed: m.activeMs }
  const name = { A: first, B: second }
  const out = {
    winner: res.winner ? name[res.winner] : null, method: res.method,
    seconds: Math.round((res.elapsed ?? m.activeMs) / 100) / 10,
    damage: { [first]: Math.round(hp0.B - hp(m, 'B')), [second]: Math.round(hp0.A - hp(m, 'A')) },
  }
  m.stop?.()
  return out
}

/** Every robot against every other, `games` times per pairing. */
export async function roundRobin({ games = 10, mode = 'COMBINED', robots = BATTLE_ROBOTS, log = null } = {}) {
  const table = Object.fromEntries(robots.map((r) => [r, { wins: 0, losses: 0, draws: 0, fights: 0, vs: {} }]))
  for (let i = 0; i < robots.length; i++) for (let j = i + 1; j < robots.length; j++) {
    const a = robots[i], b = robots[j]
    for (let g = 0; g < games; g++) {
      const r = await fight(a, b, { game: g, mode })
      for (const s of [a, b]) {
        const row = table[s], foe = s === a ? b : a
        row.fights++
        row.vs[foe] ??= { w: 0, l: 0, d: 0 }
        if (!r.winner) { row.draws++; row.vs[foe].d++ } else if (r.winner === s) { row.wins++; row.vs[foe].w++ } else { row.losses++; row.vs[foe].l++ }
      }
      log?.(`${a} v ${b} #${g}: ${r.winner ?? 'draw'} by ${r.method} in ${r.seconds} s`)
    }
  }
  for (const row of Object.values(table)) row.winRate = row.fights ? row.wins / row.fights : 0
  return table
}
