import { useState, useRef, useEffect } from 'react'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { sceneManager } from '../managers/SceneManager.js'
import { sliceByScreenPolyline } from '../utils/sliceTool.js'
import { loadCSG } from '../utils/csgLib.js'
import { showAttachToast } from '../managers/attach.js'
import { bendHandle, bendTo, svgPath, samplePath } from '../utils/slicePath.js'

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

  // The shape can be deselected or deleted while the tool is open: close it.
  useEffect(() => {
    if (selectedId) return
    setSliceTool(false)
    showAttachToast('Select the object to slice first.')
  }, [selectedId, setSliceTool])

  const apply = async () => {
    setErr(null)
    if (pts.length < 2) { setErr('Draw a line across the shape (add at least 2 points).'); return }
    const r = containerRef.current.getBoundingClientRect()
    const screenPts = samplePath(pts).map(p => ({ x: p.x + r.left, y: p.y + r.top }))
    await loadCSG()   // CSG engine loads on demand
    try {
      const res = sliceByScreenPolyline(selectedId, screenPts, sceneManager.camera, r)
      if (res?.error === 'crosses') { setErr('The line crosses itself (or its ends would) — make the curve gentler or move a point.'); return }
      if (!res) { setErr('Cut failed — make sure the line crosses right through the shape.'); return }
      const base = useSceneStore.getState().objects.find(o => o.id === selectedId)
      const name = base?.name ?? 'Piece'
      // Pieces stay what the source was: a sliced hole is still two holes.
      const keep = { isHole: !!base?.isHole, material: base?.material ?? 'standard' }
      for (const [suffix, piece] of [['A', res.pieceA], ['B', res.pieceB]]) {
        const made = addCSGObject(`${name}_${suffix}`, piece.geometryJSON, piece.color, piece.position)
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
          <path d={path} fill="none" stroke="#ef4444" strokeWidth="2.5" strokeDasharray="7 4" />
        )}
        {pts.slice(0, -1).map((p, i) => {
          const h = bendHandle(p, pts[i + 1])
          return (
            <rect
              key={`bend-${i}`}
              x={h.x - 5} y={h.y - 5} width="10" height="10" transform={`rotate(45 ${h.x} ${h.y})`}
              fill={p.bend ? '#ef4444' : '#ffffff'} stroke="#ef4444" strokeWidth="2"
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
            fill="#ffffff" stroke="#ef4444" strokeWidth="2.5"
            style={{ cursor: 'grab' }}
            onPointerDown={startDrag(i, false)}
            onDoubleClick={onPtDelete(i)}
          />
        ))}
      </svg>

      {/* Controls — same bottom-centre toast as the other tool modes */}
      <div className="absolute bottom-10 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 pl-4 pr-1.5 py-1.5 rounded-lg text-[12px] text-white"
        style={{ background: 'rgba(31,41,55,0.94)', boxShadow: '0 6px 20px rgba(0,0,0,0.18)' }}>
        <span>Click to draw the cut line. Drag a diamond to curve it; drag a dot to move it, double-click to remove.</span>
        <button onClick={apply}    className="h-7 px-3 rounded-md font-semibold bg-orange-500 hover:bg-orange-600 text-white">Slice</button>
        <button onClick={clearAll} className="h-7 px-3 rounded-md font-semibold bg-white/10 hover:bg-white/20">Clear</button>
        <button onClick={exit}     className="h-7 px-3 rounded-md font-semibold bg-white/10 hover:bg-white/20">Done</button>
      </div>

      {err && (
        <div className="absolute bottom-[88px] left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-lg text-[12px] text-white pointer-events-none"
          style={{ background: '#b91c1c' }}>
          {err}
        </div>
      )}
    </div>
  )
}
