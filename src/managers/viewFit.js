// Keeping a part in plain sight: whole, inside the 3D view and clear of the
// properties card on the right. The camera only slides (and backs off if the
// part can't fit) — the viewing direction and the layout never change.
import * as THREE from 'three'

/** Ask the viewport to bring a newly added part fully into view. */
export const frameRequests = new EventTarget()
export const requestFrame = (id) => frameRequests.dispatchEvent(new CustomEvent('frame', { detail: { id } }))

/** On-screen box (px, canvas coordinates) of a world box, or null if any of it is behind the camera. */
export function screenRect(camera, box, width, height) {
  camera.updateMatrixWorld(true)
  const v = new THREE.Vector3()
  const r = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
      .applyMatrix4(camera.matrixWorldInverse)
    if (v.z > -camera.near) return null
    v.applyMatrix4(camera.projectionMatrix)
    const x = ((v.x + 1) / 2) * width, y = ((1 - v.y) / 2) * height
    r.left = Math.min(r.left, x); r.right = Math.max(r.right, x)
    r.top = Math.min(r.top, y); r.bottom = Math.max(r.bottom, y)
  }
  return r
}

export const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/**
 * Move `camera` and its orbit `target` the least needed for `box` to sit inside
 * the screen rectangle `free`. Returns true when the camera moved.
 */
export function fitIntoRect(camera, target, box, free, width, height, maxDistance = Infinity) {
  const freeW = free.right - free.left, freeH = free.bottom - free.top
  if (box.isEmpty() || freeW <= 0 || freeH <= 0) return false
  let moved = false
  for (let pass = 0; pass < 12; pass++) {
    const r = screenRect(camera, box, width, height)
    const scale = r ? Math.max((r.right - r.left) / freeW, (r.bottom - r.top) / freeH) : 2
    if (scale > 1.001) {
      // Too big for the space: back away along the line of sight.
      const off = camera.position.clone().sub(target)
      const dist = Math.min(off.length() * scale * 1.05, maxDistance)
      if (dist > off.length() + 1e-6) {
        camera.position.copy(target).add(off.setLength(dist))
        moved = true
        continue
      }
      if (!r) break
    }
    // How far (px) the part has to travel on screen to be inside.
    const shift = (lo, hi, min, max) => (hi - lo > max - min ? (min + max - lo - hi) / 2 : lo < min ? min - lo : hi > max ? max - hi : 0)
    const dx = shift(r.left, r.right, free.left, free.right)
    const dy = shift(r.top, r.bottom, free.top, free.bottom)
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) break
    const forward = camera.getWorldDirection(new THREE.Vector3())
    const depth = box.getCenter(new THREE.Vector3()).sub(camera.position).dot(forward)
    const perPx = (2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
    // The camera moves opposite to where the part should appear to go.
    const pan = right.multiplyScalar(-dx * perPx).addScaledVector(up, dy * perPx)
    camera.position.add(pan); target.add(pan)
    moved = true
  }
  camera.updateMatrixWorld(true)
  return moved
}
