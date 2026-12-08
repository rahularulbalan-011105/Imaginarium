// Hole tool: drag a hole across the model's surface and cut it where it is let
// go. Works on a hole that is waiting to be applied and on one already cut: a cut
// hole is "lifted" (the uncut model and its holes come back for the length of the
// drag), moved, and cut again. One drag is one undo step.
import * as THREE from 'three'
import { create } from 'zustand'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { captureCanonical, restoreCanonical, recordSnapshot } from './history/editorDispatch.js'
import { visibleBox } from './attach.js'
import { applyHoles, holeTargetProblem, keepBonds } from './holeTool.js'
import { holeMargin, throughDepth } from '../utils/holeShapes.js'

/** What the Hole tool bar should say about the last drag (null = nothing). */
export const useHoleDragMessage = create(() => ({ message: null }))
const say = (message) => useHoleDragMessage.setState({ message })

const scene = () => useSceneStore.getState()
const byId = (id) => scene().objects.find((o) => o.id === id)
const vec = (p) => new THREE.Vector3(p.x, p.y, p.z)
const quatOf = (r) => new THREE.Quaternion().setFromEuler(new THREE.Euler(r.x, r.y, r.z))
const poseMatrix = (o) => new THREE.Matrix4().compose(vec(o.position), quatOf(o.rotation), vec(o.scale))
const posed = (o, matrix) => {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3()
  matrix.decompose(p, q, s)
  const e = new THREE.Euler().setFromQuaternion(q)
  return { ...o, position: { x: p.x, y: p.y, z: p.z }, rotation: { x: e.x, y: e.y, z: e.z }, scale: { x: s.x, y: s.y, z: s.z } }
}

// ── Holes already cut into a model ───────────────────────────────────────────
/** Is `o` the result of Apply Hole: its first member, minus holes placed on it? */
const isHoleCut = (o) => {
  const [base, ...holes] = o?.groupMembers ?? []
  return holes.length > 0 && holes.every((h) => h.isHole && h.holeFor === base.id)
}

// Where the cut result sat when it was made. Projects saved before this was
// recorded: the middle of the uncut model.
function cutAt(o) {
  if (o.holeCutAt) return vec(o.holeCutAt)
  const id = crypto.randomUUID()
  objectManager.createMesh({ ...o.groupMembers[0], id })
  const box = visibleBox([id])
  objectManager.removeMesh(id)
  return box.isEmpty() ? vec(o.position) : box.getCenter(new THREE.Vector3())
}

const unpacked = new WeakMap()
/**
 * The uncut model under all of `o`'s Apply Hole steps, and every hole cut into
 * it, placed where they are now (the cut result may have been moved or turned).
 */
function unpack(o) {
  if (unpacked.has(o)) return unpacked.get(o)
  const holes = []
  let base = o
  while (isHoleCut(base)) {
    const at = cutAt(base)
    const moved = poseMatrix(base).multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z))
    const [inner, ...cut] = base.groupMembers
    holes.push(...cut.map((h) => posed(h, moved.clone().multiply(poseMatrix(h)))))
    base = posed(inner, moved.clone().multiply(poseMatrix(inner)))
  }
  const result = { base, holes }
  unpacked.set(o, result)
  return result
}

// Put the uncut model and its holes back in place of the cut result.
function lift(cut, grabbed) {
  const { base, holes } = unpack(cut)
  // Its own id again when free: an imported model's shape is looked up by it.
  const baseId = scene().objects.some((o) => o.id === base.id) ? crypto.randomUUID() : base.id
  const copy = (o) => ({ ...JSON.parse(JSON.stringify(o)), id: crypto.randomUUID() })
  const model = { ...copy(base), id: baseId, name: cut.name, color: cut.color, material: cut.material, locked: cut.locked }
  const freed = holes.map((h) => ({ ...copy(h), holeFor: baseId }))
  const restoreBonds = keepBonds(cut.id, baseId, poseMatrix(model))
  scene().setObjects([
    ...scene().objects.filter((o) => o.id !== cut.id).map((o) => (o.holeFor === cut.id ? { ...o, holeFor: baseId } : o)),
    model, ...freed,
  ])
  restoreBonds()
  useUiStore.getState().setHoleTool(true, baseId)
  return { targetId: baseId, holeId: freed[holes.indexOf(grabbed)].id, ids: freed.map((h) => h.id) }
}

// ── Picking ──────────────────────────────────────────────────────────────────
function rayAt(x, y, bounds, camera) {
  camera.updateMatrixWorld(true)
  const ray = new THREE.Raycaster()
  ray.setFromCamera(new THREE.Vector2(((x - bounds.left) / bounds.width) * 2 - 1, -((y - bounds.top) / bounds.height) * 2 + 1), camera)
  return ray
}

function surfaceHit(ray, id) {
  const root = objectManager.getMesh(id)
  if (!root) return null
  root.updateMatrixWorld(true)
  return ray.intersectObject(root, true).find((h) => h.object.isMesh && h.face && h.object.visible &&
    !h.object.userData.isPatchMesh && !h.object.userData.isSelectionOutline && h.object.userData.pinId == null) ?? null
}

// How far along the ray an opening's space begins (null = the ray misses it).
function openingDistance(ray, hole) {
  const q = quatOf(hole.rotation), p = vec(hole.position)
  const toLocal = new THREE.Matrix4().compose(p, q, vec(hole.scale)).invert()
  const local = ray.ray.clone().applyMatrix4(toLocal)
  const x = (hole.holeShape === 'slot' ? 2 : 1) * 1.1   // a little slack: small holes are hard to hit
  const point = local.intersectBox(new THREE.Box3(new THREE.Vector3(-x, -1, -1.1), new THREE.Vector3(x, 1, 1.1)), new THREE.Vector3())
  return point ? point.applyMatrix4(new THREE.Matrix4().compose(p, q, vec(hole.scale))).distanceTo(ray.ray.origin) : null
}

/** The hole under the cursor — waiting or already cut — or null. */
export function pickHole(e, bounds, camera) {
  const ray = rayAt(e.clientX, e.clientY, bounds, camera)
  const objects = scene().objects.filter((o) => o.visible !== false)
  // Nothing hidden behind a solid surface can be grabbed.
  let wall = Infinity
  for (const o of objects) if (!o.isHole) wall = Math.min(wall, surfaceHit(ray, o.id)?.distance ?? Infinity)

  let best = null
  const offer = (distance, pick) => {
    if (distance != null && distance <= wall + 1e-3 && (!best || distance < best.distance)) best = { ...pick, distance }
  }
  for (const o of objects) {
    if (o.isHole) {
      if (byId(o.holeFor)) offer(surfaceHit(ray, o.id)?.distance, { holeId: o.id })
    } else if (isHoleCut(o)) {
      for (const hole of unpack(o).holes) offer(openingDistance(ray, hole), { cutId: o.id, hole })
    }
  }
  return best
}

// ── Dragging ─────────────────────────────────────────────────────────────────
let drag = null, busy = false
export const isDraggingHole = () => !!drag

/** Start moving a picked hole; `e` is where the mouse went down. */
export function startHoleDrag(pick, e, bounds, camera) {
  if (drag || busy) return false
  const cut = pick.cutId ? byId(pick.cutId) : null
  const pending = pick.cutId ? null : byId(pick.holeId)
  const problem = holeTargetProblem(cut ?? byId(pending?.holeFor))
  if (problem) { say(problem); return false }
  say(null)
  const before = captureCanonical()
  const picked = cut ? lift(cut, pick.hole) : { targetId: pending.holeFor, holeId: pending.id, ids: [pending.id] }
  const hole = byId(picked.holeId)
  const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(quatOf(hole.rotation))
  const margin = hole.holeMargin ?? holeMargin(Math.abs(hole.scale.x) * 2)
  // Where the hole meets the surface, and how far that is from the cursor on
  // screen — kept all drag long, so the hole never jumps to the pointer.
  const mouth = vec(hole.position).addScaledVector(axis, Math.abs(hole.scale.y) - margin)
  camera.updateMatrixWorld(true)
  const onScreen = mouth.clone().project(camera)
  const grab = {
    x: bounds.left + ((onScreen.x + 1) / 2) * bounds.width - e.clientX,
    y: bounds.top + ((1 - onScreen.y) / 2) * bounds.height - e.clientY,
  }
  drag = { ...picked, before, cutId: cut?.id, hole, axis, margin, mouth, grab, normal: null, through: false, moved: false }
  scene().clearSelection()   // no handles or size labels in the way while dragging
  if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
  return true
}

export function moveHoleDrag(e, bounds, camera) {
  if (!drag) return
  const target = objectManager.getMesh(drag.targetId)
  if (!target || !byId(drag.holeId)) return   // the model's mesh is a frame away
  const { hole, axis, margin, mouth } = drag
  const box = visibleBox([drag.targetId])
  if (!drag.normal) {
    // The surface the hole starts on, and whether it goes right through.
    const down = new THREE.Raycaster(mouth.clone().addScaledVector(axis, margin + 0.05), axis.clone().negate())
    const hit = surfaceHit(down, drag.targetId)
    drag.normal = hit && hit.distance < margin + 0.3 ? worldNormal(hit, down) : axis.clone()
    const top = mouth.clone().addScaledVector(axis, margin)
    drag.through = Math.abs(hole.scale.y) * 2 >= throughDepth(box, top, axis) - 0.1
  }
  const ray = rayAt(e.clientX + drag.grab.x, e.clientY + drag.grab.y, bounds, camera)
  const hit = surfaceHit(ray, drag.targetId)
  if (!hit) return   // off the model: the hole stays at the last spot on it

  // Turn with the surface, keeping the hole's own twist and tilt.
  const q = new THREE.Quaternion().setFromUnitVectors(drag.normal, worldNormal(hit, ray)).multiply(quatOf(hole.rotation))
  const dir = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
  const top = hit.point.clone().addScaledVector(dir, margin)
  // Width and depth stay; a through hole stays through where the model is thicker.
  const length = drag.through ? throughDepth(box, top, dir) : Math.abs(hole.scale.y) * 2
  const center = top.addScaledVector(dir, -length / 2)
  const euler = new THREE.Euler().setFromQuaternion(q)
  const next = {
    position: { x: center.x, y: center.y, z: center.z },
    rotation: { x: euler.x, y: euler.y, z: euler.z },
    scale: { ...hole.scale, y: length / 2 },
  }
  scene().updateObject(drag.holeId, next)
  const mesh = objectManager.getMesh(drag.holeId)
  if (mesh) {
    mesh.position.copy(center); mesh.quaternion.copy(q); mesh.scale.set(next.scale.x, next.scale.y, next.scale.z)
    mesh.updateMatrixWorld(true)
  }
  drag.moved = true
  sceneManager.requestRender?.(200)
}

function worldNormal(hit, ray) {
  const n = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize()
  return n.dot(ray.ray.direction) > 0 ? n.negate() : n
}

/** Let go: cut the model with the hole at its new spot. */
export async function endHoleDrag() {
  if (!drag) return false
  const { before, cutId, targetId, holeId, ids, moved } = drag
  drag = null
  if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
  const putBack = () => {
    restoreCanonical(before)
    useUiStore.getState().setHoleTool(true, cutId)
    scene().clearSelection()
  }
  if (!byId(targetId) || !byId(holeId)) return false
  if (!moved) {
    if (cutId) putBack()
    return false
  }
  // A hole that hasn't been cut yet only moves: it is cut when Apply Hole is
  // pressed, never on its own because it was dragged.
  if (!cutId) {
    recordSnapshot('Move hole')
    return false
  }
  busy = true
  try {
    const result = await applyHoles(targetId, { only: ids, label: 'Move hole' })
    if (result.ok) {
      scene().clearSelection()   // handles on the model would be in the way of the next drag
      say(result.message.replace(/^Cut \d+ holes?\./, 'Hole moved and cut.'))
    } else if (cutId) {
      putBack()
      say(`${result.message} The hole is back where it was.`)
    } else {
      recordSnapshot('Move hole')
      say(result.message)
    }
    return result.ok
  } finally {
    busy = false
  }
}
