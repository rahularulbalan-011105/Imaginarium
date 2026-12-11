// The Hole tool: pick a model, click its surface to place holes, adjust them
// with the normal move / rotate / resize controls, then Apply Hole to cut real
// openings. Until applied, holes follow the model and stay editable. Each step
// (place, change, apply) is one undo step.
import * as THREE from 'three'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { recordSnapshot } from './history/editorDispatch.js'
import { showAttachToast, visibleBox } from './attach.js'
import { loadCSG } from '../utils/csgLib.js'
import { extractGeometry, meshGeometries } from '../utils/csg.js'
import { cutHoles } from '../utils/holeCut.js'
import { watertightOf } from '../utils/sealSeams.js'
import { makeHole, shapeFields, holeSpan, holeMargin } from '../utils/holeShapes.js'
import { isShapeType } from '../components/selectionKinds.js'
import { inheritedMaterial } from '../combat/buildMaterials.js'

const scene = () => useSceneStore.getState()
const ui = () => useUiStore.getState()
const byId = (id) => scene().objects.find((o) => o.id === id)

/** Why holes can't be cut into this part, or null when they can. */
export function holeTargetProblem(o) {
  if (!o) return 'Select a model first, then choose Hole.'
  if (o.isHole) return 'That is a hole itself. Select the solid model you want to cut.'
  const solid = o.type !== 'plane' && (isShapeType(o.type) || ['bolt', 'screw'].includes(o.type))
  if (!solid) return `Holes can be cut into shapes and models, not into ${o.name}.`
  if (o.locked) return `${o.name} is locked. Unlock it to cut a hole.`
  if (useElectronicsStore.getState().attachments[o.id]) return `${o.name} is on a shaft. Detach it first.`
  return null
}

/** Toolbar button: open the tool on the selected model, or close it. */
export function toggleHoleTool() {
  if (ui().holeToolActive) { ui().setHoleTool(false); return true }
  const sel = selectedIdsOf(scene()).map(byId)
  // A selected hole points back at its model.
  const target = sel.find((o) => !holeTargetProblem(o)) ?? byId(sel[0]?.holeFor)
  const problem = holeTargetProblem(target ?? sel[0])
  if (problem) { showAttachToast(problem); return false }
  ui().setHoleTool(true, target.id)
  scene().clearSelection()   // handles on the model would be in the way of clicking its surface
  loadCSG()
  return true
}

/** Holes waiting to be applied to `targetId` (plus any other selected holes). */
export function pendingHoles(targetId, objects = scene().objects) {
  const selected = new Set(selectedIdsOf(scene()))
  return objects.filter((o) => o.isHole && o.visible !== false && (o.holeFor === targetId || selected.has(o.id)))
}

function nextName() {
  let n = 1
  while (scene().objects.some((o) => o.name === `Hole_${n}`)) n++
  return `Hole_${n}`
}

/** Place a hole on the target at a world point on its surface. */
export function placeHole(targetId, point, normal) {
  const box = visibleBox([targetId])
  const { holeShape, holeWidth, holeDepth } = ui()
  const hole = makeHole({ shapeId: holeShape, point, normal, width: holeWidth, depth: holeDepth, box, targetId, name: nextName() })
  scene().insertObject(hole)
  scene().selectObject(hole.id)
  recordSnapshot('Add hole')
  return hole
}

/**
 * A click in the 3D view while the tool is open: on a placed hole selects it, on
 * the model places a new hole, on another model switches to that one.
 * Returns false when the click should behave normally.
 */
export function holeClick(raycaster) {
  const targetId = ui().holeTargetId
  const parts = objectManager.getAllMeshes().filter((m) => m.visible && !m.userData.isWire)
  const hit = raycaster.intersectObjects(parts, true)
    .find((h) => h.object.isMesh && h.object.visible && h.face && !h.object.userData.isPatchMesh && h.object.userData.pinId == null)
  if (!hit) return false
  const o = byId(objectManager.resolveId(hit.object))
  if (!o) return false
  if (o.isHole) { scene().selectObject(o.id); return true }
  if (o.id !== targetId) {
    if (holeTargetProblem(o)) return false
    ui().setHoleTool(true, o.id)
    scene().clearSelection()
    return true
  }
  const normal = hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize()
  if (normal.dot(raycaster.ray.direction) > 0) normal.negate()   // double-sided surfaces
  placeHole(targetId, hit.point.clone(), normal)
  return true
}

/**
 * Change the shape, width or depth: sets what new holes get, and updates the
 * selected hole if there is one. The hole's outer end stays where it is.
 */
export function setHoleSettings(patch) {
  ui().setHoleSettings(patch)
  const o = byId(scene().selectedId)
  if (!o?.isHole) return
  const next = {}
  if (patch.holeShape) Object.assign(next, shapeFields(patch.holeShape))
  if (patch.holeWidth > 0) next.scale = { ...o.scale, x: patch.holeWidth / 2, z: patch.holeWidth / 2 }
  if ('holeDepth' in patch && byId(o.holeFor)) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rotation.x, o.rotation.y, o.rotation.z))
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
    const width = patch.holeWidth > 0 ? patch.holeWidth : Math.abs(o.scale.x) * 2
    const top = new THREE.Vector3(o.position.x, o.position.y, o.position.z).addScaledVector(axis, Math.abs(o.scale.y))
    const surface = top.addScaledVector(axis, -(o.holeMargin ?? holeMargin(width)))
    next.holeMargin = holeMargin(width)
    const { length, center } = holeSpan({ point: surface, normal: axis, width, depth: patch.holeDepth, box: visibleBox([o.holeFor]) })
    next.position = { x: center.x, y: center.y, z: center.z }
    next.scale = { ...(next.scale ?? o.scale), y: length / 2 }
  }
  if (!Object.keys(next).length) return
  // A new shape needs a new mesh, which a new object id gets.
  if (next.type && next.type !== o.type) {
    const swapped = { ...o, ...next, id: crypto.randomUUID() }
    scene().setObjects(scene().objects.map((x) => (x.id === o.id ? swapped : x)))
    scene().selectObject(swapped.id)
  } else scene().updateObject(o.id, next)
  recordSnapshot('Change hole')
}

// Parts bonded to the model stay bonded to the cut result. Read the poses while
// the model's mesh still exists; returns the function that re-makes the bonds.
export function keepBonds(oldId, newId, at) {
  const rig = useRigidStore.getState()
  const world = (id) => {
    if (id === oldId) return at
    const m = objectManager.getMesh(id)
    m?.updateWorldMatrix(true, false)
    return m?.matrixWorld.clone()
  }
  const moved = []
  for (const b of rig.getBonds()) {
    if (b.parentId !== oldId && b.childId !== oldId) continue
    const p = world(b.parentId), c = world(b.childId)
    if (!p || !c) continue
    moved.push({ b, rel: p.clone().invert().multiply(c).toArray() })
  }
  return () => {
    const swap = (id) => (id === oldId ? newId : id)
    for (const { b, rel } of moved) {
      useRigidStore.getState().removeBond(b.id)
      useRigidStore.getState().addBond(swap(b.parentId), swap(b.childId), rel, b.contactLocalNormal, b.contactLocalCenter)
    }
  }
}

/**
 * Cut every pending hole into the model. The result replaces the model; Ungroup
 * (or Undo) brings the model and its holes back. Returns { ok, message }.
 */
export async function applyHoles(targetId = ui().holeTargetId, { only = null, label = 'Apply hole' } = {}) {
  await loadCSG()
  const target = byId(targetId)
  const problem = holeTargetProblem(target)
  if (problem) return { ok: false, message: problem }
  const holes = only ? scene().objects.filter((o) => only.includes(o.id)) : pendingHoles(targetId)
  if (!holes.length) return { ok: false, message: 'Click on the model to place a hole first.' }
  const mesh = objectManager.getMesh(targetId)
  if (!mesh) return { ok: false, message: 'The model is still loading. Try again in a moment.' }

  const cutters = []
  for (const h of holes) {
    const m = objectManager.getMesh(h.id)
    const g = m && extractGeometry(m)
    if (g) cutters.push({ hole: h, geo: g })
  }
  // Open surfaces (common in downloaded models) have no inside to cut cleanly.
  const open = target.type === 'model' && meshGeometries(mesh).some((g) => watertightOf(g)?.watertight === false)

  let result
  try {
    result = cutHoles(mesh, cutters.map((c) => c.geo))
  } catch (e) {
    console.error('[hole] cut failed:', e)
    return { ok: false, message: 'This model could not be cut. Nothing was changed.' }
  } finally {
    cutters.forEach((c) => c.geo.dispose())
  }
  if (!result.geometry) return { ok: false, message: 'The holes would remove the whole model. Make them smaller.' }
  const applied = cutters.filter((_, i) => result.used.has(i)).map((c) => c.hole)
  if (!applied.length) return { ok: false, message: 'No hole reaches the model. Move a hole into it, then apply.' }

  const geo = result.geometry
  // A closed model should come out closed; say so on the rare cut that doesn't.
  const gaps = !open && watertightOf(geo)?.watertight === false
  geo.computeBoundingBox()
  const center = geo.boundingBox.getCenter(new THREE.Vector3())
  geo.translate(-center.x, -center.y, -center.z)
  let color = target.color
  mesh.traverse((c) => { if (c.isMesh && target.type === 'bolt' && c.material?.color) color = '#' + c.material.color.getHexString() })
  const now = new Date().toISOString()
  const made = {
    id: crypto.randomUUID(),
    name: target.name,
    type: 'csg',
    position: { x: center.x, y: center.y, z: center.z },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color,
    material: target.material ?? 'standard',
    ...inheritedMaterial(target),
    visible: true,
    isHole: false,
    geometryJSON: geo.toJSON(),
    // Imported surfaces may be one-sided or open: draw both sides, as before.
    ...(target.type === 'model' || target.doubleSided ? { doubleSided: true } : {}),
    groupMembers: JSON.parse(JSON.stringify([target, ...applied.map((h) => ({ ...h, holeFor: targetId }))])),
    holeCutAt: { x: center.x, y: center.y, z: center.z },   // to move a hole later
    metadata: { createdAt: now, updatedAt: now },
  }
  geo.dispose()

  const gone = new Set([targetId, ...applied.map((h) => h.id)])
  const restoreBonds = keepBonds(targetId, made.id, new THREE.Matrix4().makeTranslation(center.x, center.y, center.z))
  scene().setObjects([
    ...scene().objects.filter((o) => !gone.has(o.id))
      .map((o) => (o.holeFor === targetId ? { ...o, holeFor: made.id } : o)),
    made,
  ])
  restoreBonds()
  scene().selectObject(made.id)
  ui().setHoleTool(true, made.id)
  recordSnapshot(label)
  sceneManager.requestRender?.(400)

  const n = applied.length, left = holes.length - n
  return {
    ok: true,
    message: `Cut ${n} hole${n > 1 ? 's' : ''}.` +
      (left ? ` ${left} did not reach the model.` : '') +
      (open ? ' This model has open surfaces, so check the opening before printing.' : '') +
      (gaps ? ' The cut left tiny gaps: nudge a hole and apply again before printing.' : ''),
  }
}
