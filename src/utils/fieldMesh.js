// Test field → three.js: the printed mat and its walls (utils/fields.js has
// the data), plus the per-wall collision boxes the simulators use.
import * as THREE from 'three'
import { fieldOf, drawField, MAT_TOP } from './fields.js'

const WALL_COLOR = 0xe9e4d8      // painted plywood

/**
 * The mat's surface: a w × d plane laid flat. Its UVs put the canvas's top row
 * at z = -d/2 — drawField() paints to match (tests/components/fields.test.js).
 */
export const matGeometry = (field) => new THREE.PlaneGeometry(field.w, field.d).rotateX(-Math.PI / 2)

export function createFieldGroup(obj) {
  const field = fieldOf(obj)
  const g = new THREE.Group()
  g.userData.isField = true
  g.userData.fieldWalls = []
  if (!field) return g
  // the printed mat: a canvas texture on a thin slab
  const px = Math.min(24, 4096 / Math.max(field.w, field.d))
  const c = document.createElement('canvas')
  c.width = Math.round(field.w * px); c.height = Math.round(field.d * px)
  drawField(c.getContext('2d'), field, px)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  // The camera spans 0.01 … 10 000 units, so from a distance the mat, its slab
  // and the floor grid are too close in depth to tell apart — polygon offset
  // pulls the mat forward so it always wins (no stripes, no grid showing through).
  // UNLIT: a printed mat should look like its print on every machine. A lit
  // (Lambert) mat came out grey even at best, and on some GPUs the shadow
  // pass turned most of it black (users saw dark mats). toneMapped: false so
  // the ACES curve doesn't grey the white either. No fog: a big mat would
  // fade at a distance.
  const mat = new THREE.Mesh(matGeometry(field),
    new THREE.MeshBasicMaterial({ map: tex, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }))
  mat.position.y = MAT_TOP
  mat.userData.fieldMat = true
  const slab = new THREE.Mesh(new THREE.BoxGeometry(field.w, MAT_TOP * 0.5, field.d), new THREE.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.9 }))
  slab.position.y = MAT_TOP * 0.25          // its top well under the mat
  slab.receiveShadow = true
  g.add(slab, mat)
  // walls
  const wallMat = new THREE.MeshStandardMaterial({ color: WALL_COLOR, roughness: 0.8, fog: false })
  for (const w of field.walls) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w.w, w.h, w.d), wallMat)
    m.position.set(w.x, w.h / 2, w.z)
    m.castShadow = true; m.receiveShadow = true
    m.userData.fieldWall = true
    g.add(m)
    g.userData.fieldWalls.push(m)
  }
  return g
}

/**
 * The boxes a part blocks the robot with, in world space ({ center, half }).
 * A test field is its walls only (the mat lies on the floor); anything else is
 * its whole bounding box, as before.
 */
export function obstacleBoxesOf(mesh) {
  const out = []
  const add = (m) => {
    m.updateMatrixWorld(true)
    const b = new THREE.Box3().setFromObject(m)
    if (b.isEmpty()) return
    const half = b.getSize(new THREE.Vector3()).multiplyScalar(0.5)
    out.push({ center: b.getCenter(new THREE.Vector3()), half: { x: Math.max(0.1, half.x), y: Math.max(0.1, half.y), z: Math.max(0.1, half.z) } })
  }
  if (mesh?.userData?.isField) mesh.userData.fieldWalls.forEach(add)
  else if (mesh) add(mesh)
  return out
}
