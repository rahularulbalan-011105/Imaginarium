import { useEffect, useRef, useState, useCallback } from 'react'
import * as THREE from 'three'
import { sceneManager } from '../managers/SceneManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { keepAboveFloor } from '../managers/floor.js'
import { beginBondResize, refitBondResize } from '../managers/bondCarry.js'
import { resizeWeaponFromScale } from '../managers/weaponResize.js'
import { isRealSize } from '../managers/HandlesManager.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useGameStore } from '../stores/gameStore.js'
import { useCombatStore } from '../stores/combatStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { layoutDimensions, LABEL_H } from '../utils/dimensionLayout.js'

const fmt = v => v.toFixed(2)
// Wide enough for the whole value plus " cm" on one line.
const labelWidth = v => Math.max(56, (fmt(v).length + 3) * 7 + 10)

// Floating panels over the 3D view that the labels must not sit under.
const PANELS = '.topbar, .trix-tray, [data-component-popup], [data-viewcube], [data-testid="weight-meter"], [data-dim-avoid]'
function panelRects(canvas) {
  const c = canvas.getBoundingClientRect()
  return [...document.querySelectorAll(PANELS)].flatMap(el => {
    if (el.getAttribute('aria-hidden') === 'true' || el.style.visibility === 'hidden') return []
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return []
    return [{ left: Math.round(r.left - c.left), top: Math.round(r.top - c.top), right: Math.round(r.right - c.left), bottom: Math.round(r.bottom - c.top) }]
  })
}

// Only measure what is actually drawn: a hidden object (or one inside a hidden
// parent, or detached from the scene) has no on-screen body, so its box would
// float over empty space.
function isShown(mesh) {
  let n = mesh
  while (n) {
    if (!n.visible) return false
    if (n === sceneManager.scene) return true
    n = n.parent
  }
  return false
}

function getActualSize(mesh) {
  if (mesh.isMesh && mesh.geometry) {
    // Geometry bounds only change when the vertices do — recomputing O(vertices)
    // every frame was pure waste. Keyed on the position attribute's version so
    // in-place edits (bend, fillet…) still refresh it.
    const g = mesh.geometry, ver = g.attributes.position?.version ?? 0
    if (!g.boundingBox || g.userData.__bbVer !== ver) { g.computeBoundingBox(); g.userData.__bbVer = ver }
    const ls = mesh.geometry.boundingBox.getSize(new THREE.Vector3())
    return new THREE.Vector3(
      ls.x * Math.abs(mesh.scale.x),
      ls.y * Math.abs(mesh.scale.y),
      ls.z * Math.abs(mesh.scale.z),
    )
  }
  // Group (e.g. a GLB motor): measure its own body, EXCLUDING attached props
  // (a wheel attached to the motor is a child, but isn't part of the motor).
  return objectManager.worldBoxExcludingAttached(mesh).getSize(new THREE.Vector3())
}

function LabelBox({ left, top, width, height, radius, axis, val, editAxis, draftVal, onStartEdit, onDraftChange, onApply, onCancel }) {
  const isEditing = editAxis === axis
  return (
    <div
      style={{
        position: 'absolute',
        left,
        top,
        width,
        height,
        background: isEditing ? '#1d4ed8' : 'white',
        border: `1px solid ${isEditing ? '#60a5fa' : '#cbd5e1'}`,
        borderRadius: radius,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: '0 1px 3px rgba(0,0,0,.12)',
        cursor: 'text',
        pointerEvents: 'auto',
        zIndex: 10,
        transition: 'background 0.1s',
      }}
      title="Click to edit"
      onClick={() => !isEditing && onStartEdit(axis, val)}
    >
      {isEditing ? (
        <input
          autoFocus
          type="number"
          value={draftVal}
          onChange={e => onDraftChange(e.target.value)}
          onBlur={e => onApply(axis, e.target.value)}
          onKeyDown={e => {
            e.stopPropagation()
            if (e.key === 'Enter') onApply(axis, draftVal)
            if (e.key === 'Escape') onCancel()
          }}
          style={{
            width: '100%',
            height: '100%',
            background: 'transparent',
            border: 'none',
            outline: 'none',
            color: 'white',
            fontSize: 11,
            fontFamily: "ui-monospace,'Cascadia Code',monospace",
            fontWeight: '700',
            textAlign: 'center',
            padding: '0 3px',
          }}
        />
      ) : (
        <span
          style={{
            fontSize: 11.5,
            fontFamily: "ui-monospace,'Cascadia Code',monospace",
            fontWeight: '600',
            color: '#0f172a',
            userSelect: 'none',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          {fmt(val)}<span style={{ fontWeight: 400, color: '#64748b' }}> cm</span>
        </span>
      )}
    </div>
  )
}

export default function DimensionOverlay() {
  const rawSelectedId = useSceneStore(s => s.selectedId)
  const updateObject = useSceneStore(s => s.updateObject)
  // Dimensions are an editing aid — never shown while a simulation, battle or arena runs.
  const simActive    = useUiStore(s => s.simActive)
  const resizing     = useUiStore(s => s.transformMode === 'handles')
  const battleActive = useGameStore(s => s.battleActive)
  const arenaActive  = useCombatStore(s => s.arenaActive)
  const realSize = useSceneStore(s => { const o = s.objects.find(x => x.id === s.selectedId); return !!o && isRealSize(o) })
  const selectedId = (simActive || battleActive || arenaActive || realSize) ? null : rawSelectedId
  const { snapshot } = useHistory()

  const [d, setD]           = useState(null)
  const rafRef              = useRef(null)
  const [editAxis, setEditAxis] = useState(null)
  const [draftVal, setDraftVal] = useState('')

  useEffect(() => {
    // Change detection: the overlay only needs recomputing when the object, the
    // camera or the canvas size changed. Previously it re-measured and called
    // setD() with a fresh object every frame (a 60 fps React re-render).
    const lastKey = new Float64Array(16 + 16 + 16 + 2)
    let hasKey = false, lastD = null, lastGeo = null
    setD(null)   // drop the previous selection's box — the new tick only sets on change
    const setIfChanged = (next) => {
      const same = next === lastD || (next && lastD &&
        Math.abs(next.x0 - lastD.x0) < 0.5 && Math.abs(next.x1 - lastD.x1) < 0.5 &&
        Math.abs(next.y0 - lastD.y0) < 0.5 && Math.abs(next.y1 - lastD.y1) < 0.5 &&
        next.W === lastD.W && next.H === lastD.H && next.panels === lastD.panels &&
        next.size.equals(lastD.size))
      if (!same) { lastD = next; setD(next) }
    }
    const unchanged = (mesh, cam, W, H) => {
      const a = mesh.matrixWorld.elements, b = cam.matrixWorld.elements, c = cam.projectionMatrix.elements
      let same = hasKey
      for (let i = 0; i < 16; i++) {
        if (lastKey[i] !== a[i]) { same = false; lastKey[i] = a[i] }
        if (lastKey[16 + i] !== b[i]) { same = false; lastKey[16 + i] = b[i] }
        if (lastKey[32 + i] !== c[i]) { same = false; lastKey[32 + i] = c[i] }
      }
      if (lastKey[48] !== W || lastKey[49] !== H) { same = false; lastKey[48] = W; lastKey[49] = H }
      // A parametric rebuild (wheel diameter, gear teeth…) swaps the geometry
      // without moving the mesh — treat that as a change too.
      // (A Group, e.g. the wheel, has no .geometry — it bumps userData.shapeVersion.)
      const geoKey = mesh.geometry ?? mesh.userData.shapeVersion
      if (geoKey !== lastGeo) { same = false; lastGeo = geoKey }
      hasKey = true
      return same
    }
    const tick = () => {
      rafRef.current = requestAnimationFrame(tick)

      if (!selectedId || !sceneManager.camera || !sceneManager.renderer) {
        setIfChanged(null); return
      }
      const mesh = objectManager.getMesh(selectedId)
      if (!mesh || !isShown(mesh)) { setIfChanged(null); return }

      mesh.updateMatrixWorld(true)
      const dom0 = sceneManager.renderer.domElement
      // Panels open, close and get dragged without the camera moving.
      const obstacles = panelRects(dom0)
      const panels = JSON.stringify(obstacles)
      const same3d = unchanged(mesh, sceneManager.camera, dom0.clientWidth, dom0.clientHeight)
      if (same3d && (!lastD || lastD.panels === panels)) return

      const size = getActualSize(mesh)

      const wb = objectManager.worldBoxExcludingAttached(mesh)
      const dom = sceneManager.renderer.domElement
      const W = dom.clientWidth, H = dom.clientHeight

      const proj = v => {
        const p = v.clone().project(sceneManager.camera)
        if (p.z < -1 || p.z > 1) return null
        return [(p.x + 1) / 2 * W, (-p.y + 1) / 2 * H]
      }

      if (wb.isEmpty()) { setIfChanged(null); return }
      const { min: mn, max: mx } = wb
      const pts = [
        [mn.x,mn.y,mn.z],[mx.x,mn.y,mn.z],[mx.x,mx.y,mn.z],[mn.x,mx.y,mn.z],
        [mn.x,mn.y,mx.z],[mx.x,mn.y,mx.z],[mx.x,mx.y,mx.z],[mn.x,mx.y,mx.z],
      ].map(([x,y,z]) => proj(new THREE.Vector3(x,y,z))).filter(Boolean)

      if (pts.length < 4) { setIfChanged(null); return }

      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
      const x0 = Math.min(...xs), x1 = Math.max(...xs)
      const y0 = Math.min(...ys), y1 = Math.max(...ys)

      if (x1 - x0 < 24 || y1 - y0 < 24) { setIfChanged(null); return }

      setIfChanged({ size, x0, x1, y0, y1, W, H, obstacles, panels })
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current) }
  }, [selectedId])

  const applyDimension = useCallback((axis, valStr) => {
    const obj = useSceneStore.getState().objects.find(o => o.id === selectedId)
    if (!obj || !d) { setEditAxis(null); return }

    const newSize = parseFloat(valStr)
    if (!isFinite(newSize) || newSize <= 0.001) { setEditAxis(null); return }

    const currentSize = axis === 'x' ? d.size.x : axis === 'y' ? d.size.y : d.size.z
    if (currentSize <= 0.001) { setEditAxis(null); return }

    const scaleFactor = newSize / currentSize
    const mesh = objectManager.getMesh(obj.id)
    // The labels measure along the WORLD axes; a turned part (every attached
    // part is turned to face its partner) must be stretched along its own
    // axis that points that way, not its own axis of the same name.
    let own = axis
    if (mesh) {
      const q = mesh.getWorldQuaternion(new THREE.Quaternion())
      const w = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[axis]
      let best = -1
      for (const [k, v] of [['x', new THREE.Vector3(1, 0, 0)], ['y', new THREE.Vector3(0, 1, 0)], ['z', new THREE.Vector3(0, 0, 1)]]) {
        const dot = Math.abs(v.applyQuaternion(q).dot(w))
        if (dot > best) { best = dot; own = k }
      }
    }
    const newScale = { ...obj.scale, [own]: obj.scale[own] * scaleFactor }

    // A part of an imported weapon: the whole weapon resizes, evenly.
    if (resizeWeaponFromScale(obj.id, newScale)) { snapshot(); setEditAxis(null); return }
    // Parts attached to it stay touching it (not pushed apart or sunk in).
    const bondSnap = beginBondResize(obj.id)
    updateObject(obj.id, { scale: newScale })
    if (mesh) { mesh.scale.set(newScale.x, newScale.y, newScale.z); mesh.updateMatrixWorld(true) }
    refitBondResize(bondSnap)
    keepAboveFloor(obj.id)
    snapshot()
    setEditAxis(null)
  }, [selectedId, d, updateObject, snapshot])

  const handleStartEdit = (axis, val) => {
    setEditAxis(axis)
    setDraftVal(String(val.toFixed(3)))
  }

  if (!d) return null

  const { size, W, H, obstacles } = d
  const widths = { x: labelWidth(size.x), y: labelWidth(size.y), z: labelWidth(size.z) }
  const { x0, x1, y0, y1, topY, botY, rgtX, labels } = layoutDimensions({ box: d, W, H, widths, obstacles, gap: resizing ? 54 : undefined })
  const EL  = 10
  const LR = 4

  const labelProps = {
    height: LABEL_H, radius: LR,
    editAxis, draftVal,
    onStartEdit: handleStartEdit,
    onDraftChange: setDraftVal,
    onApply: applyDimension,
    onCancel: () => setEditAxis(null),
  }

  return (
    <div className="absolute inset-0" style={{ pointerEvents: 'none' }}>
      {/* Dimension lines — still pointer-events-none */}
      <svg
        className="absolute inset-0"
        style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
      >
        <defs>
          <marker id="dimA" markerWidth="7" markerHeight="5.4" refX="6.5" refY="2.7" orient="auto">
            <polygon points="0,0 7,2.7 0,5.4" fill="#1e293b" />
          </marker>
          <marker id="dimAr" markerWidth="7" markerHeight="5.4" refX="0.5" refY="2.7" orient="auto">
            <polygon points="7,0 0,2.7 7,5.4" fill="#1e293b" />
          </marker>
        </defs>

        {/* Width (X) — top */}
        <line x1={x0} y1={y0} x2={x0} y2={topY - EL} stroke="#94a3b8" strokeWidth="0.75" />
        <line x1={x1} y1={y0} x2={x1} y2={topY - EL} stroke="#94a3b8" strokeWidth="0.75" />
        <line x1={x0+1} y1={topY} x2={x1-1} y2={topY} stroke="#1e293b" strokeWidth="1.5" markerStart="url(#dimAr)" markerEnd="url(#dimA)" />
        <text x={Math.max(10, x0-4)} y={topY-2} textAnchor="end" fontSize="9" fill="#64748b" fontFamily="sans-serif">W</text>

        {/* Height (Y) — right */}
        <line x1={x1} y1={y0} x2={rgtX+EL} y2={y0} stroke="#94a3b8" strokeWidth="0.75" />
        <line x1={x1} y1={y1} x2={rgtX+EL} y2={y1} stroke="#94a3b8" strokeWidth="0.75" />
        <line x1={rgtX} y1={y0+1} x2={rgtX} y2={y1-1} stroke="#1e293b" strokeWidth="1.5" markerStart="url(#dimAr)" markerEnd="url(#dimA)" />
        <text x={rgtX-4} y={Math.max(10, y0-2)} textAnchor="end" fontSize="9" fill="#64748b" fontFamily="sans-serif">H</text>

        {/* Depth (Z) — bottom */}
        <line x1={x0} y1={y1} x2={x0} y2={botY+EL} stroke="#94a3b8" strokeWidth="0.75" />
        <line x1={x1} y1={y1} x2={x1} y2={botY+EL} stroke="#94a3b8" strokeWidth="0.75" />
        <line x1={x0+1} y1={botY} x2={x1-1} y2={botY} stroke="#475569" strokeWidth="1.5" strokeDasharray="4,2" markerStart="url(#dimAr)" markerEnd="url(#dimA)" />
        <text x={Math.max(10, x0-4)} y={botY+2} textAnchor="end" fontSize="9" fill="#94a3b8" fontFamily="sans-serif">D</text>
      </svg>

      {/* Clickable label boxes (HTML so they can hold <input>) */}
      <LabelBox {...labelProps} {...labels.x} axis="x" val={size.x} />
      <LabelBox {...labelProps} {...labels.y} axis="y" val={size.y} />
      <LabelBox {...labelProps} {...labels.z} axis="z" val={size.z} />
    </div>
  )
}
