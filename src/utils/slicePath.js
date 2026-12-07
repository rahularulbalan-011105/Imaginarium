// The cut line of the Slice tool, in screen pixels. Pure 2D maths.
// A point is { x, y, bend? }. `bend` curves the segment that STARTS at that
// point: it is how far the segment's middle was dragged from the straight line,
// so the curve keeps its shape when either end is moved.

/** Where segment a→b's curve handle sits (the point the curve passes through). */
export function bendHandle(a, b) {
  return { x: (a.x + b.x) / 2 + (a.bend?.x ?? 0), y: (a.y + b.y) / 2 + (a.bend?.y ?? 0) }
}

/** The bend that puts segment a→b's handle at `p`. Near the straight line it snaps straight. */
export function bendTo(a, b, p, snap = 4) {
  const x = p.x - (a.x + b.x) / 2, y = p.y - (a.y + b.y) / 2
  return Math.hypot(x, y) < snap ? undefined : { x, y }
}

// Quadratic Bézier control point whose curve passes through the handle at t = ½.
function control(a, b) {
  return { x: (a.x + b.x) / 2 + 2 * a.bend.x, y: (a.y + b.y) / 2 + 2 * a.bend.y }
}

/** SVG path of the cut line. */
export function svgPath(pts) {
  return pts.map((p, i) => {
    if (i === 0) return `M ${p.x} ${p.y}`
    const a = pts[i - 1]
    if (!a.bend) return `L ${p.x} ${p.y}`
    const c = control(a, p)
    return `Q ${c.x} ${c.y} ${p.x} ${p.y}`
  }).join(' ')
}

/** The cut line as a plain polyline: curved segments become many short ones. */
export function samplePath(pts) {
  const out = []
  const push = (x, y) => {
    const q = out[out.length - 1]
    if (!q || Math.hypot(x - q.x, y - q.y) > 0.5) out.push({ x, y })   // skip doubled points
  }
  pts.forEach((p, i) => {
    const a = pts[i - 1]
    if (a?.bend) {
      const c = control(a, p)
      const length = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(p.x - c.x, p.y - c.y)
      const steps = Math.min(48, Math.max(8, Math.ceil(length / 8)))
      for (let k = 1; k < steps; k++) {
        const t = k / steps, u = 1 - t
        push(u * u * a.x + 2 * u * t * c.x + t * t * p.x, u * u * a.y + 2 * u * t * c.y + t * t * p.y)
      }
    }
    push(p.x, p.y)
  })
  return out
}

/** True when any two non-neighbouring segments of the polyline cross or touch. */
export function crossesItself(pts) {
  const side = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
  const within = (a, b, c) =>
    c.x >= Math.min(a.x, b.x) && c.x <= Math.max(a.x, b.x) && c.y >= Math.min(a.y, b.y) && c.y <= Math.max(a.y, b.y)
  for (let i = 0; i + 1 < pts.length; i++) {
    for (let j = i + 2; j + 1 < pts.length; j++) {
      const a = pts[i], b = pts[i + 1], c = pts[j], d = pts[j + 1]
      const d1 = side(a, b, c), d2 = side(a, b, d), d3 = side(c, d, a), d4 = side(c, d, b)
      if (d1 * d2 < 0 && d3 * d4 < 0) return true
      if ((d1 === 0 && within(a, b, c)) || (d2 === 0 && within(a, b, d)) ||
          (d3 === 0 && within(c, d, a)) || (d4 === 0 && within(c, d, b))) return true
    }
  }
  return false
}
