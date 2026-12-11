import { useState, useRef, useEffect } from 'react'
import { sliceTargetProblem } from '../managers/sliceTarget.js'
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { sceneManager } from '../managers/SceneManager.js'
import { sliceByScreenPolyline } from '../utils/sliceTool.js'
import { loadCSG } from '../utils/csgLib.js'
import { showAttachToast } from '../managers/attach.js'
import { bendHandle, bendTo, svgPath, samplePath } from '../utils/slicePath.js'

// Ease the two pieces apart, square to the cut line, so the cut shows. Neither
// piece is pushed down into the floor.
const CUT_GAP = 0.3
export function openGap(a, b, screenPts, camera) {
  const first = screenPts[0], last = screenPts[screenPts.length - 1]
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1)
  const view = camera.getWorldDirection(new THREE.Vector3())
  const along = right.multiplyScalar(last.x - first.x).addScaledVector(up, first.y - last.y)   // screen y points down
  const n = new THREE.Vector3().crossVectors(view, along).normalize()
  if (n.lengthSq() < 0.5) return
  if (n.dot(new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z)) < 0) n.negate()   // n points from A to B
  const half = n.multiplyScalar(CUT_GAP / 2)
  const lift = Math.abs(half.y)
  a.x -= half.x; a.y += lift - half.y; a.z -= half.z
  b.x += half.x; b.y += lift + half.y; b.z += half.z
}

// On-canvas editable cut line for the Slice tool.
//  • click empty space → add a point (the line continues from the last point)
//  • drag any point → move it
//  • double-click a point → delete it
//  • drag the small handle in the middle of a segment → curve that segment
//  • double-click that handle → make it straight again
//  • Slice → cut the selected shape into two along the line
export default function SlicePolylineOverlay({ containerRef }) {
  const selectedId   = useSceneStore(s => s.selectedId)
  const addCSGObject = useSceneStore(s => s.addCSGObject)
  const removeObject = useSceneStore(s => s.removeObject)
  const setSliceTool = useUiStore(s => s.setSliceTool)
  const { snapshot }  = useHistory()
  // The model the tool was opened on. The cut always goes to it, never to
  // whatever happens to be selected later.
  const [targetId] = useState(() => useSceneStore.getState().selectedId)

  const [pts, setPts] = useState([])
  const [err, setErr] = useState(null)
  const drag = useRef(null)   // { i, bend } — a point, or segment i's curve handle

  const rel = (e) => {
    const r = containerRef.current.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onBgDown   = (e) => { setErr(null); setPts(p => [...p, rel(e)]) }
  const startDrag  = (i, bend) => (e) => { e.stopPropagation(); setErr(null); drag.current = { i, bend } }
  const onMove     = (e) => {
    const d = drag.current
    if (!d) return
    const p = rel(e)
    setPts(a => a.map((q, i) => {
      if (i !== d.i) return q
      return d.bend ? { ...q, bend: bendTo(q, a[i + 1], p) } : { ...q, ...p }
    }))
  }
  const onUp       = () => { drag.current = null }
  // Removing a point joins its two neighbours with a straight segment.
  const onPtDelete = (i) => (e) => {
    e.stopPropagation()
    setPts(a => a.map((q, j) => j === i - 1 ? { ...q, bend: undefined } : q).filter((_, j) => j !== i))
  }
  const onStraighten = (i) => (e) => { e.stopPropagation(); setPts(a => a.map((q, j) => j === i ? { ...q, bend: undefined } : q)) }

  const clearAll = () => { setPts([]); setErr(null) }
  const exit = () => { clearAll(); setSliceTool(false) }

  // Opened on something that can't be sliced, or the selection moved to
  // another part (or to none, or the model was deleted): close the tool.
  const objects = useSceneStore(s => s.objects)
  useEffect(() => {
    const target = objects.find(o => o.id === targetId)
    const problem = sliceTargetProblem(target)
    if (!problem && selectedId === targetId) return
    clearAll(); setSliceTool(false)
    if (!selectedId || selectedId === targetId) { showAttachToast(problem); return }
    const now = objects.find(o => o.id === selectedId)
    showAttachToast(sliceTargetProblem(now)
      ? `Slice closed. ${sliceTargetProblem(now)}`
      : 'Slice closed: it works on the model you opened it on. Press Slice again to slice this one.')
  }, [selectedId, targetId, objects, setSliceTool])

  const apply = async () => {
    setErr(null)
    if (pts.length < 2) { setErr('Draw a line across the shape (add at least 2 points).'); return }
    const problem = sliceTargetProblem(useSceneStore.getState().objects.find(o => o.id === targetId))
    if (problem || useSceneStore.getState().selectedId !== targetId) { setErr(problem ?? 'Select the model to slice.'); return }
    const r = containerRef.current.getBoundingClientRect()
    const screenPts = samplePath(pts).map(p => ({ x: p.x + r.left, y: p.y + r.top }))
    await loadCSG()   // CSG engine loads on demand
    try {
      const res = sliceByScreenPolyline(targetId, screenPts, sceneManager.camera, r)
      if (res?.error === 'crosses') { setErr('The line crosses itself (or its ends would) — make the curve gentler or move a point.'); return }
      if (!res) { setErr('Cut failed — make sure the line crosses right through the shape.'); return }
      const base = useSceneStore.getState().objects.find(o => o.id === targetId)
      const name = base?.name ?? 'Piece'
      // Pieces stay what the source was: a sliced hole is still two holes.
      const keep = { isHole: !!base?.isHole, material: base?.material ?? 'standard' }
      openGap(res.pieceA.position, res.pieceB.position, screenPts, sceneManager.camera)
      for (const [suffix, piece] of [['A', res.pieceA], ['B', res.pieceB]]) {
        const made = addCSGObject(`${name}_${suffix}`, piece.geometryJSON, piece.color, piece.position, undefined, undefined, undefined, base)
        useSceneStore.getState().updateObject(made.id, keep)
      }
      removeObject(base.id)
      snapshot()
      exit()
    } catch (e) {
      console.error('[slice]', e)
      setErr('Cut error: ' + (e?.message ?? e))
    }
  }

  const path = svgPath(pts)

  return (
    <div className="absolute inset-0 z-40">
      <svg
        className="absolute inset-0 w-full h-full"
        style={{ cursor: 'crosshair' }}
        onPointerDown={onBgDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={onUp}
      >
        {pts.length > 1 && (
          <path d={path} fill="none" stroke="#f97316" strokeWidth="2.5" strokeDasharray="7 4" />
        )}
        {pts.slice(0, -1).map((p, i) => {
          const h = bendHandle(p, pts[i + 1])
          return (
            <rect
              key={`bend-${i}`}
              x={h.x - 5} y={h.y - 5} width="10" height="10" transform={`rotate(45 ${h.x} ${h.y})`}
              fill={p.bend ? '#f97316' : '#ffffff'} stroke="#f97316" strokeWidth="2"
              style={{ cursor: 'move' }}
              onPointerDown={startDrag(i, true)}
              onDoubleClick={onStraighten(i)}
            >
              <title>Drag to curve this line. Double-click to straighten.</title>
            </rect>
          )
        })}
        {pts.map((p, i) => (
          <circle
            key={i}
            cx={p.x} cy={p.y} r="7"
            fill="#ffffff" stroke="#f97316" strokeWidth="2.5"
            style={{ cursor: 'grab' }}
            onPointerDown={startDrag(i, false)}
            onDoubleClick={onPtDelete(i)}
          />
        ))}
      </svg>

      {/* Controls — same bottom-centre toast as the other tool modes */}
      <div className="hud absolute bottom-10 left-1/2 -translate-x-1/2 z-20 w-max max-w-[92%]"
        >
        <span>Click to draw the cut line, then press Slice.</span>
        <button onClick={apply}    className="hud-btn hud-btn-primary">Slice</button>
        <button onClick={clearAll} className="hud-btn">Clear</button>
        <button onClick={exit}     className="hud-btn">Cancel</button>
      </div>

      {err && (
        <div className="hud hud-error absolute bottom-[96px] left-1/2 -translate-x-1/2 z-20 pointer-events-none w-max max-w-[92%]"
          >
          {err}
        </div>
      )}
    </div>
  )
}
