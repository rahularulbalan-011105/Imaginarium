import * as THREE from 'three'

// ─────────────────────────────────────────────────────────────────────────────
// Dents — a hit really bends the part's surface.
//
// The first time a mesh is struck it gets its own copy of its geometry. The
// triangles around the hit are split finer (a box face is only two of them,
// which cannot bend), then pushed in along the blow. A thin plate bends as a
// whole; a thick block is only pushed in on the struck face.
//
// Splitting is decided edge by edge, so two triangles sharing an edge always
// split it the same way and the surface never cracks open.
//
// Cosmetic only: colliders, weight and damage are untouched. clear() puts every
// original geometry back, so the saved robot is never changed.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_TRIS = 2400          // per mesh: finer than this is not worth drawing
const MAX_PASSES = 5
const FLOOR_Y = 0.05
const MAX_MESHES = 3           // bent by one blow
const _box = new THREE.Box3()
const _sphere = new THREE.Sphere()
const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _o = new THREE.Vector3()
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3()
const _inv = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3()
const _up = new THREE.Vector3()

export class Dents {
  constructor() {
    this._orig = new Map()      // mesh → the geometry it came with
  }

  /**
   * Bend `meshes` around the world point `point`, pushing along `push` (unit,
   * into the surface). `radius` and `depth` are in world units; `limit` is the
   * most any spot may ever move, however often it is hit.
   * Returns how many meshes bent.
   */
  hit(meshes, point, push, { radius, depth, limit }) {
    const near = []
    for (const mesh of meshes) {
      if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || !mesh.visible) continue
      const geo = mesh.geometry
      if (!geo?.attributes?.position) continue
      const tris = (geo.index ? geo.index.count : geo.attributes.position.count) / 3
      if (!this._orig.has(mesh) && tris > MAX_TRIS * 2) continue
      mesh.updateWorldMatrix(true, false)
      if (!geo.boundingBox) geo.computeBoundingBox()
      _box.copy(geo.boundingBox).applyMatrix4(mesh.matrixWorld)
      const gap = _box.distanceToPoint(point)
      if (gap <= radius * 0.5) near.push([gap, mesh])
    }
    // Only what was actually struck, and what sits right against it.
    near.sort((a, b) => a[0] - b[0])
    let bent = 0
    for (const [, mesh] of near.slice(0, MAX_MESHES)) if (this._bend(mesh, point, push, radius, depth, limit)) bent++
    return bent
  }

  _bend(mesh, point, push, radius, depth, limit) {
    // Work in the mesh's own directions but in WORLD sizes: a plate is often a
    // cube squashed flat, and a dent must not be squashed with it.
    mesh.matrixWorld.decompose(_a, _q, _s)
    const S = _s.set(Math.abs(_s.x) || 1, Math.abs(_s.y) || 1, Math.abs(_s.z) || 1)
    _q.invert()
    const at = point.clone().applyMatrix4(_inv.copy(mesh.matrixWorld).invert()).multiply(S)
    const dir = push.clone().applyQuaternion(_q).normalize()
    _up.set(0, 1, 0).applyQuaternion(_q)
    const base = mesh.matrixWorld.elements[13]        // world height of the mesh origin
    const r = radius

    let geo = mesh.geometry
    if (!this._orig.has(mesh)) {
      this._orig.set(mesh, geo)
      geo = mesh.geometry = own(geo)
    }
    geo = mesh.geometry = refine(geo, S, at, r * 1.1, r * 0.48)

    const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, off = geo.attributes.dentOff.array
    let moved = false
    for (let t = 0; t < pos.length; t += 9) {
      let tri = false
      for (let v = t; v < t + 9; v += 3) {
        // Where the point started, so shared corners always move together.
        const x = pos[v] - off[v], y = pos[v + 1] - off[v + 1], z = pos[v + 2] - off[v + 2]
        _p.set(x, y, z).multiply(S)
        _d.copy(_p).sub(at)
        const along = _d.dot(dir)
        // Depth counts half: the far face of a thin plate goes with the near one.
        const d2 = _d.lengthSq() - along * along * 0.75
        if (d2 >= r * r) continue
        const fall = (1 - d2 / (r * r)) ** 2
        // Buckled metal is not a smooth bowl.
        const wrinkle = 1 + 0.35 * Math.sin(_p.x * 9.1 / r + _p.y * 5.3 / r) * Math.sin(_p.z * 7.7 / r - _p.x * 3.1 / r)
        _o.set(off[v], off[v + 1], off[v + 2]).multiply(S).addScaledVector(dir, depth * fall * wrinkle)
        if (_o.length() > limit) _o.setLength(limit)
        // Nothing is pushed down through the floor.
        const was = base + _p.dot(_up)
        const under = Math.min(was, FLOOR_Y) - (was + _o.dot(_up))
        if (under > 0) _o.addScaledVector(_up, under)
        _o.divide(S)
        pos[v] = x + _o.x; pos[v + 1] = y + _o.y; pos[v + 2] = z + _o.z
        off[v] = _o.x; off[v + 1] = _o.y; off[v + 2] = _o.z
        tri = moved = true
      }
      if (!tri) continue
      // A bent face is flat-shaded: that crease is what reads as a dent.
      _a.fromArray(pos, t); _b.fromArray(pos, t + 3); _c.fromArray(pos, t + 6)
      _c.sub(_b); _a.sub(_b); _c.cross(_a)
      if (_c.lengthSq() < 1e-12) continue
      _c.normalize()
      for (let v = t; v < t + 9; v += 3) _c.toArray(nor, v)
    }
    if (moved) {
      geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = true
      geo.computeBoundingBox()
      geo.computeBoundingSphere()
    }
    return moved
  }

  /** How many meshes are bent right now. */
  get count() { return this._orig.size }

  clear() {
    for (const [mesh, geo] of this._orig) {
      mesh.geometry.dispose()
      mesh.geometry = geo
    }
    this._orig.clear()
  }
}

// A private, un-indexed, plain-float copy of a geometry, with room to remember
// how far each corner has moved.
function own(src) {
  const flat = src.index ? src.toNonIndexed() : src
  const n = flat.attributes.position.count
  const out = new THREE.BufferGeometry()
  for (const [name, a] of Object.entries(flat.attributes)) {
    const size = a.itemSize, data = new Float32Array(n * size)
    for (let i = 0; i < n; i++) for (let j = 0; j < size; j++) data[i * size + j] = a.getComponent(i, j)
    out.setAttribute(name, new THREE.BufferAttribute(data, size))
  }
  if (!out.attributes.normal) out.computeVertexNormals()
  out.setAttribute('dentOff', new THREE.BufferAttribute(new Float32Array(n * 3), 3))
  const groups = src.groups?.length ? src.groups : [{ start: 0, count: n, materialIndex: 0 }]
  for (const g of groups) out.addGroup(g.start, Math.min(g.count, n - g.start), g.materialIndex)
  if (!src.groups?.length) out.clearGroups()
  if (flat !== src) flat.dispose()
  return out
}

// Split every edge near `at` that is longer than `len`, until none is left or
// the mesh is fine enough. Returns the same geometry when nothing needed it.
function refine(geo, S, at, reach, len) {
  _sphere.set(at, reach)
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const names = Object.keys(geo.attributes)
    const attrs = names.map((n) => geo.attributes[n])
    const n = attrs[names.indexOf('position')].count
    if (n / 3 >= MAX_TRIS) return geo
    const P = geo.attributes.position
    const long = (i, j) => {
      _a.fromBufferAttribute(P, i).multiply(S); _b.fromBufferAttribute(P, j).multiply(S)
      const l2 = _a.distanceToSquared(_b)
      if (l2 <= len * len) return false
      // Nearest point of the edge to the hit.
      _c.copy(_b).sub(_a)
      const t = Math.max(0, Math.min(1, _d.copy(at).sub(_a).dot(_c) / l2))
      return _sphere.containsPoint(_a.addScaledVector(_c, t))
    }
    const out = names.map(() => [])
    // A corner is an original vertex [i] or the middle of an edge [i, j].
    const emit = (corner) => {
      attrs.forEach((a, k) => {
        for (let c = 0; c < a.itemSize; c++) {
          out[k].push(corner.length === 1
            ? a.array[corner[0] * a.itemSize + c]
            : (a.array[corner[0] * a.itemSize + c] + a.array[corner[1] * a.itemSize + c]) / 2)
        }
      })
    }
    let split = false
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: n, materialIndex: 0 }]
    const made = []
    for (const g of groups) {
      const start = out[0].length / attrs[0].itemSize
      for (let i = g.start; i + 2 < g.start + g.count; i += 3) {
        let v = [i, i + 1, i + 2]
        let e = [long(v[0], v[1]), long(v[1], v[2]), long(v[2], v[0])]
        const cuts = e[0] + e[1] + e[2]
        // Turn the triangle so that the cut edges come first.
        const turns = cuts === 1 ? e.indexOf(true) : cuts === 2 ? (e.indexOf(false) + 1) % 3 : 0
        for (let t = 0; t < turns; t++) { v = [v[1], v[2], v[0]]; e = [e[1], e[2], e[0]] }
        const [a, b, c] = v.map((x) => [x])
        const ab = [v[0], v[1]], bc = [v[1], v[2]], ca = [v[2], v[0]]
        const tris = cuts === 0 ? [[a, b, c]]
          : cuts === 1 ? [[a, ab, c], [ab, b, c]]
            : cuts === 2 ? [[a, ab, c], [ab, bc, c], [ab, b, bc]]
              : [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]]
        if (cuts) split = true
        for (const tri of tris) tri.forEach(emit)
      }
      made.push({ start, count: out[0].length / attrs[0].itemSize - start, materialIndex: g.materialIndex })
    }
    if (!split) return geo
    const next = new THREE.BufferGeometry()
    names.forEach((name, k) => next.setAttribute(name, new THREE.BufferAttribute(new Float32Array(out[k]), attrs[k].itemSize)))
    if (geo.groups.length) for (const g of made) next.addGroup(g.start, g.count, g.materialIndex)
    geo.dispose()
    geo = next
  }
  return geo
}
