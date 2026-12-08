// Direct manipulation on the workplane (Tinkercad style):
//   • left-drag a part  → slide it on the grid
// Camera: left-drag on empty space (or Shift+right-drag) orbits, right-drag or
// middle-drag pans, wheel zooms; Alt+left-drag orbits even over a part.
import * as THREE from 'three'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { sceneManager } from './SceneManager.js'
import { objectManager } from './ObjectManager.js'
import { recordSnapshot } from './history/editorDispatch.js'
import { alignmentManager } from './AlignmentManager.js'
import { keepAboveFloor } from './floor.js'
import { restEnabled, carriedBy, otherBoxes, restOnSurface, stickAfterDrop, isElectronicPart, penetrates, visibleBox } from './attach.js'

export const DRAG_THRESHOLD_PX = 4

/** Mouse mapping. Called on every mouse-down (before OrbitControls).
 *  `leftOrbits` = this left press landed on nothing that can be dragged. */
export function applyMouseMapping(e, leftOrbits = false) {
  const oc = sceneManager.orbitControls
  if (!oc) return
  oc.mouseButtons.LEFT = e.altKey || (leftOrbits && !e.ctrlKey && !e.metaKey)
    ? THREE.MOUSE.ROTATE : -1                                     // -1 = OrbitControls ignores the button
  oc.mouseButtons.MIDDLE = THREE.MOUSE.PAN
  // Right-drag moves the view. OrbitControls itself swaps PAN for ROTATE while
  // Shift (or Ctrl / Cmd) is held, so Shift+right-drag orbits.
  oc.mouseButtons.RIGHT = THREE.MOUSE.PAN
}

const ray = new THREE.Raycaster()
function planeHit(e, bounds, plane) {
  const ndc = new THREE.Vector2(((e.clientX - bounds.left) / bounds.width) * 2 - 1, -((e.clientY - bounds.top) / bounds.height) * 2 + 1)
  ray.setFromCamera(ndc, sceneManager.camera)
  const p = new THREE.Vector3()
  return ray.ray.intersectPlane(plane, p) ? p : null
}

// A bonded part moves its whole welded assembly: drag the root of its bond chain
// (children follow through the per-frame bond pass).
function bondRoot(id) {
  const bonds = useRigidStore.getState().getBonds()
  let cur = id
  for (let i = 0; i < 32; i++) {
    const b = bonds.find((x) => x.childId === cur)
    if (!b) break
    cur = b.parentId
  }
  return cur
}

const movable = (o) => o && !o.locked && !useElectronicsStore.getState().attachments[o.id]

// Write the new pose of every part welded under `rootId` into the store (the
// per-frame bond pass only moves meshes) — so a slid assembly saves where it is.
function propagateFrom(rootId) {
  const bonds = useRigidStore.getState().getBonds()
  const s = useSceneStore.getState()
  const queue = [rootId], seen = new Set(queue)
  while (queue.length) {
    const id = queue.shift()
    for (const b of bonds) {
      if (b.parentId !== id || seen.has(b.childId)) continue
      const r = objectManager.propagateBond(id, b.relativeMatrix, true, b.childId)
      if (r) s.updateObject(b.childId, r)
      seen.add(b.childId); queue.push(b.childId)
    }
  }
}

// Below this |view·up| the workplane is seen nearly edge-on: a pixel of mouse
// travel would throw a part far out of sight.
const GRAZING = 0.2
// A cursor point this many times farther away than the grabbed one is horizon.
const REACH = 4

/**
 * Where a drag measures from. Normally a flat plane at the part's height; in a
 * near-level view (Front / Side) an upright plane facing the camera instead,
 * sliding the part left and right only.
 */
export function slidePlane(camera, grab) {
  const view = grab.clone().sub(camera.position).normalize()
  if (Math.abs(view.y) >= GRAZING) return { plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -grab.y), along: null }
  const n = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize()
  return { plane: new THREE.Plane().setFromNormalAndCoplanarPoint(n, grab), along: new THREE.Vector3(-n.z, 0, n.x) }
}

/** Ground movement from `from` to `p` — or null when the cursor is near the horizon. */
export function slideDelta(from, p, along, camera) {
  const d = p.clone().sub(from)
  if (along) return along.clone().multiplyScalar(d.dot(along))
  return p.distanceTo(camera.position) > REACH * from.distanceTo(camera.position) ? null : d.setY(0)
}

// ── Slide on the grid ─────────────────────────────────────────────────────────
let drag = null   // { ids, starts: Map(id → position), plane, from: Vector3 }

/** Start sliding the part under the cursor (selecting it first if needed). */
export function beginSlide(e, bounds, hitId) {
  const s = useSceneStore.getState()
  let sel = selectedIdsOf(s)
  if (!sel.includes(hitId)) { s.selectObject(hitId); sel = [hitId] }
  const byId = new Map(s.objects.map((o) => [o.id, o]))
  // A locked part stays put — and so does the assembly it is welded into
  // (dragging it must not slide the unlocked chassis it hangs on).
  const ids = [...new Set(sel.filter((id) => movable(byId.get(id))).map(bondRoot))].filter((id) => movable(byId.get(id)))
  if (!ids.length) return false
  // A hole whose model is also being dragged already travels with it.
  for (let i = ids.length - 1; i >= 0; i--) if (ids.includes(byId.get(ids[i]).holeFor)) ids.splice(i, 1)
  const mesh = objectManager.getMesh(hitId)
  const grab = mesh ? new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3()) : new THREE.Vector3()
  const { plane, along } = slidePlane(sceneManager.camera, grab)
  const from = planeHit(e, bounds, plane)
  if (!from) return false
  // Everything that moves with the dragged parts — so they never "land" on themselves.
  const carried = new Set(); for (const r of ids) for (const c of carriedBy(r)) carried.add(c)
  // Alignment guides follow one part: the one under the cursor (or its assembly).
  const lead = ids.includes(bondRoot(hitId)) ? bondRoot(hitId) : ids[0]
  // Electronics and wheels ride on top of things; plain shapes slide into each
  // other, so they can be cut or merged.
  const climbs = [...carried].some((c) => { const o = byId.get(c); return isElectronicPart(o) || o?.type === 'wheel' || o?.type === 'caster' })
  drag = { ids, lead, climbs, plane, from, starts: new Map(ids.map((id) => [id, { ...byId.get(id).position }])), others: otherBoxes(carried) }
  const leadMesh = objectManager.getMesh(lead)
  if (leadMesh && useUiStore.getState().smartGuides) {
    const rest = s.objects.filter((o) => !carried.has(o.id) && o.type !== 'plane')
    alignmentManager.beginDrag(leadMesh, rest.map((o) => objectManager.getMesh(o.id)))
  }
  if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
  return true
}

export function updateSlide(e, bounds) {
  if (!drag) return
  const p = planeHit(e, bounds, drag.plane)
  if (!p) return
  const step = useUiStore.getState().snapTranslate
  const snap = (v) => (step > 0 ? Math.round(v / step) * step : v)
  const d = slideDelta(drag.from, p, drag.along, sceneManager.camera)
  if (!d) return   // over the horizon: the part stays where it last was
  const dx = snap(d.x), dz = snap(d.z)
  const s = useSceneStore.getState()
  for (const id of drag.ids) {
    const st = drag.starts.get(id)
    const pos = { x: st.x + dx, y: st.y, z: st.z + dz }
    s.updateObject(id, { position: pos })
    const m = objectManager.getMesh(id)
    if (m) { m.position.set(pos.x, pos.y, pos.z); m.updateMatrixWorld(true) }
    propagateFrom(id)
  }
  // The part rides up onto (or down off) whatever is under it.
  const rest = () => { if (drag.climbs && restEnabled()) { restOnSurface(drag.ids, drag.others); for (const id of drag.ids) propagateFrom(id) } }
  rest()
  if (alignToOthers(e)) rest()
  // Never below the grid (a part turned or imported partly under it comes up).
  for (const id of drag.ids) if (keepAboveFloor(id)) propagateFrom(id)
  sceneManager.requestRender?.(200)
}

/** Snap the slid parts into line with nearby ones and show the guides (Alt = off). */
function alignToOthers(e) {
  const ui = useUiStore.getState()
  const mesh = objectManager.getMesh(drag.lead)
  if (!mesh || !ui.smartGuides || e.altKey) return false
  const before = mesh.position.clone()
  alignmentManager.update(mesh, { object: ui.snapObject, surface: ui.snapSurface, axis: 'XZ', flat: true })
  const dx = mesh.position.x - before.x, dz = mesh.position.z - before.z
  if (!dx && !dz) return false
  mesh.position.copy(before)                     // moved below, with the rest of the selection
  for (const id of drag.ids) {
    const s = useSceneStore.getState()
    const o = s.objects.find((x) => x.id === id)
    const pos = { ...o.position, x: o.position.x + dx, z: o.position.z + dz }
    s.updateObject(id, { position: pos })
    const m = objectManager.getMesh(id)
    if (m) { m.position.set(pos.x, pos.y, pos.z); m.updateMatrixWorld(true) }
    propagateFrom(id)
  }
  return true
}

export function endSlide() {
  if (!drag) return false
  const moved = drag.ids.some((id) => {
    const a = drag.starts.get(id), b = useSceneStore.getState().objects.find((o) => o.id === id)?.position
    return b && (a.x !== b.x || a.y !== b.y || a.z !== b.z)
  })
  const { ids, climbs, others } = drag
  drag = null
  // A plain shape dropped clear of everything settles back down.
  if (moved && !climbs && restEnabled() && ids.length === 1 && !penetrates(visibleBox(ids), others)) {
    restOnSurface(ids, others); propagateFrom(ids[0])
  }
  if (moved) for (const id of ids) if (keepAboveFloor(id)) propagateFrom(id)
  alignmentManager.endDrag()
  if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
  if (moved) {
    if (ids.length === 1) stickAfterDrop(ids[0])   // one undo step covers the move + the stick
    recordSnapshot('Move')
  }
  return true
}
export const isSliding = () => !!drag

// ── Box select ────────────────────────────────────────────────────────────────
/** Select every visible part whose on-screen box touches the rectangle (client px). */
export function boxSelect(rect, bounds, additive) {
  const cam = sceneManager.camera
  if (!cam) return
  const s = useSceneStore.getState()
  const hits = []
  const v = new THREE.Vector3()
  for (const o of s.objects) {
    if (o.visible === false) continue
    const m = objectManager.getMesh(o.id)
    if (!m || !m.parent) continue
    const box = new THREE.Box3().setFromObject(m)
    if (box.isEmpty()) continue
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, front = false
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam)
      if (v.z < 1) front = true
      const sx = bounds.left + ((v.x + 1) / 2) * bounds.width
      const sy = bounds.top + ((1 - v.y) / 2) * bounds.height
      x0 = Math.min(x0, sx); y0 = Math.min(y0, sy); x1 = Math.max(x1, sx); y1 = Math.max(y1, sy)
    }
    if (front && x1 >= rect.x0 && x0 <= rect.x1 && y1 >= rect.y0 && y0 <= rect.y1) hits.push(o.id)
  }
  const base = additive ? selectedIdsOf(s) : []
  s.setSelectionList([...base, ...hits.filter((id) => !base.includes(id))])
}
