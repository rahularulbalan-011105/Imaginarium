// Geometry for the Attach tool: which flat face (and which hole in it) was
// clicked, and how far a part has to back out so two parts don't overlap.
import * as THREE from 'three'

const FLAT = Math.cos(THREE.MathUtils.degToRad(0.5))    // "same plane" normals
const SMOOTH = Math.cos(THREE.MathUtils.degToRad(20))   // neighbours this close = a curved surface
const ON_PLANE = 2e-3
const WELD = 1e-3

const skipped = (n) => n.userData.isPatchMesh || n.userData.isPinSphere || n.userData.isAttachMarker ||
  n.userData.isSelectionOutline || n.userData.pinId != null

/** World-space triangles `{ a, b, c, n }` of what is visible of one object. */
export function worldTriangles(root) {
  const out = []
  root.updateMatrixWorld(true)
  const walk = (node) => {
    // A part riding on this one (a wheel on a shaft) is its own object.
    if (node !== root && node.userData.id && node.userData.id !== root.userData.id) return
    if (node !== root && node.visible === false) return
    if (node.isMesh && node.geometry?.attributes.position && !skipped(node)) {
      const pos = node.geometry.attributes.position, idx = node.geometry.index
      const flip = node.matrixWorld.determinant() < 0       // mirrored parts wind backwards
      const get = (i) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(node.matrixWorld)
      const count = idx ? idx.count : pos.count
      for (let i = 0; i + 2 < count; i += 3) {
        const a = get(i)
        let b = get(i + 1), c = get(i + 2)
        if (flip) [b, c] = [c, b]
        const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a))
        if (n.lengthSq() < 1e-16) continue
        out.push({ a, b, c, n: n.normalize() })
      }
    }
    for (const child of node.children) walk(child)
  }
  walk(root)
  return out
}

/** The in-plane axes the patches use (same convention as the face picker). */
export function faceAxes(normal) {
  const up = Math.abs(normal.y) < 0.99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
  const tangent = up.cross(normal).normalize()
  const bitangent = new THREE.Vector3().crossVectors(normal, tangent).normalize()
  return { tangent, bitangent }
}

/**
 * Outlines of the flat surface made of `tris` (all on one plane): each loop is a
 * list of [u, v] points. Counter-clockwise loops (area > 0) are outer edges,
 * clockwise ones (area < 0) are the edges of holes.
 */
function outlines(tris, tangent, bitangent) {
  const points = [], grid = new Map()
  const vertex = (p) => {
    const u = p.dot(tangent), v = p.dot(bitangent)
    const i = Math.round(u / WELD), j = Math.round(v / WELD)
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      for (const k of grid.get(`${i + di},${j + dj}`) ?? []) {
        if (Math.hypot(points[k][0] - u, points[k][1] - v) <= WELD) return k
      }
    }
    const key = `${i},${j}`
    if (!grid.has(key)) grid.set(key, [])
    grid.get(key).push(points.push([u, v]) - 1)
    return points.length - 1
  }

  // Directed edges; an edge shared by two triangles appears both ways and cancels.
  const edges = new Map()   // "a>b" → count
  const add = (a, b) => {
    if (a === b) return
    const back = `${b}>${a}`
    if (edges.get(back) > 0) edges.set(back, edges.get(back) - 1)
    else edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1)
  }
  for (const t of tris) {
    const a = vertex(t.a), b = vertex(t.b), c = vertex(t.c)
    add(a, b); add(b, c); add(c, a)
  }
  const open = () => [...edges].flatMap(([k, n]) => Array(n).fill(k.split('>').map(Number)))

  // Cut surfaces often meet mid-edge (T-junctions): split such edges at the
  // vertex on them, so the two sides cancel too.
  const loose = open()
  const ends = [...new Set(loose.flat())]
  if (loose.length * ends.length < 4e6) {
    edges.clear()
    for (const [a, b] of loose) {
      const [ax, ay] = points[a], dx = points[b][0] - ax, dy = points[b][1] - ay
      const len2 = dx * dx + dy * dy
      const on = []
      for (const k of ends) {
        if (k === a || k === b) continue
        const px = points[k][0] - ax, py = points[k][1] - ay
        const s = (px * dx + py * dy) / len2
        if (s > 0 && s < 1 && Math.abs(px * dy - py * dx) / Math.sqrt(len2) <= WELD) on.push([s, k])
      }
      let from = a
      for (const [, k] of on.sort((x, y) => x[0] - y[0])) { add(from, k); from = k }
      add(from, b)
    }
  }

  const next = new Map()
  for (const [a, b] of open()) { if (!next.has(a)) next.set(a, []); next.get(a).push(b) }
  const loops = []
  for (const start of next.keys()) {
    while (next.get(start).length) {
      const loop = []
      let cur = start
      do { loop.push(points[cur]); cur = next.get(cur)?.pop() } while (cur !== undefined && cur !== start)
      if (cur === start && loop.length >= 3) loops.push(measure(loop))
    }
  }
  return loops
}

/** Area, area centroid, extents and radius of a loop. */
function measure(pts) {
  let area = 0, cu = 0, cv = 0
  const [ou, ov] = pts[0]
  for (let i = 0; i < pts.length; i++) {
    const ax = pts[i][0] - ou, ay = pts[i][1] - ov
    const q = pts[(i + 1) % pts.length], bx = q[0] - ou, by = q[1] - ov
    const w = ax * by - bx * ay
    area += w; cu += (ax + bx) * w; cv += (ay + by) * w
  }
  const us = pts.map((p) => p[0]), vs = pts.map((p) => p[1])
  const box = { minU: Math.min(...us), maxU: Math.max(...us), minV: Math.min(...vs), maxV: Math.max(...vs) }
  const center = Math.abs(area) < 1e-12
    ? [(box.minU + box.maxU) / 2, (box.minV + box.maxV) / 2]
    : [ou + cu / (3 * area), ov + cv / (3 * area)]
  return { pts, area: area / 2, center, ...box }
}

function inside(loop, u, v) {
  let hit = false
  const p = loop.pts
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > v) !== (p[j][1] > v) && u < ((p[j][0] - p[i][0]) * (v - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) hit = !hit
  }
  return hit
}

function rimDistance(loop, u, v) {
  let best = Infinity
  const p = loop.pts
  for (let i = 0; i < p.length; i++) {
    const [ax, ay] = p[i], [bx, by] = p[(i + 1) % p.length]
    const dx = bx - ax, dy = by - ay
    const s = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)))
    best = Math.min(best, Math.hypot(u - ax - dx * s, v - ay - dy * s))
  }
  return best
}

/** A loop as the spot to attach to: its centre in the world, and its size. */
function spot(loop, normal, d, tangent, bitangent, [u, v] = loop.center) {
  return {
    normal: normal.clone(), tangent: tangent.clone(),
    center: new THREE.Vector3().addScaledVector(tangent, u).addScaledVector(bitangent, v).addScaledVector(normal, d),
    width: loop.maxU - loop.minU, height: loop.maxV - loop.minV,
  }
}

const onPlane = (t, normal, d) => t.n.dot(normal) > FLAT &&
  [t.a, t.b, t.c].every((p) => Math.abs(p.dot(normal) - d) <= ON_PLANE)

/**
 * The attach spot for a click at `point` on a surface facing `normal`:
 *   • on or right beside a hole → the centre of that hole,
 *   • on a flat face → the centre of THAT face (not of every face looking the
 *     same way),
 *   • on a curved surface → exactly the clicked point.
 * Returns { center, normal, tangent, width, height, kind } or null.
 */
export function faceSpot(tris, point, normal) {
  // The triangle under the click gives the exact plane.
  const probe = new THREE.Triangle(), q = new THREE.Vector3()
  let hit = null, near = 0.05
  for (const t of tris) {
    if (t.n.dot(normal) < SMOOTH) continue
    const dist = probe.set(t.a, t.b, t.c).closestPointToPoint(point, q).distanceTo(point)
    if (dist < near) { near = dist; hit = t }
  }
  if (!hit) return null
  const n = hit.n, d = point.dot(n)
  const { tangent, bitangent } = faceAxes(n)
  const flat = tris.filter((t) => onPlane(t, n, hit.a.dot(n)))
  const loops = outlines(flat, tangent, bitangent)
  const u = point.dot(tangent), v = point.dot(bitangent)
  const face = loops.filter((l) => l.area > 0 && inside(l, u, v)).sort((x, y) => x.area - y.area)[0]
  if (!face) return null

  let hole = null, reach = Infinity
  for (const l of loops) {
    if (l.area >= 0 || !inside(face, l.center[0], l.center[1])) continue
    const radius = Math.sqrt(-l.area / Math.PI)
    const dist = inside(l, u, v) ? 0 : rimDistance(l, u, v)
    if (dist <= Math.min(0.5, Math.max(0.15, radius * 0.75)) && dist < reach) { reach = dist; hole = l }
  }
  if (hole) return { ...spot(hole, n, d, tangent, bitangent), kind: 'hole' }

  // Curved: a neighbouring triangle leaves this plane at a gentle angle.
  const key = (p) => `${Math.round(p.x / WELD)},${Math.round(p.y / WELD)},${Math.round(p.z / WELD)}`
  const corners = new Set(flat.flatMap((t) => [key(t.a), key(t.b), key(t.c)]))
  const curved = tris.some((t) => {
    const dot = t.n.dot(n)
    return dot > SMOOTH && dot <= FLAT && [t.a, t.b, t.c].filter((p) => corners.has(key(p))).length >= 2
  })
  if (curved) return { ...spot(face, n, d, tangent, bitangent, [u, v]), kind: 'point' }
  const mid = [(face.minU + face.maxU) / 2, (face.minV + face.maxV) / 2]
  return { ...spot(face, n, d, tangent, bitangent, mid), kind: 'face' }
}

/**
 * A click that went INTO a hole (onto its wall or floor, or straight through):
 * the opening the ray passed through. `maxDistance` is where the ray stopped.
 * `hitNormal` (when it stopped on this object) keeps clicks on the floor of a
 * large pocket on that floor.
 */
export function holeAlongRay(tris, ray, maxDistance = Infinity, hitNormal = null) {
  const planes = new Map()
  const grid = (x) => Math.round(x * 100 + 0.37)   // offset keeps round numbers off a boundary
  for (const t of tris) {
    if (t.n.dot(ray.direction) > -0.05) continue
    const d = t.a.dot(t.n)
    const s = (d - ray.origin.dot(t.n)) / ray.direction.dot(t.n)
    if (s <= 0 || s >= maxDistance - 0.01) continue
    const k = `${grid(t.n.x)},${grid(t.n.y)},${grid(t.n.z)},${grid(d)}`
    if (!planes.has(k)) planes.set(k, { n: t.n, d, s, tris: [] })
    planes.get(k).tris.push(t)
  }
  for (const { n, d, s, tris: group } of [...planes.values()].sort((x, y) => x.s - y.s)) {
    if (group.length < 3) continue   // too few triangles to ring a hole
    const { tangent, bitangent } = faceAxes(n)
    const p = ray.at(s, new THREE.Vector3())
    const u = p.dot(tangent), v = p.dot(bitangent)
    const flat = group.filter((t) => onPlane(t, n, d))
    // A hole in this plane can only hold the point if the surface spans it.
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity
    for (const t of flat) for (const c of [t.a, t.b, t.c]) {
      const cu = c.dot(tangent), cv = c.dot(bitangent)
      u0 = Math.min(u0, cu); u1 = Math.max(u1, cu); v0 = Math.min(v0, cv); v1 = Math.max(v1, cv)
    }
    if (u < u0 || u > u1 || v < v0 || v > v1) continue
    const loops = outlines(flat, tangent, bitangent)
    for (const l of loops) {
      if (l.area >= 0 || !inside(l, u, v)) continue
      if (!loops.some((o) => o.area > 0 && inside(o, l.center[0], l.center[1]))) continue
      const small = Math.min(l.maxU - l.minU, l.maxV - l.minV) <= 1.5
      const onFloor = hitNormal && hitNormal.dot(n) > 0.9
      if ((onFloor || maxDistance === Infinity || !hitNormal) && !small) continue
      return { ...spot(l, n, d, tangent, bitangent), kind: 'hole' }
    }
  }
  return null
}

// ── Overlap ────────────────────────────────────────────────────────────────
const CELLS = 96
const SKIN = 5e-3   // touching is not overlapping

/**
 * How far the `moving` triangles must back out along `normal` so they no longer
 * run into the `fixed` ones. Compares the two along parallel lines, so a pin
 * that goes into a hole is not counted: there is nothing of the other part there.
 */
export function overlapDepth(fixed, moving, normal) {
  const n = normal.clone().normalize()
  const { tangent, bitangent } = faceAxes(n)
  const flatten = (tris) => tris.map((t) => ({
    p: [t.a, t.b, t.c].map((q) => [q.dot(tangent), q.dot(bitangent), q.dot(n)]),
    up: Math.sign(t.n.dot(n)),
  }))
  const A = flatten(fixed), B = flatten(moving)
  const bounds = (list) => {
    const r = [Infinity, -Infinity, Infinity, -Infinity]
    for (const t of list) for (const [u, v] of t.p) {
      r[0] = Math.min(r[0], u); r[1] = Math.max(r[1], u); r[2] = Math.min(r[2], v); r[3] = Math.max(r[3], v)
    }
    return r
  }
  const a = bounds(A), b = bounds(B)
  const u0 = Math.max(a[0], b[0]), u1 = Math.min(a[1], b[1]), v0 = Math.max(a[2], b[2]), v1 = Math.min(a[3], b[3])
  if (!(u1 - u0 > SKIN && v1 - v0 > SKIN)) return 0
  const du = (u1 - u0) / CELLS, dv = (v1 - v0) / CELLS

  // Visit every sample line that passes through a triangle. The odd offsets keep
  // the lines off shared edges, which would count a surface twice or not at all.
  const sample = (list, visit) => {
    for (const { p: [P, Q, R], up } of list) {
      const area = (Q[0] - P[0]) * (R[1] - P[1]) - (R[0] - P[0]) * (Q[1] - P[1])
      if (Math.abs(area) < 1e-10) continue
      const from = (lo, base, step) => Math.max(0, Math.floor((lo - base) / step))
      const to = (hi, base, step) => Math.min(CELLS - 1, Math.ceil((hi - base) / step))
      for (let i = from(Math.min(P[0], Q[0], R[0]), u0, du); i <= to(Math.max(P[0], Q[0], R[0]), u0, du); i++) {
        const u = u0 + (i + 0.4871) * du
        for (let j = from(Math.min(P[1], Q[1], R[1]), v0, dv); j <= to(Math.max(P[1], Q[1], R[1]), v0, dv); j++) {
          const v = v0 + (j + 0.5133) * dv
          const wq = ((u - P[0]) * (R[1] - P[1]) - (R[0] - P[0]) * (v - P[1])) / area
          const wr = ((Q[0] - P[0]) * (v - P[1]) - (u - P[0]) * (Q[1] - P[1])) / area
          if (wq < 0 || wr < 0 || wq + wr > 1) continue
          visit(i * CELLS + j, P[2] + (Q[2] - P[2]) * wq + (R[2] - P[2]) * wr, up)
        }
      }
    }
  }
  const lo = new Float64Array(CELLS * CELLS).fill(Infinity), hi = new Float64Array(CELLS * CELLS).fill(-Infinity)
  sample(B, (k, h) => { if (h < lo[k]) lo[k] = h; if (h > hi[k]) hi[k] = h })
  const hits = new Map()
  sample(A, (k, h, up) => { if (hi[k] === -Infinity) return; if (!hits.has(k)) hits.set(k, []); hits.get(k).push([h, up]) })

  let total = 0
  for (let pass = 0; pass < 8; pass++) {
    let push = 0
    for (const [k, list] of hits) {
      const low = lo[k] + total, high = hi[k] + total
      for (const [top, up] of list) {
        if (up <= 0 || top <= low + SKIN) continue
        // The solid under this surface ends at the next surface facing down.
        let bottom = -Infinity
        for (const [h, s] of list) if (s < 0 && h < top && h > bottom) bottom = h
        if (bottom < high - SKIN) push = Math.max(push, top - low)
      }
    }
    if (!push) break
    total += push
  }
  return total
}
