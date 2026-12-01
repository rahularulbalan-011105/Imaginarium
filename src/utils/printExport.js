import * as THREE from 'three'
import { STLExporter } from 'three/addons/exporters/STLExporter.js'
import { objectManager } from '../managers/ObjectManager.js'
import { loadCSG } from './csgLib.js'
import { cutHoles } from './holeCut.js'
import { watertightOf } from './sealSeams.js'
import { extractGeometry } from './csg.js'

// 1 scene unit = 1 cm = 10 mm (matches SCENE_TO_M in EnvironmentConfig).
export const MM_PER_UNIT = 10

const ELECTRONICS = new Set(['arduino', 'subo', 'motor', 'motor_bo', 'motor_dc', 'led', 'servo', 'ir_sensor', 'ultrasonic', 'buzzer', 'oled', 'tft28', 'gas_sensor', 'l298n', 'stepper', 'uln2003', 'servo_cr', 'motor_enc', 'pca9685', 'gripper'])

// Objects worth sending to a 3D printer (skip boards/sensors/motors).
export function printableObjects(objects) {
  // A hole is empty space, never something to print (exportSTL cuts it out).
  return objects.filter(o => o.visible !== false && !o.isHole && !ELECTRONICS.has(o.type))
}

// World-space clone of every leaf mesh under an object3d, as plain Mesh nodes.
function worldMeshes(object3d) {
  const out = []
  object3d.updateMatrixWorld(true)
  object3d.traverse(child => {
    if (!child.isMesh || !child.geometry) return
    if (child.userData.isPinSphere || child.userData.isPinLabel || child.userData.isAttachMarker) return
    const geo = child.geometry.clone()
    geo.applyMatrix4(child.matrixWorld)
    out.push(new THREE.Mesh(geo, new THREE.MeshStandardMaterial()))
  })
  return out
}

// World-space meshes of one solid with its holes cut out. A hole placed with the
// Hole tool cuts only its model; any other hole cuts whatever it overlaps.
function cutMeshes(obj, mesh, holes) {
  const box = new THREE.Box3().setFromObject(mesh)
  const hits = holes.filter(h => (!h.holeFor || h.holeFor === obj.id) && h.box.intersectsBox(box))
  if (!hits.length) return worldMeshes(mesh)
  const { geometry } = cutHoles(mesh, hits.map(h => h.geo))
  return geometry ? [new THREE.Mesh(geometry, new THREE.MeshStandardMaterial())] : []   // null: cut away entirely
}

/**
 * Analyse the printability of each object: world size in mm, whether it fits the
 * build plate, and whether its mesh is watertight (printable as a solid).
 */
export function analyzePrintability(objects, bedMm = 220) {
  const items = []
  for (const obj of printableObjects(objects)) {
    const mesh = objectManager.getMesh(obj.id)
    if (!mesh) continue
    mesh.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(mesh)
    if (box.isEmpty()) continue
    const size = box.getSize(new THREE.Vector3())
    const sizeMm = { x: size.x * MM_PER_UNIT, y: size.y * MM_PER_UNIT, z: size.z * MM_PER_UNIT }
    const footprint = Math.max(sizeMm.x, sizeMm.z)

    // Watertight only meaningful for single-mesh solids; groups/models report n/a.
    let wt = null
    if (mesh.isMesh && mesh.geometry) wt = watertightOf(mesh.geometry)

    items.push({
      id: obj.id,
      name: obj.name,
      sizeMm: { x: Math.round(sizeMm.x), y: Math.round(sizeMm.y), z: Math.round(sizeMm.z) },
      fits: footprint <= bedMm,
      watertight: wt ? wt.watertight : null,
      boundaryEdges: wt ? wt.boundaryEdges : 0,
    })
  }
  return {
    items,
    bedMm,
    allFit: items.every(i => i.fits),
    anyOpen: items.some(i => i.watertight === false),
    empty: items.length === 0,
  }
}

// Trigger a binary STL download of all printable objects (merged into one file).
export async function exportSTL(objects, filename = 'model.stl') {
  const holeObjects = objects.filter(o => o.isHole && o.visible !== false)
  if (holeObjects.length) await loadCSG()
  const holes = []
  for (const o of holeObjects) {
    const mesh = objectManager.getMesh(o.id)
    const geo = mesh && extractGeometry(mesh)
    // A hole whose model no longer exists is an ordinary hole again.
    const holeFor = objects.some(x => x.id === o.holeFor) ? o.holeFor : null
    if (geo) holes.push({ geo, holeFor, box: new THREE.Box3().setFromObject(mesh) })
  }
  const group = new THREE.Group()
  for (const obj of printableObjects(objects)) {
    const mesh = objectManager.getMesh(obj.id)
    if (mesh) cutMeshes(obj, mesh, holes).forEach(m => group.add(m))
  }
  holes.forEach(h => h.geo.dispose())
  if (group.children.length === 0) return false

  const result = new STLExporter().parse(group, { binary: true })
  const blob = new Blob([result], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.stl') ? filename : `${filename}.stl`
  a.click()
  URL.revokeObjectURL(url)
  group.traverse(c => { if (c.isMesh) { c.geometry.dispose(); c.material.dispose() } })
  return true
}
