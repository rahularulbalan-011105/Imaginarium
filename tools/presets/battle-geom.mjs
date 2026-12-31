// Shared geometry helpers for the Battle Robots build scripts (pure Node, three.js only).
import * as THREE from 'three'

export const r5 = (n) => Math.round(n * 1e5) / 1e5 || 0
export const xyz = (v) => ({ x: r5(v.x), y: r5(v.y), z: r5(v.z) })
export const matrixOf = (o) => new THREE.Matrix4().compose(
  new THREE.Vector3(o.position.x, o.position.y, o.position.z),
  new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z)),
  new THREE.Vector3(o.scale.x, o.scale.y, o.scale.z))
export const relMatrix = (parent, child) => matrixOf(parent).invert().multiply(matrixOf(child)).toArray()
/** World box of a part that carries its own triangles (csg / weapon pieces). */
export const boxOf = (o) => new THREE.Box3().setFromBufferAttribute(
  new THREE.BufferAttribute(new Float32Array(o.geometryJSON.data.attributes.position.array), 3).applyMatrix4(matrixOf(o)))
/** The parts of one weapon: its hub (weaponId) and everything tagged with it. */
export const weaponParts = (objects, weaponId) => {
  const hub = objects.find((o) => o.weaponId === weaponId)
  return hub ? [hub, ...objects.filter((o) => o.weaponAssembly === hub.id)] : []
}
export const unionBox = (parts) => parts.reduce((b, o) => b.union(boxOf(o)), new THREE.Box3())
/** Triangle lists on one line: spread over lines they would be most of the file. */
export const writeProject = (fs, file, body) => {
  const text = JSON.stringify(body, null, 2).replace(/"array": \[[^\]]*\]/g, (s) => s.replace(/\s+/g, ''))
  fs.writeFileSync(file, (text + '\n').replace(/\r?\n/g, '\r\n'))
}
