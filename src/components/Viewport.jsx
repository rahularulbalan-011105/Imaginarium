import { useEffect, useRef, useCallback, useState } from 'react'
import { stickAfterDrop, useAttachToast, hideAttachToast, carriedBy } from '../managers/attach.js'
import { keepAboveFloor, bondGroup } from '../managers/floor.js'
import { jointOf } from '../managers/attachAdjust.js'
import { followGizmo, beginBondResize, refitBondResize } from '../managers/bondCarry.js'
import { beginWeaponResize, applyWeaponResize, factorFromScale, weaponSizeLabel } from '../managers/weaponResize.js'
import { closestEuler } from '../managers/rotateRing.js'
import * as THREE from 'three'
import { sceneManager } from '../managers/SceneManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { alignmentManager } from '../managers/AlignmentManager.js'
import { centerLines } from '../managers/CenterLines.js'
import { wireManager } from '../managers/WireManager.js'
import { patchManager } from '../managers/PatchManager.js'
import { surfaceMountManager, isSurfaceMountable, PART_DRAG_MIME } from '../managers/SurfaceMountManager.js'
import { recordSnapshot } from '../managers/history/editorDispatch.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useGameStore } from '../stores/gameStore.js'
import { useCombatStore } from '../stores/combatStore.js'
import { vec3FromObject } from '../utils/helpers.js'
import { attachPointEvents } from './PropertiesPanel.jsx'
import { isBooleanCandidate } from './BooleanPanel.jsx'
import { jointPickEvents } from './JointPanel.jsx'
import { jointManager } from '../managers/JointManager.js'
import DimensionOverlay from './DimensionOverlay.jsx'
import SlicePolylineOverlay from './SlicePolylineOverlay.jsx'
import HolePanel from './HolePanel.jsx'
import { holeClick } from '../managers/holeTool.js'
import { pickHole, startHoleDrag, moveHoleDrag, endHoleDrag } from '../managers/holeDrag.js'
import ShaftPickCard from './ShaftPickCard.jsx'
import TopBar from './TopBar.jsx'
import ClearAllButton from './ClearAllButton.jsx'
import SurfaceAttachPrompt from './SurfaceAttachPrompt.jsx'
import ExtrudePanel from './ExtrudePanel.jsx'
import ViewGizmo from './ViewGizmo.jsx'
import SelectionInspector from './SelectionInspector.jsx'
import WeightMeter from './WeightMeter.jsx'
import ComponentPopup from './ComponentPopup.jsx'
import DragReadout from './DragReadout.jsx'
import { handlesManager, useHandleDrag, noResize } from '../managers/HandlesManager.js'
import * as edit from '../managers/editActions.js'
import { applyMouseMapping, beginSlide, updateSlide, endSlide, isSliding, boxSelect, DRAG_THRESHOLD_PX } from '../managers/directManipulation.js'
import { usePlacement, placeAt, groundPointFromEvent, showMarkerAt, hideMarker, cancelPlacement, viewCenterPoint } from '../managers/placement.js'
import { importPose } from '../managers/importPose.js'
import { frameRequests, requestFrame, fitIntoRect, screenRect, overlaps } from '../managers/viewFit.js'
import { visibleBox, pickShaftPoint } from '../managers/attach.js'
import { WORKSPACE_PANELS } from './shell/nav.js'
import CombatHUD from './combat/CombatHUD.jsx'
import { frontIndicator } from '../managers/FrontIndicator.js'
import { comIndicator } from '../managers/ComIndicator.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import DrivePanel from './DrivePanel.jsx'
import { useHistory } from '../hooks/useHistory.js'
import { driveManager } from '../managers/DriveManager.js'
import { loadGLTFFromFile, loadSTLFromFile, flattenToGeometry, loadModel, isModelLoaded, modelKeysFor } from '../utils/modelLoader.js'
import { storeImportedGeometry } from '../managers/ObjectManager.js'
import { readDragPayload, screenToPlane } from '../utils/dropPlacement.js'
import { initPlugging } from '../parts/plugManager.js'
import { useToolsStore } from '../stores/toolsStore.js'
import { workplaneFromHit, workplanePlane, workplaneQuaternion } from '../utils/workplane.js'
import NotesOverlay from './NotesOverlay.jsx'
import { ensureModels, hasModel, modelKeyOf } from '../utils/modelLoader.js'
import { variantOverrides } from '../utils/componentVariants.js'
import { v4 as uuidv4 } from 'uuid'
const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

// Surface tool: pointer travel (px) below which a press is a click on a face,
// not the start of drawing a custom patch.
const DRAW_MIN_PX = 8

// Resize mode never moves a part that can be resized. (Electronics can't be, so
// they keep their Move arrows there and still slide.)
function staysPut(id) {
  const ui = useUiStore.getState(), s = useSceneStore.getState()
  if (ui.transformMode !== 'handles' || ui.holeToolActive) return false
  return !noResize(s.objects.find((o) => o.id === id))
}

export default function Viewport() {
  const canvasRef = useRef(null)
  const containerRef = useRef(null)
  const initialized = useRef(false)
  const dragging = useRef(false)
  const gizmoStartY = useRef(null)   // height of the part when a gizmo drag began
  const gizmoWeapon = useRef(null)   // a weapon part under the SCALE gizmo: the whole weapon resizes
  const gizmoBondSnap = useRef(null) // bonds of the part when a gizmo SCALE drag began (keeps stuck parts flush)
  const prevObjects = useRef([])
  const prevSelected = useRef(null)
  const pendingMeshes = useRef(new Set())   // object ids waiting for their GLB
  const [modelTick, setModelTick] = useState(0)
  const [glError, setGlError] = useState(null)

  const objects = useSceneStore((s) => s.objects)
  const selectedId = useSceneStore((s) => s.selectedId)
  const secondaryId = useSceneStore((s) => s.secondaryId)
  const extraIds = useSceneStore((s) => s.extraIds)
  const extraFor = useSceneStore((s) => s.extraFor)
  const primaryLocked = useSceneStore((s) => !!s.objects.find((o) => o.id === s.selectedId)?.locked)
  const gridVisible = useSceneStore((s) => s.gridVisible)
  const axesVisible = useSceneStore((s) => s.axesVisible)
  const updateObject = useSceneStore((s) => s.updateObject)
  const selectObject = useSceneStore((s) => s.selectObject)
  const setSecondaryId = useSceneStore((s) => s.setSecondaryId)
  const clearSelection = useSceneStore((s) => s.clearSelection)
  const transformMode = useUiStore((s) => s.transformMode)
  const shaftPicking = useUiStore((s) => !!s.shaftPick)
  // Boards, motors and wheels are never resized: Size falls back to Move for them.
  const selObjNoResize = () => { const s = useSceneStore.getState(); const o = s.objects.find((x) => x.id === s.selectedId); return !!o && noResize(o) }

  const attachments   = useElectronicsStore((s) => s.attachments)
  const bondCount     = useRigidStore((s) => Object.keys(s.bonds).length)
  const joined        = useSceneStore((s) => s.selectedId) ? !!jointOf(useSceneStore.getState().selectedId) : false
  const detachFromMotor = useElectronicsStore((s) => s.detachFromMotor)

  const surfaceToolActive = useUiStore((s) => s.surfaceToolActive)
  const extrudeToolActive = useUiStore((s) => s.extrudeToolActive)
  const sliceToolActive   = useUiStore((s) => s.sliceToolActive)
  // While another tool is working, Move / Turn / Size step out of its way.
  const toolBusy = shaftPicking || surfaceToolActive || extrudeToolActive || sliceToolActive
  const holeToolActive    = useUiStore((s) => s.holeToolActive)
  const extrudeState      = useUiStore((s) => s.extrudeState)
  const simActive         = useUiStore((s) => s.simActive)
  const activePanel       = useUiStore((s) => s.activePanel)
  const arenaActive       = useCombatStore((s) => s.arenaActive)   // Battle arena owns the viewport chrome
  // FRONT arrow: on the selected robot root (an assembly of 2+ parts, or any
  // root with an explicit front); hidden while simulation / battle run.
  useEffect(() => {
    frontIndicator.suppress(simActive || arenaActive)
    const asm = selectedId ? buildAssemblies().find(a => a.memberIds.includes(selectedId)) : null
    const obj = asm ? objects.find(o => o.id === asm.rootId) : null
    frontIndicator.select(asm && (asm.memberIds.length >= 2 || obj?.front !== undefined) ? asm.rootId : null)
    // Centre of mass: worth seeing on anything built from more than one part,
    // since that is when where the weight sits starts to decide how it drives.
    comIndicator.suppress(simActive || arenaActive)
    comIndicator.select(asm && asm.rootId === selectedId && asm.memberIds.length >= 2 ? selectedId : null)
  }, [selectedId, objects, simActive, arenaActive])
  const patches           = useSurfaceStore((s) => s.patches)
  const selectedPatchIds  = useSurfaceStore((s) => s.selectedIds)
  const addPatch          = useSurfaceStore((s) => s.addPatch)
  const updatePatch       = useSurfaceStore((s) => s.updatePatch)
  const toggleSelectPatch = useSurfaceStore((s) => s.toggleSelectPatch)

  // Refs so callbacks always see latest values without re-creating handlers
  const surfaceToolRef    = useRef(false)
  const lastSelected = useRef(null)
  const [overPart, setOverPart] = useState(false)   // Attach: is the mouse on a part?
  const extrudeToolRef    = useRef(false)
  const extrudeStateRef   = useRef(null)
  const patchesRef        = useRef({})
  surfaceToolRef.current  = surfaceToolActive
  extrudeToolRef.current  = extrudeToolActive
  extrudeStateRef.current = extrudeState
  patchesRef.current      = patches

  const { snapshot } = useHistory()

  const [pickMode, setPickMode] = useState(null)         // objectId being picked, or null
  const pickModeRef = useRef(null)
  pickModeRef.current = pickMode
  // Left-button gesture on the canvas: { kind: 'part'|'empty', id?, x, y, shift, active }
  const gesture = useRef(null)
  const suppressClick = useRef(false)   // a drag/box just ended → the click that follows is not a selection
  const [marquee, setMarquee] = useState(null)   // { x0, y0, x1, y1 } in container px
  const patchDrawingRef = useRef(false)                   // true while drawing a new patch
  const patchMovedRef = useRef(false)
  const patchDownRef    = useRef(null)                    // screen point where a surface press began

  // Surface-mount drag (library drag-in or re-mounting a selected weapon).
  const [mountStatus, setMountStatus] = useState(null)   // { status, ok, text } | null
  const [, setPlacing] = useState(false)                  // re-render hook for click-to-place
  const mountDragRef = useRef(null)                       // { id, x, y, started } while pressed
  const suppressClickRef = useRef(false)                  // swallow the click after a mount drag

  // Feature-pick joint mode: { picks: [feat, ...] }  (null = inactive)
  const [jointPick, setJointPick] = useState(null)
  const jointPickRef = useRef(null)
  jointPickRef.current = jointPick

  // Enter joint-pick mode when the panel requests it
  useEffect(() => {
    const handler = () => setJointPick({ picks: [] })
    jointPickEvents.addEventListener('start', handler)
    return () => jointPickEvents.removeEventListener('start', handler)
  }, [])

  // Esc cancels joint-pick mode
  useEffect(() => {
    if (!jointPick) return
    const onKey = (e) => { if (e.key === 'Escape') setJointPick(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [jointPick])

  // Listen for "start attachment-point pick" events from PropertiesPanel
  useEffect(() => {
    const handler = (e) => setPickMode(e.detail.id)
    attachPointEvents.addEventListener('startPick', handler)
    return () => attachPointEvents.removeEventListener('startPick', handler)
  }, [])

  // Sync patch store → Three.js objects; hide patches when surface tool is inactive
  useEffect(() => {
    if (!initialized.current) return
    patchManager.sync(patches, selectedPatchIds)
    patchManager.setVisible(surfaceToolActive)
  }, [patches, selectedPatchIds, surfaceToolActive])

  // Clear extrude hover preview when extrude mode is turned off
  useEffect(() => {
    if (!initialized.current) return
    if (!extrudeToolActive) patchManager.clearExtrudeHover()
  }, [extrudeToolActive])

  // When an object is deleted, remove its patches and any rigid bonds it was part of
  useEffect(() => {
    const ids = new Set(objects.map(o => o.id))
    for (const patch of Object.values(patches)) {
      if (!ids.has(patch.objectId)) {
        useSurfaceStore.getState().removePatchesForObject(patch.objectId)
      }
    }
    for (const bond of useRigidStore.getState().getBonds()) {
      if (!ids.has(bond.parentId) || !ids.has(bond.childId)) {
        useRigidStore.getState().removeBond(bond.id)
      }
    }
  }, [objects]) // eslint-disable-line react-hooks/exhaustive-deps

  // Initialize Three.js scene
  useEffect(() => {
    if (initialized.current || !canvasRef.current) return
    const container = containerRef.current
    const { width, height } = container.getBoundingClientRect()
    try {
      sceneManager.init(canvasRef.current, width, height)
    } catch (e) {
      // No WebGL (disabled/blocked/unsupported GPU): explain instead of a blank page.
      console.error('[Viewport] WebGL unavailable:', e)
      setGlError(e?.message || 'WebGL could not be started')
      return
    }
    patchManager.init(sceneManager.scene, sceneManager.camera, objectManager)
    initPlugging()   // breadboards: legs dropped on holes plug in (src/parts/plugManager.js)
    // Design tools: the grid follows the workplane. (The Ruler was taken out of
    // the toolbar — distance reference lines show while moving/placing instead —
    // so clear any ruler left over in this session.)
    if (useToolsStore.getState().ruler) useToolsStore.getState().setRuler(null)
    if (useToolsStore.getState().pickMode === 'ruler') useToolsStore.getState().clearPickMode()
    const syncTools = (st) => {
      sceneManager.setWorkplane(st.workplane)
      sceneManager.setRulerMarker(st.ruler?.origin ?? null, st.workplane ? workplaneQuaternion(st.workplane) : null)
    }
    syncTools(useToolsStore.getState())
    useToolsStore.subscribe((st, prev) => { if (st.workplane !== prev.workplane || st.ruler !== prev.ruler) syncTools(st) })
    window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && useToolsStore.getState().pickMode) useToolsStore.getState().clearPickMode() })
    driveManager.init(sceneManager.scene, objectManager)
    alignmentManager.init(sceneManager.scene, sceneManager.camera, sceneManager.renderer)
    handlesManager.init()
    centerLines.init(sceneManager.scene)
    handlesRef.current = (e, bounds) => handlesManager.pointerDown(e, bounds)
    initialized.current = true

    sceneManager.onTransformChange = () => {
      const tc = sceneManager.transformControls
      const mesh = tc?.object
      if (!mesh) return
      frontIndicator.update()
      comIndicator.update()   // dragging a heavy part moves the centre of mass

      // ── Smart alignment snap (translate only) ─────────────────────────────
      // Magnetically nudge mesh.position into alignment with nearby objects
      // BEFORE we read it below, so the store / bonds / history see the snapped
      // value — exactly how the built-in grid snap already works. Rotate & scale
      // are untouched (guarded by transformMode).
      const ui = useUiStore.getState()
      // Turning and resizing leave the position alone, so a lift off the floor
      // (below) would pile up: start every step from the height the drag began at.
      if (gizmoStartY.current != null && ui.transformMode !== 'translate') mesh.position.y = gizmoStartY.current
      if (ui.transformMode === 'translate' && ui.smartGuides && !ui.simActive) {
        alignmentManager.update(mesh, { object: ui.snapObject, surface: ui.snapSurface, axis: tc?.axis })
      }

      // Live angle next to the part while the rotate gizmo turns it.
      if (ui.transformMode === 'rotate' && tc.dragging) {
        const p = mesh.getWorldPosition(new THREE.Vector3()).project(sceneManager.camera)
        const { width, height } = container.getBoundingClientRect()
        useHandleDrag.setState({
          // One turn reads 0…360 again (−90 stays −90: the way it was turned).
          label: `${(() => { const d = Math.round(THREE.MathUtils.radToDeg(tc.rotationAngle)) % 360; return Object.is(d, -0) ? 0 : d })()}°`,
          x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height,
        })
      }

      const id = mesh.userData.id
      // Scaling a part of an imported weapon resizes the whole weapon, evenly.
      if (ui.transformMode === 'scale' && gizmoWeapon.current) {
        applyWeaponResize(gizmoWeapon.current, factorFromScale(gizmoWeapon.current, mesh.scale))
        const p = mesh.getWorldPosition(new THREE.Vector3()).project(sceneManager.camera)
        const { width, height } = container.getBoundingClientRect()
        useHandleDrag.setState({ label: weaponSizeLabel(gizmoWeapon.current), x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height })
        return
      }
      // Keep the angle spelling continuous (past 90° about Y three flips to 180/80/180).
      if (ui.transformMode === 'rotate') {
        const prevRot = useSceneStore.getState().objects.find((o) => o.id === mesh.userData.id)?.rotation
        const r = closestEuler(prevRot, mesh.rotation)
        mesh.rotation.set(r.x, r.y, r.z)
      }
      updateObject(id, {
        position: vec3FromObject(mesh.position),
        rotation: { x: mesh.rotation.x, y: mesh.rotation.y, z: mesh.rotation.z },
        scale: vec3FromObject(mesh.scale),
      })

      // Rigid bonds move as ONE welded unit — grabbing any part moves them all.
      // Forward: dragging a parent drags its children AND their children, all
      // the way down (store included — only one level used to be stored, so a
      // part on top of a stack jumped back to where it was on the next undo /
      // save / reload).
      mesh.updateMatrixWorld(true)
      // Scaling: parts stuck to it stay against the face they sit on, and a
      // scaled bond-child must not drag its parent (its bond is re-recorded).
      if (ui.transformMode === 'scale' && gizmoBondSnap.current) {
        refitBondResize(gizmoBondSnap.current)
        if (!ui.simActive) keepAboveFloor(id)
        return
      }
      followGizmo(id)

      // The grid is the floor: whatever the gizmo did, no part of the assembly
      // may end up below it.
      if (!ui.simActive) keepAboveFloor(id)
    }

    sceneManager.onDraggingChanged = (isDragging) => {
      dragging.current = isDragging
      if (isDragging) {
        // ── Smart-guide drag start: cache other objects' AABBs for alignment ──
        const ui = useUiStore.getState()
        const startMesh = sceneManager.transformControls?.object
        gizmoStartY.current = startMesh ? startMesh.position.y : null
        gizmoWeapon.current = startMesh && ui.transformMode === 'scale' ? beginWeaponResize(objectManager.resolveId(startMesh)) : null
        gizmoBondSnap.current = startMesh && ui.transformMode === 'scale' && !gizmoWeapon.current ? beginBondResize(objectManager.resolveId(startMesh)) : null
        if (startMesh && ui.transformMode === 'translate' && ui.smartGuides && !ui.simActive) {
          // Everything that moves WITH the dragged part (its welded assembly and
          // the parts on its shafts) is not something to line up with: it would
          // leave guides pointing at where those parts were when the drag began.
          const id = objectManager.resolveId(startMesh)
          const moving = new Set()
          for (const m of bondGroup(id)) for (const c of carriedBy(m)) moving.add(c)
          const others = useSceneStore.getState().objects
            .filter(o => !moving.has(o.id) && o.type !== 'plane' && o.visible !== false)
            .map(o => objectManager.getMesh(o.id))
            .filter(m => m && m !== startMesh && !m.userData.isWire)
          alignmentManager.beginDrag(startMesh, others)
        }
        return    // drag just started — preview only, no history yet
      }
      gizmoStartY.current = null
      gizmoBondSnap.current = null
      const weaponResized = gizmoWeapon.current
      gizmoWeapon.current = null

      // Drag released — fade the guides out and hide the angle.
      alignmentManager.endDrag()
      useHandleDrag.setState({ label: null })
      if (weaponResized) { recordSnapshot('Resize weapon'); return }

      // ── Drag just ended → commit ONE undo step for the whole move/rotate/scale ──
      const tc = sceneManager.transformControls
      const mesh = tc?.object
      const objectId = mesh ? objectManager.resolveId(mesh) : null
      const movedObj = objectId ? useSceneStore.getState().objects.find(o => o.id === objectId) : null

      // If the dragged object is a bond-child, refresh its relativeMatrix BEFORE
      // recording so the snapshot captures the bond update too.
      if (objectId && movedObj) {
        const allBonds = useRigidStore.getState().getBonds()
        for (const bond of allBonds) {
          if (bond.childId === objectId) {
            // From the RENDERED pose (what the user sees and just released), never
            // the store copy — a click on an arrow with no movement fires no
            // objectChange, so the store could still hold an older pose.
            const newRel = objectManager.computeChildRelativeMatrix(bond.parentId, mesh.position, mesh.rotation)
            if (newRel) {
              const patch = { relativeMatrix: newRel }
              // A surface mount's contact frame (parent-local point + normal: the
              // mount anchor used by re-seating and battle damage) rides with the
              // part, so the mount stays under the moved / turned weapon.
              if (bond.contactLocalCenter && Array.isArray(bond.relativeMatrix)) {
                const delta = new THREE.Matrix4().fromArray(newRel).multiply(new THREE.Matrix4().fromArray(bond.relativeMatrix).invert())
                const c = new THREE.Vector3(bond.contactLocalCenter.x, bond.contactLocalCenter.y, bond.contactLocalCenter.z).applyMatrix4(delta)
                patch.contactLocalCenter = { x: c.x, y: c.y, z: c.z }
                if (bond.contactLocalNormal) {
                  const n = new THREE.Vector3(bond.contactLocalNormal.x, bond.contactLocalNormal.y, bond.contactLocalNormal.z).transformDirection(delta)
                  patch.contactLocalNormal = { x: n.x, y: n.y, z: n.z }
                }
              }
              useRigidStore.getState().updateBond(bond.id, patch)
            }
            break
          }
        }
        // A rescaled host would leave its surface-mounted parts floating/sunk.
        if (tc?.mode === 'scale') surfaceMountManager.reseatMountsOn(objectId)
      }

      // Drop-to-attach: a moved part sticks to what it now touches (or snaps onto a
      // shaft); pulled clear of its old parent, it unsticks. Same undo step.
      if (objectId && useUiStore.getState().transformMode === 'translate') stickAfterDrop(objectId)

      // One canonical history entry for the entire drag. Captures the full document
      // (objects + attachments + bonds + patches + joints) — fixes the old bug where
      // a bare objects-array was pushed and undoing a drag wiped the whole scene.
      recordSnapshot('transform')

      // Attaching to a motor shaft is an intentional action now (Design → Edit →
      // Attach); a drag no longer pops up an attach / keep-separate prompt.
    }

    const ro = new ResizeObserver(() => {
      const { width, height } = container.getBoundingClientRect()
      sceneManager.resize(width, height)
    })
    ro.observe(container)

    // ── Native capture-phase mousedown ─────────────────────────────────────
    // OrbitControls registers its listener in the bubble phase.
    // By firing first (capture=true) and disabling orbit before OrbitControls
    // sees the event, we prevent the camera from spinning during wire drags.
    const canvas = canvasRef.current
    // Mouse buttons. OrbitControls reads them on pointerdown (which fires before
    // mousedown), so map them in a capture-phase pointerdown.
    applyMouseMapping({ altKey: false, shiftKey: false })
    // A left press turns the view unless it lands on something draggable: a part,
    // a handle, the gizmo or a pin. While simulating or placing, parts don't drag.
    const leftTurnsView = (e) => {
      if (e.button !== 0 || !initialized.current) return false
      if (usePlacement.getState().pending || useUiStore.getState().simActive) return true
      if (sceneManager.transformControls?.axis) return false
      const bounds = canvas.getBoundingClientRect()
      // Attach: a drag on a part draws a spot, a drag on empty space turns the view.
      if (surfaceToolRef.current) return !patchManager.pick(e, bounds) && !sceneManager.pickObject(e, bounds)
      if (useUiStore.getState().holeToolActive && !e.shiftKey && pickHole(e, bounds, sceneManager.camera)) return false
      if (handlesManager.isAt(e, bounds) || wireManager.isInteractiveAt(e, bounds)) return false
      const hit = sceneManager.pickObject(e, bounds)
      return !hit || (!e.shiftKey && staysPut(hit.userData.id))
    }
    const mapButtons = (e) => applyMouseMapping(e, leftTurnsView(e))
    canvas.addEventListener('pointerdown', mapButtons, { capture: true })
    // Shift + press on the selected part = even resize (see handleMouseMove), so
    // the move/rotate gizmo drawn over the part must not take that press. It is
    // switched off until the button comes up (capture: runs before the gizmo).
    const shiftPassGizmo = (e) => {
      const tc = sceneManager.transformControls
      if (!tc || e.button !== 0 || !e.shiftKey || !initialized.current || useUiStore.getState().simActive) return
      const hit = sceneManager.pickObject(e, canvas.getBoundingClientRect())
      if (!hit || hit.userData.id !== useSceneStore.getState().selectedId) return
      tc.enabled = false
      tc.axis = null
      const back = () => { tc.enabled = true; window.removeEventListener('pointerup', back, true) }
      window.addEventListener('pointerup', back, true)
    }
    canvas.addEventListener('pointerdown', shiftPassGizmo, { capture: true })
    const captureDown = (e) => {
      if (!initialized.current) return
      const bounds = canvas.getBoundingClientRect()
      if (wireManager.isInteractiveAt(e, bounds)) {
        if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
      }
    }
    // Keep orbit blocked during mouse-move so the camera doesn't drift
    const captureMove = (e) => {
      if (wireManager.isDragging && sceneManager.orbitControls) {
        sceneManager.orbitControls.enabled = false
      }
    }
    canvas.addEventListener('mousedown', captureDown, { capture: true })
    canvas.addEventListener('mousemove', captureMove, { capture: true })

    return () => {
      ro.disconnect()
      canvas.removeEventListener('pointerdown', mapButtons, { capture: true })
      canvas.removeEventListener('pointerdown', shiftPassGizmo, { capture: true })
      canvas.removeEventListener('mousedown', captureDown, { capture: true })
      canvas.removeEventListener('mousemove', captureMove, { capture: true })
      surfaceMountManager.cancel()
      surfaceMountManager.onStatus = null
      alignmentManager.dispose()
      handlesManager.dispose()
      centerLines.dispose()
      sceneManager.dispose()
      initialized.current = false
      dragging.current = false
      prevObjects.current = []
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Sync objects → Three.js meshes
  useEffect(() => {
    if (!initialized.current) return
    const prev = new Map(prevObjects.current.map((o) => [o.id, o]))
    const curr = new Map(objects.map((o) => [o.id, o]))

    for (const [id, prevObj] of prev) {
      if (!curr.has(id)) {
        const doomed = objectManager.getMesh(id)
        if (doomed && sceneManager.transformControls?.object === doomed) sceneManager.detachTransform()
        // When a motor is deleted, clean up all its rotor attachments in the store
        if (['motor', 'motor_bo', 'motor_dc', 'motor_enc', 'servo', 'servo_cr', 'stepper'].includes(prevObj.type)) {
          const elStore = useElectronicsStore.getState()
          for (const [attachedId, motorId] of Object.entries(elStore.attachments)) {
            if (motorId === id) elStore.detachFromMotor(attachedId)
          }
        } else {
          // Clean up if this object itself was attached
          useElectronicsStore.getState().detachFromMotor(id)
        }
        objectManager.removeMesh(id)
      }
    }

    // Only objects whose data changed need a mesh update — plus the previous and
    // new selection (outline). Updating every object on every change re-traversed
    // and re-flagged every material in the scene on each edit/selection.
    const selChanged = prevSelected.current !== selectedId
    for (const [id, obj] of curr) {
      if (!prev.has(id)) {
        // Built-in models load on demand. If one isn't ready yet (a path that
        // didn't pre-load it), create the mesh as soon as it arrives instead of
        // falling back to a placeholder.
        const missing = modelKeysFor([obj]).find(k => !isModelLoaded(k))
        if (missing) {
          pendingMeshes.current.add(id)
          loadModel(missing).then(() => setModelTick(t => t + 1))
          continue
        }
        objectManager.createMesh(obj)
      } else if (prev.get(id) !== obj || (selChanged && (id === selectedId || id === prevSelected.current))) {
        objectManager.updateMesh(id, obj)
      }
    }

    prevObjects.current = objects
    prevSelected.current = selectedId
  }, [objects, selectedId])

  // Create meshes that were waiting for their model to load.
  useEffect(() => {
    if (!initialized.current || pendingMeshes.current.size === 0) return
    const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
    for (const id of [...pendingMeshes.current]) {
      const obj = byId.get(id)
      if (!obj) { pendingMeshes.current.delete(id); continue }
      if (modelKeysFor([obj]).some(k => !isModelLoaded(k))) continue
      pendingMeshes.current.delete(id)
      if (!objectManager.getMesh(id)) objectManager.createMesh(obj)
    }
    sceneManager.requestRender?.()
  }, [modelTick])

  // Keep objectManager mesh hierarchy in sync with the attachments store.
  // Runs AFTER the objects effect (declaration order) so all meshes exist first.
  //   • attach: store has entry, objectManager doesn't → re-parent into rotorGroup
  //   • detach: objectManager has entry, store doesn't → restore to scene (undo of attach)
  useEffect(() => {
    if (!initialized.current) return
    let cancelled = false

    // Restore attachments. Prefer the exact saved local transform (obj.attach);
    // fall back to preserving the current world transform. A motor whose mesh
    // isn't ready yet (GLB still loading) makes reattach fail → retry shortly so
    // the wheels never end up detached ("flying").
    const applyAttachments = (tries = 0) => {
      if (cancelled || !initialized.current) return
      let pending = false
      for (const [objectId, motorId] of Object.entries(attachments)) {
        const def = objects.find(o => o.id === objectId)
        if (objectManager.attachedObjects.has(objectId)) {
          // Undo / redo of a slide, spin or flip: put the part back where it was stored.
          const now = objectManager.getAttachedLocalTransform(objectId), was = def?.attach
          const off = (a, b, keys) => keys.some((k) => Math.abs(a[k] - b[k]) > 1e-4)
          if (was?.motorId === motorId && now && (off(now.position, was.position, ['x', 'y', 'z']) || off(now.quaternion, was.quaternion, ['x', 'y', 'z', 'w']))) {
            objectManager.reattachLocal(objectId, motorId, { ...was, scale: undefined })
          }
          continue
        }
        const ok = def?.attach
          ? objectManager.reattachLocal(objectId, motorId, def.attach)
          : objectManager.reattachAtWorld(objectId, motorId)
        if (!ok) pending = true
      }
      if (pending && tries < 20) setTimeout(() => applyAttachments(tries + 1), 150)
    }
    applyAttachments()

    for (const [objectId] of objectManager.attachedObjects) {
      if (!attachments[objectId]) {
        objectManager.detachMeshFromRotor(objectId)
      }
    }
    return () => { cancelled = true }
  }, [objects, attachments, modelTick])

  // Sync selection → TransformControls + highlights
  useEffect(() => {
    if (!initialized.current) return
    // Disable transform gizmo during simulation — objects are grouped under rootGroup
    if (simActive) {
      sceneManager.detachTransform()
      handlesManager.setTarget(null)
      objectManager.setSelectionHighlights(null, null)   // no selection outlines on a running robot
      return
    }
    // Battle arena: no editor gizmo, outline or selection tint on the fighting
    // robots, however something got selected (e.g. the Objects list). Leaving
    // the arena re-runs this effect and the editor selection shows again.
    if (arenaActive) {
      sceneManager.detachTransform()
      objectManager.setSelectionHighlights(null, null)
      handlesManager.setTarget(null)
      return
    }
    // The arrows go on ONE part: not on parts riding a motor rotor, not on a
    // locked part, not while several parts are selected (drag those on the grid)
    // and not in Tinkercad-handles mode (the handles replace them).
    let extras = extraFor && extraFor === selectedId ? extraIds : []
    // In the Hole tool a hole is moved by dragging it, so no move arrows on it.
    const draggedByHand = holeToolActive && transformMode === 'translate' &&
      useSceneStore.getState().objects.find((o) => o.id === selectedId)?.isHole
    // Picking an attached part always starts with its arrows; Resize is chosen each time.
    if (selectedId !== lastSelected.current) {
      lastSelected.current = selectedId
      if (transformMode === 'handles' && jointOf(selectedId)) { useUiStore.getState().resetTransformMode(); return }
    }
    // An attached part: arrows on its joint, unless it is being resized.
    const resizing = transformMode === 'handles'
    const onJoint = selectedId && !secondaryId && !primaryLocked && !toolBusy && !holeToolActive && !!jointOf(selectedId) && (!resizing || selObjNoResize())
    if (onJoint) {
      sceneManager.detachTransform()
    } else if (selectedId && !attachments[selectedId] && !primaryLocked && !secondaryId && (transformMode !== 'handles' || (selObjNoResize())) && !draggedByHand && !toolBusy) {
      const mesh = objectManager.getMesh(selectedId)
      sceneManager.attachTransformTo(mesh || null)
    } else {
      sceneManager.detachTransform()
    }
    objectManager.setSelectionHighlights(selectedId, secondaryId, extras)
    if (onJoint) { handlesManager.setTarget(selectedId, 'joint'); return }
    // A part on a shaft always shows its slide arrow and spin ring.
    const showHandles = !toolBusy && selectedId && !secondaryId && !primaryLocked && (attachments[selectedId] || (transformMode === 'handles' && !selObjNoResize()))
    handlesManager.setTarget(showHandles ? selectedId : null)
  }, [selectedId, secondaryId, extraIds, extraFor, attachments, simActive, transformMode, primaryLocked, holeToolActive, toolBusy, arenaActive, joined, bondCount])

  // Sync grid/axes visibility
  useEffect(() => {
    if (initialized.current) sceneManager.setGridVisible(gridVisible)
  }, [gridVisible])

  useEffect(() => {
    if (initialized.current) sceneManager.setAxesVisible(axesVisible)
  }, [axesVisible])

  // Sync transform mode — block scale for electronics
  useEffect(() => {
    if (!initialized.current) return
    const selObj = objects.find(o => o.id === selectedId)
    // Same rule as the Tinkercad handles: boards, sensors and motors never resize.
    const mode = (selObj && noResize(selObj) && (transformMode === 'scale' || transformMode === 'handles'))
      ? 'translate'
      : transformMode
    if (mode !== 'handles') sceneManager.setTransformMode(mode)   // handles mode has no gizmo
  }, [transformMode, selectedId, objects])


  const [wireDragging, setWireDragging] = useState(false)
  const uncoverRef = useRef(null)
  const rightDown = useRef(null)        // where a right-press started (orbit vs. right-click)
  const handlesRef = useRef(null)       // (e, bounds) → true when a Tinkercad handle took the press
  const placing = usePlacement((s) => s.pending)
  const attachToast = useAttachToast((s) => s.toast)
  const rulerArmed = useToolsStore((s) => s.pickMode === 'ruler')
  const downAt = useRef(null)   // mouse-down position: a click that moved is an orbit, not a placement

  const handleMouseDown = useCallback((e) => {
    if (!initialized.current) return
    const bounds = canvasRef.current.getBoundingClientRect()
    downAt.current = { x: e.clientX, y: e.clientY }
    // A drag released outside the canvas gets no click — don't let it eat this one.
    suppressClick.current = false
    if (e.button === 2) rightDown.current = { x: e.clientX, y: e.clientY }
    if (usePlacement.getState().pending) return   // placing: orbit still works, nothing else starts

    if (surfaceToolRef.current) {
      if (e.button !== 0 || e.altKey) return   // right / middle / Alt drag moves the view
      patchDownRef.current = { x: e.clientX, y: e.clientY }
      patchDrawingRef.current = false
      patchMovedRef.current = false
      const hit = patchManager.pick(e, bounds)
      // A drag resizes a patch by its corners, moves a drawn one, or draws a new one.
      const onto = hit && patchesRef.current[hit.patchId]
      if (hit && (hit.type === 'handle' || !onto || onto.drawn)) {
        const patch = onto
        if (patch) {
          const type = hit.type === 'handle' ? 'resize' : 'move'
          if (patchManager.startInteract(e, bounds, hit.patchId, type, hit.handleIdx, patch)) trackDragRef.current?.()
        }
      } else {
        const started = patchManager.startDraw(e, bounds)
        if (started) {
          patchDrawingRef.current = true
          if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
          trackDragRef.current?.()
        }
      }
      return
    }

    const consumed = wireManager.onMouseDown(e, bounds)
    if (consumed) { setWireDragging(true); return }

    // ── Tinkercad direct manipulation: left-drag a part slides it on the grid,
    //    left-drag on empty space turns the view (OrbitControls), with Shift it
    //    draws a selection box. Not in tool modes, not
    //    while simulating, and not when the press lands on the gizmo / a handle.
    const ui = useUiStore.getState()
    if (e.button !== 0 || e.altKey || ui.simActive || ui.shaftPick || extrudeToolRef.current || ui.sliceToolActive || jointPickRef.current || pickModeRef.current) return
    if (sceneManager.transformControls?.axis) {               // pressing the move/rotate/scale gizmo
      suppressClick.current = true   // releasing it is not a click on whatever is under the cursor
      return
    }
    // Hole tool: pressing a hole (waiting or already cut) can drag it over the
    // surface. It wins over a handle drawn across the hole.
    const grabbed = ui.holeToolActive && !e.shiftKey && pickHole(e, bounds, sceneManager.camera)
    if (grabbed) {
      gesture.current = { kind: 'hole', pick: grabbed, x: e.clientX, y: e.clientY, active: false }
      trackDragRef.current?.()
      return
    }
    if (handlesRef.current?.(e, bounds)) { trackDragRef.current?.(); return }   // pressing a Tinkercad handle
    const hit = sceneManager.pickObject(e, bounds)
    // Hole tool: a press on the model being cut places a hole; it must not slide the model.
    if (ui.holeToolActive && hit?.userData.id === ui.holeTargetId) return
    // In Resize a drag on a part turns the view instead: only Move moves parts.
    const slides = hit && (e.shiftKey || !staysPut(hit.userData.id))
    gesture.current = { kind: slides ? 'part' : 'empty', id: hit?.userData.id, x: e.clientX, y: e.clientY, shift: e.shiftKey, active: false }
    trackDragRef.current?.()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleMouseMove = useCallback((e) => {
    if (!initialized.current) return
    const bounds = canvasRef.current.getBoundingClientRect()

    // Placing a part: the marker follows the mouse over the workplane.
    if (usePlacement.getState().pending) { showMarkerAt(groundPointFromEvent(e, bounds)); return }

    // Tinkercad handles: an active handle drag owns the mouse; otherwise hover-highlight.
    if (handlesManager.active) { handlesManager.pointerMove(e, bounds); return }
    if (!gesture.current) handlesManager.pointerMove(e, bounds)

    const g = gesture.current
    if (g) {
      if (!g.active && Math.hypot(e.clientX - g.x, e.clientY - g.y) > DRAG_THRESHOLD_PX) {
        // A plain drag on empty space turned the view — the release must not deselect.
        if (g.kind === 'empty') { gesture.current = null; suppressClick.current = true; return }
        const from = { clientX: g.x, clientY: g.y }
        // Shift + drag on the selected part resizes it evenly (keeps its shape).
        const st = useSceneStore.getState()
        if (g.kind === 'part' && g.shift && g.id === st.selectedId && !st.secondaryId && !useUiStore.getState().holeToolActive &&
            handlesManager.beginEqualDrag(from, bounds, g.id)) {
          gesture.current = null
          handlesManager.pointerMove(e, bounds)
          return
        }
        g.active = g.kind === 'part' ? beginSlide(from, bounds, g.id)
          : g.kind === 'hole' ? startHoleDrag(g.pick, from, bounds, sceneManager.camera)
          : true
        if (!g.active) { gesture.current = null; suppressClick.current = true }   // e.g. a locked part: no move, and no stray re-select on release
      }
      if (g.active && g.kind === 'part') { updateSlide(e, bounds); return }
      if (g.active && g.kind === 'hole') { moveHoleDrag(e, bounds, sceneManager.camera); return }
      if (g.active && g.kind === 'empty') {
        const c = containerRef.current.getBoundingClientRect()
        setMarquee({ x0: Math.min(g.x, e.clientX) - c.left, y0: Math.min(g.y, e.clientY) - c.top, x1: Math.max(g.x, e.clientX) - c.left, y1: Math.max(g.y, e.clientY) - c.top })
        return
      }
    }

    if (surfaceToolRef.current) {
      if (patchManager.isDrawing) patchManager.updateDraw(e, bounds)
      else if (!e.buttons) setOverPart(!!(patchManager.pick(e, bounds) || sceneManager.pickObject(e, bounds)))
      // A click wobbles a few pixels: only a real drag moves a patch.
      const down = patchDownRef.current
      if (patchManager.isDragging && (patchMovedRef.current || Math.hypot(e.clientX - down.x, e.clientY - down.y) >= DRAW_MIN_PX)) {
        patchMovedRef.current = true
        const result = patchManager.updateInteract(e, bounds)
        if (result) useSurfaceStore.getState().updatePatch(result.id, result.updates)
      }
      return
    }

    // Extrude mode: show teal face highlight under cursor (only before an extrusion is placed)
    if (extrudeToolRef.current) {
      if (!extrudeStateRef.current) patchManager.showExtrudeHover(e, bounds)
      return
    }

    wireManager.onMouseMove(e, bounds)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleMouseUp = useCallback((e) => {
    if (!initialized.current) return
    const bounds = canvasRef.current.getBoundingClientRect()

    if (surfaceToolRef.current) {
      if (patchManager.isDrawing) {
        // A click always wobbles a few pixels — only a real drag draws a custom
        // patch. Anything shorter is a click: the click handler then selects
        // the whole face (before, a 2 px wobble made an unselected patch and the
        // Connect Surfaces prompt never appeared).
        const d = patchDownRef.current
        const moved = d ? Math.hypot(e.clientX - d.x, e.clientY - d.y) : Infinity
        const patch = moved >= DRAW_MIN_PX ? patchManager.endDraw(e, bounds) : (patchManager.cancelDraw(), null)
        if (patch) {
          const store = useSurfaceStore.getState()
          store.removePatchesForObject(patch.objectId)   // one spot per part: this one replaces it
          store.addPatch({ ...patch, drawn: true })
          store.toggleSelectPatch(patch.id)   // a drawn patch is selected, like a clicked face
          snapshot()
          // Keep patchDrawingRef = true so the click event (which fires after mouseup)
          // sees it and skips creating an extra face patch. Click handler clears it.
          patchDrawingRef.current = true
        } else {
          // Very small movement — treat as a click, allow face patch creation
          patchDrawingRef.current = false
        }
      }
      if (patchManager.isDragging) {
        patchManager.endInteract()
        if (patchMovedRef.current) {
          patchMovedRef.current = false
          patchDrawingRef.current = true   // the click that follows must not unselect it
          snapshot()
        }
      }
      if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
      return
    }

    // After a drag, once the release (and its click) is done: uncover the part.
    if (gesture.current?.active || handlesManager.active) setTimeout(() => uncoverRef.current?.(), 60)

    if (handlesManager.pointerUp()) { suppressClick.current = true; gesture.current = null; return }

    const g = gesture.current
    gesture.current = null
    if (g?.active) {
      suppressClick.current = true
      if (g.kind === 'part') endSlide()
      else if (g.kind === 'hole') endHoleDrag()
      else {
        const r = { x0: Math.min(g.x, e.clientX), y0: Math.min(g.y, e.clientY), x1: Math.max(g.x, e.clientX), y1: Math.max(g.y, e.clientY) }
        boxSelect(r, bounds, g.shift)
        setMarquee(null)
      }
      return
    }

    wireManager.onMouseUp(e, bounds)
    if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
    setWireDragging(false)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // While a part, box-select or handle drag is on, follow the mouse on the whole
  // window: passing over a floating card (or off the view) must not cut the drag.
  const trackDragRef = useRef(null)
  const stopTracking = useRef(null)
  trackDragRef.current = () => {
    stopTracking.current?.()
    let last = { clientX: downAt.current?.x ?? 0, clientY: downAt.current?.y ?? 0 }
    const stop = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      window.removeEventListener('blur', blur)
      stopTracking.current = null
    }
    const up = (e) => { stop(); handleMouseUp(e) }
    const move = (e) => {
      if (!(e.buttons & 1)) { up(e); return }   // the release happened where we couldn't see it
      last = e
      handleMouseMove(e)
    }
    const blur = () => up(last)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    window.addEventListener('blur', blur)
    stopTracking.current = stop
  }
  useEffect(() => () => stopTracking.current?.(), [])

  const handleMouseLeave = useCallback(() => {
    hideMarker()
    if (stopTracking.current) return   // the window listeners own this drag
    if (gesture.current?.active) { if (isSliding()) endSlide(); setMarquee(null) }
    handlesManager.pointerUp()
    gesture.current = null
    if (wireManager.isDragging) {
      wireManager.cancelDrag()
      if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
      setWireDragging(false)
    }
  }, [])

  const handleContextMenu = useCallback((e) => {
    if (!initialized.current) return
    if (rightDown.current && Math.hypot(e.clientX - rightDown.current.x, e.clientY - rightDown.current.y) > DRAG_THRESHOLD_PX) { e.preventDefault(); return }
    const bounds = canvasRef.current.getBoundingClientRect()
    wireManager.onContextMenu(e, bounds)
  }, [])

  const insertObject = useSceneStore((s) => s.insertObject)
  const [dropHighlight, setDropHighlight] = useState(false)

  // Library part being dragged in (vs. a file from the OS).
  const isPartDrag = (e) => Array.from(e.dataTransfer?.types ?? []).includes(PART_DRAG_MIME)

  const handleViewportDragOver = useCallback((e) => {
    e.preventDefault()
    if (!isPartDrag(e)) { setDropHighlight(true); return }
    e.dataTransfer.dropEffect = 'copy'
    if (!surfaceMountManager.isActive && surfaceMountManager.pendingType) {
      surfaceMountManager.begin({ type: surfaceMountManager.pendingType, bounds: canvasRef.current.getBoundingClientRect() })
    }
    surfaceMountManager.update(e.clientX, e.clientY)
  }, [])

  const handleViewportDragLeave = useCallback((e) => {
    if (!isPartDrag(e)) { setDropHighlight(false); return }
    // dragleave also fires when crossing into child overlays — only hide the
    // preview when the pointer really left the viewport.
    if (!containerRef.current?.contains(e.relatedTarget)) surfaceMountManager.hide()
  }, [])

  const handleViewportDrop = useCallback(async (e) => {
    e.preventDefault()
    if (isPartDrag(e)) { surfaceMountManager.commit(); return }
    setDropHighlight(false)
    // A library card dragged onto the view: drop the part where it was released.
    if (usePlacement.getState().pending && !e.dataTransfer.files?.length) {
      placeAt(groundPointFromEvent(e, canvasRef.current.getBoundingClientRect()))
        return
      }
    // A part / shape dragged from a library: create it where it was dropped.
    const payload = readDragPayload(e)
    if (payload) {
      const rect = canvasRef.current.getBoundingClientRect()
      const wp = useToolsStore.getState().workplane
      const hit = wp ? (() => {
        // Drop onto the workplane: cast onto its plane instead of the floor.
        const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
        const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, sceneManager.camera)
        const p = new THREE.Vector3()
        return ray.ray.intersectPlane(workplanePlane(wp), p) ? p : null
      })() : screenToPlane(e.clientX, e.clientY, rect, sceneManager.camera, 0)
      const store = useSceneStore.getState()
      const key = modelKeyOf(payload.type)
      if (hasModel(key)) await ensureModels([key])
      const overrides = payload.variant ? variantOverrides(payload.variant, store.objects) : undefined
      const created = store.addObject(payload.type, undefined, overrides)
      if (hit && created) {
        // Keep the type's spawn height above the plane (parts stand on it), move to the drop point.
        if (wp) {
          const n = new THREE.Vector3(wp.normal.x, wp.normal.y, wp.normal.z).normalize()
          const h = new THREE.Vector3(created.position.x - wp.origin.x, created.position.y - wp.origin.y, created.position.z - wp.origin.z).dot(n)
          const p = hit.clone().addScaledVector(n, h)
          store.updateObject(created.id, { position: { x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3) } })
        } else {
          store.updateObject(created.id, { position: { x: +hit.x.toFixed(2), y: created.position.y, z: +hit.z.toFixed(2) } })
        }
      }
      snapshot()
      return
    }
    const files = Array.from(e.dataTransfer.files)
    // Read now: the event's position is gone once a file has been awaited.
    const dropPoint = groundPointFromEvent(e, canvasRef.current.getBoundingClientRect())
    let first = true
    for (const file of files) {
      const ext  = file.name.split('.').pop().toLowerCase()
      const name = file.name.replace(/\.[^.]+$/, '')
      let geometry = null
      try {
        if (['glb', 'gltf'].includes(ext)) geometry = await loadGLTFFromFile(file)
        else if (ext === 'stl')            geometry = await loadSTLFromFile(file)
        else continue
      } catch (err) { console.error('Import failed:', err); continue }
      if (!geometry) continue
      const objId = uuidv4()
      storeImportedGeometry(objId, geometry)
      useUiStore.getState().resetTransformMode()
      const geometryJSON = geometry.isBufferGeometry ? geometry.toJSON() : null
      insertObject({
        id: objId, name, type: 'model',
        geometryJSON,
        position: importPose(geometry, first ? dropPoint : null),   // more files line up beside it
        rotation: { x: 0, y: 0, z: 0 },
        scale:    { x: 1, y: 1, z: 1 },
        color: '#a8c8e8', material: 'standard', visible: true,
        metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      })
      snapshot()
      first = false
      requestFrame(objId)
    }
  }, [insertObject, snapshot])

  // Bring a part wholly into view, clear of the properties card on the right.
  // `force` (a newly imported model) always fits it; otherwise the view only
  // moves when the card is actually covering the selected part.
  const keepInView = useCallback((id, force) => {
    const canvas = canvasRef.current
    if (!initialized.current || !canvas || useUiStore.getState().simActive) return
    const box = visibleBox([id])
    if (box.isEmpty()) return
    const view = canvas.getBoundingClientRect()
    const el = containerRef.current.querySelector('[data-inspector]')
    const card = el && getComputedStyle(el).visibility !== 'hidden' ? el.getBoundingClientRect() : null
    const camera = sceneManager.camera, oc = sceneManager.orbitControls
    if (!force) {
      if (!card) return
      const r = screenRect(camera, box, view.width, view.height)
      // Zoomed in so far that the part is bigger than the view: leave it be.
      if (!r || r.right - r.left > view.width || r.bottom - r.top > view.height) return
      const covered = { left: card.left - view.left, top: card.top - view.top, right: card.right - view.left, bottom: card.bottom - view.top }
      if (!overlaps(r, covered)) return
    }
    const right = card ? card.left - view.left - 16 : view.width - 24
    const free = {
      left: 24,
      top: view.height > 420 ? 132 : 16,          // below the toolbar rows
      right: right > 220 ? right : view.width - 24,   // a very narrow window has no clear side
      bottom: view.height - 48,
    }
    if (fitIntoRect(camera, oc.target, box, free, view.width, view.height, oc.maxDistance)) {
      oc.update()
      sceneManager.requestRender?.(600, true)
    }
  }, [])

  useEffect(() => {
    let raf = 0
    const onFrame = (e) => {
      const { id } = e.detail
      let tries = 0
      const wait = () => {   // the mesh and the card appear on the next renders
        if (objectManager.getMesh(id) && tries > 1) keepInView(id, true)
        else if (++tries < 60) raf = requestAnimationFrame(wait)
      }
      raf = requestAnimationFrame(wait)
    }
    frameRequests.addEventListener('frame', onFrame)
    return () => { frameRequests.removeEventListener('frame', onFrame); cancelAnimationFrame(raf) }
  }, [keepInView])

  // Selecting a part (or widening its card) must not leave it under the card.
  // Never while the mouse is dragging: the view would move under the cursor.
  const inspectorMore = useUiStore((s) => s.inspectorMore)
  const uncover = useCallback(() => {
    const s = useSceneStore.getState()
    // Not while placing holes: the view must hold still between clicks.
    if (s.selectedId && !s.secondaryId && !stopTracking.current && !useUiStore.getState().holeToolActive) keepInView(s.selectedId, false)
  }, [keepInView])
  uncoverRef.current = uncover
  useEffect(() => {
    const t = setTimeout(uncover, 60)
    return () => clearTimeout(t)
  }, [selectedId, inspectorMore, uncover])

  // Double-click a 3D text to change its words (the first click selected it).
  const handleDoubleClick = useCallback(() => {
    const ui = useUiStore.getState()
    if (ui.simActive || ui.surfaceToolActive || ui.sliceToolActive || ui.extrudeToolActive || ui.holeToolActive || ui.shaftPick) return
    const s = useSceneStore.getState()
    const obj = s.objects.find((o) => o.id === s.selectedId)
    if (obj?.type === 'text' && !s.secondaryId && !obj.isHole) ui.setTextEditId(obj.id)
  }, [])

  const handleClick = useCallback(
    (e) => {
      if (suppressClick.current) { suppressClick.current = false; return }
      if (!initialized.current || dragging.current) return
      if (suppressClickRef.current) { suppressClickRef.current = false; return }
      // In a battle a click is a trigger pull, never an editor pick: selecting
      // would hang the gizmo + selection outline on a fighting robot.
      if (useCombatStore.getState().arenaActive || useGameStore.getState().battleActive) return
      if (wireManager.isDragging) return
      const bounds = canvasRef.current.getBoundingClientRect()

      // ── Placing a part: a click on the grid puts it there (Shift = keep placing) ──
      if (usePlacement.getState().pending) {
        const d = downAt.current
        if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return   // that was an orbit drag
        placeAt(groundPointFromEvent(e, bounds), e.shiftKey)
        hideMarker()
        return
      }
      // ── Picking the spot that goes on a servo shaft ───────────────────────
      if (useUiStore.getState().shaftPick) {
        const d = downAt.current
        if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return   // that was an orbit drag
        pickShaftPoint(sceneManager.pickSurface(e, bounds))
        return
      }
      // ── Design tools (Workplane / Ruler / Note) take the next click ───────
      const tools = useToolsStore.getState()
      if (tools.pickMode) {
        const hit = sceneManager.pickSurface(e, bounds)
        const mode = tools.pickMode
        tools.clearPickMode()
        if (mode === 'workplane') {
          // A face → workplane on it; empty floor → back to the default floor.
          tools.setWorkplane(hit?.objectId ? workplaneFromHit(hit.point, hit.normal) : null)
        } else if (mode === 'ruler' && hit) {
          tools.setRuler({ origin: { x: +hit.point.x.toFixed(3), y: +hit.point.y.toFixed(3), z: +hit.point.z.toFixed(3) } })
        } else if (mode === 'note' && hit) {
          const p = hit.point.clone().addScaledVector(hit.normal, 0.05)
          const n = useSceneStore.getState().addObject('note', { x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3) }, { noteText: 'Note' })
          useSceneStore.getState().selectObject?.(n?.id ?? null)
          snapshot()
        }
        return
      }

      // ── Joint feature-pick mode: pick a corner/edge/face on each object ───
      if (jointPickRef.current) {
        const feat = sceneManager.pickFeature(e, bounds)
        if (!feat) return
        const picks = jointPickRef.current.picks
        if (picks.length === 0) {
          setJointPick({ picks: [feat] })
        } else {
          // Second pick must be a different object
          if (feat.objectId === picks[0].objectId) return
          const id = jointManager.createFeatureJoint(picks[0], feat)
          if (id) { useUiStore.getState().setActivePanel('joints'); snapshot() }
          setJointPick(null)
        }
        return
      }

      // ── Extrude tool: click a face to spawn the extrusion box ────────────
      if (extrudeToolRef.current && !extrudeStateRef.current) {
        patchManager.clearExtrudeHover()
        const faceInfo = patchManager.getFaceInfo(e, bounds)
        if (faceInfo) {
          const { objectId, faceNormal, faceTangent, faceBitangent, faceCenterWorld, faceWidth, faceHeight } = faceInfo
          const depth = 1.0
          const center = faceCenterWorld.clone().addScaledVector(faceNormal, depth / 2)

          // Align box: local X → face tangent, local Y → face bitangent, local Z → face normal
          const rotM  = new THREE.Matrix4().makeBasis(faceTangent, faceBitangent, faceNormal)
          const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromRotationMatrix(rotM), 'XYZ')

          const sourceObj = useSceneStore.getState().objects.find(o => o.id === objectId)
          const extId     = uuidv4()
          const extCount  = useSceneStore.getState().objects.filter(o => o.name?.startsWith('Extrude_')).length

          useSceneStore.getState().insertObject({
            id:       extId,
            name:     `Extrude_${extCount + 1}`,
            type:     'box',
            position: { x: center.x, y: center.y, z: center.z },
            rotation: { x: euler.x,  y: euler.y,  z: euler.z  },
            // BoxGeometry is 2×2×2 at scale=1, so scale = size/2
            scale:    { x: faceWidth / 2, y: faceHeight / 2, z: depth / 2 },
            color:    sourceObj?.color ?? '#ff9800',
            material: 'standard',
            visible:  true,
            metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
          })
          useUiStore.getState().setExtrudeState({
            sourceObjectId:  objectId,
            extrudeObjectId: extId,
            faceCenterWorld: { x: faceCenterWorld.x, y: faceCenterWorld.y, z: faceCenterWorld.z },
            faceNormalWorld:  { x: faceNormal.x,      y: faceNormal.y,      z: faceNormal.z      },
          })
          useSceneStore.getState().selectObject(extId)
          snapshot()
        }
        return
      }

      // ── Surface tool: click a face to create+select a patch instantly ────
      if (surfaceToolRef.current) {
        if (patchDrawingRef.current) { patchDrawingRef.current = false; return }
        const d = patchDownRef.current
        if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAW_MIN_PX) return   // that turned the view

        // Did they click an existing patch? Toggle its selection.
        const existingHit = patchManager.pick(e, bounds)
        if (existingHit) {
          useSurfaceStore.getState().toggleSelectPatch(existingHit.patchId)
          return
        }

        // Otherwise auto-detect the entire face and select a full-size patch for
        // it. addOrSelectPatch (not addPatch) because pick() above can miss a
        // patch that already covers this face — creating a second one there left
        // both selections on one object, which can never be attached, so the
        // Connect prompt just never showed up.
        const patch = patchManager.buildFacePatch(e, bounds)
        if (patch) {
          useSurfaceStore.getState().addOrSelectPatch(patch)
          snapshot()
        }
        return
      }

      // ── Attachment-point pick mode ──────────────────────────────────────────
      if (pickMode) {
        const targetMesh = objectManager.getMesh(pickMode)
        if (targetMesh) {
          const result = sceneManager.pickSurfacePoint(e, bounds, targetMesh)
          if (result) {
            const { point, normal } = result
            const ap = {
              x: point.x, y: point.y, z: point.z,
              normal: normal ? { x: normal.x, y: normal.y, z: normal.z } : null,
            }
            // Persist in Zustand (so PropertiesPanel can show "point set")
            useSceneStore.getState().updateObject(pickMode, { attachmentOffset: ap })
            // Also set directly on the Three.js object for immediate use
            if (targetMesh) targetMesh.userData.attachmentOffset = ap
            objectManager.setAttachmentMarker(pickMode, point)
          }
        }
        setPickMode(null)
        return
      }

      // ── Hole tool: click the model to place a hole, click a hole to select it ──
      if (useUiStore.getState().holeToolActive && !useUiStore.getState().simActive && !e.shiftKey) {
        const d = downAt.current
        if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return   // that was a drag
        const ray = new THREE.Raycaster()
        ray.setFromCamera(new THREE.Vector2(
          ((e.clientX - bounds.left) / bounds.width) * 2 - 1,
          -((e.clientY - bounds.top) / bounds.height) * 2 + 1), sceneManager.camera)
        if (holeClick(ray)) return
      }

      const hit = sceneManager.pickObject(e, bounds)

      if (hit) {
        selectObject(hit.userData.id)
      } else {
        clearSelection()
      }
    },
    [pickMode, selectedId, selectObject, setSecondaryId, clearSelection]
  )

  const hasBothSelected = selectedId && secondaryId
  // Both objects must be solid/electronics shapes for a Boolean — a wheel, sensor,
  // etc. can't be combined, so don't promise a panel that won't appear.
  // A board / sensor / motor with another part: offer Mount instead of Group.
  const bothBooleanReady = !!(
    hasBothSelected &&
    isBooleanCandidate(objects.find((o) => o.id === selectedId)) &&
    isBooleanCandidate(objects.find((o) => o.id === secondaryId))
  )

  return (
    <div
      ref={containerRef}
      data-tour="viewport"
      className="relative flex-1 min-w-0 overflow-clip bg-white"
      onDragOver={(e) => {
        e.preventDefault()
        if (usePlacement.getState().pending) { showMarkerAt(groundPointFromEvent(e, canvasRef.current.getBoundingClientRect())); return }
        setDropHighlight(true)
      }}
      onDragLeave={() => { setDropHighlight(false); hideMarker() }}
      onDrop={handleViewportDrop}
    >
      {glError && (
        <div className="absolute inset-0 z-50 flex items-center justify-center p-6" style={{ background: 'rgb(var(--g-950))' }}>
          <div className="max-w-md text-sm leading-relaxed" style={{ color: 'rgb(var(--g-200))' }}>
            <div className="text-base font-semibold mb-2" style={{ color: 'rgb(var(--g-100))' }}>3D view unavailable</div>
            Constructa needs WebGL to draw the 3D workspace, and this browser couldn't start it.
            Try enabling hardware acceleration in your browser settings, updating your graphics
            driver, or using a current Chrome, Edge, Firefox or Safari. Code, wiring and your
            saved projects still work.
          </div>
        </div>
      )}
      {dropHighlight && (
        <div className="absolute inset-0 z-30 pointer-events-none border-4 border-indigo-400/80 rounded-sm">
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="bg-gray-900/90 text-indigo-300 text-sm font-medium px-5 py-3 rounded-xl shadow-2xl">
              📥 Drop GLB / GLTF / STL to import
            </div>
          </div>
        </div>
      )}
      <canvas
        ref={canvasRef}
        className={`block w-full h-full ${
          placing || extrudeToolActive || holeToolActive || jointPick ? 'cursor-crosshair' : surfaceToolActive ? (overPart ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing') : pickMode ? 'cursor-cell' : 'cursor-default'
        }`}
        onMouseDown={handleMouseDown}
        onMouseMove={(e) => { if (!stopTracking.current) handleMouseMove(e) }}
        onMouseUp={(e) => { if (!stopTracking.current) handleMouseUp(e) }}
        onMouseLeave={handleMouseLeave}
        onContextMenu={handleContextMenu}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
      />

      {/* Slice tool — editable cut-line overlay */}
      {sliceToolActive && <SlicePolylineOverlay containerRef={containerRef} />}

      {holeToolActive && !simActive && <HolePanel />}

      {marquee && (
        <div className="absolute z-20 pointer-events-none rounded-sm"
          style={{ left: marquee.x0, top: marquee.y0, width: marquee.x1 - marquee.x0, height: marquee.y1 - marquee.y0,
            border: '1px solid rgb(var(--a-600))', background: 'rgb(var(--a-600) / 0.08)' }} />
      )}

      <DragReadout />

      {!simActive && !arenaActive && !WORKSPACE_PANELS.has(activePanel) && <TopBar />}
      {!simActive && !WORKSPACE_PANELS.has(activePanel) && <ClearAllButton />}
      {!simActive && !WORKSPACE_PANELS.has(activePanel) && <ShaftPickCard />}

      {/* Mode hints — one quiet toast at the bottom centre, so they never sit
          on top of the toolbar or the view cube. At most one shows at a time,
          in priority order; tool modes carry their own Done / Cancel. */}
      {(() => {
        const ui = useUiStore.getState()
        const hint =
            placing ? { text: `Click the grid to place the ${placing.label}. Hold Shift to place more.`,
                        actions: [
                          { label: 'Put in the middle', onClick: () => placeAt(viewCenterPoint()) },
                          { label: 'Cancel', onClick: cancelPlacement },
                        ] }
          : rulerArmed        ? { text: 'Click where the ruler should start.' }
          : jointPick         ? { text: jointPick.picks.length === 0 ? 'Click a corner, edge or face on the first part.' : 'Now click a corner, edge or face on the second part.', action: 'Cancel', onAction: () => setJointPick(null) }
          : pickMode          ? { text: 'Click the exact spot where the motor shaft should connect.', action: 'Cancel', onAction: () => setPickMode(null) }
          : extrudeToolActive && !extrudeState ? { text: 'Extrude: click a face to pull it outward.', action: 'Done', onAction: () => ui.setExtrudeTool(false) }
          : wireDragging      ? { text: 'Drop on a pin to connect. Esc cancels.' }
          : attachToast       ? { text: attachToast.text, actions: attachToast.actions.map((a) => ({ ...a, onClick: () => { hideAttachToast(); a.onClick() } })) }
          : null
        const bar = hint && !ui.holeToolActive && (   // the hole tool has its own bar
          <div className={`pointer-events-none select-none ${surfaceToolActive
            ? 'shrink-0 max-w-[min(360px,100%)]'
            : 'absolute bottom-10 left-1/2 -translate-x-1/2 z-20 max-w-[min(560px,90%)]'}`}>
            <div className="hud">
              <span className="leading-snug">{hint.text}</span>
              {(hint.actions ?? (hint.action ? [{ label: hint.action, onClick: hint.onAction }] : [])).map((a) => (
                <button key={a.label} className="hud-btn pointer-events-auto" onClick={a.onClick}>{a.label}</button>
              ))}
            </div>
          </div>
        )
        if (!surfaceToolActive) return bar || null
        // Attach mode has two messages: stack them in one column, so they can't
        // cover each other at any size. The column is narrow and in the bottom-left
        // corner, away from the middle where the parts are, and clear of the
        // toolbar rows (top), view buttons (left) and controls line (bottom).
        return (
          <div data-attach-dock className="absolute z-20 top-32 bottom-10 left-[220px] right-14 flex flex-col items-start justify-end gap-2 pointer-events-none">
            <SurfaceAttachPrompt />
            {bar}
          </div>
        )
      })()}

      {/* Empty-scene guidance — purely visual, never blocks canvas input */}
      {objects.length === 0 && !simActive && !placing && !surfaceToolActive && !extrudeToolActive && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none select-none">
          {/* Drawn on the always-white 3D canvas → fixed colours (not the
              theme ramp) so they stay readable in both light and dark mode. */}
          <div className="text-center text-[13px] leading-relaxed text-[#6B7280] max-w-xs px-6">
            Add a shape or a part from the panel on the right to start building.
          </div>
        </div>
      )}

      {/* Floating glass toolbox (top-left) — replaces the old docked left sidebar.
          Always mounted so the Simulate/Stop control (and its tutorial anchor)
          stays reachable during simulation. */}

      {/* Interactive view cube + quick-view switcher (top-right corner) */}
      {!simActive && !arenaActive && !WORKSPACE_PANELS.has(activePanel) && <ViewGizmo />}

      {/* Selection inspector (Tinkercad-style shape card) under the view cube */}
      {!arenaActive && !WORKSPACE_PANELS.has(activePanel) && <SelectionInspector />}
      {!arenaActive && !WORKSPACE_PANELS.has(activePanel) && <ComponentPopup />}
      {!arenaActive && !WORKSPACE_PANELS.has(activePanel) && <WeightMeter />}

      {/* Sizes would sit on top of the slide arrows, and are one part's, not everything's. */}
      {!toolBusy && !arenaActive && !(joined === 'all' || (joined === 'part' && transformMode !== 'handles')) && <DimensionOverlay />}
      <NotesOverlay />
      <ExtrudePanel />

      {simActive && <DrivePanel />}

      {!simActive && !arenaActive && (
        <div className="absolute bottom-2 left-3 right-3 w-fit max-w-full truncate px-2 py-0.5 rounded-md text-[12px] font-medium text-[#4B5563] pointer-events-none select-none"
          style={{ background: 'rgb(255 255 255 / 0.82)' }}>
          {/* Copy / duplicate / delete are keyboard-only, so say so while a part is selected. */}
          {selectedId
            ? <>Delete removes it · {MOD}+D duplicates · {MOD}+C / {MOD}+V copy · F frames it</>
            : <>Drag a part to move it · Drag empty space to turn the view · Right-drag to pan · Scroll to zoom · F frames everything</>}
        </div>
      )}

      {/* BuilderStatsCard (Battle Bot read-out) removed from the viewport on request;
          the component file is kept so it can be mounted again. */}

      {/* BattleBot Arena HUD — lives INSIDE the viewport so it never covers the
          header, the right panel or the status bar. */}
      <CombatHUD />
    </div>
  )
}
