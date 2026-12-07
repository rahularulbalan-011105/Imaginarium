import * as THREE from 'three'
import {
  addPinSpheresToGroup,
  buildWireControlPoints,
  buildWireLine,
  rebuildWireLine,
} from '../utils/electronicsFactory.js'
import { wireStyle } from '../utils/wiring.js'

const PIN_COLOR_HOVER   = 0xffffff
const HANDLE_RADIUS     = 0.14
const PREVIEW_COLOR     = 0x44ddff
// Wires are made and shown only in Electronics → Wiring (Workbench / Pick a Pin). The
// 3D view shows the parts without wire tubes and doesn't do drag-to-connect.
// Connections still live in electronicsStore.connections and drive the sim.
const SHOW_3D_WIRES = false
// Baseline opacities when a pin/label is REVEALED (0 = fully hidden).
const PIN_BASE_OPACITY   = 0.55
const LABEL_BASE_OPACITY = 0.62

// Visual cleanup: hide ALL connector pin spheres + labels from the 3D viewport for every
// electronics component (present and future). Wiring is done through the Wiring panel.
// This ONLY gates the on-screen opacity — pins stay in the scene with full metadata and
// remain raycast-targetable when active (see _raycastPins → _pinActive), so wiring,
// selection, connection logic and wire rendering are completely unchanged.
// Flip to true to bring the in-viewport connector visuals back for every component.
const SHOW_PIN_VISUALS = false

class WireManager {
  constructor() {
    this.scene    = null
    this.camera   = null

    // id → THREE.Mesh  (pin spheres are CHILDREN of component groups)
    this.pinSpheres = new Map()
    // id → THREE.Sprite (label sprites, also children of groups)
    this.pinLabels  = new Map()

    // connId → { line, handleSphere, controlPoints [p0,p1,p2], fromPinId, toPinId, color }
    this.wires = new Map()

    // Drag state
    this._dragging      = false
    this._fromSphere    = null
    this._previewLine   = null
    this._previewMid    = new THREE.Vector3()

    // Handle drag state (reshaping an existing wire)
    this._draggingHandle = false
    this._handleConnId   = null

    // Hovered pin id
    this._hoveredPinId   = null
    // Hovered handle connId
    this._hoveredHandle  = null

    // Pin reveal state. Pins/labels are HIDDEN by default so the GLB boards read as
    // real hardware instead of a cloud of helper spheres. A pin is "active" (visible
    // + click-targetable) only when its component is revealed, when everything is
    // revealed (Wiring panel open), or during an active wire drag.
    this._revealAll = false
    this._revealed  = new Set()   // componentIds whose pins are currently shown

    // Callbacks → set by App
    this.getConnections = null  // () => electronicsStore.connections (for syncFromStore)
    this.onWireCreated = null   // (fromPinId, toPinId, connId) => void
    this.onWireRemoved = null   // (connId) => void
  }

  // ── Init ───────────────────────────────────────────────────────────────────
  init(scene, camera) {
    this.scene  = scene
    this.camera = camera
  }

  // ── Pin registration ───────────────────────────────────────────────────────
  registerComponent(group, componentId, type) {
    addPinSpheresToGroup(group, componentId, type)
    group.traverse(child => {
      if (child.userData.isPinSphere && child.userData.componentId === componentId) {
        this.pinSpheres.set(child.userData.pinId, child)
      }
      if (child.userData.isPinLabel && child.userData.pinId?.startsWith(componentId + ':')) {
        this.pinLabels.set(child.userData.pinId, child)
      }
    })
    this._refreshPins()   // apply current reveal state (new pins default to hidden)
    // A part's pins exist only once its model has loaded — wires saved in the
    // store for it can be drawn now.
    if (this.getConnections && !this._syncQueued) {
      this._syncQueued = true
      queueMicrotask(() => { this._syncQueued = false; this.syncFromStore(this.getConnections()) })
    }
  }

  // ── Pin reveal (called by the app on selection / panel change) ───────────────
  // Reveal ALL pins (wiring mode) or only a specific set of components' pins.
  setReveal({ all = false, components = [] } = {}) {
    this._revealAll = !!all
    this._revealed  = new Set(components)
    this._refreshPins()
  }

  _pinActive(sphere) {
    if (this._dragging || this._revealAll) return true
    return this._revealed.has(sphere?.userData.componentId)
  }

  // Re-apply baseline opacity to every pin/label from the current reveal state.
  // The hovered pin is skipped — its highlight is owned by _setHoveredPin.
  _refreshPins() {
    for (const [id, sphere] of this.pinSpheres) {
      if (id === this._hoveredPinId) continue
      const on = SHOW_PIN_VISUALS && this._pinActive(sphere)   // raycasting still uses _pinActive directly
      sphere.material.opacity = on ? PIN_BASE_OPACITY : 0
      sphere.material.emissive.set(0x000000)
      sphere.scale.setScalar(1)
      const label = this.pinLabels.get(id)
      if (label) label.material.opacity = on ? LABEL_BASE_OPACITY : 0
    }
  }

  unregisterComponent(componentId) {
    for (const [id, sphere] of this.pinSpheres) {
      if (sphere.userData.componentId === componentId) {
        this.pinSpheres.delete(id)
      }
    }
    for (const [id] of this.pinLabels) {
      if (id.startsWith(componentId + ':')) this.pinLabels.delete(id)
    }
    // Remove any wires connected to this component
    for (const [connId, w] of this.wires) {
      const [a, b] = connId.split('→')
      if (a.startsWith(componentId) || b.startsWith(componentId)) {
        this._removeWireMesh(connId)
      }
    }
  }

  // ── Per-frame update ───────────────────────────────────────────────────────
  update() {
    const EPS_SQ = 0.0005 * 0.0005  // ~0.5 mm threshold — skip rebuild if nothing moved

    // Scratch vectors reused every frame (this runs at the render rate).
    const T = this._tmp ??= { p0: new THREE.Vector3(), p2: new THREE.Vector3(), mid: new THREE.Vector3(), from: new THREE.Vector3() }
    for (const [connId, w] of this.wires) {
      const p0 = T.p0, p2 = T.p2
      w.fromSphere.getWorldPosition(p0)
      w.toSphere.getWorldPosition(p2)
      w.controlPoints[0].copy(p0)
      w.controlPoints[2].copy(p2)

      // Recompute the arch midpoint from live pin positions.
      // Preserve user-dragged handle offset relative to the auto-midpoint.
      const autoMid = T.mid.copy(p0).lerp(p2, 0.5)
      const d = p0.distanceTo(p2)
      autoMid.y = Math.max(p0.y, p2.y) + Math.min(d * 0.14, 1.2) + 0.35

      if (w.handleDragged && w.handleOffset) {
        w.controlPoints[1].copy(autoMid).add(w.handleOffset)
      } else {
        w.controlPoints[1].copy(autoMid)
      }

      // Only recreate TubeGeometry when endpoints actually moved or handle is being dragged.
      const endpointsMoved = !w._lastP0 || !w._lastP2
        || p0.distanceToSquared(w._lastP0) > EPS_SQ
        || p2.distanceToSquared(w._lastP2) > EPS_SQ
      const handleActive = this._draggingHandle && this._handleConnId === connId

      if (endpointsMoved || handleActive) {
        rebuildWireLine(w.line, w.controlPoints)
        if (!w._lastP0) w._lastP0 = new THREE.Vector3()
        if (!w._lastP2) w._lastP2 = new THREE.Vector3()
        w._lastP0.copy(p0)
        w._lastP2.copy(p2)
      }
      w.handleSphere.position.copy(w.controlPoints[1])
    }

    // Update preview wire while drawing
    if (this._dragging && this._previewLine && this._fromSphere) {
      const from = T.from
      this._fromSphere.getWorldPosition(from)
      const cp = buildWireControlPoints(from, this._previewMid)
      rebuildWireLine(this._previewLine, cp)
    }
  }

  // ── Mouse handlers ─────────────────────────────────────────────────────────

  // Returns true if event was consumed (don't pass to object selection)
  onMouseMove(event, bounds) {
    const mouse = this._getMouse(event, bounds)

    // If dragging a handle
    if (this._draggingHandle && this._handleConnId) {
      const worldPos = this._raycastPlane(mouse, this.wires.get(this._handleConnId)?.controlPoints[1])
      if (worldPos) {
        this.wires.get(this._handleConnId).controlPoints[1].copy(worldPos)
      }
      return true
    }

    // If drawing a wire
    if (this._dragging) {
      const worldPos = this._raycastGroundPlane(mouse, this._fromSphere)
      if (worldPos) this._previewMid.copy(worldPos)

      // Highlight target pin if hovered
      const hitPin = this._raycastPins(mouse)
      this._setHoveredPin(hitPin)
      return true
    }

    // Normal hover: check pins and handles
    const hitPin    = this._raycastPins(mouse)
    const hitHandle = this._raycastHandles(mouse)

    this._setHoveredPin(hitPin)
    this._setHoveredHandle(hitHandle)

    return !!(hitPin || hitHandle)
  }

  onMouseDown(event, bounds) {
    if (!SHOW_3D_WIRES) return false
    const mouse = this._getMouse(event, bounds)

    // Check handle first
    const hitHandle = this._raycastHandles(mouse)
    if (hitHandle) {
      this._draggingHandle = true
      this._handleConnId   = hitHandle
      return true
    }

    // Check pin
    const hitPin = this._raycastPins(mouse)
    if (hitPin) {
      this._startDrag(hitPin)
      return true
    }

    return false
  }

  onMouseUp(event, bounds) {
    if (this._draggingHandle) {
      this._draggingHandle = false
      if (this._handleConnId) {
        const w = this.wires.get(this._handleConnId)
        if (w) {
          // Store the handle's offset from the auto-midpoint so it survives component movement
          const p0 = new THREE.Vector3()
          const p2 = new THREE.Vector3()
          w.fromSphere.getWorldPosition(p0)
          w.toSphere.getWorldPosition(p2)
          const autoMid = p0.clone().lerp(p2, 0.5)
          const d = p0.distanceTo(p2)
          autoMid.y = Math.max(p0.y, p2.y) + Math.min(d * 0.14, 1.2) + 0.35
          w.handleOffset  = w.controlPoints[1].clone().sub(autoMid)
          w.handleDragged = true
        }
      }
      this._handleConnId = null
      return true
    }

    if (!this._dragging) return false

    const mouse  = this._getMouse(event, bounds)
    const hitPin = this._raycastPins(mouse)

    if (hitPin && hitPin !== this._fromSphere) {
      this._finishWire(hitPin)
    } else {
      this._cancelDrag()
    }
    return true
  }

  onKeyDown(event) {
    if (event.key === 'Escape' && this._dragging) {
      this._cancelDrag()
      return true
    }
    return false
  }

  onContextMenu(event, bounds) {
    event.preventDefault()
    const mouse = this._getMouse(event, bounds)
    const hitHandle = this._raycastHandles(mouse)
    if (hitHandle) {
      this._removeWireMesh(hitHandle)
      return true
    }
    // Also try raycasting the wire lines directly
    const rc    = new THREE.Raycaster()
    rc.params.Line = { threshold: 0.15 }
    rc.setFromCamera(mouse, this.camera)
    const lines = [...this.wires.values()].map(w => w.line)
    if (!lines.length) return false
    const hits  = rc.intersectObjects(lines)
    if (hits.length) {
      const connId = hits[0].object.userData.connId
      if (connId) this._removeWireMesh(connId)
      return true
    }
    return false
  }

  // ── Internal helpers ───────────────────────────────────────────────────────

  _startDrag(fromSphere) {
    this._dragging    = true
    this._fromSphere  = fromSphere

    const from = new THREE.Vector3()
    fromSphere.getWorldPosition(from)
    // Give the preview an initial non-degenerate shape (tiny arch above the pin)
    // so TubeGeometry never receives a zero-length curve on the first update frame.
    const cp = buildWireControlPoints(from, from.clone().add(new THREE.Vector3(0, 0, 0.01)))
    const { line } = buildWireLine(cp, PREVIEW_COLOR)
    line.material.transparent = true
    line.material.opacity = 0.55
    this.scene.add(line)
    this._previewLine = line
    this._previewMid.copy(from)
    this._refreshPins()   // dragging makes every pin an eligible target → show them
  }

  _finishWire(toSphere) {
    const fromId = this._fromSphere.userData.pinId
    const toId   = toSphere.userData.pinId
    const connId = `${fromId}→${toId}`

    // Avoid duplicates
    if (!this.wires.has(connId)) {
      const color = new THREE.Color(wireStyle(connId, { fromPinId: fromId, toPinId: toId }).color).getHex()
      this._createWireMesh(connId, this._fromSphere, toSphere, color)
      if (this.onWireCreated) this.onWireCreated(fromId, toId, connId)
    }

    this._cancelDrag()
  }

  _createWireMesh(connId, fromSphere, toSphere, color) {
    const from = new THREE.Vector3()
    const to   = new THREE.Vector3()
    fromSphere.getWorldPosition(from)
    toSphere.getWorldPosition(to)

    const controlPoints = buildWireControlPoints(from, to)
    const { line } = buildWireLine(controlPoints, color)
    line.userData.connId = connId
    this.scene.add(line)

    // Bend handle sphere (shown on hover)
    const handleMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x444444,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
    const handleSphere = new THREE.Mesh(
      new THREE.SphereGeometry(HANDLE_RADIUS, 10, 10),
      handleMat
    )
    handleSphere.position.copy(controlPoints[1])
    handleSphere.userData.isWireHandle = true
    handleSphere.userData.connId       = connId
    this.scene.add(handleSphere)

    this.wires.set(connId, {
      line, handleSphere, controlPoints,
      fromSphere,
      toSphere,
      color,
      handleDragged: false,
      handleOffset:  null,
    })
  }

  /**
   * Make the 3D wires mirror electronicsStore.connections — the single wiring
   * state. Wires created in Pick a Pin / the Workbench appear in 3D, removed or
   * re-pointed ones update, colours follow the shared role/override colour.
   * Called by App whenever the connection list (or the set of parts) changes.
   */
  syncFromStore(connections) {
    if (!this.scene) return
    if (!SHOW_3D_WIRES) {
      for (const connId of [...this.wires.keys()]) this._removeWireMesh(connId, { silent: true })
      return
    }
    for (const [connId, w] of [...this.wires]) {
      const c = connections[connId]
      // Gone from the store, re-pointed, or a part was rebuilt/removed → drop the mesh.
      if (!c || this.pinSpheres.get(c.fromPinId) !== w.fromSphere || this.pinSpheres.get(c.toPinId) !== w.toSphere) {
        this._removeWireMesh(connId, { silent: true })
      }
    }
    for (const [connId, c] of Object.entries(connections)) {
      const color = new THREE.Color(wireStyle(connId, c).color).getHex()
      const w = this.wires.get(connId)
      if (w) {
        if (w.color !== color) { w.color = color; w.line.material.color?.setHex(color) }
        continue
      }
      const a = this.pinSpheres.get(c.fromPinId), b = this.pinSpheres.get(c.toPinId)
      if (a && b) this._createWireMesh(connId, a, b, color)
    }
  }

  _cancelDrag() {
    if (this._previewLine) {
      this.scene.remove(this._previewLine)
      this._previewLine.geometry.dispose()
      this._previewLine.material.dispose()
      this._previewLine = null
    }
    this._dragging   = false
    this._fromSphere = null
    this._refreshPins()   // drag ended → return pins to their reveal-state baseline
  }

  _removeWireMesh(connId, { silent = false } = {}) {
    const w = this.wires.get(connId)
    if (!w) return
    this.scene.remove(w.line)
    this.scene.remove(w.handleSphere)
    w.line.geometry.dispose()
    w.line.material.dispose()
    w.handleSphere.geometry.dispose()
    w.handleSphere.material.dispose()
    this.wires.delete(connId)
    if (!silent && this.onWireRemoved) this.onWireRemoved(connId)
  }

  removeWire(connId) {
    this._removeWireMesh(connId)
  }

  clearAll() {
    for (const connId of [...this.wires.keys()]) this._removeWireMesh(connId)
    this.pinSpheres.clear()
  }

  // ── Raycasting ─────────────────────────────────────────────────────────────

  _raycastPins(mouse) {
    const rc = new THREE.Raycaster()
    rc.params.Points = { threshold: 0.3 }
    rc.setFromCamera(mouse, this.camera)
    // Only hidden-until-needed pins that are currently active can be targeted.
    const spheres = Array.from(this.pinSpheres.values()).filter(s => this._pinActive(s))
    const hits    = rc.intersectObjects(spheres)
    return hits.length > 0 ? hits[0].object : null
  }

  _raycastHandles(mouse) {
    const rc      = new THREE.Raycaster()
    const handles = [...this.wires.values()].map(w => w.handleSphere)
    if (!handles.length) return null
    rc.setFromCamera(mouse, this.camera)
    const hits = rc.intersectObjects(handles)
    return hits.length > 0 ? hits[0].object.userData.connId : null
  }

  _raycastGroundPlane(mouse, fromSphere) {
    const fp = new THREE.Vector3()
    fromSphere.getWorldPosition(fp)
    return this._raycastPlane(mouse, fp)
  }

  _raycastPlane(mouse, referencePoint) {
    const rc     = new THREE.Raycaster()
    rc.setFromCamera(mouse, this.camera)
    // Horizontal plane at reference Y
    const plane  = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(referencePoint?.y ?? 0))
    const target = new THREE.Vector3()
    rc.ray.intersectPlane(plane, target)
    return target.lengthSq() > 0 ? target : null
  }

  _getMouse(event, bounds) {
    return new THREE.Vector2(
      ((event.clientX - bounds.left)  / bounds.width)  * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    )
  }

  // ── Hover visuals ──────────────────────────────────────────────────────────

  _setHoveredPin(sphere) {
    const id = sphere?.userData.pinId ?? null
    if (id === this._hoveredPinId) return
    // Un-hover previous → restore to its reveal-state baseline (hidden = 0)
    if (this._hoveredPinId) {
      const prev = this.pinSpheres.get(this._hoveredPinId)
      const on   = SHOW_PIN_VISUALS && (prev ? this._pinActive(prev) : false)
      if (prev) {
        prev.material.opacity = on ? PIN_BASE_OPACITY : 0
        prev.material.emissive.set(0x000000)
        prev.scale.setScalar(1)
      }
      const prevLabel = this.pinLabels.get(this._hoveredPinId)
      if (prevLabel) prevLabel.material.opacity = on ? LABEL_BASE_OPACITY : 0
    }
    // Hover new — highlight only when connector visuals are enabled (kept invisible otherwise)
    if (sphere) {
      sphere.material.opacity = SHOW_PIN_VISUALS ? 1.0 : 0
      sphere.material.emissive.set(SHOW_PIN_VISUALS ? PIN_COLOR_HOVER : 0x000000)
      sphere.scale.setScalar(SHOW_PIN_VISUALS ? 1.6 : 1)
      const label = this.pinLabels.get(id)
      if (label) label.material.opacity = SHOW_PIN_VISUALS ? 1.0 : 0
    }
    this._hoveredPinId = id
  }

  _setHoveredHandle(connId) {
    if (connId === this._hoveredHandle) return
    // Un-hover previous
    if (this._hoveredHandle) {
      const w = this.wires.get(this._hoveredHandle)
      if (w) w.handleSphere.material.opacity = 0
    }
    // Hover new
    if (connId) {
      const w = this.wires.get(connId)
      if (w) w.handleSphere.material.opacity = 0.85
    }
    this._hoveredHandle = connId
  }

  // ── Wire color by pin type ─────────────────────────────────────────────────

  _wireColor(fromSphere, toSphere) {
    const types = [fromSphere.userData.pinType, toSphere.userData.pinType]
    if (types.includes('gnd'))   return 0x222222
    if (types.includes('power')) return 0xee2222
    if (types.includes('pwm'))   return 0xff8800
    return 0xffcc00
  }

  get isDragging() { return this._dragging || this._draggingHandle }

  // Returns true if the pointer is over any interactive wire element (pin or handle).
  // Called from the Viewport's capture-phase native listener to block OrbitControls.
  isInteractiveAt(event, bounds) {
    const mouse = this._getMouse(event, bounds)
    return this._raycastPins(mouse) !== null || this._raycastHandles(mouse) !== null
  }

  // Public cancel — useful for Escape key or mouseLeave
  cancelDrag() { this._cancelDrag() }
}

export const wireManager = new WireManager()
