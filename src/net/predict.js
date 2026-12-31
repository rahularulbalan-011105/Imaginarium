// ─────────────────────────────────────────────────────────────────────────────
// Your own robot, a little ahead of the server's word.
//
// The server decides everything. But its answer to a key press takes a round
// trip, so your own robot is drawn where the keys it has not yet heard about will
// have put it. Only plain driving is guessed: nothing near the other robot, up
// against something, in the air or off its wheels. Damage, hits and results are
// never guessed at all. Pure, so it can be tested.
// ─────────────────────────────────────────────────────────────────────────────

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
export const yawOf = (q) => Math.atan2(2 * (q[0] * q[2] + q[3] * q[1]), 1 - 2 * (q[0] * q[0] + q[1] * q[1]))

/**
 * @param s      the newest snapshot of your robot { x, z, q, vx, vz, seq, tipped }
 * @param sent   inputs sent so far, oldest first [{ seq, at, fwd, turn }]
 * @param now    ms
 * @param stats  { maxSpeed, turnRate }
 * @param room   su between you and the other robot (edge to edge, roughly)
 * @returns { x, z, yaw, vx, vz, trust } — where to draw it
 */
export function predict(s, sent, now, stats, room = 99) {
  const yaw0 = yawOf(s.q), out = { x: s.x, z: s.z, yaw: yaw0, vx: 0, vz: 0, trust: 0 }
  const up = 1 - 2 * (s.q[0] * s.q[0] + s.q[2] * s.q[2])
  if (s.tipped || up < 0.95) return out
  const last = sent.findLast?.(i => i.seq <= s.seq), ahead = sent.filter(i => i.seq > s.seq)
  if (!ahead.length) return out
  let trust = Math.max(0, Math.min(1, (room - 1) / 5))
  // It should be moving and is not: up against something, or held.
  if (last && Math.abs(last.fwd) > 0.3 && now - last.at > 0) {
    const along = (s.vx * Math.sin(yaw0) + s.vz * Math.cos(yaw0)) / (last.fwd * stats.maxSpeed)
    const steady = sent.filter(i => i.seq <= s.seq).slice(-6).every(i => i.fwd === last.fwd)
    if (steady) trust *= Math.max(0, Math.min(1, (along - 0.3) / 0.4))
  }
  let { x, z } = s, yaw = yaw0, vx = 0, vz = 0
  ahead.forEach((i, k) => {
    let t = Math.min(0.5, Math.max(0, ((ahead[k + 1]?.at ?? now) - i.at) / 1000))
    for (; t > 1e-4; t -= 1 / 60) {
      const d = Math.min(t, 1 / 60)
      yaw -= i.turn * stats.turnRate * 0.9 * d
      vx = Math.sin(yaw) * i.fwd * stats.maxSpeed * 0.92; vz = Math.cos(yaw) * i.fwd * stats.maxSpeed * 0.92
      x += vx * d; z += vz * d
    }
  })
  return { x: s.x + (x - s.x) * trust, z: s.z + (z - s.z) * trust, yaw: yaw0 + wrap(yaw - yaw0) * trust, vx: vx * trust, vz: vz * trust, trust }
}
