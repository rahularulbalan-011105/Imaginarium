import * as THREE from 'three'
import HULLS from './weaponHulls.json'
import { contactWeapon } from './contactWeapons.js'

// ─────────────────────────────────────────────────────────────────────────────
// How big an arena two robots need. Decided once, before a match, from both of
// them; then everything — floor, walls, pits, start places, cameras, the AI and
// the rules — reads this one plan. The browser (practice) and the battle server
// (online) both call planArena, so the two can never disagree.
//
//        ┌─────┬───────────────┬─────┐  ─┐
//        │ pit │               │ pit │   │ pitSize
//        ├─────┘               └─────┤  ─┘
//        │    ◇→            ←◇       │      ◇ start places, on the X axis
//        ├─────┐               ┌─────┤
//        │ pit │               │ pit │
//        └─────┴───────────────┴─────┘
//        ←──── half ────→ 0 ←pitInner→
// ─────────────────────────────────────────────────────────────────────────────

export const PLAN = {
  version: 1,
  maxRobot: 46,                         // su, longest side. Past this: refused, in words.
  minHalf: 25, maxHalf: 150,
  room: 1.5,                            // how roomy the open floor is; 1 = just enough to fit both robots
  play: { base: 6, perLength: 0.8 },   // floor between the pits, each way from the middle
  minInner: 11,
  pit: { min: 5, clearance: 1.03, extra: 0.5 },
  gap: { perLength: 0.8, min: 11, max: 28 },   // nose to nose at the start
  edge: 2,                              // su kept clear of the walls at the start
  wall: { min: 3, perHeight: 0.6, max: 9 },
  cage: { perHalf: 0.1, min: 2, max: 6, side: 12 },   // how far The Cage's floor screws stand in from the walls
}

const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }

/**
 * A robot's whole outline, in its own frame: its body, plus every weapon through
 * its whole swing. `weapons`: [{ weaponId, frames: role → Matrix4 | 16 numbers }].
 * @returns { w, l, h } — width, length (nose to tail) and height, in su
 */
export function envelopeOf({ half, weapons = [], scale = 1 }) {
  const box = new THREE.Box3(new THREE.Vector3(-half.x, -half.y, -half.z), new THREE.Vector3(half.x, half.y, half.z)), v = new THREE.Vector3()
  for (const w of weapons) {
    const def = contactWeapon(w.weaponId)
    if (!def) continue
    for (const [role, f] of Object.entries(w.frames || {})) {
      const F = Array.isArray(f) ? new THREE.Matrix4().fromArray(f) : f
      // Where this part can swing to: a few stops along each of its hinges.
      let poses = [new THREE.Matrix4()]
      for (const g of def.groups) {
        if (!g.parts.includes(role)) continue
        const c = def.channels[g.channel], [a, b] = c.type === 'spin' ? [0, Math.PI * 2] : c.type === 'strike' ? [c.rest, c.hit] : [c.min, c.max]
        const n = c.type === 'spin' ? 8 : 4, next = []
        for (const m of poses) {
          for (let i = 0; i <= n; i++) {
            for (const side of g.split ? [1, -1] : [1]) {
              const p = [g.pivot[0], g.pivot[1], g.pivot[2] * side], t = (a + ((b - a) * i) / n) * g.sign * side
              next.push(m.clone().multiply(new THREE.Matrix4().makeTranslation(...p)).multiply(new THREE.Matrix4().makeRotationAxis(AX[g.axis], t)).multiply(new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2])))
            }
          }
        }
        poses = next
      }
      for (const m of poses) {
        const T = new THREE.Matrix4().multiplyMatrices(F, m)
        for (const h of HULLS[w.weaponId]?.[role] || []) for (let i = 0; i < h.length; i += 3) box.expandByPoint(v.set(h[i], h[i + 1], h[i + 2]).applyMatrix4(T))
      }
    }
  }
  const s = box.getSize(v).multiplyScalar(scale)
  return { w: s.x, l: s.z, h: s.y }
}

/**
 * The opening a robot of this outline can fall through, whichever way round it
 * goes in: its longest reach, corner to corner, and a little over. Anything less
 * and a long robot could lie across the corner, held up at both ends.
 */
export function pitFor({ w, l }) {
  return Math.max(PLAN.pit.min, PLAN.pit.clearance * Math.hypot(w, l) + PLAN.pit.extra)
}

const r1 = (n) => Math.round(n * 10) / 10
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/**
 * @param robots  [{ w, l, h }, …] from envelopeOf, in start order
 * @param opts    { pits: false } covers the pits (beginners)
 *                { cage: true }  The Cage: floor screws along both end walls. The
 *                arena grows by their depth, so the open floor stays clear of them.
 * @returns the plan, or { ok: false, reason }
 */
export function planArena(robots, { pits = true, cage = false } = {}) {
  const long = robots.map(r => Math.max(r.w, r.l)), L = Math.max(...long)
  const big = long.findIndex(x => !(x <= PLAN.maxRobot))
  if (big >= 0) return { ok: false, robot: big, reason: `This robot is too big for any arena: ${r1(long[big])} units long, and ${PLAN.maxRobot} is the most. Make it smaller, or take off a long weapon.` }
  const pitSize = r1(Math.max(...robots.map(pitFor)))
  const gap = clamp(PLAN.gap.perLength * L, PLAN.gap.min, PLAN.gap.max)
  // Both the same distance from the middle, whoever is longer.
  const start = r1(Math.max(...robots.map(r => r.l)) / 2 + gap / 2)
  const fit = Math.max(PLAN.minInner, PLAN.play.base + PLAN.play.perLength * L, Math.max(...robots.map(r => r.w)) / 2 + 3), inner = fit * PLAN.room
  // No pits in The Cage, so no floor is set aside for them.
  const beyond = cage ? Math.max(fit, Math.max(...robots.map(r => r.w)) / 2 + PLAN.cage.side, start + Math.max(...robots.map(r => r.l)) / 2 + PLAN.edge) * PLAN.room : inner + pitSize
  const open = r1(clamp(Math.max(beyond, start + Math.max(...robots.map(r => r.l)) / 2 + PLAN.edge), PLAN.minHalf, PLAN.maxHalf))
  const depth = cage ? r1(clamp(open * PLAN.cage.perHalf, PLAN.cage.min, PLAN.cage.max)) : 0
  const half = r1(open + depth)
  const tall = Math.max(...robots.map(r => r.h))
  const spawns = robots.length === 2
    ? [{ x: -start, z: 0 }, { x: start, z: 0 }]
    : robots.map((_, i) => { const a = (i / robots.length) * Math.PI * 2; return { x: r1(Math.cos(a) * start), z: r1(Math.sin(a) * start) } })
  const plan = {
    ok: true, version: PLAN.version,
    half, pitSize, pitInner: r1(half - pitSize), pits,
    wallH: r1(clamp(PLAN.wall.perHeight * tall, PLAN.wall.min, PLAN.wall.max)), wallT: 0.6,
    // Gone for good once the middle of the robot is this far under the floor.
    fallY: -r1(Math.max(1.5, 0.35 * tall)),
    catchY: -r1(Math.max(22, 1.4 * L + 8)),
    out: half + 4,
    centreR: r1((cage ? fit * 1.15 : open - pitSize) * 0.52),
    spawns: spawns.map(s => ({ ...s, yaw: Math.atan2(-s.x, -s.z) })),
    robots: robots.map(r => ({ w: r1(r.w), l: r1(r.l), h: r1(r.h) })),
    view: r1(open / 26),                // 1 = the arena every camera was tuned in
  }
  if (cage) {
    // Two screws on each end wall, with a clear bay between them behind the start place.
    const from = r1(Math.max(half * 0.36, Math.max(...robots.map(r => r.w)) / 2 + 1.5))
    plan.cage = { depth, from, to: r1(Math.max(half * 0.94, from + depth * 2)), h: r1(Math.min(plan.wallH * 0.75, depth * 0.62)) }
    if (plan.cage.to > half) plan.cage.to = half
  }
  plan.id = `a${plan.version}-${half}-${pitSize}-${pits ? 1 : 0}-${start}-${plan.fallY}${cage ? '-cage' : ''}`
  return plan
}

/**
 * The same plan as seen from one seat. A screen always lists its own robot
 * first (spawns[0] = "you", painted orange), but the server starts seat i on
 * spawns[i]. Without this the player in seat 1 is built on the wrong start and
 * the first snapshot swaps both robots onto each other's pads. Only the order
 * changes: every position stays where the server put it.
 */
export function seatView(plan, seat) {
  if (!plan?.ok || !(seat > 0) || !plan.spawns?.[seat]) return plan
  const order = [seat, ...plan.spawns.map((_, i) => i).filter(i => i !== seat)]
  return { ...plan, spawns: order.map(i => plan.spawns[i]), robots: plan.robots && order.map(i => plan.robots[i]) }
}

/** Over one of the corner openings? */
export const planOverPit = (plan, x, z) => plan.pits && Math.abs(x) > plan.pitInner && Math.abs(z) > plan.pitInner && Math.abs(x) <= plan.half && Math.abs(z) <= plan.half

/**
 * Keep an AI out of the holes: look ahead along the way it is going, and if that
 * ends over a pit, turn for the middle and ease off.
 */
export function steerClear(plan, p, yaw, v, input, robot) {
  if (!plan?.pits || !input.fwd) return input
  const dir = Math.sign(input.fwd), ahead = robot.l / 2 + 2 + Math.hypot(v.x, v.z) * 0.35, m = robot.w / 2
  const x = p.x + Math.sin(yaw) * dir * ahead, z = p.z + Math.cos(yaw) * dir * ahead
  if (!(Math.abs(x) > plan.pitInner - m && Math.abs(z) > plan.pitInner - m)) return input
  const e = Math.atan2(-p.x, -p.z) - yaw, err = Math.atan2(Math.sin(e), Math.cos(e))
  return { ...input, fwd: Math.abs(err) < 0.9 ? Math.abs(input.fwd) : dir > 0 ? -0.5 : 0.5, turn: clamp(-err * 2, -1, 1) }
}
