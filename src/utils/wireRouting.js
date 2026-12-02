// Orthogonal (right-angle) wire routing for the Wiring Workbench — pure geometry,
// no React, so it can be unit-tested.
//
// A wire is stored as `points`: the corner list BETWEEN its two pins (world
// coords). `orthoRoute(a, points, b)` turns that into the full polyline
// [a, …corners, b] in which every segment is horizontal or vertical. Where two
// consecutive anchors are not aligned it inserts the elbow(s) itself, so
//   · a wire being drawn follows the cursor with a clean right-angle preview,
//   · a wire whose part was moved stays orthogonal,
//   · a wire with no stored corners still gets a sensible automatic route.
// The user decides WHICH pins connect; this only decides how the line bends.

const MID_SNAP = 10
const other = (axis) => (axis === 'h' ? 'v' : 'h')
const snapMid = (v) => Math.round(v / MID_SNAP) * MID_SNAP

/** Axis ('h' | 'v') a wire leaves/enters a pin on, from the pin's edge. */
export const sideAxis = (side) => (side === 'top' || side === 'bottom' ? 'v' : 'h')

/**
 * One leg p → t that begins along axis `first`. If `endAxis` is given the last
 * segment must run along it (arriving into a pin square-on).
 * Returns the intermediate corners and the axis of the leg's last segment.
 */
export function routeLeg(p, t, first, endAxis = null) {
  if (p.x === t.x && p.y === t.y) return { pts: [], last: other(first) }   // zero-length: keep `first`
  if (p.y === t.y) return { pts: [], last: 'h' }
  if (p.x === t.x) return { pts: [], last: 'v' }
  if (endAxis && first === endAxis) {                                      // Z shape: first, across, first
    if (first === 'h') { const mx = snapMid((p.x + t.x) / 2); return { pts: [{ x: mx, y: p.y }, { x: mx, y: t.y }], last: 'h' } }
    const my = snapMid((p.y + t.y) / 2)
    return { pts: [{ x: p.x, y: my }, { x: t.x, y: my }], last: 'v' }
  }
  return first === 'h'                                                     // L shape
    ? { pts: [{ x: t.x, y: p.y }], last: 'v' }
    : { pts: [{ x: p.x, y: t.y }], last: 'h' }
}

/** Drop repeated points and middle points that sit on a straight run. */
export function simplify(pts) {
  const out = []
  for (const q of pts) {
    const prev = out[out.length - 1]
    if (prev && prev.x === q.x && prev.y === q.y) continue
    out.push({ x: q.x, y: q.y })
  }
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1], b = out[i], c = out[i + 1]
    if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) out.splice(i, 1)
  }
  return out
}

/**
 * Full orthogonal polyline from pin `a` through the stored corners `inner` to `b`.
 * `a.side` / `b.side` ('top'|'bottom'|'left'|'right') make the wire leave and
 * enter a pin square-on; a `b` without a side (the cursor) is a free end.
 */
export function orthoRoute(a, inner, b) {
  const out = [{ x: a.x, y: a.y }]
  let first = sideAxis(a.side), p = a
  const targets = [...(inner ?? []), b]
  targets.forEach((t, i) => {
    const isEnd = i === targets.length - 1
    const { pts, last } = routeLeg(p, t, first, isEnd && b.side ? sideAxis(b.side) : null)
    out.push(...pts, { x: t.x, y: t.y })
    first = other(last)
    p = t
  })
  return simplify(out)
}

/** SVG path through `pts` with small rounded corners (Tinkercad-style). */
export function roundedPath(pts, r = 8) {
  if (pts.length < 2) return ''
  let d = `M ${pts[0].x} ${pts[0].y}`
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], c = pts[i], n = pts[i + 1]
    const l1 = Math.hypot(c.x - p.x, c.y - p.y), l2 = Math.hypot(n.x - c.x, n.y - c.y)
    const k = Math.min(r, l1 / 2, l2 / 2)
    const A = { x: c.x + ((p.x - c.x) / l1) * k, y: c.y + ((p.y - c.y) / l1) * k }
    const B = { x: c.x + ((n.x - c.x) / l2) * k, y: c.y + ((n.y - c.y) / l2) * k }
    d += ` L ${A.x} ${A.y} Q ${c.x} ${c.y} ${B.x} ${B.y}`
  }
  const z = pts[pts.length - 1]
  return `${d} L ${z.x} ${z.y}`
}

/**
 * Drag corner `k` of a full polyline to `w`, dragging the two neighbouring
 * corners' shared coordinate with it so every segment stays right-angled.
 * (The pin ends never move; a fresh elbow is routed in next to them.)
 */
export function dragCorner(full, k, w) {
  const nf = full.map(q => ({ ...q }))
  const last = nf.length - 1
  const moveNeighbour = (j) => {
    if (j <= 0 || j >= last) return
    if (full[j].y === full[k].y) nf[j].y = w.y; else nf[j].x = w.x
  }
  moveNeighbour(k - 1); moveNeighbour(k + 1)
  nf[k] = { x: w.x, y: w.y }
  return nf
}

/** Drag the middle segment i (between corners i and i+1) sideways. */
export function dragSegment(full, i, w) {
  const nf = full.map(q => ({ ...q }))
  if (full[i].y === full[i + 1].y) { nf[i].y = w.y; nf[i + 1].y = w.y }
  else { nf[i].x = w.x; nf[i + 1].x = w.x }
  return nf
}
