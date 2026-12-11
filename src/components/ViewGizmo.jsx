import { useEffect, useRef, useState, memo } from 'react'
import * as THREE from 'three'
import { sceneManager } from '../managers/SceneManager.js'
import Icon from './ui/Icon.jsx'
import { GLASS, glassStyle } from './ui/surfaces.js'
import { useAnyOverlay } from './ui/overlay.js'
import { Z } from './ui/zIndex.js'

// ─────────────────────────────────────────────────────────────────────────────
// ViewGizmo — an interactive View Cube pinned to the viewport's top-right corner.
// The cube turns with the camera. Dragging it turns the view all the way round
// (sceneManager.orbitBy); clicking a side snaps to it (setView). A pop-out grid
// lists all six sides + Home (isometric).
// ─────────────────────────────────────────────────────────────────────────────

const VIEWS = [
  { key: 'top',    label: 'Top' },
  { key: 'front',  label: 'Front' },
  { key: 'right',  label: 'Right' },
  { key: 'back',   label: 'Back' },
  { key: 'left',   label: 'Left' },
  { key: 'bottom', label: 'Bottom' },
]

const v3 = (x, y, z) => new THREE.Vector3(x, y, z)
// Each side: outward normal + the directions its label reads (right, up).
const FACES = [
  { view: 'front',  label: 'Front',  n: v3(0, 0, 1),  r: v3(1, 0, 0),  u: v3(0, 1, 0),  fill: '#eef1f5' },
  { view: 'back',   label: 'Back',   n: v3(0, 0, -1), r: v3(-1, 0, 0), u: v3(0, 1, 0),  fill: '#eef1f5' },
  { view: 'right',  label: 'Right',  n: v3(1, 0, 0),  r: v3(0, 0, -1), u: v3(0, 1, 0),  fill: '#e2e7ee' },
  { view: 'left',   label: 'Left',   n: v3(-1, 0, 0), r: v3(0, 0, 1),  u: v3(0, 1, 0),  fill: '#e2e7ee' },
  { view: 'top',    label: 'Top',    n: v3(0, 1, 0),  r: v3(1, 0, 0),  u: v3(0, 0, -1), fill: '#ffffff' },
  { view: 'bottom', label: 'Bottom', n: v3(0, -1, 0), r: v3(1, 0, 0),  u: v3(0, 0, 1),  fill: '#d5dbe4' },
]
const HALF = 27            // half the cube's edge, in viewBox units (0–100)
const DRAG_PX = 4          // movement beyond this is a drag, not a click
const TURN_PER_PX = 0.012  // radians — about half a turn across 260 px

/** The sides facing the viewer, projected flat for a camera orientation. */
function projectCube(quaternion) {
  const inverse = quaternion.clone().invert()
  const out = []
  for (const f of FACES) {
    const n = f.n.clone().applyQuaternion(inverse)
    if (n.z < 0.02) continue                       // turned away (or edge-on)
    const r = f.r.clone().applyQuaternion(inverse), u = f.u.clone().applyQuaternion(inverse)
    const x = 50 + n.x * HALF, y = 50 - n.y * HALF // the side's middle on screen
    const points = [[-1, 1], [1, 1], [1, -1], [-1, -1]]
      .map(([i, j]) => `${x + (r.x * i + u.x * j) * HALF},${y - (r.y * i + u.y * j) * HALF}`).join(' ')
    // `text` lays the label on the side, so it turns and foreshortens with it.
    out.push({ ...f, points, text: `matrix(${r.x} ${-r.y} ${-u.x} ${u.y} ${x} ${y})` })
  }
  return out
}

// The Home (isometric) orientation, shown until the camera exists.
const HOME_QUATERNION = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().lookAt(v3(0.62, 0.52, 0.62), v3(0, 0, 0), v3(0, 1, 0)),
)

function ViewGizmo() {
  const [label, setLabel] = useState('Perspective')
  const [faces, setFaces] = useState(() => projectCube(HOME_QUATERNION))
  const [open, setOpen] = useState(false)
  const [hover, setHover] = useState(null)
  const rafRef = useRef(null)
  // In a narrow 3D view the cube would sit on top of the toolbar (top-left),
  // so it drops below the toolbar's row instead.
  const boxRef = useRef(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const host = boxRef.current?.parentElement
    if (!host) return
    const ro = new ResizeObserver(() => setNarrow(host.clientWidth < 560))
    ro.observe(host)
    return () => ro.disconnect()
  }, [])

  // The View Cube is a passive viewport widget: whenever ANY floating overlay is
  // open (help menu, dialogs, modals, tutorial cards, …) it fades out and stops
  // receiving mouse events so the overlay always has priority. It stays mounted
  // (no layout shift) and restores automatically when the overlay closes.
  const suppressed = useAnyOverlay()

  // Poll the camera each frame so the cube and its highlight follow orbiting.
  // State only changes when the camera has actually turned.
  useEffect(() => {
    let mounted = true
    let last = ''
    const tick = () => {
      if (!mounted) return
      const l = sceneManager.getViewLabel?.()
      if (l) setLabel((prev) => (prev === l ? prev : l))
      const q = sceneManager.camera?.quaternion
      const key = q ? q.toArray().map((v) => v.toFixed(3)).join() : ''
      if (key !== last) { last = key; setFaces(projectCube(q)) }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => { mounted = false; if (rafRef.current) cancelAnimationFrame(rafRef.current) }
  }, [])

  const go = (key) => { sceneManager.setView(key); setOpen(false) }

  // Drag anywhere on the cube to turn the view. The listeners sit on the window
  // so the drag carries on after the pointer leaves the cube.
  const dragged = useRef(false)
  const stopDrag = useRef(null)
  const startDrag = (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    dragged.current = false
    const start = { x: e.clientX, y: e.clientY }
    let last = start
    const move = (ev) => {
      if (!dragged.current && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_PX) return
      dragged.current = true
      sceneManager.orbitBy((last.x - ev.clientX) * TURN_PER_PX, (last.y - ev.clientY) * TURN_PER_PX)
      last = { x: ev.clientX, y: ev.clientY }
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    stopDrag.current = up
  }
  useEffect(() => () => stopDrag.current?.(), [])
  // A drag that ends over a side must not also snap to it.
  const clickFace = (view) => { if (!dragged.current) go(view) }

  const faceFill = (f) => {
    if (hover === f.view) return '#fed7aa'
    if (label === f.label) return '#ffedd5'
    return f.fill   // lighter on top, darker at the sides, so it reads as 3D
  }

  return (
    <div
      ref={boxRef}
      data-viewcube
      className="absolute right-3 select-none flex flex-col items-end gap-1.5 pointer-events-none"
      aria-hidden={suppressed}
      style={{ top: narrow ? 72 : 12, zIndex: Z.viewCube, opacity: suppressed ? 0 : 1, transition: 'opacity 180ms ease' }}
    >
      {/* Interactive cube */}
      <div className={suppressed ? '' : 'pointer-events-auto'}>
        <div className="flex items-center gap-1">
          <svg width="92" height="92" viewBox="0 0 100 100" role="group" aria-label="View cube: drag to turn the view"
            onPointerDown={startDrag} style={{ cursor: 'grab', touchAction: 'none' }}>
            {faces.map((f) => (
              <g key={f.view}>
                <polygon
                  points={f.points}
                  style={{ fill: faceFill(f), stroke: '#9aa5b4', strokeWidth: 1.2, strokeLinejoin: 'round', transition: 'fill 150ms ease' }}
                  onMouseEnter={() => setHover(f.view)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => clickFace(f.view)}
                >
                  <title>{f.label} view (drag to turn)</title>
                </polygon>
                <text
                  transform={f.text}
                  textAnchor="middle"
                  dominantBaseline="central"
                  style={{ fontSize: 10, fontWeight: 600, fill: '#374151', pointerEvents: 'none' }}
                >
                  {f.label.toUpperCase()}
                </text>
              </g>
            ))}
          </svg>

          {/* Expand to reach every face + Home */}
          <button
            onClick={() => setOpen((o) => !o)}
            title="All views"
            className="flex items-center justify-center w-6 h-6 rounded-lg transition-colors"
            style={{ color: 'rgb(var(--g-400))' }}

          >
            <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
          </button>
        </div>

      </div>

      {/* Full quick-view grid (all six faces + Home) — hidden while suppressed */}
      {open && !suppressed && (
        <div className={`p-2 pointer-events-auto ${GLASS}`} style={glassStyle}>
          <div className="grid grid-cols-3 gap-1 mb-1">
            {VIEWS.map((v) => {
              const active = label === v.label
              return (
                <button
                  key={v.key}
                  onClick={() => go(v.key)}
                  title={`${v.label} view`}
                  className="px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors"
                  style={active
                    ? { background: 'rgb(var(--a-600) / 0.12)', color: 'rgb(var(--a-700))' }
                    : { background: 'rgb(var(--g-800))', color: 'rgb(var(--g-300))' }}
                >
                  {v.label}
                </button>
              )
            })}
          </div>
          <button
            onClick={() => go('home')}
            title="Home / isometric view"
            className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors"
            style={label === 'Perspective'
              ? { background: 'rgb(var(--a-600) / 0.12)', color: 'rgb(var(--a-700))' }
              : { background: 'rgb(var(--g-800))', color: 'rgb(var(--g-300))' }}
          >
            <Icon name="home" size={12} /> Home view
          </button>
        </div>
      )}
    </div>
  )
}

// Memoized: rendered with no props inside Viewport, which re-renders on every
// object change (mesh sync). Without this, each drag frame re-rendered it.
export default memo(ViewGizmo)
