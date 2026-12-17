import * as THREE from 'three'
import { csgLib } from './csgLib.js'
import { objectManager } from '../managers/ObjectManager.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { isClosedSource, repairResult } from './sealSeams.js'

// Single shared evaluator (created on first use — the engine loads on demand).
// useGroups defaults to true — required for correct SUBTRACTION results in
// three-bvh-csg@0.0.18.
let _evaluator = null
const evaluatorOf = (L) => {
  if (!_evaluator) {
    _evaluator = new L.Evaluator()
    // Nothing here is textured. Asking for 'uv' too made every operation fail as
    // soon as one operand had none (groups, imported meshes, earlier results).
    _evaluator.attributes = ['position', 'normal']
  }
  return _evaluator
}

// One mesh's triangles in world space, position + normal only (a form both the
// evaluator and mergeGeometries accept). A mirrored mesh (negative scale) has
// its winding turned back, or the solid is inside-out and a hole cuts the wrong
// volume.
function bakeMesh(mesh) {
  const src = mesh.geometry
  if (!src.attributes.position) return null
  const g = src.clone()
  if (!g.attributes.normal) g.computeVertexNormals()
  const out = new THREE.BufferGeometry()
  if (g.index) out.setIndex(g.index.clone())
  for (const name of ['position', 'normal']) {
    const a = g.attributes[name]
    // getX/Y/Z also unpacks interleaved and quantised (meshopt GLB) attributes.
    const arr = new Float32Array(a.count * 3)
    for (let i = 0; i < a.count; i++) { arr[i * 3] = a.getX(i); arr[i * 3 + 1] = a.getY(i); arr[i * 3 + 2] = a.getZ(i) }
    out.setAttribute(name, new THREE.BufferAttribute(arr, 3))
  }
  g.dispose()
  out.applyMatrix4(mesh.matrixWorld)
  if (mesh.matrixWorld.determinant() < 0) {
    // Swap the 2nd and 3rd corner of every triangle (in the index, if any).
    const lists = out.index ? [[out.index.array, 1]] : Object.values(out.attributes).map((a) => [a.array, 3])
    for (const [v, w] of lists) {
      for (let t = 0; t + 3 * w <= v.length; t += 3 * w) {
        for (let k = 0; k < w; k++) { const tmp = v[t + w + k]; v[t + w + k] = v[t + 2 * w + k]; v[t + 2 * w + k] = tmp }
      }
    }
  }
  return out
}

/**
 * World-space BufferGeometry of a scene object — a Mesh or a whole Group
 * (electronics, bolts, imported models). Hidden helpers (pins, labels) and other
 * parts riding on it are not part of its solid.
 */
export function extractGeometry(object3d) {
  const geos = meshGeometries(object3d)
  if (geos.length === 0) return null
  if (geos.length === 1) return geos[0]
  // Merging needs every piece in the same (non-indexed) form.
  return mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)), false)
}

/** The same triangles, one world-space geometry per mesh of the object. */
export function meshGeometries(object3d) {
  if (!object3d) return []
  object3d.updateMatrixWorld(true)
  const geos = []
  const walk = (node) => {
    if (node !== object3d) {
      if (!node.visible) return
      const ud = node.userData
      if (ud.id && ud.id !== object3d.userData.id) return
      if (ud.isPin || ud.isPinSphere || ud.isPinLabel || ud.isAttachMarker) return
    }
    if (node.isMesh && node.geometry) {
      const g = bakeMesh(node)
      if (g) geos.push(g)
    }
    for (const c of node.children) walk(c)
  }
  walk(object3d)
  return geos
}

/**
 * Run a boolean operation on two scene objects.
 * Supports geometry objects AND electronics groups.
 * Returns { geometryJSON, color } or null on failure.
 *
 * operations: 'union' | 'subtract' (A−B) | 'subtractB' (B−A) | 'intersect'
 */
export function runBoolean(idA, idB, operation) {
  const CSG = csgLib(), { Brush, SUBTRACTION, ADDITION, INTERSECTION } = CSG, evaluator = evaluatorOf(CSG)
  const meshA = objectManager.getMesh(idA)
  const meshB = objectManager.getMesh(idB)
  if (!meshA || !meshB) return null

  try {
    // Extract geometries — works for both simple meshes and electronics groups.
    // extractGeometry() already applies the world transform so both geos are in world space.
    const geoA = extractGeometry(meshA)
    const geoB = extractGeometry(meshB)
    if (!geoA || !geoB) return null

    // Clone a representative material (use first mesh material for groups)
    const getMat = (obj) => {
      let mat = null
      obj.traverse(c => { if (c.isMesh && c.material && !mat) mat = [].concat(c.material)[0] })
      return mat ? mat.clone() : new THREE.MeshStandardMaterial({ color: '#888' })
    }
    const matA = getMat(meshA)
    const matB = getMat(meshB)

    const brushA = new Brush(geoA, matA)
    brushA.updateMatrixWorld(true)

    const brushB = new Brush(geoB, matB)
    brushB.updateMatrixWorld(true)

    const colorOf = (m) => (m.color ? '#' + m.color.getHexString() : '#888888')
    let source, cutter, op, resultColor
    if (operation === 'subtractB') {
      source = brushB; cutter = brushA; op = SUBTRACTION
      resultColor = colorOf(matB)
    } else if (operation === 'union') {
      source = brushA; cutter = brushB; op = ADDITION
      resultColor = colorOf(matA)
    } else if (operation === 'subtract') {
      source = brushA; cutter = brushB; op = SUBTRACTION
      resultColor = colorOf(matA)
    } else if (operation === 'intersect') {
      source = brushA; cutter = brushB; op = INTERSECTION
      resultColor = colorOf(matA)
    } else {
      return null
    }

    const result = evaluator.evaluate(source, cutter, op)
    // Nothing left (a hole covering the whole solid, or an intersect of parts
    // that don't touch): fail, so the originals are never swapped for an
    // invisible, empty object.
    if (!result.geometry.attributes.position?.count) {
      result.geometry.dispose()
      return null
    }
    // Seal the T-junctions the engine leaves along cut edges.
    result.geometry = repairResult(result.geometry, isClosedSource(geoA) && isClosedSource(geoB))
    result.geometry.computeBoundingBox()

    // Center the geometry at its bounding-box midpoint and record that center as the
    // mesh's world position.  Without this the CSG mesh sits at (0,0,0) with
    // world-space vertex coordinates, so the transform gizmo appears at the scene
    // origin instead of at the combined shape.
    const center = new THREE.Vector3()
    result.geometry.boundingBox.getCenter(center)
    result.geometry.translate(-center.x, -center.y, -center.z)

    const geometryJSON = result.geometry.toJSON()

    // Dispose only what we created — never touch the original mesh materials.
    result.geometry.dispose()
    if (Array.isArray(result.material)) result.material.forEach(m => m?.dispose?.())
    else result.material?.dispose?.()
    geoA.dispose()
    geoB.dispose()
    matA.dispose()
    matB.dispose()

    return {
      geometryJSON,
      color:    resultColor,
      position: { x: center.x, y: center.y, z: center.z },
    }
  } catch (err) {
    console.error('[CSG] Boolean operation failed:', err?.message ?? err)
    return null
  }
}

// ── De-union support ─────────────────────────────────────────────────────────
// A union stores a flat list of its leaf members so it can be reversed. Each
// member keeps the original object definition (to restore it) AND a snapshot of
// its WORLD-space geometry at union time (to rebuild the union without it).

// Capture a live object's world-space geometry as JSON, normalized to
// position + normal only. Consistent attributes across members are REQUIRED —
// otherwise re-unioning them via the CSG evaluator fails (uv/color mismatches).
export function captureWorldGeometryJSON(id) {
  const mesh = objectManager.getMesh(id)
  if (!mesh) return null
  const g = extractGeometry(mesh)
  if (!g) return null
  const clean = new THREE.BufferGeometry()
  if (g.index) clean.setIndex(g.index.clone())
  if (g.attributes.position) clean.setAttribute('position', g.attributes.position.clone())
  if (g.attributes.normal) clean.setAttribute('normal', g.attributes.normal.clone())
  else if (g.attributes.position) clean.computeVertexNormals()
  const json = clean.toJSON()
  g.dispose?.()
  clean.dispose?.()
  return json
}

// Flatten two operands into a flat leaf-member list (def + world geometry). If an
// operand is itself a union, its members are inlined so the list is always flat.
export function buildUnionMembers(objA, objB) {
  const leaf = (obj) => {
    if (Array.isArray(obj.unionMembers) && obj.unionMembers.length) return obj.unionMembers
    const clean = JSON.parse(JSON.stringify(obj))
    delete clean.unionMembers
    delete clean.groupMembers
    return [{ def: clean, geo: captureWorldGeometryJSON(obj.id) }]
  }
  return [...leaf(objA), ...leaf(objB)]
}

// Union a list of WORLD-space geometry JSONs into one centered result.
// Returns { geometryJSON, position } or null.
export function unionWorldGeoJSONs(list) {
  const CSG = csgLib(), { Brush, ADDITION } = CSG, evaluator = evaluatorOf(CSG)
  const loader = new THREE.BufferGeometryLoader()
  // Normalize to position + normal, NON-indexed — the form both the CSG evaluator
  // and mergeGeometries accept, and consistent across all members.
  const norm = (parsed) => {
    const g = parsed.index ? parsed.toNonIndexed() : parsed
    const c = new THREE.BufferGeometry()
    if (g.attributes.position) c.setAttribute('position', g.attributes.position.clone())
    if (g.attributes.normal) c.setAttribute('normal', g.attributes.normal.clone())
    else if (g.attributes.position) { c.computeVertexNormals() }
    return c
  }
  const geos = (list || [])
    .map((j) => { try { return j ? norm(loader.parse(j)) : null } catch { return null } })
    .filter(Boolean)
  if (geos.length === 0) return null

  let outGeo = null
  // 1) Preferred: a real CSG union (clean, no internal faces).
  try {
    const mat = new THREE.MeshStandardMaterial()
    let acc = new Brush(geos[0].clone(), mat); acc.updateMatrixWorld(true)
    for (let i = 1; i < geos.length; i++) {
      const b = new Brush(geos[i].clone(), mat); b.updateMatrixWorld(true)
      acc = evaluator.evaluate(acc, b, ADDITION)
      acc.updateMatrixWorld(true)
    }
    outGeo = repairResult(acc.geometry, geos.every(isClosedSource))
    mat.dispose?.()
  } catch (err) {
    console.warn('[CSG] evaluator re-union failed, falling back to merge:', err?.message ?? err)
    outGeo = null
  }

  // 2) Fallback: just merge the pieces into one geometry. Always works; keeps the
  //    remaining members together as a single object (may keep internal faces).
  if (!outGeo) {
    try { outGeo = mergeGeometries(geos, false) } catch (e) { console.error('[CSG] merge failed:', e); }
  }
  if (!outGeo) { geos.forEach((g) => g.dispose?.()); return null }

  outGeo.computeBoundingBox()
  const center = new THREE.Vector3(); outGeo.boundingBox.getCenter(center)
  outGeo.translate(-center.x, -center.y, -center.z)
  const geometryJSON = outGeo.toJSON()
  geos.forEach((g) => g.dispose?.())
  return { geometryJSON, position: { x: center.x, y: center.y, z: center.z } }
}
