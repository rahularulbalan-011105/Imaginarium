import { GROUPS, axisOf } from '../../combat/robotDynamics.js'

// ─────────────────────────────────────────────────────────────────────────────
// Broken-off parts and the robots driving among them.
//
// A part is solid to robots, but always gives way (its body has a lower Rapier
// dominance), so wreckage is shoved aside and never slows, lifts or tips anyone.
// It starts out inside the robot it broke off, so it only becomes solid once it
// is clear of every robot; until then it is carried off the nearest side. The
// same happens to one that lands on a roof, where it would look still attached,
// or is squeezed inside a robot against a wall.
// ─────────────────────────────────────────────────────────────────────────────

const EXIT_SPEED = 14        // su/s, on top of the robot's own speed
const SHOVE_SPEED = 3        // su/s ahead of the robot that is pushing it
const STUCK = 0.25           // s inside or on top of a robot before it is moved off
const DEEP = 0.12            // su of overlap before it counts as inside

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z

/** How a part's box sits against a robot's: overlaps along the robot's own axes. */
function against(body, half, robot) {
  const rp = robot.body.translation(), rq = robot.body.rotation(), H = robot.half, at = robot.at || { x: 0, y: 0, z: 0 }
  const p = body.translation(), q = body.rotation()
  const X = axisOf(rq, 1, 0, 0), Y = axisOf(rq, 0, 1, 0), Z = axisOf(rq, 0, 0, 1)
  const mine = [axisOf(q, half.x, 0, 0), axisOf(q, 0, half.y, 0), axisOf(q, 0, 0, half.z)]
  const reach = (A) => mine.reduce((n, m) => n + Math.abs(dot(A, m)), 0)
  const d = { x: p.x - rp.x, y: p.y - rp.y, z: p.z - rp.z }
  const x = dot(d, X) - at.x, y = dot(d, Y) - at.y, z = dot(d, Z) - at.z
  return { H, X, Z, x, y, z, ox: H.x + reach(X) - Math.abs(x), oy: H.y + reach(Y) - Math.abs(y), oz: H.z + reach(Z) - Math.abs(z) }
}

/**
 * One loose part, once a frame.
 * @param S       the part's own memory: {} at first; S.solid = robots touch it
 * @param half    the part's half size
 * @param robots  [{ body, half, at? }]  at = the box's centre in the body's frame
 * @param edge    the arena's half width: a part is never pushed out through a wall
 */
export function stepLoosePart(S, body, half, robots, edge, dt) {
  let hit = null, robot = null
  for (const r of robots) {
    const a = against(body, half, r)
    if (a.ox <= 0 || a.oz <= 0 || (a.oy <= 0 && a.y < 0)) continue       // beside it, or under the floor it stands on
    if (S.solid && (Math.min(a.ox, a.oz) < DEEP || a.oy < (a.y > 0 ? -0.2 : DEEP))) continue
    hit = a; robot = r
    break
  }
  if (S.solid) {
    S.stuck = hit ? (S.stuck || 0) + dt : 0
    if (S.stuck >= STUCK) { S.solid = false; S.stuck = 0; setSolid(body, false) }
    // A hull's sloped edge would wedge a small part against the floor and drive
    // over it, so the robot's side carries it along at once. On a roof, wait.
    else if (!hit || hit.y > hit.H.y) return
  }
  if (!hit) { S.solid = true; setSolid(body, true); return }
  // Out by the shortest way that is not through a wall.
  const p = body.translation(), ways = []
  for (const [A, at, over] of [[hit.X, hit.x, hit.ox], [hit.Z, hit.z, hit.oz]]) {
    for (const s of [1, -1]) {
      const far = over + (Math.sign(at || 1) === s ? 0 : 2 * Math.abs(at)), n = Math.hypot(A.x, A.z) || 1
      const w = { x: (A.x * s) / n, z: (A.z * s) / n, far }
      if (Math.max(Math.abs(p.x + w.x * far), Math.abs(p.z + w.z * far)) > edge) w.far += 1000
      ways.push(w)
    }
  }
  const w = ways.reduce((a, b) => (b.far < a.far ? b : a))
  const v = body.linvel(), rv = robot.body.linvel(), short = (S.solid ? SHOVE_SPEED : EXIT_SPEED) - ((v.x - rv.x) * w.x + (v.z - rv.z) * w.z)
  if (short > 0) body.setLinvel({ x: v.x + w.x * short, y: v.y, z: v.z + w.z * short }, true)
}

const setSolid = (body, on) => { for (let i = 0; i < body.numColliders(); i++) body.collider(i).setCollisionGroups(on ? GROUPS.debris : GROUPS.debrisLeaving) }
