import { useEffect, useRef, useCallback, useState } from 'react'
import * as THREE from 'three'
import { sceneManager } from '../managers/SceneManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { alignmentManager } from '../managers/AlignmentManager.js'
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
import SurfaceAttachPrompt from './SurfaceAttachPrompt.jsx'
import ExtrudePanel from './ExtrudePanel.jsx'
import ViewGizmo from './ViewGizmo.jsx'
import ViewportToolbox from './ViewportToolbox.jsx'
import { WORKSPACE_PANELS } from './shell/nav.js'
import CombatHUD from './combat/CombatHUD.jsx'
import { frontIndicator } from '../managers/FrontIndicator.js'
import { comIndicator } from '../managers/ComIndicator.js'
import BuilderStatsCard from './BuilderStatsCard.jsx'
import { buildAssemblies } from '../utils/robotAssembly.js'
import DrivePanel from './DrivePanel.jsx'
import { useHistory } from '../hooks/useHistory.js'
import { driveManager } from '../managers/DriveManager.js'
import { loadGLTFFromFile, loadSTLFromFile, loadModel, isModelLoaded, modelKeysFor } from '../utils/modelLoader.js'
import { storeImportedGeometry } from '../managers/ObjectManager.js'
import { v4 as uuidv4 } from 'uuid'

// Surface tool: pointer travel (px) below which a press is a click on a face,
// not the start of drawing a custom patch.
const DRAW_MIN_PX = 8

export default function Viewport() {
  const canvasRef = useRef(null)
  const containerRef = useRef(null)
  const initialized = useRef(false)
  const dragging = useRef(false)
  const prevObjects = useRef([])
  const prevSelected = useRef(null)
  const pendingMeshes = useRef(new Set())   // object ids waiting for their GLB
  const [modelTick, setModelTick] = useState(0)
  const [glError, setGlError] = useState(null)

  const objects = useSceneStore((s) => s.objects)
  const selectedId = useSceneStore((s) => s.selectedId)
  const secondaryId = useSceneStore((s) => s.secondaryId)
  const gridVisible = useSceneStore((s) => s.gridVisible)
  const axesVisible = useSceneStore((s) => s.axesVisible)
  const updateObject = useSceneStore((s) => s.updateObject)
  const selectObject = useSceneStore((s) => s.selectObject)
  const setSecondaryId = useSceneStore((s) => s.setSecondaryId)
  const clearSelection = useSceneStore((s) => s.clearSelection)
  const transformMode = useUiStore((s) => s.transformMode)

  const attachments   = useElectronicsStore((s) => s.attachments)
  const detachFromMotor = useElectronicsStore((s) => s.detachFromMotor)

  const surfaceToolActive = useUiStore((s) => s.surfaceToolActive)
  const extrudeToolActive = useUiStore((s) => s.extrudeToolActive)
  const sliceToolActive   = useUiStore((s) => s.sliceToolActive)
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
  const patchDrawingRef = useRef(false)                   // true while drawing a new patch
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
    driveManager.init(sceneManager.scene, objectManager)
    alignmentManager.init(sceneManager.scene, sceneManager.camera, sceneManager.renderer)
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
      if (ui.transformMode === 'translate' && ui.smartGuides && !ui.simActive) {
        alignmentManager.update(mesh, { object: ui.snapObject, surface: ui.snapSurface, axis: tc?.axis })
      }

      const id = mesh.userData.id
      updateObject(id, {
        position: vec3FromObject(mesh.position),
        rotation: { x: mesh.rotation.x, y: mesh.rotation.y, z: mesh.rotation.z },
        scale: vec3FromObject(mesh.scale),
      })

      // Propagate rigid bonds — when moving the parent, drag the child with it.
      // Do NOT reverse-propagate when a bond-child is dragged directly; its
      // relativeMatrix is updated in onDraggingChanged after the drag ends.
      // A gizmo drag edits ONLY the dragged part (and whatever is mounted on it):
      // moving / rotating / scaling an attached weapon, wheel or board never
      // drags its parent. Its bond is re-derived from the new pose when the drag
      // ends. To move the whole robot, drag its root (the chassis) — its bond
      // children follow below.
      // Forward: dragging a parent drags its children AND their children — mesh
      // and store together, so a board on a plate on the chassis never keeps a
      // stale logical pose.
      for (const [cid, r] of objectManager.cascadeBondDescendants(id, useRigidStore.getState().getBonds())) {
        updateObject(cid, r)
      }
    }

    sceneManager.onDraggingChanged = (isDragging) => {
      dragging.current = isDragging
      if (isDragging) {
        // ── Smart-guide drag start: cache other objects' AABBs for alignment ──
        const ui = useUiStore.getState()
        const startMesh = sceneManager.transformControls?.object
        if (startMesh && ui.transformMode === 'translate' && ui.smartGuides && !ui.simActive) {
          const others = objectManager.getAllMeshes().filter(m =>
            m !== startMesh && !m.userData.isWire && m.userData.type !== 'plane')
          alignmentManager.beginDrag(startMesh, others)
        }
        return    // drag just started — preview only, no history yet
      }

      // Drag released — fade the guides out.
      alignmentManager.endDrag()
      // The browser fires `click` right after this release; without this it
      // re-selects whatever is under the cursor (often the chassis behind a
      // just-rotated weapon, or nothing → deselect).
      suppressClickRef.current = true
      setTimeout(() => { suppressClickRef.current = false }, 0)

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

      // One canonical history entry for the entire drag. Captures the full document
      // (objects + attachments + bonds + patches + joints) — fixes the old bug where
      // a bare objects-array was pushed and undoing a drag wiped the whole scene.
      recordSnapshot('transform')

      // Attaching to a motor shaft is an intentional action now (CAD → Design →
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
    surfaceMountManager.onStatus = setMountStatus

    // ── Re-mount gesture: press on the SELECTED mountable part and drag ──────
    // Only a selected part is grabbed (dragging anything else still orbits), and
    // only after a few pixels of movement, so a plain click still just selects.
    const endMountDrag = () => {
      mountDragRef.current = null
      window.removeEventListener('mousemove', onMountMove)
      window.removeEventListener('mouseup', onMountUp)
      if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
    }
    const onMountMove = (e) => {
      const d = mountDragRef.current
      if (!d || d.cancelled) return
      if (!d.started) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return
        d.started = surfaceMountManager.begin({ objectId: d.id, bounds: canvas.getBoundingClientRect() })
        if (!d.started) { endMountDrag(); return }
      }
      surfaceMountManager.update(e.clientX, e.clientY)
    }
    const onMountUp = () => {
      const d = mountDragRef.current
      if (d?.started) {
        if (!d.cancelled) surfaceMountManager.commit()
        // The browser fires `click` right after this mouseup — don't let it
        // re-select whatever is under the cursor.
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 0)
      }
      endMountDrag()
    }
    // Esc cancels the preview; the press stays claimed until release so the
    // release click doesn't re-select and the camera doesn't jump. Capture
    // phase + stopPropagation: this Esc must not also run the global
    // "Esc = deselect" shortcut.
    const onMountKey = (e) => {
      const d = mountDragRef.current
      if (e.key === 'Escape' && d?.started && !d.cancelled) {
        surfaceMountManager.cancel()
        d.cancelled = true
        e.stopPropagation()
        return
      }
      // Pointer placement (click-to-place / re-mount drag): rotate the part
      // before confirming. Captured so W/E/R/G/… editor shortcuts don't fire.
      if (!surfaceMountManager.pointerSession) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const fine = e.shiftKey
      if (k === 'Escape') { surfaceMountManager.cancel(); setPlacing(false) }
      else if (k === 'q') surfaceMountManager.rotate('spin', 1, fine)
      else if (k === 'e') surfaceMountManager.rotate('spin', -1, fine)
      else if (k === 'z') surfaceMountManager.rotate('tilt', 1, fine)
      else if (k === 'c') surfaceMountManager.rotate('tilt', -1, fine)
      else if (k === 'x') surfaceMountManager.rotate('reset')
      else return
      e.preventDefault(); e.stopPropagation()
    }
    window.addEventListener('keydown', onMountKey, { capture: true })

    // ── Click-to-place session (a library card was clicked) ─────────────────
    // The part follows the pointer; left-click confirms, right-click / Esc
    // cancels, the wheel spins it. Capture phase so orbit/gizmo/selection
    // never see these events while placing.
    const onPlaceMove = (e) => { if (surfaceMountManager.placing) surfaceMountManager.update(e.clientX, e.clientY) }
    const onPlaceLeave = () => { if (surfaceMountManager.placing) surfaceMountManager.hide() }
    const onPlaceDown = (e) => {
      if (!surfaceMountManager.placing) return
      e.preventDefault(); e.stopImmediatePropagation()
      if (e.button === 0) {
        surfaceMountManager.update(e.clientX, e.clientY)
        surfaceMountManager.commit().finally(() => setPlacing(false))
      } else { surfaceMountManager.cancel(); setPlacing(false) }
      suppressClickRef.current = true
      setTimeout(() => { suppressClickRef.current = false }, 0)
    }
    const onPlaceWheel = (e) => {
      if (!surfaceMountManager.pointerSession) return
      e.preventDefault(); e.stopImmediatePropagation()
      surfaceMountManager.rotate('spin', e.deltaY > 0 ? -1 : 1, e.shiftKey)
    }
    const onPlaceContext = (e) => { if (surfaceMountManager.placing) e.preventDefault() }
    canvas.addEventListener('pointermove', onPlaceMove, { capture: true })
    canvas.addEventListener('pointerleave', onPlaceLeave)
    canvas.addEventListener('pointerdown', onPlaceDown, { capture: true })
    canvas.addEventListener('wheel', onPlaceWheel, { capture: true, passive: false })
    canvas.addEventListener('contextmenu', onPlaceContext)

    const tryBeginMountDrag = (e, bounds) => {
      if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false
      if (surfaceToolRef.current || extrudeToolRef.current || jointPickRef.current || pickModeRef.current) return false
      const ui = useUiStore.getState()
      if (ui.simActive || ui.sliceToolActive) return false
      if (useGameStore.getState().battleActive || useCombatStore.getState().arenaActive) return false
      const tc = sceneManager.transformControls
      // Gizmo handles win — except the translate gizmo's centre (free-move)
      // handle, which covers a small part's body: for a mountable part, grabbing
      // the body means "re-mount it", not "drag the whole welded robot".
      if (tc?.dragging) return false
      if (tc?.axis && !(tc.axis === 'XYZ' && tc.mode === 'translate')) return false
      const selId = useSceneStore.getState().selectedId
      const selObj = selId && useSceneStore.getState().objects.find(o => o.id === selId)
      if (!selObj || !isSurfaceMountable(selObj.type)) return false
      if (useElectronicsStore.getState().attachments[selId]) return false
      if (sceneManager.pickObject(e, bounds)?.userData.id !== selId) return false
      mountDragRef.current = { id: selId, x: e.clientX, y: e.clientY, started: false }
      if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
      window.addEventListener('mousemove', onMountMove)
      window.addEventListener('mouseup', onMountUp)
      return true
    }
    // Capture phase on the canvas runs before the gizmo's and orbit's own
    // pointerdown listeners, so a claimed press never reaches them.
    const capturePointerDown = (e) => {
      if (!initialized.current || e.pointerType === 'touch') return
      const bounds = canvas.getBoundingClientRect()
      if (wireManager.isInteractiveAt(e, bounds)) return
      if (tryBeginMountDrag(e, bounds)) e.stopImmediatePropagation()
    }
    canvas.addEventListener('pointerdown', capturePointerDown, { capture: true })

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
      canvas.removeEventListener('mousedown', captureDown, { capture: true })
      canvas.removeEventListener('mousemove', captureMove, { capture: true })
      window.removeEventListener('keydown', onMountKey, { capture: true })
      canvas.removeEventListener('pointermove', onPlaceMove, { capture: true })
      canvas.removeEventListener('pointerleave', onPlaceLeave)
      canvas.removeEventListener('pointerdown', onPlaceDown, { capture: true })
      canvas.removeEventListener('wheel', onPlaceWheel, { capture: true })
      canvas.removeEventListener('contextmenu', onPlaceContext)
      canvas.removeEventListener('pointerdown', capturePointerDown, { capture: true })
      endMountDrag()
      surfaceMountManager.cancel()
      surfaceMountManager.onStatus = null
      alignmentManager.dispose()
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
        if (id === selectedId) sceneManager.detachTransform()
        // When a motor is deleted, clean up all its rotor attachments in the store
        if (prevObj.type === 'motor' || prevObj.type === 'motor_bo' || prevObj.type === 'motor_dc') {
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
        if (objectManager.attachedObjects.has(objectId)) continue
        const def = objects.find(o => o.id === objectId)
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
      return
    }
    // Battle arena: no editor gizmo, outline or selection tint on the fighting
    // robots, however something got selected (e.g. the Objects list). Leaving
    // the arena re-runs this effect and the editor selection shows again.
    if (arenaActive) {
      sceneManager.detachTransform()
      objectManager.setSelectionHighlights(null, null)
      return
    }
    // Don't attach transform gizmo to objects riding a motor rotor
    if (selectedId && !attachments[selectedId]) {
      const mesh = objectManager.getMesh(selectedId)
      sceneManager.attachTransformTo(mesh || null)
    } else {
      sceneManager.detachTransform()
    }
    objectManager.setSelectionHighlights(selectedId, secondaryId)
  }, [selectedId, secondaryId, attachments, simActive, arenaActive])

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
    const ELEC = ['arduino', 'subo', 'motor', 'motor_bo', 'motor_dc', 'led']
    const mode = (selObj && ELEC.includes(selObj.type) && transformMode === 'scale')
      ? 'translate'
      : transformMode
    sceneManager.setTransformMode(mode)
  }, [transformMode, selectedId, objects])


  const [wireDragging, setWireDragging] = useState(false)

  const handleMouseDown = useCallback((e) => {
    if (!initialized.current) return
    const bounds = canvasRef.current.getBoundingClientRect()

    if (surfaceToolRef.current) {
      // Surface mode: pick existing patch/handle to move/resize, or start drawing a new one
      const hit = patchManager.pick(e, bounds)
      if (hit) {
        const patch = patchesRef.current[hit.patchId]
        if (patch) {
          const type = hit.type === 'handle' ? 'resize' : 'move'
          patchManager.startInteract(e, bounds, hit.patchId, type, hit.handleIdx, patch)
        }
      } else {
        const started = patchManager.startDraw(e, bounds)
        if (started) {
          patchDownRef.current = { x: e.clientX, y: e.clientY }
          patchDrawingRef.current = true
          if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
        }
      }
      return
    }

    const consumed = wireManager.onMouseDown(e, bounds)
    if (consumed) setWireDragging(true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleMouseMove = useCallback((e) => {
    if (!initialized.current) return
    const bounds = canvasRef.current.getBoundingClientRect()

    if (surfaceToolRef.current) {
      if (patchManager.isDrawing) patchManager.updateDraw(e, bounds)
      if (patchManager.isDragging) {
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
          store.addPatch(patch)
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
      if (patchManager.isDragging) patchManager.endInteract()
      if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
      return
    }

    wireManager.onMouseUp(e, bounds)
    if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
    setWireDragging(false)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleMouseLeave = useCallback(() => {
    if (wireManager.isDragging) {
      wireManager.cancelDrag()
      if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
      setWireDragging(false)
    }
  }, [])

  const handleContextMenu = useCallback((e) => {
    if (!initialized.current) return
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
    const files = Array.from(e.dataTransfer.files)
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
      const geometryJSON = geometry.isBufferGeometry ? geometry.toJSON() : null
      insertObject({
        id: objId, name, type: 'model',
        geometryJSON,
        position: { x: 0, y: 1, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale:    { x: 1, y: 1, z: 1 },
        color: '#a8c8e8', material: 'standard', visible: true,
        metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      })
      snapshot()
    }
  }, [insertObject, snapshot])

  const handleClick = useCallback(
    (e) => {
      if (!initialized.current || dragging.current) return
      if (suppressClickRef.current) { suppressClickRef.current = false; return }
      // In a battle a click is a trigger pull, never an editor pick: selecting
      // would hang the gizmo + selection outline on a fighting robot.
      if (useCombatStore.getState().arenaActive || useGameStore.getState().battleActive) return
      if (wireManager.isDragging) return
      const bounds = canvasRef.current.getBoundingClientRect()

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

      const hit = sceneManager.pickObject(e, bounds)

      if (e.shiftKey) {
        if (hit) {
          const id = hit.userData.id
          if (id !== selectedId) setSecondaryId(id)
        }
        return
      }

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
  const bothBooleanReady = !!(
    hasBothSelected &&
    isBooleanCandidate(objects.find((o) => o.id === selectedId)) &&
    isBooleanCandidate(objects.find((o) => o.id === secondaryId))
  )

  return (
    <div
      ref={containerRef}
      data-tour="viewport"
      className="relative flex-1 overflow-hidden bg-white"
      onDragOver={handleViewportDragOver}
      onDragLeave={handleViewportDragLeave}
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
          surfaceToolActive || extrudeToolActive || jointPick ? 'cursor-crosshair' : pickMode ? 'cursor-cell' : 'cursor-default'
        }`}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onContextMenu={handleContextMenu}
        onClick={handleClick}
      />

      {/* Slice tool — editable cut-line overlay */}
      {sliceToolActive && <SlicePolylineOverlay containerRef={containerRef} />}

      {/* Face attach mode overlay */}
      {surfaceToolActive && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none">
          <div className="flex items-center gap-2 bg-cyan-900/90 border border-cyan-500/70 text-cyan-200 text-xs font-medium px-4 py-2 rounded-full shadow-lg">
            <span className="text-base">⊞</span>
            Click a face on Object 1, then click a face on Object 2 — or hold &amp; drag to draw a custom patch
            <button
              className="pointer-events-auto ml-2 text-cyan-400 hover:text-slate-900 transition-colors"
              onClick={() => useUiStore.getState().setSurfaceTool(false)}
            >
              ✕ Exit
            </button>
          </div>
        </div>
      )}

      {/* Joint feature-pick mode overlay */}
      {jointPick && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none">
          <div className="flex items-center gap-2 bg-teal-900/90 border border-teal-500/70 text-teal-100 text-xs font-medium px-4 py-2 rounded-full shadow-lg">
            <span className="text-base">🎯</span>
            {jointPick.picks.length === 0
              ? 'Click a corner, edge, or face on the FIRST object'
              : 'Now click a corner, edge, or face on the SECOND object'}
            <button
              className="pointer-events-auto ml-2 text-teal-400 hover:text-slate-900 transition-colors"
              onClick={() => setJointPick(null)}
            >
              ✕ Cancel
            </button>
          </div>
        </div>
      )}

      {/* Attachment-point pick mode overlay */}
      {pickMode && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none">
          <div className="flex items-center gap-2 bg-orange-900/90 border border-orange-500/70 text-orange-200 text-xs font-medium px-4 py-2 rounded-full shadow-lg">
            <span className="text-base">◎</span>
            Click the exact spot on the prop where the shaft should connect
            <button
              className="pointer-events-auto ml-2 text-orange-400 hover:text-slate-900 transition-colors"
              onClick={() => setPickMode(null)}
            >
              ✕ Cancel
            </button>
          </div>
        </div>
      )}

      {/* Wire dragging hint */}
      {wireDragging && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-cyan-700/90 border border-cyan-500 text-white text-xs px-3 py-1.5 rounded-full pointer-events-none select-none shadow-md">
          Drag to a pin to connect · Esc to cancel
        </div>
      )}

      {/* Surface-mount drag status */}
      {mountStatus && (
        <div className={`absolute top-3 left-1/2 -translate-x-1/2 z-10 text-white text-xs px-3 py-1.5 rounded-full pointer-events-none select-none shadow-md border ${
          mountStatus.ok ? 'bg-cyan-700/90 border-cyan-400' : 'bg-red-700/90 border-red-400'
        }`}>
          {mountStatus.text}
        </div>
      )}

      {/* Shift+click hint when one object is selected */}
      {selectedId && !secondaryId && !wireDragging && !mountStatus && !arenaActive && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-indigo-600/90 border border-indigo-400 text-white text-xs px-3 py-1.5 rounded-full pointer-events-none select-none shadow-md">
          {isSurfaceMountable(objects.find(o => o.id === selectedId)?.type)
            ? 'Drag it onto any robot surface to mount it there'
            : 'Shift+click another object to enable Boolean operations'}
        </div>
      )}

      {/* Boolean ops active indicator */}
      {hasBothSelected && bothBooleanReady && !arenaActive && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-purple-700/90 border border-purple-400 text-white text-xs px-3 py-1.5 rounded-full pointer-events-none select-none shadow-md">
          2 objects selected — use the Boolean panel on the right
        </div>
      )}
      {/* Two selected, but one can't be booleaned (wheel / sensor / model helper) */}
      {hasBothSelected && !bothBooleanReady && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-amber-600/90 border border-amber-400 text-white text-xs px-3 py-1.5 rounded-full pointer-events-none select-none shadow-md">
          These two can't be combined — Boolean needs two solid shapes
        </div>
      )}

      {/* Extrude mode hint */}
      {extrudeToolActive && !extrudeState && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none">
          <div className="flex items-center gap-2 bg-purple-900/90 border border-purple-500/70 text-purple-200 text-xs font-medium px-4 py-2 rounded-full shadow-lg">
            <span className="text-base">⬆</span>
            Click any face to extrude it outward
            <button
              className="pointer-events-auto ml-2 text-purple-400 hover:text-slate-900 transition-colors"
              onClick={() => useUiStore.getState().setExtrudeTool(false)}
            >
              ✕ Exit
            </button>
          </div>
        </div>
      )}

      {/* Empty-scene guidance — purely visual, never blocks canvas input */}
      {objects.length === 0 && !simActive && !surfaceToolActive && !extrudeToolActive && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none select-none">
          <div className="flex flex-col items-center text-center max-w-xs px-6">
            {/* Drawn on the always-white 3D canvas → fixed colours (not the
                theme ramp) so they stay readable in both light and dark mode. */}
            <div className="text-5xl mb-3 opacity-70">🧊</div>
            <div className="text-base font-semibold text-[#1E293B]">Your scene is empty</div>
            <div className="text-sm text-[#64748B] mt-1.5 leading-relaxed">
              Pick a shape from <span className="text-indigo-600 font-medium">CAD → Library</span> (right) to begin —
              or press keys <span className="font-mono text-[#475569]">1</span>–<span className="font-mono text-[#475569]">0</span>.
            </div>
            <div className="text-xs text-[#94A3B8] mt-2">Need a hand? Open Learn in the top bar.</div>
          </div>
        </div>
      )}

      {/* Floating glass toolbox (top-left) — replaces the old docked left sidebar.
          Always mounted so the Simulate/Stop control (and its tutorial anchor)
          stays reachable during simulation. */}
      {!arenaActive && <ViewportToolbox />}

      {/* Interactive view cube + quick-view switcher (top-right corner) */}
      {!simActive && !arenaActive && !WORKSPACE_PANELS.has(activePanel) && <ViewGizmo />}

      {!arenaActive && <DimensionOverlay />}
      <SurfaceAttachPrompt />
      <ExtrudePanel />

      {simActive && <DrivePanel />}

      {!simActive && !arenaActive && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 text-xs text-[#64748B] pointer-events-none select-none bg-white/60 px-2 py-0.5 rounded-full">
          Click to select · Shift+click 2nd object for booleans · Scroll to zoom · Middle-drag to orbit
        </div>
      )}

      {/* Live builder read-out for the selected robot (editor only — it hides
          itself during simulation and battle). */}
      <BuilderStatsCard />

      {/* BattleBot Arena HUD — lives INSIDE the viewport so it never covers the
          header, the right panel or the status bar. */}
      <CombatHUD />
    </div>
  )
}
