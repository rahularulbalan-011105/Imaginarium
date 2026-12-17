// Closing the hairline seams a boolean leaves behind. The CSG engine splits the
// triangles on one side of a cut edge but not always their neighbours, so a
// vertex ends up partway along another triangle's edge (a "T-junction"): it
// looks right, but a 3D-print slicer reports an open mesh. This welds matching
// vertices and splits those neighbours at the same points. Shape is unchanged.
import * as THREE from 'three'

const WELD = 1e-3     // vertices closer than this are one vertex
const ON_EDGE = 5e-4  // a vertex this close to an edge lies on it

// Watertight (manifold) test: weld vertices by rounded position, then every edge
// of a closed solid must be shared by exactly two triangles. Returns null when
// the mesh is too large to check quickly or has no geometry.
export function watertightOf(geometry) {
  const pos = geometry.attributes?.position
  if (!pos) return null
  const triCount = (geometry.index ? geometry.index.count : pos.count) / 3
  if (triCount > 150000 || triCount < 1) return null

  const idOf = new Map()
  const vid = (i) => {
    const k = Math.round(pos.getX(i) * 1e4) + '_' + Math.round(pos.getY(i) * 1e4) + '_' + Math.round(pos.getZ(i) * 1e4)
    let id = idOf.get(k)
    if (id === undefined) { id = idOf.size; idOf.set(k, id) }
    return id
  }
  const get = (i) => (geometry.index ? geometry.index.getX(i) : i)
  const edges = new Map()
  const addEdge = (a, b) => { const k = a < b ? a + '|' + b : b + '|' + a; edges.set(k, (edges.get(k) || 0) + 1) }
  for (let t = 0; t < triCount; t++) {
    const a = vid(get(t * 3)), b = vid(get(t * 3 + 1)), c = vid(get(t * 3 + 2))
    if (a === b || b === c || c === a) continue   // zero-area (a sphere's poles): no surface
    addEdge(a, b); addEdge(b, c); addEdge(c, a)
  }
  let boundary = 0
  for (const c of edges.values()) if (c !== 2) boundary++
  return { watertight: boundary === 0, boundaryEdges: boundary }
}

// Was this a closed solid before the cut? A shape saved with only hairline seams
// (from an earlier cut) counts too; one with real openings does not.
export function isClosedSource(geometry) {
  const state = watertightOf(geometry)
  if (!state) return false
  return state.watertight || watertightOf(sealSeams(geometry, { fill: false }))?.watertight === true
}

// A boolean result with its seams sealed. Gaps are only patched when the source
// was closed: on an open model they are its own openings. Meshes that are already
// closed, or too large to check, come back untouched.
export function repairResult(geometry, sourceClosed) {
  const before = watertightOf(geometry)
  if (!before || before.watertight) return geometry
  const sealed = sealSeams(geometry, { fill: sourceClosed })
  return (watertightOf(sealed)?.boundaryEdges ?? Infinity) < before.boundaryEdges ? sealed : geometry
}

// A triangle whose corners are in one line (its height over the longest side is nil).
const _u = new THREE.Vector3(), _w = new THREE.Vector3()
function sliver(a, b, c) {
  const longest = Math.sqrt(Math.max(a.distanceToSquared(b), b.distanceToSquared(c), c.distanceToSquared(a)))
  return _u.subVectors(b, a).cross(_w.subVectors(c, a)).length() < ON_EDGE * longest
}

// What is still open after splitting is where the engine dropped (or doubled) a
// sliver. Remove doubled faces, then triangulate each remaining small gap.
function fillGaps(tris, points) {
  const faces = new Map()
  for (const tri of tris) {
    const key = [...tri.ids].sort((a, b) => a - b).join()
    const [a, b, c] = tri.ids
    // +1 / -1 by winding relative to the sorted order
    const turn = (a < b) + (b < c) + (c < a) === 2 ? 1 : -1
    const f = faces.get(key) ?? { sum: 0, list: [] }
    f.sum += turn; f.list.push({ tri, turn })
    faces.set(key, f)
  }
  const kept = []
  for (const { sum, list } of faces.values()) {
    if (sum) kept.push(list.find((x) => x.turn === Math.sign(sum)).tri)
  }

  const net = new Map()   // directed edge "a>b" → how many more times than b>a
  const normals = new Map()
  for (const tri of kept) for (let k = 0; k < 3; k++) {
    const a = tri.ids[k], b = tri.ids[(k + 1) % 3]
    net.set(`${a}>${b}`, (net.get(`${a}>${b}`) ?? 0) + 1)
    net.set(`${b}>${a}`, (net.get(`${b}>${a}`) ?? 0) - 1)
    normals.set(a, tri.n[k])
  }
  const out = new Map()   // vertex → vertices a patch must go to (against the open edge)
  for (const [key, n] of net) {
    if (n <= 0) continue
    const [a, b] = key.split('>').map(Number)
    for (let i = 0; i < n; i++) { if (!out.has(b)) out.set(b, []); out.get(b).push(a) }
  }
  const patch = (loop) => {
    // Flatten the loop onto its own plane and triangulate it.
    const normal = new THREE.Vector3()
    for (let i = 0; i < loop.length; i++) {
      const p = points[loop[i]], q = points[loop[(i + 1) % loop.length]]
      normal.x += (p.y - q.y) * (p.z + q.z); normal.y += (p.z - q.z) * (p.x + q.x); normal.z += (p.x - q.x) * (p.y + q.y)
    }
    let faces2d = []
    if (loop.length > 3 && normal.lengthSq() > 1e-16) {
      normal.normalize()
      const u = new THREE.Vector3(1, 0, 0)
      if (Math.abs(normal.x) > 0.9) u.set(0, 1, 0)
      u.cross(normal).normalize()
      const w = new THREE.Vector3().crossVectors(normal, u)
      const flat = loop.map((i) => new THREE.Vector2(points[i].dot(u), points[i].dot(w)))
      faces2d = THREE.ShapeUtils.triangulateShape(flat, [])
    }
    if (faces2d.length !== loop.length - 2) faces2d = loop.slice(2).map((_, i) => [0, i + 1, i + 2])
    for (const f of faces2d) {
      let ids = f.map((i) => loop[i])
      // keep the loop's direction: consecutive loop vertices stay in order
      const [i, j, k] = f
      if ((i < j) + (j < k) + (k < i) !== 2) ids = [ids[0], ids[2], ids[1]]
      kept.push({ ids, n: ids.map((id) => normals.get(id)) })
    }
  }
  for (const start of out.keys()) {
    while (out.get(start)?.length) {
      const path = [start]
      let cur = start
      while (out.get(cur)?.length) {
        cur = out.get(cur).pop()
        const seen = path.indexOf(cur)
        if (seen < 0) { path.push(cur); continue }
        const loop = path.splice(seen + 1)
        if (loop.length >= 2) patch([cur, ...loop])
        if (seen === 0) break
      }
    }
  }
  return kept
}

// Splitting at a point a hair off an edge can leave a microscopic face folded
// back over its neighbour. Swapping the shared (longest) edge between the two
// unfolds it without opening the surface or moving any vertex.
function unfold(tris, points) {
  const e = new THREE.Vector3(), f = new THREE.Vector3()
  const facing = (ids, n) => e.subVectors(points[ids[1]], points[ids[0]]).cross(f.subVectors(points[ids[2]], points[ids[0]])).dot(n)
  for (let pass = 0; pass < 4; pass++) {
    const owner = new Map()   // directed edge → the triangle running along it
    tris.forEach((tri, t) => { for (let k = 0; k < 3; k++) owner.set(`${tri.ids[k]}>${tri.ids[(k + 1) % 3]}`, t) })
    const done = new Set()
    for (let t = 0; t < tris.length; t++) {
      const tri = tris[t]
      if (done.has(t) || facing(tri.ids, tri.n[0]) >= 0) continue
      const len = [0, 1, 2].map((k) => points[tri.ids[k]].distanceToSquared(points[tri.ids[(k + 1) % 3]]))
      const k = len.indexOf(Math.max(...len))
      const a = tri.ids[k], b = tri.ids[(k + 1) % 3], c = tri.ids[(k + 2) % 3]
      const u = owner.get(`${b}>${a}`)
      if (u === undefined || done.has(u)) continue
      const other = tris[u], d = other.ids.find((i) => i !== a && i !== b)
      if (d === c || owner.has(`${c}>${d}`) || owner.has(`${d}>${c}`)) continue
      const nOf = (tr, id) => tr.n[tr.ids.indexOf(id)]
      const first = { ids: [a, d, c], n: [nOf(tri, a), nOf(other, d), nOf(tri, c)] }
      const second = { ids: [d, b, c], n: [nOf(other, d), nOf(tri, b), nOf(tri, c)] }
      if (facing(first.ids, nOf(other, d)) < 0 || facing(second.ids, nOf(other, d)) < 0) continue
      tris[t] = first; tris[u] = second
      done.add(t).add(u)
    }
    if (!done.size) break
  }
}

export function sealSeams(geometry, { fill = true } = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  const pos = g.attributes.position, nor = g.attributes.normal

  // ── weld ──
  const points = [], cells = new Map()
  const idOf = (p) => {
    const cx = Math.floor(p.x / WELD), cy = Math.floor(p.y / WELD), cz = Math.floor(p.z / WELD)
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++) {
      for (const i of cells.get(`${x},${y},${z}`) ?? []) if (points[i].distanceToSquared(p) < WELD * WELD) return i
    }
    const key = `${cx},${cy},${cz}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(points.length)
    points.push(p.clone())
    return points.length - 1
  }
  let tris = []
  const v = new THREE.Vector3()
  for (let i = 0; i + 2 < pos.count; i += 3) {
    const ids = [0, 1, 2].map((k) => idOf(v.fromBufferAttribute(pos, i + k)))
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[2] === ids[0]) continue
    if (sliver(...ids.map((id) => points[id]))) continue   // no area: it only adds stray edges
    tris.push({ ids, n: [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(nor, i + k)) })
  }

  // ── split edges at the vertices lying on them ──
  const ab = new THREE.Vector3(), ap = new THREE.Vector3()
  const limit = tris.length * 4 + 1000   // a mesh that keeps splitting is left as it is
  for (let pass = 0; pass < 24 && tris.length < limit; pass++) {
    const edges = new Map()
    for (const { ids } of tris) for (let k = 0; k < 3; k++) {
      const key = `${ids[k]}>${ids[(k + 1) % 3]}`
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
    const open = (a, b) => (edges.get(`${a}>${b}`) ?? 0) > (edges.get(`${b}>${a}`) ?? 0)
    const loose = new Set()
    for (const { ids } of tris) for (let k = 0; k < 3; k++) {
      const a = ids[k], b = ids[(k + 1) % 3]
      if (open(a, b)) { loose.add(a); loose.add(b) }
    }
    if (!loose.size) break
    const sorted = [...loose].sort((i, j) => points[i].x - points[j].x)
    const firstFrom = (x) => {
      let lo = 0, hi = sorted.length
      while (lo < hi) { const m = (lo + hi) >> 1; if (points[sorted[m]].x < x) lo = m + 1; else hi = m }
      return lo
    }
    let changed = false
    const next = []
    for (const tri of tris) {
      let split = false
      for (let k = 0; k < 3 && !split; k++) {
        const a = tri.ids[k], b = tri.ids[(k + 1) % 3], c = tri.ids[(k + 2) % 3]
        if (!open(a, b)) continue
        const A = points[a], B = points[b]
        ab.subVectors(B, A)
        const len2 = ab.lengthSq(), max = Math.max(A.x, B.x) + ON_EDGE
        const on = []
        for (let s = firstFrom(Math.min(A.x, B.x) - ON_EDGE); s < sorted.length && points[sorted[s]].x <= max; s++) {
          const i = sorted[s]
          if (i === a || i === b || i === c) continue
          const t = ap.subVectors(points[i], A).dot(ab) / len2
          if (t <= 0 || t >= 1) continue
          if (ap.addScaledVector(ab, -t).lengthSq() < ON_EDGE * ON_EDGE) on.push({ i, t })
        }
        if (!on.length) continue
        on.sort((p, q) => p.t - q.t)
        const na = tri.n[k], nb = tri.n[(k + 1) % 3], nc = tri.n[(k + 2) % 3]
        const chain = [{ i: a, n: na }, ...on.map(({ i, t }) => ({ i, n: na.clone().lerp(nb, t).normalize() })), { i: b, n: nb }]
        for (let s = 0; s + 1 < chain.length; s++) {
          next.push({ ids: [chain[s].i, chain[s + 1].i, c], n: [chain[s].n, chain[s + 1].n, nc] })
        }
        split = changed = true
      }
      if (!split) next.push(tri)
    }
    tris = next
    if (!changed) break
  }

  if (fill) tris = fillGaps(tris, points)
  unfold(tris, points)

  const outPos = new Float32Array(tris.length * 9), outNor = new Float32Array(tris.length * 9)
  tris.forEach((tri, t) => tri.ids.forEach((id, k) => {
    points[id].toArray(outPos, t * 9 + k * 3)
    tri.n[k].toArray(outNor, t * 9 + k * 3)
  }))
  if (g !== geometry) g.dispose()
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(outPos, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(outNor, 3))
  return out
}
