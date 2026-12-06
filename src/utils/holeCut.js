// Cutting holes out of a model: a real boolean subtraction, so the result has an
// opening with inner walls. Each of the model's meshes is cut on its own, which
// keeps models made of many overlapping pieces from confusing the boolean.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { csgLib } from './csgLib.js'
import { meshGeometries } from './csg.js'
import { sealSeams, watertightOf } from './sealSeams.js'

// The engine's constrained-triangulation splitter leaves far fewer gaps than its
// default. It calls a Line3 method three.js only added after our version (r168),
// so supply it on the class the splitter actually uses.
function preciseClipping(evaluator) {
  evaluator.useCDTClipping = true
  const pool = evaluator.triangleSplitter.linePool
  const proto = Object.getPrototypeOf(pool.getInstance())
  pool.clear()
  proto.distanceSqToLine3 ??= distanceSqToLine3
}

// Squared distance between two segments, with the closest point on each.
function distanceSqToLine3(line, c1, c2) {
  const p1 = this.start, p2 = line.start
  const d1 = this.end.clone().sub(p1), d2 = line.end.clone().sub(p2), r = p1.clone().sub(p2)
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r), clamp = (v) => Math.min(1, Math.max(0, v))
  let s = 0, t = 0
  if (a <= Number.EPSILON) { if (e > Number.EPSILON) t = clamp(f / e) }
  else {
    const c = d1.dot(r)
    if (e <= Number.EPSILON) s = clamp(-c / a)
    else {
      const b = d1.dot(d2), den = a * e - b * b
      s = den !== 0 ? clamp((b * f - c * e) / den) : 0
      t = (b * s + f) / e
      if (t < 0) { t = 0; s = clamp(-c / a) }
      else if (t > 1) { t = 1; s = clamp((b - c) / a) }
    }
  }
  c1.copy(p1).addScaledVector(d1, s)
  c2.copy(p2).addScaledVector(d2, t)
  return c1.distanceToSquared(c2)
}

function boxOf(g) {
  g.computeBoundingBox()
  return g.boundingBox
}

/**
 * Subtract `holes` (world-space BufferGeometries) from a scene object.
 * Needs the CSG engine loaded. Returns { geometry, used } — `geometry` is in
 * world space (null when nothing of the model is left) and `used` holds the
 * indexes of the holes that actually removed something.
 */
export function cutHoles(object3d, holes) {
  const { Brush, Evaluator, SUBTRACTION } = csgLib()
  const evaluator = new Evaluator()
  evaluator.attributes = ['position', 'normal']
  evaluator.useGroups = false
  preciseClipping(evaluator)
  const material = new THREE.MeshStandardMaterial()
  const brush = (g) => { const b = new Brush(g, material); b.updateMatrixWorld(true); return b }
  const holeBoxes = holes.map((g) => boxOf(g).clone())

  const used = new Set()
  const out = []
  for (let piece of meshGeometries(object3d)) {
    // Gaps are only repaired on pieces that were closed to begin with: on an open
    // surface they are the model's own openings.
    const closed = watertightOf(piece)?.watertight === true
    let cut = false
    for (let i = 0; i < holes.length && piece; i++) {
      if (!boxOf(piece).intersectsBox(holeBoxes[i])) continue
      const result = evaluator.evaluate(brush(piece.clone()), brush(holes[i].clone()), SUBTRACTION).geometry
      const left = result.attributes.position?.count ?? 0
      const before = piece.index ? piece.index.count : piece.attributes.position.count
      const after = result.index ? result.index.count : left
      if (after !== before || Math.abs(volumeOf(result) - volumeOf(piece)) > 1e-5) { used.add(i); cut = true }
      piece = left ? result : null
    }
    if (piece && cut && closed) out.push(sealSeams(piece))
    else if (piece) out.push(piece.index ? piece.toNonIndexed() : piece)
  }
  material.dispose()
  if (!out.length) return { geometry: null, used }
  const clean = out.map((g) => {
    const c = new THREE.BufferGeometry()
    c.setAttribute('position', g.attributes.position)
    c.setAttribute('normal', g.attributes.normal)
    return c
  })
  return { geometry: clean.length === 1 ? clean[0] : mergeGeometries(clean, false), used }
}

/** Signed volume enclosed by a geometry's triangles. */
export function volumeOf(g) {
  const p = g.attributes.position
  if (!p) return 0
  const count = g.index ? g.index.count : p.count
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  let v = 0
  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(p, g.index ? g.index.getX(i) : i)
    b.fromBufferAttribute(p, g.index ? g.index.getX(i + 1) : i + 1)
    c.fromBufferAttribute(p, g.index ? g.index.getX(i + 2) : i + 2)
    v += a.dot(b.cross(c)) / 6
  }
  return v
}
