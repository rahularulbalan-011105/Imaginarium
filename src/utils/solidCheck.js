// Keeping cut pieces solid. Pure geometry helpers for the Slice tool:
// prepare a mesh for CSG, measure whether a result is a closed solid, and make
// the tiny cutter nudges used when a cut has to be redone.
import * as THREE from 'three'

export const CUT_ATTEMPTS = 24
const MAX_LEAK = 0.002        // how far the surface may be from closed (0 = closed)
const MAX_VOLUME_ERROR = 0.005 // the two pieces must add up to the whole (fraction)

/**
 * World-space, non-indexed position + normal copy of a geometry without
 * zero-area triangles (cone tips, sphere poles). A mirrored part (negative
 * scale) has its triangles turned back so it isn't inside-out.
 */
export function cleanSolid(geometry, matrix) {
  const src = geometry.index ? geometry.toNonIndexed() : geometry.clone()
  if (!src.attributes.normal) src.computeVertexNormals()
  src.applyMatrix4(matrix)
  const p = src.attributes.position, n = src.attributes.normal
  const order = matrix.determinant() < 0 ? [0, 2, 1] : [0, 1, 2]
  const positions = [], normals = []
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  const end = Math.min(p.count, src.drawRange.start + src.drawRange.count)
  for (let i = src.drawRange.start; i + 2 < end; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a)
    if (b.cross(c).lengthSq() < 1e-16) continue
    for (const k of order) {
      positions.push(p.getX(i + k), p.getY(i + k), p.getZ(i + k))
      normals.push(n.getX(i + k), n.getY(i + k), n.getZ(i + k))
    }
  }
  src.dispose()
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  return out
}

/**
 * Volume of a triangle soup and how "open" it is: the area vectors of a closed
 * surface cancel out, so any missing face leaves a remainder (`leak`, 0..1).
 */
export function measureSolid(geometry) {
  const p = geometry.attributes.position, index = geometry.index
  const total = index ? index.count : p.count
  const start = geometry.drawRange.start
  const end = Math.min(total, start + geometry.drawRange.count)
  const at = (v, i) => v.fromBufferAttribute(p, index ? index.getX(i) : i)
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  const sum = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3()
  let volume = 0, area = 0
  for (let i = start; i + 2 < end; i += 3) {
    at(a, i); at(b, i + 1); at(c, i + 2)
    n.subVectors(b, a).cross(e.subVectors(c, a)).multiplyScalar(0.5)
    area += n.length(); sum.add(n)
    volume += a.dot(b.cross(c)) / 6
  }
  const leak = area > 0 ? sum.length() / area : 1
  return { volume, leak, closed: leak <= MAX_LEAK && volume > 0 }
}

const volumeError = (whole, a, b) => Math.abs(a.volume + b.volume - whole.volume) / Math.max(Math.abs(whole.volume), 1e-6)
/** Lower is better — used to keep the best of several attempts. */
export const cutError = (whole, a, b) => Math.max(a.leak, b.leak) + volumeError(whole, a, b)
export const isSolidCut = (whole, a, b) =>
  a.leak <= MAX_LEAK && b.leak <= MAX_LEAK && volumeError(whole, a, b) <= MAX_VOLUME_ERROR

/**
 * A move + turn of the cutter about the shape's centre, far too small to see
 * (under 0.5 % of the shape's radius), different for every attempt. It stops the
 * cut running exactly through corners and edges.
 */
export function nudgeMatrix(attempt, center, radius) {
  const wave = (k) => Math.sin(attempt * 12.9898 + k * 78.233)
  const size = 1e-4 * Math.min(attempt, 12)
  const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(wave(1) * size, wave(2) * size, wave(3) * size))
  const shift = new THREE.Vector3(wave(4), wave(5), wave(6)).multiplyScalar(radius * size)
  return new THREE.Matrix4()
    .makeTranslation(center.x + shift.x, center.y + shift.y, center.z + shift.z)
    .multiply(turn)
    .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z))
}
