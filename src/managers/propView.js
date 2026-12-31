// Keeps a ready-made part and the thing you move in front of it (obj.kitProp: a
// block, an apple, a hand) in the part of the 3D view the simulation panel leaves
// free. Without this the panel opens on top of them and there is nothing to drag.
import * as THREE from 'three'
import { sceneManager } from './SceneManager.js'
import { objectManager } from './ObjectManager.js'
import { useSceneStore } from '../stores/sceneStore.js'

const EDGE = 0.06   // margin, as a share of the free area

/** The free area of the view in screen space (-1…1), above the simulation panel. */
function freeArea(canvas) {
  const c = canvas.getBoundingClientRect()
  const pane = document.querySelector('.sim-pane')?.getBoundingClientRect()
  const covered = pane ? Math.min(0.75, Math.max(0, (c.bottom - pane.top) / c.height)) : 0
  const bottom = -1 + covered * 2, m = (1 - bottom) * EDGE
  return { left: -1 + 2 * EDGE, right: 1 - 2 * EDGE, bottom: bottom + m, top: 1 - m }
}

/** Where a box lands on screen: { left, right, bottom, top }, or null when partly behind the camera. */
export function screenBounds(box, camera) {
  const out = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity }, v = new THREE.Vector3()
  for (let i = 0; i < 8; i++) {
    v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
    if (v.clone().applyMatrix4(camera.matrixWorldInverse).z > -camera.near) return null
    v.project(camera)
    out.left = Math.min(out.left, v.x); out.right = Math.max(out.right, v.x)
    out.bottom = Math.min(out.bottom, v.y); out.top = Math.max(out.top, v.y)
  }
  return out
}

/** Move `camera` (same direction, looking at the returned target) until `box` fills `area`. */
export function frameIn(camera, dir, box, area) {
  const target = box.getCenter(new THREE.Vector3())
  const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  let dist = box.getSize(new THREE.Vector3()).length() / 2
  const look = () => { camera.position.copy(target).addScaledVector(dir, dist); camera.lookAt(target); camera.updateMatrixWorld(true) }
  const right = new THREE.Vector3(), up = new THREE.Vector3()
  for (let i = 0; i < 60; i++) {
    look()
    const s = screenBounds(box, camera)
    if (!s) { dist *= 1.2; continue }
    // Slide sideways / up so the box sits in the middle of the free area.
    const dx = (s.left + s.right - area.left - area.right) / 2, dy = (s.bottom + s.top - area.bottom - area.top) / 2
    camera.matrixWorld.extractBasis(right, up, new THREE.Vector3())
    target.addScaledVector(right, dx * dist * tan * camera.aspect).addScaledVector(up, dy * dist * tan)
    const fits = s.right - s.left <= area.right - area.left && s.top - s.bottom <= area.top - area.bottom
    if (!fits) dist *= 1.08
    else if (Math.abs(dx) + Math.abs(dy) < 0.01) break
  }
  look()
  return target
}

/**
 * Bring every such part into the free area, if it isn't there already.
 * room: also leave space to pull the thing further away than it is now.
 */
export function keepPropsInView({ room = false } = {}) {
  const camera = sceneManager.camera, controls = sceneManager.orbitControls, canvas = sceneManager.renderer?.domElement
  if (!camera || !controls || !canvas) return false
  const objects = useSceneStore.getState().objects
  const props = objects.filter((o) => o.kitProp && o.visible !== false)
  if (!props.length) return false
  const all = new THREE.Box3()
  for (const prop of props) {
    const kit = prop.id.split('__')[0] + '__'
    const own = new THREE.Box3()
    for (const o of objects) if (!o.kitProp && o.id.startsWith(kit)) { const m = objectManager.getMesh(o.id); if (m) own.expandByObject(m) }
    const mesh = objectManager.getMesh(prop.id)
    if (!mesh) continue
    const it = new THREE.Box3().setFromObject(mesh)
    all.union(it)
    if (own.isEmpty()) continue
    all.union(own)
    if (room) {
      const away = it.getCenter(new THREE.Vector3()).sub(own.getCenter(new THREE.Vector3())).setY(0)
      all.union(it.clone().translate(away.multiplyScalar(0.7)))
    }
  }
  if (all.isEmpty()) return false
  const area = freeArea(canvas)
  camera.updateMatrixWorld(true)
  const s = screenBounds(all, camera)
  if (s && s.left >= area.left && s.right <= area.right && s.bottom >= area.bottom && s.top <= area.top) return false
  const dir = camera.position.clone().sub(controls.target).normalize()
  controls.target.copy(frameIn(camera, dir, all, area))
  controls.update()
  sceneManager.requestRender?.(400, true)
  return true
}
