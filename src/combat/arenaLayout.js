// ─────────────────────────────────────────────────────────────────────────────
// Arena layout — the one description of the fighting surface, shared by the
// physics (CombatManager builds colliders from it), the venue visuals
// (ArenaEnvironment paints and models it) and the rules (ring-out tests).
//
// The floor is a square of half-width `half` with a square opening cut out of
// each corner. It is NOT one slab with holes — Rapier has no such shape — but
// three butted cuboids:
//
//        -half        -inner      +inner        +half
//   +half  ┌───────────┬───────────┬───────────┐
//          │   PIT     │           │    PIT    │
//  +inner  ├───────────┼───────────┼───────────┤
//          │                                   │   <- middle band, full width
//  -inner  ├───────────┼───────────┼───────────┤
//          │   PIT     │           │    PIT    │
//   -half  └───────────┴───────────┴───────────┘
//
//   middle  full width in x, from -inner to +inner in z
//   near    x in -inner..+inner, z in -half..-inner
//   far     x in -inner..+inner, z in +inner..+half
//
// The four corners are left open. Slabs are butted with a small overlap so a
// robot crossing a seam meets one continuous surface rather than a lip.
// ─────────────────────────────────────────────────────────────────────────────

// These are the sizes of an ordinary match, and the defaults below. A real match
// is sized to its robots: see arenaPlan.js.
export const ARENA_HALF = 26
export const PIT_SIZE = 7            // su — side of each corner opening
export const FLOOR_THICK = 2         // su — thick enough that nothing tunnels
export const SEAM_OVERLAP = 0.08     // su — slabs overlap so seams have no lip

/** Inner edge of the pits: floor is solid from -INNER..+INNER on each axis. */
export const PIT_INNER = ARENA_HALF - PIT_SIZE   // 19

// A robot below this has gone down a pit (the floor top is y = 0). Well clear
// of the deepest a robot can bounce while still on the floor.
export const PIT_FALL_Y = -2.5
// Where a fallen robot lands, so nothing falls forever eating simulation.
export const CATCH_Y = -22
// Outside this, a robot has left the arena entirely (shouldn't happen — the
// walls are solid — but a tunnelling bug should be a ring-out, not a lost robot).
export const OUT_OF_BOUNDS = ARENA_HALF + 4

/**
 * The floor slabs, as centre + half-extents cuboids. Three of them, corners open.
 */
export function floorSlabs(half = ARENA_HALF, inner = PIT_INNER) {
  const o = SEAM_OVERLAP
  const hy = FLOOR_THICK / 2
  const band = (half - inner) / 2          // half-depth of a near/far band
  const mid = (half + inner) / 2           // centre of a near/far band
  return [
    // Middle band — full width, spans the arena between the pit rows.
    { id: 'arena_floor_mid', center: { x: 0, y: -hy, z: 0 },
      half: { x: half, y: hy, z: inner + o } },
    // Far band (+z) between the two +z pits.
    { id: 'arena_floor_far', center: { x: 0, y: -hy, z: mid },
      half: { x: inner + o, y: hy, z: band + o } },
    // Near band (-z) between the two -z pits.
    { id: 'arena_floor_near', center: { x: 0, y: -hy, z: -mid },
      half: { x: inner + o, y: hy, z: band + o } },
  ]
}

/** Catch floor well below the pits, so a fallen robot lands somewhere. */
/** The whole arena floor in one piece: no pits anywhere. */
export function solidFloor(half = ARENA_HALF) {
  return { id: 'arena_floor_solid', center: { x: 0, y: -FLOOR_THICK / 2, z: 0 }, half: { x: half, y: FLOOR_THICK / 2, z: half } }
}

export function catchSlab(half = ARENA_HALF, y = CATCH_Y) {
  return { id: 'arena_catch', center: { x: 0, y, z: 0 }, half: { x: half + 2, y: 1, z: half + 2 } }
}

/**
 * The Cage's solid fixtures: four floor screws, two on each end wall (±x), each
 * lying between two steel housings. Physics (browser and server) and visuals
 * all use these boxes. [] for every other arena.
 */
export function cageBlocks(plan) {
  const c = plan?.cage
  if (!c) return []
  const out = [], len = c.to - c.from, block = Math.min(len * 0.27, c.depth * 1.5), face = plan.half - plan.wallT / 2
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const add = (kind, a, b, depth, h) => out.push({
      id: `arena_cage_${out.length}`, kind, sx, sz,
      center: { x: sx * (face - depth / 2), y: h / 2, z: (sz * (a + b)) / 2 }, half: { x: depth / 2, y: h / 2, z: (b - a) / 2 },
    })
    add('housing', c.from, c.from + block, c.depth, c.h)
    add('screw', c.from + block, c.to - block, c.depth * 1.1, c.h * 0.85)     // proud of the housings, or no robot could reach it
    add('housing', c.to - block, c.to, c.depth, c.h)
  }
  return out
}

/** Centres of the four corner pits. */
export function pitCenters(half = ARENA_HALF, size = PIT_SIZE) {
  const c = half - size / 2
  return [
    { x: c, z: c }, { x: -c, z: c }, { x: c, z: -c }, { x: -c, z: -c },
  ]
}

/** Is this x,z inside one of the corner openings? */
export function overPit(x, z, half = ARENA_HALF, inner = PIT_INNER) {
  return Math.abs(x) > inner && Math.abs(z) > inner && Math.abs(x) <= half && Math.abs(z) <= half
}

/**
 * Has this robot been ringed out? Either it dropped below the floor (down a
 * pit) or it is somehow outside the arena entirely.
 *
 * Deliberately NOT "is it over a pit" — driving across the rim is allowed and
 * is part of the game. Only actually going down counts.
 */
export function isRingOut(pos, { fallY = PIT_FALL_Y, out = OUT_OF_BOUNDS } = {}) {
  if (!pos) return false
  return pos.y < fallY || Math.abs(pos.x) > out || Math.abs(pos.z) > out
}
