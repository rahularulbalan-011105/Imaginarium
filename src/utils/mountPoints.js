// Mount points: where the Build blocks modules bolt onto a base (utils/buildModules.js).
//
// A base plate carries `mountPoints: { nose, rear, belly }`, each a point of the
// plate's own shape (a box spans −1…1), so they follow the base when it is
// moved, turned, resized, duplicated or saved. The nose also says which way the
// base faces: a base has no eyes of its own to tell the simulator.
import * as THREE from 'three'

/** World position of a mount point, or null when the part has none. */
export function mountPointWorld(obj, mesh, name) {
  const p = obj?.mountPoints?.[name]
  if (!Array.isArray(p) || !mesh) return null
  mesh.updateWorldMatrix(true, false)
  return new THREE.Vector3(...p).applyMatrix4(mesh.matrixWorld)
}

/**
 * The way a robot built on a base faces, on the floor (rear mount → nose mount),
 * or null when none of the parts is a base.
 * @param objects  the robot's parts
 * @param meshOf   (id) → mesh
 */
export function baseFront(objects, meshOf) {
  for (const o of objects) {
    if (!o.mountPoints) continue
    const nose = mountPointWorld(o, meshOf(o.id), 'nose'), rear = mountPointWorld(o, meshOf(o.id), 'rear')
    if (!nose || !rear) continue
    const x = nose.x - rear.x, z = nose.z - rear.z, n = Math.hypot(x, z)
    if (n > 1e-3) return { x: x / n, y: 0, z: z / n }
  }
  return null
}
