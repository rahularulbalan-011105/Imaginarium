import { useEffect, useRef, useState } from 'react'
import { strokeToOutline } from '../utils/shapes3d.js'
import { useOverlay } from './ui/overlay.js'
import Sheet from './ui/Sheet.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// Scribble (Tinkercad's freehand shape): draw one closed outline with the mouse,
// finger or pen; it becomes a solid extruded to the chosen thickness.
// ─────────────────────────────────────────────────────────────────────────────
export default function ScribblePad({ onDone, onCancel }) {
  useOverlay('scribble', true)
  const canvas = useRef(null)
  const [pts, setPts] = useState([])
  const [drawing, setDrawing] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    const c = canvas.current, ctx = c?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.strokeStyle = '#f97316'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round'
    ctx.beginPath()
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    if (!drawing && pts.length > 2) ctx.closePath()
    ctx.stroke()
  }, [pts, drawing])

  const at = (e) => {
    const r = canvas.current.getBoundingClientRect()
    return [((e.clientX - r.left) / r.width) * canvas.current.width, ((e.clientY - r.top) / r.height) * canvas.current.height]
  }
  const down = (e) => { e.currentTarget.setPointerCapture?.(e.pointerId); setError(null); setDrawing(true); setPts([at(e)]) }
  const move = (e) => { if (drawing) setPts(p => [...p, at(e)]) }
  const up = () => setDrawing(false)
  const done = () => {
    const outline = strokeToOutline(pts)
    if (!outline) { setError('Draw one line all the way around the shape.'); return }
    onDone(outline)
  }

  return (
    <Sheet title="Draw a shape" text="Draw one outline. It closes by itself." onClose={onCancel}
      foot={<>
        <button className="pop-btn mr-auto" onClick={() => setPts([])}>Clear</button>
        <button className="pop-btn" onClick={onCancel}>Cancel</button>
        <button className="pop-btn pop-btn-primary" onClick={done}>Create shape</button>
      </>}>
      <canvas ref={canvas} width={400} height={300}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
        className="w-full mt-3 rounded-xl touch-none cursor-crosshair" style={{ background: 'rgb(var(--g-800))', aspectRatio: '4 / 3' }} />
      {error && <div className="pop-error mt-2" role="alert">{error}</div>}
    </Sheet>
  )
}
