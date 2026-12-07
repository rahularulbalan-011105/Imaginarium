import { useState, useRef, useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { v4 as uuidv4 } from 'uuid'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { objectManager } from '../managers/ObjectManager.js'
import { onModelLoaded } from '../utils/modelLoader.js'
import { ELEC_TYPES, pinRole, wireStyle, isDuplicate, friendlyPin, ROLE_COLORS, ROLE_LABEL } from '../utils/wiring.js'
import { spreadParts } from '../utils/spreadParts.js'
import { finishWiringPart } from '../utils/wiringFinish.js'
import ConnectionMenu from './ConnectionMenu.jsx'
import Icon from './ui/IconClassic.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// Wiring view — the CAD parts themselves, laid flat and seen straight from above.
// Each part is a render copy of its live CAD mesh (shared geometry + materials,
// same id and size); its pins are the mesh's own pin points. Models that stand
// upright in CAD are laid on their back here; of the CAD rotation only the turn
// about the vertical is kept. Nothing here moves the design: dragging a part saves
// `obj.wiringOffset` (wiring view only), and a wire runs straight between the
// points placed on it, saved as `connection.route`.
// 2D coords here are the ground plane: x = scene X, y = scene Z.
// ─────────────────────────────────────────────────────────────────────────────

// Models whose face looks along +Z (standing up); all others already face +Y.
const UPRIGHT = new Set([
  'arduino', 'ultrasonic', 'dht11', 'ir_sensor', 'ldr_sensor', 'led', 'buzzer', 'ping_sensor',
  'capacitor', 'polarized_capacitor', 'inductor', 'potentiometer', 'slideswitch', 'light_bulb', 'rgb_led',
  'regulator_lm317', 'regulator_lm7805', 'n_mosfet', 'p_mosfet', 'npn_transistor', 'pnp_transistor', 'tmp36',
  'ambient_light_sensor', 'photodiode', 'photoresistor', 'tilt_sensor', 'ir_receiver', 'flex_sensor',
  'function_generator', 'oscilloscope', 'power_supply', 'diode', 'zener_diode', 'resistor',
])
const LAY_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)
// Parts that are hard to recognise dead flat get a slight 3D turn (tipped towards
// the viewer, then swung to show one side).
const TURN_3D = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.55, 0))
// A servo seen from its shaft end is just a thin bar: roll it onto its side so the
// label face, mounting tabs and horn shaft show, with the lead still pointing down.
const SERVO_SIDE = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 1.13))
const ANGLED = { capacitor: TURN_3D, diode: TURN_3D, zener_diode: TURN_3D, resistor: TURN_3D, servo: SERVO_SIDE, servo_cr: SERVO_SIDE }

const ZMIN = 4, ZMAX = 600          // px per scene unit (1 su = 1 cm)
const clampZoom = (s) => Math.min(ZMAX, Math.max(ZMIN, s))
const NO_OFFSET = { x: 0, z: 0 }
const ROLE_DOT = { power: ROLE_COLORS.power, gnd: ROLE_COLORS.gnd, signal: '#f97316' }
const WIRE_COLORS = [
  ['#ef4444', 'Red'], ['#1f2937', 'Black'], ['#f97316', 'Orange'], ['#eab308', 'Yellow'],
  ['#22c55e', 'Green'], ['#14b8a6', 'Turquoise'], ['#3b82f6', 'Blue'], ['#a855f7', 'Purple'],
  ['#ec4899', 'Pink'], ['#92400e', 'Brown'], ['#9ca3af', 'Grey'], ['#ffffff', 'White'],
]
const BEND = 14                     // px radius of a rounded bend
const MAGNET = 16                   // px: this close to a pin counts as on it
function polyPath(pts) {
  let d = `M ${pts[0].x} ${pts[0].y}`
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]
    const toward = (q) => {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1, k = Math.min(BEND, len / 2) / len
      return `${p.x + (q.x - p.x) * k} ${p.y + (q.y - p.y) * k}`
    }
    d += ` L ${toward(pts[i - 1])} Q ${p.x} ${p.y} ${toward(pts[i + 1])}`
  }
  const end = pts[pts.length - 1]
  return `${d} L ${end.x} ${end.y}`
}

let savedView = null                // camera survives leaving and re-opening
let savedIds = new Set()            // the parts it was looking at
let gl = null                       // one renderer for the app's lifetime (shared geometry stays cached)

function wiringRenderer() {
  if (gl) return gl
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 0.88     // flat-on boards wash out at 1.0
  // Supersample (at least 2×, even on 1× screens) so silkscreen text and pins stay
  // crisp. Cheap here: this view only repaints when something changes.
  renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio * 1.5, 2), 3))
  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  scene.environmentIntensity = 0.55
  // Seen straight down, glossy faces would mirror the rooms ceiling light and
  // wash out, so the room is tipped on its side.
  scene.environmentRotation.set(Math.PI / 2, 0, 0)
  const sun = new THREE.DirectionalLight(0xfff6ea, 1.9)
  sun.position.set(14, 26, -10)
  const parts = new THREE.Group()
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd9dde6, 0.75), sun, parts)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2000)
  Object.assign(renderer.domElement.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' })
  gl = { renderer, scene, camera, parts }
  return gl
}

// Editor helpers that live inside a part's mesh but aren't the part.
const isOverlay = (n) => n.userData.isPinSphere || n.userData.isPinLabel || n.userData.isPatchMesh ||
  n.userData.isAttachMarker || n.userData.isSelectionOutline

// Copy a mesh tree without overlays or other parts mounted inside it.
function copyTree(node, others) {
  const ud = node.userData
  node.userData = {}                // clone() would JSON-copy it (may hold object refs)
  const copy = node.clone(false)
  node.userData = ud
  for (const child of node.children) {
    if (!isOverlay(child) && !others.has(child)) copy.add(copyTree(child, others))
  }
  return copy
}

// Anisotropic filtering keeps the print on board textures readable.
function sharpenTextures(mesh) {
  const max = wiringRenderer().renderer.capabilities.getMaxAnisotropy()
  mesh.traverse(n => {
    for (const m of [n.material].flat()) {
      if (m?.map && m.map.anisotropy < max) { m.map.anisotropy = max; m.map.needsUpdate = true }
    }
  })
}

function readPart(obj, others) {
  const root = objectManager.getMesh(obj.id)
  if (!root) return null
  root.updateWorldMatrix(true, true)
  const mesh = copyTree(root, others)
  root.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale)
  const yaw = new THREE.Euler().setFromQuaternion(mesh.quaternion, 'YXZ').y
  mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  if (UPRIGHT.has(obj.type)) mesh.quaternion.multiply(LAY_DOWN)
  if (ANGLED[obj.type]) mesh.quaternion.multiply(ANGLED[obj.type])
  mesh.position.y = 0
  mesh.updateMatrixWorld(true)
  const toPart = root.matrixWorld.clone().invert()
  mesh.userData.partId = obj.id
  sharpenTextures(mesh)
  finishWiringPart(obj.type, mesh)
  const pins = []
  const v = new THREE.Vector3()
  const walk = (n) => {
    if (n !== root && others.has(n)) return
    if (n.userData.isPinSphere && n.userData.componentId === obj.id) {
      n.getWorldPosition(v).applyMatrix4(toPart).applyMatrix4(mesh.matrixWorld)
      pins.push({ name: n.userData.pinName, label: n.userData.pinLabel ?? n.userData.pinName, x: v.x, y: v.z })
    }
    n.children.forEach(walk)
  }
  walk(root)
  // A servo lead's wires sit closer together than a pin box is wide (more so rolled
  // on its side): fan the three boxes out about their middle so each is clickable.
  if (ANGLED[obj.type] === SERVO_SIDE && pins.length === 3) {
    const cx = (pins[0].x + pins[1].x + pins[2].x) / 3, cy = (pins[0].y + pins[1].y + pins[2].y) / 3
    const gap = Math.max(...pins.map(p => Math.hypot(p.x - cx, p.y - cy)))
    const k = Math.max(1, 0.2 / (gap || 0.2))
    for (const p of pins) { p.x = cx + (p.x - cx) * k; p.y = cy + (p.y - cy) * k }
  }
  const box = new THREE.Box3().setFromObject(mesh)
  return { id: obj.id, name: obj.name, mesh, base: mesh.position.clone(), box, pins }
}

export default function WiringView({ onClose }) {
  const objects     = useSceneStore(s => s.objects)
  const connections = useElectronicsStore(s => s.connections)
  const addWire     = useElectronicsStore(s => s.addWireConnection)
  const updateWire  = useElectronicsStore(s => s.updateWireConnection)
  const removeWire  = useElectronicsStore(s => s.removeWireConnection)
  const { snapshot } = useHistory()

  const surfRef = useRef(null)
  const drag    = useRef(null)      // { type:'part'|'wire'|'pan'|'segment'|'point', … }
  const [parts, setParts]       = useState([])
  const [loadTick, setLoadTick] = useState(0)
  const [size, setSize]         = useState({ w: 0, h: 0 })
  const [view, setViewState]    = useState(() => savedView ?? { cx: 0, cz: 0, s: 40 })
  const [moving, setMoving]     = useState(null)   // { id, x, z } offset while dragging a part
  const [draft, setDraft]       = useState(null)   // { fromPinId, route[], cursor }
  const [selWire, setSelWire]   = useState(null)
  const [hoverPin, setHoverPin] = useState(null)   // pinId
  const [menu, setMenu]         = useState(null)
  const [reconnect, setReconnect] = useState(null)
  // Parts not yet placed by hand are spread so none hides under another. Worked out
  // from the CAD positions alone, so dragging one part never shifts the rest.
  const auto = useMemo(() => spreadParts(parts.map(p => ({ id: p.id, minX: p.box.min.x, maxX: p.box.max.x, minZ: p.box.min.z, maxZ: p.box.max.z }))), [parts])

  const setView = (v) => setViewState(prev => (savedView = typeof v === 'function' ? v(prev) : v))

  useEffect(() => onModelLoaded(() => setLoadTick(t => t + 1)), [])

  // Copy the CAD meshes (a frame later, so the 3D view has applied store changes).
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const others = new Set(objectManager.getAllMeshes())
      setParts(objects.filter(o => ELEC_TYPES.has(o.type)).map(o => readPart(o, others)).filter(Boolean))
    })
    return () => cancelAnimationFrame(frame)
  }, [objects, loadTick])

  const offsetOf = (id) => moving?.id === id ? moving : objects.find(o => o.id === id)?.wiringOffset ?? auto.get(id) ?? NO_OFFSET

  useEffect(() => {
    const el = surfRef.current
    el.prepend(wiringRenderer().renderer.domElement)
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => { ro.disconnect(); gl.parts.clear(); gl.renderer.domElement.remove() }
  }, [])

  // Draw.
  useEffect(() => {
    if (!gl || !size.w || !size.h) return
    const { renderer, scene, camera } = gl
    gl.parts.clear()
    for (const p of parts) {
      const o = offsetOf(p.id)
      p.mesh.position.set(p.base.x + o.x, p.base.y, p.base.z + o.z)
      gl.parts.add(p.mesh)
    }
    const hw = size.w / 2 / view.s, hh = size.h / 2 / view.s
    Object.assign(camera, { left: -hw, right: hw, top: hh, bottom: -hh })
    camera.up.set(0, 0, -1)
    camera.position.set(view.cx, 1000, view.cz)
    camera.lookAt(view.cx, 0, view.cz)
    camera.updateProjectionMatrix()
    renderer.setSize(size.w, size.h)
    renderer.render(scene, camera)
  }, [parts, view, size, moving, objects, auto, loadTick])   // eslint-disable-line react-hooks/exhaustive-deps

  // camera plane (x, y) → screen px
  const toScreen = (p) => ({ x: (p.x - view.cx) * view.s + size.w / 2, y: (p.y - view.cz) * view.s + size.h / 2 })
  const local = (e) => { const r = surfRef.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const toWorld = (e) => { const p = local(e); return { x: view.cx + (p.x - size.w / 2) / view.s, y: view.cz + (p.y - size.h / 2) / view.s } }

  const pinMap = new Map()          // pinId → { x, y, part, pin }
  for (const p of parts) {
    const o = offsetOf(p.id)
    for (const pin of p.pins) pinMap.set(`${p.id}:${pin.name}`, { x: pin.x + o.x, y: pin.y + o.z, part: p, pin })
  }
  const pathOf = (c) => {
    const a = pinMap.get(c.fromPinId), b = pinMap.get(c.toPinId)
    return a && b ? [{ x: a.x, y: a.y }, ...(c.route ?? []), { x: b.x, y: b.y }] : null
  }

  const fit = () => {
    if (!size.w || !parts.length) return
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const p of parts) {
      const o = offsetOf(p.id)
      x0 = Math.min(x0, p.box.min.x + o.x); x1 = Math.max(x1, p.box.max.x + o.x)
      z0 = Math.min(z0, p.box.min.z + o.z); z1 = Math.max(z1, p.box.max.z + o.z)
    }
    for (const c of Object.values(connections)) for (const q of c.route ?? []) {
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.y); z1 = Math.max(z1, q.y)
    }
    setView({ cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, s: clampZoom(Math.min((size.w - 64) / (x1 - x0 || 1), (size.h - 64) / (z1 - z0 || 1))) })
  }
  // Frame the design on first opening, and again when it is a different project.
  useEffect(() => {
    if (!parts.length || !size.w) return
    if (!savedView || !parts.some(p => savedIds.has(p.id))) fit()
    savedIds = new Set(parts.map(p => p.id))
  }, [parts, size])   // eslint-disable-line react-hooks/exhaustive-deps

  const zoomAt = (f, sx, sy) => setView(v => {
    const s = clampZoom(v.s * f), dx = sx - size.w / 2, dy = sy - size.h / 2
    return { s, cx: v.cx + dx / v.s - dx / s, cz: v.cz + dy / v.s - dy / s }
  })

  const wheel = useRef(null)
  wheel.current = (e) => {
    e.preventDefault()
    const p = local(e)
    const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50)
    if (e.ctrlKey || e.metaKey || mouseWheel) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y)
    else setView(v => ({ ...v, cx: v.cx + e.deltaX / v.s, cz: v.cz + e.deltaY / v.s }))
  }
  useEffect(() => {
    const el = surfRef.current
    const on = (e) => wheel.current(e)
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  }, [])

  useEffect(() => { if (selWire && !connections[selWire]) setSelWire(null) }, [connections, selWire])

  // ── wiring ────────────────────────────────────────────────────────────────
  const finish = (toPinId) => {
    if (!draft) return
    const from = draft.fromPinId
    if (from !== toPinId && !isDuplicate(connections, from, toPinId)) {
      const id = uuidv4()
      addWire(from, toPinId, id, draft.route.length ? { route: draft.route } : undefined)
      snapshot('wire')
      setSelWire(id)
    }
    setDraft(null)
  }
  const deleteWire = (id) => {
    objectManager.removeWire?.(id)
    removeWire(id)
    snapshot('delete wire')
    setSelWire(null)
  }

  // The pin closest to the pointer, if one is within reach.
  const pinAt = (e, skip) => {
    const m = local(e)
    let best = null, near = MAGNET
    for (const [id, p] of pinMap) {
      if (id === skip) continue
      const q = toScreen(p), d = Math.hypot(q.x - m.x, q.y - m.y)
      if (d < near) { near = d; best = id }
    }
    return best
  }

  // Which CAD part is under the pointer?
  const pickPart = (e) => {
    const p = local(e)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((p.x / size.w) * 2 - 1, 1 - (p.y / size.h) * 2), gl.camera)
    let n = ray.intersectObjects(gl.parts.children, true).find(h => h.object.visible)?.object
    while (n && !n.userData.partId) n = n.parent
    if (n) return n.userData.partId
    // Thin parts (LED legs, wires) are easy to miss: fall back to the part's screen box.
    const w = toWorld(e)
    return parts.find(q => {
      const o = offsetOf(q.id), x = w.x - o.x, z = w.y - o.z
      return x >= q.box.min.x && x <= q.box.max.x && z >= q.box.min.z && z <= q.box.max.z
    })?.id ?? null
  }

  const onSurfaceDown = (e) => {
    surfRef.current.focus({ preventScroll: true })
    if (drag.current || e.button === 2) return
    const near = e.button === 0 ? pinAt(e, draft?.fromPinId) : null
    if (near) { pinDown(near)(e); return }
    if (draft && e.button === 0) {                     // drawing: click = bend here
      const w = toWorld(e)
      setDraft(d => ({ ...d, route: [...d.route, { x: w.x, y: w.y }] }))
      return
    }
    setSelWire(null)
    const id = e.button === 0 ? pickPart(e) : null
    if (id) {
      const w = toWorld(e), o = offsetOf(id)
      drag.current = { type: 'part', id, from: w, o, moved: false }
    } else drag.current = { type: 'pan', sx: e.clientX, sy: e.clientY, v: view }
  }

  const onMove = (e) => {
    const d = drag.current
    if (d?.type === 'pan') { setView({ ...d.v, cx: d.v.cx - (e.clientX - d.sx) / d.v.s, cz: d.v.cz - (e.clientY - d.sy) / d.v.s }); return }
    const w = toWorld(e)
    if (d?.type === 'part') {
      d.moved = true
      d.last = { x: d.o.x + w.x - d.from.x, z: d.o.z + w.y - d.from.y }
      setMoving({ id: d.id, ...d.last })
    } else if (d?.type === 'segment' || d?.type === 'point') {
      // Pulling a wire makes a new point there; pulling a point moves it.
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return
      const route = [...d.route]
      route.splice(d.index, d.type === 'point' || d.moved ? 1 : 0, { x: w.x, y: w.y })
      d.moved = true
      d.route = route
      updateWire(d.connId, { route })
    } else if (d?.type === 'wire' && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6) d.moved = true
    const near = d?.type === 'segment' || d?.type === 'point' || d?.type === 'part' ? null : pinAt(e, draft?.fromPinId)
    setHoverPin(near)
    if (draft) {
      const t = near ? pinMap.get(near) : w
      setDraft(dr => dr && { ...dr, cursor: { x: t.x, y: t.y } })
    }
  }

  const onUp = (e) => {
    const d = drag.current; drag.current = null
    // Dragged from a pin: letting go near another pin connects them; letting go
    // anywhere else keeps the wire in hand, to carry on by clicking.
    if (d?.type === 'wire' && d.moved && e?.type === 'mouseup') {
      const near = pinAt(e, d.from)
      if (near) finish(near)
    }
    if (d?.type === 'part' && d.moved) {
      useSceneStore.getState().updateObject(d.id, { wiringOffset: d.last })
      setMoving(null)
      snapshot('move part (wiring view)')
    }
    if ((d?.type === 'segment' || d?.type === 'point') && d.moved) snapshot('route wire')
  }

  const pinDown = (pinId) => (e) => {
    e.stopPropagation(); surfRef.current.focus({ preventScroll: true })
    if (e.button !== 0) return
    if (reconnect) {
      const c = connections[reconnect.connId]
      const other = reconnect.end === 'fromPinId' ? c?.toPinId : c?.fromPinId
      if (c && pinId !== other && !isDuplicate(connections, pinId, other)) { updateWire(reconnect.connId, { [reconnect.end]: pinId }); snapshot('reconnect wire') }
      setReconnect(null)
      return
    }
    if (draft) { finish(pinId); return }
    const p = pinMap.get(pinId)
    drag.current = { type: 'wire', from: pinId, sx: e.clientX, sy: e.clientY, moved: false }
    setSelWire(null)
    setDraft({ fromPinId: pinId, route: [], cursor: { x: p.x, y: p.y } })
  }
  const pinUp = (pinId) => (e) => {
    e.stopPropagation()
    const d = drag.current
    if (d?.type !== 'wire') { onUp(e); return }
    drag.current = null
    if (pinId !== d.from) finish(pinId)                 // drag pin → pin
  }

  // `index` = where in the route a point sits (or would be inserted).
  const bendDown = (type, connId, index) => (e) => {
    if (draft || e.button !== 0) return
    e.stopPropagation(); surfRef.current.focus({ preventScroll: true })
    setSelWire(connId)
    drag.current = { type, connId, index, route: connections[connId].route ?? [], sx: e.clientX, sy: e.clientY, moved: false }
  }
  const removePoint = (connId, index) => (e) => {
    e.stopPropagation()
    const route = connections[connId].route.filter((_, i) => i !== index)
    updateWire(connId, { route: route.length ? route : undefined })
    snapshot('remove wire point')
  }

  const onKey = (e) => {
    const stop = () => { e.preventDefault(); e.stopPropagation() }
    if (e.key === 'Escape') { stop(); if (draft) setDraft(null); else if (reconnect) setReconnect(null); else setSelWire(null); return }
    if (draft && e.key === 'Backspace') { stop(); setDraft(d => d.route.length ? { ...d, route: d.route.slice(0, -1) } : null); return }
    if (selWire && (e.key === 'Delete' || e.key === 'Backspace')) { stop(); deleteWire(selWire); return }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === '+' || e.key === '=') { stop(); zoomAt(1.2, size.w / 2, size.h / 2) }
    else if (e.key === '-' || e.key === '_') { stop(); zoomAt(1 / 1.2, size.w / 2, size.h / 2) }
    else if (e.key === 'f' || e.key === 'F') { stop(); fit() }
  }

  const connList = Object.entries(connections)
  const sel = selWire ? connections[selWire] : null
  const hp = hoverPin ? pinMap.get(hoverPin) : null
  const dot = Math.max(5, Math.min(20, view.s * 0.16))
  const grid = view.s * (view.s < 20 ? 5 : 1)
  const origin = toScreen({ x: 0, y: 0 })

  return (
    <div className="absolute inset-0 flex flex-col" style={{ background: 'rgb(var(--g-950))' }}>
      <div className="flex items-center gap-3 px-4 h-11 shrink-0" style={{ background: 'rgb(var(--g-900))', borderBottom: '1px solid rgb(var(--g-700) / 0.55)' }}>
        <span className="flex items-center gap-1.5 text-sm font-bold" style={{ color: 'rgb(var(--g-100))' }}>
          <span style={{ color: 'rgb(var(--a-600))' }}><Icon name="zap" size={15} /></span> Wiring
        </span>
        <span className="text-[11px] truncate min-w-0 flex-1" style={{ color: 'rgb(var(--g-400))' }}>
          {reconnect ? 'Click the new pin for this wire (Esc to cancel)'
            : draft ? 'Click to bend the wire · click a pin to finish · Backspace removes a point · Esc cancels'
            : 'Click a pin to start a wire · drag a part to move it · drag a wire to bend it · scroll to zoom'}
        </span>
        <button onClick={() => fit()} className="ui-btn" title="Zoom to fit (F)">Fit</button>
        <button onClick={onClose} className="ui-btn ui-btn-primary">Done</button>
      </div>

      <div
        ref={surfRef}
        className="relative flex-1 overflow-hidden select-none outline-none"
        style={{
          backgroundColor: '#ffffff',
          backgroundImage: 'linear-gradient(#e2e8f0 1px, transparent 1px), linear-gradient(90deg, #e2e8f0 1px, transparent 1px)',
          backgroundSize: `${grid}px ${grid}px`,
          backgroundPosition: `${origin.x}px ${origin.y}px`,
          cursor: draft || reconnect ? 'crosshair' : 'default',
        }}
        onMouseDown={onSurfaceDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={onUp}
        onContextMenu={(e) => { e.preventDefault(); if (draft) setDraft(null) }}
        onKeyDown={onKey}
        tabIndex={-1}
      >
        {/* The WebGL canvas with the CAD parts is prepended here. */}
        <svg className="absolute inset-0" width="100%" height="100%" style={{ pointerEvents: 'none' }}>
          {connList.map(([id, c]) => {
            const path = pathOf(c)
            if (!path) return null
            const pts = path.map(toScreen), d = polyPath(pts), st = wireStyle(id, c)
            return (
              <g key={id}>
                {id === selWire && <path d={d} fill="none" stroke="#f97316" strokeOpacity="0.35" strokeWidth="11" data-wire-glow strokeLinejoin="round" strokeLinecap="round" />}
                <path d={d} fill="none" stroke="#0f172a" strokeOpacity="0.25" strokeWidth="5.5" strokeLinejoin="round" strokeLinecap="round" />
                <path d={d} fill="none" stroke={st.color} strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
                {pts.slice(1).map((q, i) => (
                  <line key={i} x1={pts[i].x} y1={pts[i].y} x2={q.x} y2={q.y} stroke="transparent" strokeWidth="18"
                    style={{ pointerEvents: draft ? 'none' : 'stroke', cursor: 'grab' }}
                    onMouseDown={bendDown('segment', id, i)}
                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setSelWire(id); setMenu({ connId: id, x: e.clientX, y: e.clientY }) }} />
                ))}
              </g>
            )
          })}
          {draft && pinMap.has(draft.fromPinId) && (() => {
            const a = pinMap.get(draft.fromPinId)
            const d = polyPath([{ x: a.x, y: a.y }, ...draft.route, draft.cursor].map(toScreen))
            return (
              <g>
                <path d={d} fill="none" stroke="#f97316" strokeWidth="3" strokeDasharray="7 5" strokeLinejoin="round" />
                {draft.route.map(toScreen).map((q, i) => <circle key={i} cx={q.x} cy={q.y} r="5" fill="#fff" stroke="#f97316" strokeWidth="2.5" />)}
              </g>
            )
          })()}
          {/* The selected wire's bend points: drag to move, double-click to remove. */}
          {!draft && selWire && connections[selWire] && pathOf(connections[selWire]) && (connections[selWire].route ?? []).map(toScreen).map((q, i) => (
            <circle key={i} data-wire-point cx={q.x} cy={q.y} r="6" fill="#fff" stroke="#f97316" strokeWidth="2.5"
              style={{ pointerEvents: 'all', cursor: 'move' }}
              onMouseDown={bendDown('point', selWire, i)} onDoubleClick={removePoint(selWire, i)}>
              <title>Drag to move. Double-click to remove.</title>
            </circle>
          ))}
        </svg>

        {[...pinMap].map(([pinId, p]) => {
          const q = toScreen(p), hot = hoverPin === pinId
          return (
            <button key={pinId}
              onMouseDown={pinDown(pinId)} onMouseUp={pinUp(pinId)}
              aria-label={`${p.part.name} pin ${p.pin.label}`}
              className="absolute rounded-[2px]"
              style={{
                left: q.x - dot / 2, top: q.y - dot / 2, width: dot, height: dot, cursor: 'crosshair',
                background: hot ? '#22c55e' : ROLE_DOT[pinRole(p.pin.name)], border: '1px solid #fff',
                transform: hot ? 'scale(1.4)' : 'none', zIndex: hot ? 2 : 1,
                boxShadow: draft?.fromPinId === pinId ? '0 0 0 3px #22c55e' : '0 1px 2px rgb(0 0 0 / 0.4)',
              }} />
          )
        })}

        {hp && (() => {
          const q = toScreen(hp)
          return (
            <div className="absolute pointer-events-none px-2 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shadow-lg"
              style={{ left: q.x, top: q.y - 12, transform: 'translate(-50%, -100%)', background: '#0f172a', color: '#fff', zIndex: 5 }}>
              {hp.part.name}: <span className="font-mono">{hp.pin.label}</span>
              <span className="ml-1.5 font-normal" style={{ color: '#94a3b8' }}>{ROLE_LABEL[pinRole(hp.pin.name)]}</span>
            </div>
          )
        })()}

        {parts.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center text-sm pointer-events-none" style={{ color: '#64748b' }}>
            Add electronics (Arduino, motors, sensors…) from Electronics to wire them here.
          </div>
        )}

        {sel && !menu && (
          <div className="absolute top-3 right-3 w-64 rounded-2xl p-3 shadow-2xl" style={{ background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-700) / 0.6)', zIndex: 6 }}
            onMouseDown={(e) => e.stopPropagation()}>
            <div className="text-[11px] font-medium truncate" style={{ color: 'rgb(var(--g-100))' }}>{friendlyPin(sel.fromPinId, objects)}</div>
            <div className="text-[11px] truncate mb-3" style={{ color: 'rgb(var(--g-400))' }}>→ {friendlyPin(sel.toPinId, objects)}</div>
            <div className="flex flex-wrap gap-1.5 mb-3">
              <button onClick={() => { updateWire(selWire, { color: undefined }); snapshot('wire colour') }}
                className="h-6 px-2 rounded-full text-[10px] font-semibold border"
                style={{ borderColor: sel.color ? 'rgb(var(--g-700))' : 'rgb(var(--a-600))', color: 'rgb(var(--g-400))' }}>Auto</button>
              {WIRE_COLORS.map(([c, name]) => (
                <button key={c} onClick={() => { updateWire(selWire, { color: c }); snapshot('wire colour') }} title={name} aria-label={`${name} wire`}
                  className="w-6 h-6 rounded-full"
                  style={{ background: c, boxShadow: sel.color === c ? '0 0 0 2px rgb(var(--g-900)), 0 0 0 4px rgb(var(--a-600))' : '0 0 0 1px rgb(0 0 0 / 0.25)' }} />
              ))}
            </div>
            <div className="flex gap-1.5">
              <button className="ui-btn flex-1 !px-1" disabled={!sel.route?.length}
                onClick={() => { updateWire(selWire, { route: undefined }); snapshot('reset wire route') }}>Straighten</button>
              <button className="ui-btn flex-1 !px-1" style={{ color: '#dc2626' }} onClick={() => deleteWire(selWire)} title="Delete wire (Del)">Delete</button>
            </div>
          </div>
        )}
      </div>

      {menu && <ConnectionMenu {...menu} onClose={() => setMenu(null)} onReconnect={(connId, end) => setReconnect({ connId, end })} />}
    </div>
  )
}
