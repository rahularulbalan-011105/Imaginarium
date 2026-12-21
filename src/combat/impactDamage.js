// ─────────────────────────────────────────────────────────────────────────────
// Damage that comes from physics, not from a weapon's edge: slamming into a
// wall, landing hard, and motors cooking while they push and go nowhere.
// The browser (practice) and the battle server (online) both call stepImpacts()
// once per tick, after the physics step. Ramming is in robotDynamics.ramDamage.
// Pure: no stores, no scene.
// ─────────────────────────────────────────────────────────────────────────────

export const IMPACT = {
  wallSafe: 6,      // su/s into a wall that does no harm
  wallMax: 20,
  fallSafe: 20,     // su/s downward: about a 5 cm drop
  fallMax: 25,
  stallSpeed: 0.25, // share of top speed under which a driving robot is stalled
  stallHeat: 34,    // heat/s while stalled: overheats after about 5 s (cooling is 14/s)
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

/** Hitting a wall: half a ram, by how fast and how heavy. */
export const wallDamage = (speed, mass) =>
  speed <= IMPACT.wallSafe ? 0 : Math.round(Math.min(IMPACT.wallMax, 0.5 * 0.55 * (speed - IMPACT.wallSafe) * clamp(mass / 12, 0.35, 2.5)))

/** Landing after a flip or a launch: heavier robots land harder. */
export const fallDamage = (speed, mass) =>
  speed <= IMPACT.fallSafe ? 0 : Math.round(Math.min(IMPACT.fallMax, 0.35 * (speed - IMPACT.fallSafe) * clamp(mass / 24, 0.5, 2)))

/**
 * What the last tick did to robot `r`. Returns { wall, fall, heat } — damage and
 * heat to apply. `arenaHalf` is the distance from the centre to each wall.
 */
export function stepImpacts(body, r, { input, maxSpeed, arenaHalf, dt, now, grip }) {
  const p = body.translation(), v = body.linvel(), prev = r.prevVel
  const out = { wall: 0, fall: 0, heat: 0 }
  r.prevVel = r.recover ? null : { x: v.x, y: v.y, z: v.z }   // being set back on its wheels is not a hit
  if (!prev || r.recover) return out

  if (now >= (r.impactAt || 0)) {
    const near = arenaHalf - (r.radius || 1) - 1
    for (const axis of ['x', 'z']) {
      const side = Math.sign(p[axis])
      const into = prev[axis] * side
      if (Math.abs(p[axis]) >= near && into > IMPACT.wallSafe && v[axis] * side < into * 0.4) out.wall = Math.max(out.wall, wallDamage(into, r.mass))
    }
    // Down fast a moment ago, stopped now, still in the arena: it landed.
    if (p.y > 0 && prev.y < -IMPACT.fallSafe && v.y > prev.y * 0.3) out.fall = fallDamage(-prev.y, r.mass)
    if (out.wall || out.fall) r.impactAt = now + 500
  }

  if (grip > 0 && input?.fwd && Math.hypot(v.x, v.z) < maxSpeed * IMPACT.stallSpeed) out.heat = IMPACT.stallHeat * dt
  return out
}
