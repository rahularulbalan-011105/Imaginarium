// 90° wire routing for the Wiring view (pure geometry, 2D points {x, y}).
// A wire stores only its corner points (`route`); the path between them and the
// pins is squared off here, so it stays orthogonal when a part is moved.

const EPS = 1e-4
const same = (a, b) => Math.abs(a - b) < EPS

// Drop repeated points and the middle of straight runs.
function simplify(pts) {
  const out = []
  for (const p of pts) {
    const q = out[out.length - 1]
    if (q && same(q.x, p.x) && same(q.y, p.y)) continue
    const o = out[out.length - 2]
    if (o && ((same(o.x, q.x) && same(q.x, p.x)) || (same(o.y, q.y) && same(q.y, p.y)))) out.pop()
    out.push(p)
  }
  return out
}

/** Pin → corners → pin, with an elbow wherever two points aren't in line. */
export function orthoPath(a, route, b) {
  const pts = [a]
  let last = null   // direction of the previous run: 'h' | 'v'
  for (const t of [...(route ?? []), b]) {
    const p = pts[pts.length - 1]
    const dx = !same(p.x, t.x), dy = !same(p.y, t.y)
    if (dx && dy) {
      const hFirst = last !== 'h'
      pts.push(hFirst ? { x: t.x, y: p.y } : { x: p.x, y: t.y })
      last = hFirst ? 'v' : 'h'
    } else if (dx || dy) last = dx ? 'h' : 'v'
    pts.push(t)
  }
  return simplify(pts)
}

/**
 * Slide segment `i` of an orthogonal path sideways to `value` (its y if it runs
 * horizontally, else its x). Returns the new corner list; the pins stay put.
 */
export function moveSegment(path, i, value) {
  const pts = path.map(p => ({ ...p }))
  const horizontal = same(pts[i].y, pts[i + 1].y)
  let a = i
  if (i === path.length - 2) pts.push({ ...pts[pts.length - 1] })   // keep the end pin
  if (i === 0) { pts.unshift({ ...pts[0] }); a = 1 }                // keep the start pin
  const axis = horizontal ? 'y' : 'x'
  pts[a][axis] = value
  pts[a + 1][axis] = value
  return simplify(pts).slice(1, -1)
}
