import { useState, useRef, useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { v4 as uuidv4 } from 'uuid'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { objectManager } from '../managers/ObjectManager.js'
import { onModelLoaded } from '../utils/modelLoader.js'
import { ELEC_TYPES, pinRole, wireStyle, isDuplicate, friendlyPin, ROLE_LABEL, ROLE_COLORS } from '../utils/wiring.js'
import { spreadParts } from '../utils/spreadParts.js'
import { finishWiringPart } from '../utils/wiringFinish.js'
import ConnectionMenu from './ConnectionMenu.jsx'
import { useWiringHint } from '../onboarding/wiringHint.js'

// ─────────────────────────────────────────────────────────────────────────────
// Wiring view — a 3D bench of its own. The electronics are render copies of
// their live CAD meshes (shared geometry + materials, same size), standing on a
// table and seen at an angle that can be turned (left-drag empty space). Wires are 3D
// jumper cables between the parts' own pin points. Nothing here moves the
// design: dragging a part saves `obj.wiringOffset` (wiring view only), and the
// points placed on a wire are saved as `connection.route`.
// Layout coords are the table plane: x = scene X, y = scene Z; `h` is height.
// ─────────────────────────────────────────────────────────────────────────────

// Boards that stand on edge in CAD lie flat on the bench, headers up.
const LAY_FLAT = new Set(['arduino'])
const LAY_DOWN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)

const FOV = 35
const PITCH_MIN = 0.28, PITCH_MAX = 1.5
const DIST_MIN = 4, DIST_MAX = 500
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const DEFAULT_VIEW = { cx: 0, cz: 0, dist: 40, yaw: 0, pitch: 0.95 }
const NO_OFFSET = { x: 0, z: 0 }
// Pin markers: every pin shows as a small dot coloured by what it is.
const ROLE_DOT = { power: ROLE_COLORS.power, gnd: '#111827', signal: '#f97316' }
const WIRE_COLORS = [
  ['#ef4444', 'Red'], ['#1f2937', 'Black'], ['#f97316', 'Orange'], ['#eab308', 'Yellow'],
  ['#22c55e', 'Green'], ['#14b8a6', 'Turquoise'], ['#3b82f6', 'Blue'], ['#a855f7', 'Purple'],
  ['#ec4899', 'Pink'], ['#92400e', 'Brown'], ['#9ca3af', 'Grey'], ['#ffffff', 'White'],
]
// Number keys recolour the selected wire, as in Tinkercad Circuits (the resistor
// colour code: 0 black, 1 brown, 2 red … 9 white).
const KEY_COLORS = ['#1f2937', '#92400e', '#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#a855f7', '#9ca3af', '#ffffff']
const BEND = 14                     // px radius of a rounded bend (wire being drawn)
const MAGNET = 16                   // px: this close to a pin counts as on it
const WIRE_R = 0.07                 // cm: jumper wire thickness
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
let autoFramed = false              // the view is still the automatic "show everything" one
let gl = null                       // one renderer for the app's lifetime (shared geometry stays cached)

function wiringRenderer() {
  if (gl) return gl
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 0.95
  // Supersample a little so board print stays readable; this view only repaints on change.
  renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio * 1.25, 1.5), 2))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  pmrem.dispose()
  scene.environmentIntensity = 0.6
  const sun = new THREE.DirectionalLight(0xfff6ea, 1.8)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.02
  // The bench: a soft shadow catcher and a light 1 cm grid.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.ShadowMaterial({ opacity: 0.13 }))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  const grid = new THREE.GridHelper(300, 300, 0xd3dbe6, 0xe6ebf2)
  grid.position.y = -0.002
  for (const m of [grid.material].flat()) { m.transparent = true; m.opacity = 0.9; m.depthWrite = false }
  const parts = new THREE.Group()
  const wires = new THREE.Group()
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd9dde6, 0.8), sun, sun.target, ground, grid, parts, wires)
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 5000)
  Object.assign(renderer.domElement.style, { position: 'absolute', left: '0', top: '0', pointerEvents: 'none' })
  gl = { renderer, scene, camera, parts, wires, sun, wireCache: new Map() }
  return gl
}

// Point a camera at the bench from the view's angle and distance.
function placeCamera(camera, v, size) {
  camera.fov = FOV
  camera.aspect = size.w && size.h ? size.w / size.h : 1
  const cp = Math.cos(v.pitch)
  camera.position.set(v.cx + Math.sin(v.yaw) * cp * v.dist, Math.sin(v.pitch) * v.dist, v.cz + Math.cos(v.yaw) * cp * v.dist)
  camera.up.set(0, 1, 0)
  camera.lookAt(v.cx, 0, v.cz)
  camera.near = Math.max(0.05, v.dist / 200)
  camera.far = v.dist * 40 + 100
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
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

// Anisotropic filtering keeps the print on board textures readable at an angle.
function sharpenTextures(mesh) {
  const max = wiringRenderer().renderer.capabilities.getMaxAnisotropy()
  mesh.traverse(n => {
    if (n.isMesh) { n.castShadow = true; n.receiveShadow = true }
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
  // Of the CAD rotation only the turn about the vertical is kept, so every part
  // stands the right way up on the bench.
  const yaw = new THREE.Euler().setFromQuaternion(mesh.quaternion, 'YXZ').y
  mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  if (LAY_FLAT.has(obj.type)) mesh.quaternion.multiply(LAY_DOWN)
  mesh.position.y = 0
  mesh.updateMatrixWorld(true)
  const rest = new THREE.Box3().setFromObject(mesh, true)
  if (Number.isFinite(rest.min.y)) { mesh.position.y -= rest.min.y; mesh.updateMatrixWorld(true) }   // sit on the bench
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
      pins.push({ name: n.userData.pinName, label: n.userData.pinLabel ?? n.userData.pinName, x: v.x, y: v.z, h: v.y })
    }
    n.children.forEach(walk)
  }
  walk(root)
  const box = new THREE.Box3().setFromObject(mesh, true)   // precise: some parts' stored bounds are stale
  return { id: obj.id, name: obj.name, mesh, base: mesh.position.clone(), box, pins }
}

// How high a wire between two pins flies: above both, higher for longer runs.
const flyHeight = (a, b) => Math.max(a.h ?? 0, b.h ?? 0) + Math.min(0.8 + Math.hypot(a.x - b.x, a.y - b.y) * 0.08, 3)
const V3 = (p) => new THREE.Vector3(p.x, p.h ?? 0, p.y)

// Shared jumper-plug parts (a black housing where the wire leaves each pin).
const PLUG_GEO = new THREE.CylinderGeometry(0.12, 0.12, 0.55, 12)
const PLUG_MAT = new THREE.MeshStandardMaterial({ color: 0x1d1d22, roughness: 0.55 })

function buildWire(ctrl, color, selected) {
  const g = new THREE.Group()
  const curve = new THREE.CatmullRomCurve3(ctrl.map(V3), false, 'centripetal')
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(curve, Math.max(48, ctrl.length * 16), WIRE_R, 10, false),
    new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.05, emissive: selected ? 0x7c2d12 : 0x000000 }))
  tube.castShadow = true
  g.add(tube)
  if (selected) {
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(48, ctrl.length * 16), WIRE_R * 2.6, 10, false),
      new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.28, depthWrite: false })))
  }
  // Plugs sit on the pins and point along the wire as it leaves them.
  const up = new THREE.Vector3(0, 1, 0)
  for (const [p, q] of [[ctrl[0], ctrl[1]], [ctrl[ctrl.length - 1], ctrl[ctrl.length - 2]]]) {
    const a = V3(p), dir = V3(q).sub(a)
    if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0)
    dir.normalize()
    const plug = new THREE.Mesh(PLUG_GEO, PLUG_MAT)
    plug.quaternion.setFromUnitVectors(up, dir)
    plug.position.copy(a).addScaledVector(dir, 0.3)
    plug.castShadow = true
    g.add(plug)
  }
  return g
}
function disposeWire(g) {
  g.traverse(n => { if (n.isMesh && n.geometry !== PLUG_GEO) { n.geometry.dispose(); n.material.dispose() } })
}

export default function WiringView({ onClose }) {
  const objects     = useSceneStore(s => s.objects)
  const connections = useElectronicsStore(s => s.connections)
  const addWire     = useElectronicsStore(s => s.addWireConnection)
  const updateWire  = useElectronicsStore(s => s.updateWireConnection)
  const removeWire  = useElectronicsStore(s => s.removeWireConnection)
  const { snapshot } = useHistory()

  const surfRef = useRef(null)
  const drag    = useRef(null)      // { type:'part'|'wire'|'pan'|'orbit'|'segment'|'point'|'end', … }
  const orbited = useRef(false)     // the last right-drag moved the view (so it isn't a right-click)
  const pointerId = useRef(null)
  const [parts, setParts]       = useState([])
  const [loadTick, setLoadTick] = useState(0)
  const [size, setSize]         = useState({ w: 0, h: 0 })
  const [view, setViewState]    = useState(() => (savedView?.dist ? savedView : DEFAULT_VIEW))
  const [moving, setMoving]     = useState(null)   // { id, x, z } offset while dragging a part
  const [draft, setDraft]       = useState(null)   // { fromPinId, route[], cursor }
  const hint = useWiringHint()                     // lesson: the next wire's two pins + parts to zoom on
  const [selWire, setSelWire]   = useState(null)
  const [hoverPin, setHoverPin] = useState(null)   // pinId
  const [menu, setMenu]         = useState(null)
  const [reconnect, setReconnect] = useState(null)
  const [endDrag, setEndDrag]   = useState(null)   // { connId, end, cursor } while pulling a wire's end to another pin
  const [hiddenPins, setHiddenPins] = useState(() => new Set())   // pins behind a part from this angle
  const [hoverPart, setHoverPart] = useState(null)  // part under the pointer: its pin names show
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
    return () => {
      ro.disconnect(); gl.parts.clear()
      for (const g of gl.wireCache.values()) disposeWire(g)
      gl.wireCache.clear(); gl.wires.clear()
      gl.renderer.domElement.remove()
    }
  }, [])

  // The camera follows the view state on every render, so projections below match the picture.
  const G = wiringRenderer()
  placeCamera(G.camera, view, size)

  // ── geometry helpers ─────────────────────────────────────────────────────
  const local = (e) => { const r = surfRef.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const _v = new THREE.Vector3()
  const toScreen = (p) => {
    _v.set(p.x, p.h ?? 0, p.y).project(G.camera)
    return { x: (_v.x + 1) / 2 * size.w, y: (1 - _v.y) / 2 * size.h }
  }
  // Where the pointer meets the horizontal plane at height h (table plane coords).
  const planeAt = (sx, sy, h = 0, cam = G.camera) => {
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((sx / size.w) * 2 - 1, 1 - (sy / size.h) * 2), cam)
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -h), new THREE.Vector3())
    return hit ? { x: hit.x, y: hit.z, h } : null
  }
  const pointerAt = (e, h = 0) => { const p = local(e); return planeAt(p.x, p.y, h) }

  const pinMap = new Map()          // pinId → { x, y, h, part, pin }
  for (const p of parts) {
    const o = offsetOf(p.id)
    for (const pin of p.pins) pinMap.set(`${p.id}:${pin.name}`, { x: pin.x + o.x, y: pin.y + o.z, h: pin.h, part: p, pin })
  }
  // A wire's 3D shape: up out of each pin, through its route points, down into the other.
  const wire3 = (c, id) => {
    const a = pinMap.get(c.fromPinId), b = pinMap.get(c.toPinId)
    if (!a || !b) return null
    const pull = endDrag && endDrag.connId === id ? endDrag : null
    const A = pull?.end === 'fromPinId' ? pull.cursor : a, B = pull?.end === 'toPinId' ? pull.cursor : b
    const H = flyHeight(A, B)
    const route = (c.route ?? []).map(r => ({ x: r.x, y: r.y, h: H }))
    const mids = [{ x: A.x, y: A.y, h: H }, ...route, { x: B.x, y: B.y, h: H }]   // segment i = between mids[i] and mids[i+1]
    return { A: { x: A.x, y: A.y, h: A.h ?? 0 }, B: { x: B.x, y: B.y, h: B.h ?? 0 }, H, route, mids, ctrl: [{ x: A.x, y: A.y, h: A.h ?? 0 }, ...mids, { x: B.x, y: B.y, h: B.h ?? 0 }] }
  }

  const fit = (fresh = false, only = null) => {
    if (!size.w || !parts.length) return
    const some = only ? parts.filter(p => only.includes(p.id)) : parts
    if (!some.length) return
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, top = 0
    for (const p of some) {
      const o = offsetOf(p.id)
      x0 = Math.min(x0, p.box.min.x + o.x); x1 = Math.max(x1, p.box.max.x + o.x)
      z0 = Math.min(z0, p.box.min.z + o.z); z1 = Math.max(z1, p.box.max.z + o.z)
      top = Math.max(top, p.box.max.y)
    }
    if (!only) for (const c of Object.values(connections)) for (const q of c.route ?? []) {
      x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.y); z1 = Math.max(z1, q.y)
    }
    // Aim the camera straight through the middle of the bench box (tall parts
    // included), then step the distance until every corner is inside ~85% of the view.
    const v0 = fresh ? DEFAULT_VIEW : view
    const t = (top / 2) / Math.tan(v0.pitch)
    const base = { ...v0, cx: (x0 + x1) / 2 - Math.sin(v0.yaw) * t, cz: (z0 + z1) / 2 - Math.cos(v0.yaw) * t }
    const corners = []
    for (const x of [x0, x1]) for (const z of [z0, z1]) for (const y of [0, top]) corners.push(new THREE.Vector3(x, y, z))
    const cam = new THREE.PerspectiveCamera()
    let dist = Math.max(x1 - x0, z1 - z0, top, 2) * 2
    for (let i = 0; i < 8; i++) {
      placeCamera(cam, { ...base, dist }, size)
      let span = 0
      for (const c of corners) { const q = c.clone().project(cam); span = Math.max(span, Math.abs(q.x), Math.abs(q.y)) }
      dist = clamp(dist * span / 0.85, DIST_MIN, DIST_MAX)
    }
    setView(v => ({ ...(fresh ? DEFAULT_VIEW : v), cx: base.cx, cz: base.cz, dist }))
  }
  // Frame the design on first opening, and again when it is a different project.
  useEffect(() => {
    if (!parts.length || !size.w) return
    // A model that finishes loading late changes its size: frame again, unless the
    // view has been moved by hand since.
    if (hint.focus) fit(true, hint.focus)
    else if (!savedView?.dist || !parts.some(p => savedIds.has(p.id))) { fit(true); autoFramed = true }
    else if (autoFramed) fit()
    savedIds = new Set(parts.map(p => p.id))
  }, [parts, size])   // eslint-disable-line react-hooks/exhaustive-deps
  // Lesson: zoom in on the parts being wired (the eye and the Arduino).
  const focusKey = hint.focus?.join('|') ?? ''
  useEffect(() => {
    if (!focusKey || !parts.length || !size.w) return
    fit(true, hint.focus)
  }, [focusKey, parts.length, size.w])   // eslint-disable-line react-hooks/exhaustive-deps

  // Draw.
  useEffect(() => {
    if (!size.w || !size.h) return
    const { renderer, scene, camera, sun } = G
    G.parts.clear()
    const bench = new THREE.Box3()
    for (const p of parts) {
      const o = offsetOf(p.id)
      p.mesh.position.set(p.base.x + o.x, p.base.y, p.base.z + o.z)
      G.parts.add(p.mesh)
      bench.expandByPoint(new THREE.Vector3(p.box.min.x + o.x, 0, p.box.min.z + o.z))
      bench.expandByPoint(new THREE.Vector3(p.box.max.x + o.x, p.box.max.y, p.box.max.z + o.z))
    }
    // Wires: rebuilt only when their shape, colour or selection changes.
    const keep = new Set()
    for (const [id, c] of Object.entries(connections)) {
      const w = wire3(c, id)
      if (!w) continue
      const color = wireStyle(id, c).color
      const key = `${id}|${color}|${id === selWire}|${w.ctrl.map(q => `${q.x.toFixed(3)},${q.y.toFixed(3)},${q.h.toFixed(3)}`).join(';')}`
      keep.add(key)
      if (!G.wireCache.has(key)) G.wireCache.set(key, buildWire(w.ctrl, color, id === selWire))
    }
    for (const [key, g] of G.wireCache) if (!keep.has(key)) { disposeWire(g); G.wireCache.delete(key) }
    G.wires.clear()
    for (const key of keep) G.wires.add(G.wireCache.get(key))
    // Sun and its shadow box follow the bench.
    if (!bench.isEmpty()) {
      const c = bench.getCenter(new THREE.Vector3()), r = Math.max(6, bench.getSize(new THREE.Vector3()).length() / 2 + 4)
      sun.target.position.set(c.x, 0, c.z)
      sun.position.set(c.x + r * 0.6, r * 1.6, c.z + r * 0.9)
      Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.1, far: r * 5 })
      sun.shadow.camera.updateProjectionMatrix()
      sun.target.updateMatrixWorld()
    }
    placeCamera(camera, view, size)
    renderer.setSize(size.w, size.h)
    renderer.render(scene, camera)
  }, [parts, view, size, moving, objects, auto, loadTick, connections, selWire, endDrag])   // eslint-disable-line react-hooks/exhaustive-deps

  // Which pins are hidden behind a part from this angle (the back row of a chip,
  // pins under a relay…). Worked out once the view settles, not every frame.
  useEffect(() => {
    if (!size.w || !size.h) return
    const t = setTimeout(() => {
      placeCamera(G.camera, view, size)
      G.parts.updateMatrixWorld(true)
      const ray = new THREE.Raycaster(), eye = G.camera.position, v = new THREE.Vector3(), out = new Set()
      const many = new Map()
      for (const p of pinMap.values()) many.set(p.part.id, (many.get(p.part.id) ?? 0) + 1)
      for (const [id, p] of pinMap) {
        if (many.get(p.part.id) > 60) continue           // breadboard holes: too many to test, and all on top
        v.set(p.x, p.h ?? 0, p.y).sub(eye)
        const d = v.length()
        ray.set(eye, v.normalize())
        ray.far = d - 0.45                               // a pin sitting in its own socket or header isn't "hidden"
        if (ray.intersectObject(G.parts, true).some(h => h.object.isMesh && h.object.visible)) out.add(id)
      }
      setHiddenPins(prev => (prev.size === out.size && [...out].every(id => prev.has(id)) ? prev : out))
    }, 90)
    return () => clearTimeout(t)
  }, [view, size, parts, moving, objects, auto])   // eslint-disable-line react-hooks/exhaustive-deps

  // ── camera: zoom, pan, turn ───────────────────────────────────────────────
  const zoomAt = (f, sx, sy) => { autoFramed = false; setView(v => {
    const dist = clamp(v.dist / f, DIST_MIN, DIST_MAX), k = 1 - dist / v.dist
    const cam = new THREE.PerspectiveCamera(); placeCamera(cam, v, size)
    const g = planeAt(sx, sy, 0, cam)
    return g ? { ...v, dist, cx: v.cx + (g.x - v.cx) * k, cz: v.cz + (g.y - v.cz) * k } : { ...v, dist }
  }) }

  const wheel = useRef(null)
  wheel.current = (e) => {
    e.preventDefault()
    const p = local(e)
    const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50)
    if (e.ctrlKey || e.metaKey || mouseWheel) { zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y); return }
    // Two-finger scroll pans across the bench, in screen directions.
    autoFramed = false
    setView(v => {
      const ppc = size.h / (2 * v.dist * Math.tan(FOV * Math.PI / 360)) || 1
      const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw)
      return { ...v, cx: v.cx + (cy * e.deltaX + sy * e.deltaY) / ppc, cz: v.cz + (-sy * e.deltaX + cy * e.deltaY) / ppc }
    })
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
    // Lesson: a click near the pin the arrow points at lands on it, not on its neighbour.
    if (hint.pins) {
      const [hFrom, hTo] = hint.pins
      const near = (id, r) => { const p = pinMap.get(id); if (!p) return false; const q = toScreen(p); return Math.hypot(q.x - m.x, q.y - m.y) < r }
      if (skip === hFrom) {
        // Drawing the lesson's wire: it can only end on its Arduino pin. A click
        // back on the eye is ignored (no eye-to-eye wire).
        if (near(hTo, MAGNET * 4)) return hTo
        const fromPart = hFrom.split(':')[0]
        let best = null, bd = MAGNET
        for (const [id, p] of pinMap) {
          if (id.split(':')[0] === fromPart) continue
          const q = toScreen(p), d = Math.hypot(q.x - m.x, q.y - m.y)
          if (d < bd) { bd = d; best = id }
        }
        return best
      }
      if (!skip && near(hFrom, MAGNET * 3)) return hFrom
    }
    // A pin you can see wins over one behind the part at the same spot.
    let best = null, near = MAGNET
    for (const [id, p] of pinMap) {
      if (id === skip) continue
      const q = toScreen(p), d = Math.hypot(q.x - m.x, q.y - m.y) + (hiddenPins.has(id) ? MAGNET * 0.6 : 0)
      if (d < near) { near = d; best = id }
    }
    return best
  }

  // Which part is under the pointer?
  const pickPart = (e) => {
    const p = local(e)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((p.x / size.w) * 2 - 1, 1 - (p.y / size.h) * 2), G.camera)
    let n = ray.intersectObjects(G.parts.children, true).find(h => h.object.visible)?.object
    while (n && !n.userData.partId) n = n.parent
    if (n) return n.userData.partId
    // Thin parts (LED legs, leads) are easy to miss: fall back to the part's footprint.
    const w = pointerAt(e)
    if (!w) return null
    return parts.find(q => {
      const o = offsetOf(q.id), x = w.x - o.x, z = w.y - o.z
      return x >= q.box.min.x && x <= q.box.max.x && z >= q.box.min.z && z <= q.box.max.z
    })?.id ?? null
  }

  // While drawing, the wire's bends sit at this height above the start pin.
  const draftH = () => (pinMap.get(draft?.fromPinId)?.h ?? 0) + 1.4

  const onSurfaceDown = (e) => {
    surfRef.current.focus({ preventScroll: true })
    if (drag.current) return
    // Camera buttons match the main workspace: right / middle drag pans
    // (Shift / Ctrl / Cmd turns instead), Alt+left turns.
    const turn = () => { drag.current = { type: 'orbit', sx: e.clientX, sy: e.clientY, v: view, moved: false }; capture() }
    const pan = () => {
      const g0 = pointerAt(e)
      if (g0) { drag.current = { type: 'pan', g0, sx: e.clientX, sy: e.clientY, v: view, moved: false }; capture() }
    }
    if (e.button === 1 || e.button === 2) {
      e.preventDefault()                                // no middle-click autoscroll
      orbited.current = false
      if (e.shiftKey || e.ctrlKey || e.metaKey) turn(); else pan()
      return
    }
    if (e.button !== 0) return
    if (e.altKey) { turn(); return }
    const near = pinAt(e, draft?.fromPinId)
    if (near) { pinDown(near)(e); return }
    if (draft) {                                       // drawing: click = bend here
      const w = pointerAt(e, draftH())
      if (w) setDraft(d => ({ ...d, route: [...d.route, { x: w.x, y: w.y }] }))
      return
    }
    setSelWire(null)
    const id = pickPart(e)
    const g = pointerAt(e)
    if (id && g) {
      drag.current = { type: 'part', id, from: g, o: offsetOf(id), moved: false }
    } else if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
      turn()                                           // left-drag on empty space turns the view
    }
  }
  // Keep a camera drag going when the pointer leaves the bench (as OrbitControls does).
  const capture = () => { if (pointerId.current != null) surfRef.current.setPointerCapture(pointerId.current) }

  const onMove = (e) => {
    const d = drag.current
    if (d?.type === 'orbit') {
      const dx = e.clientX - d.sx, dy = e.clientY - d.sy
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      d.moved = true
      autoFramed = false
      const k = 2 * Math.PI / (size.h || 1)            // same turn speed as OrbitControls
      setView({ ...d.v, yaw: d.v.yaw - dx * k, pitch: clamp(d.v.pitch + dy * k, PITCH_MIN, PITCH_MAX) })
      return
    }
    if (d?.type === 'pan') {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return
      d.moved = true
      // Keep the bench point that was grabbed under the pointer (measured with the start camera).
      const cam = new THREE.PerspectiveCamera(); placeCamera(cam, d.v, size)
      const p = local(e), g = planeAt(p.x, p.y, 0, cam)
      if (g) { autoFramed = false; setView({ ...d.v, cx: d.v.cx - (g.x - d.g0.x), cz: d.v.cz - (g.y - d.g0.y) }) }
      return
    }
    if (d?.type === 'part') {
      const w = pointerAt(e)
      if (!w) return
      d.moved = true
      autoFramed = false
      d.last = { x: d.o.x + w.x - d.from.x, z: d.o.z + w.y - d.from.y }
      setMoving({ id: d.id, ...d.last })
    } else if (d?.type === 'segment' || d?.type === 'point') {
      // Pulling a wire makes a new point there; pulling a point moves it.
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return
      const w = pointerAt(e, d.h)
      if (!w) return
      const route = [...d.route]
      route.splice(d.index, d.type === 'point' || d.moved ? 1 : 0, { x: w.x, y: w.y })
      d.moved = true
      d.route = route
      updateWire(d.connId, { route })
    } else if (d?.type === 'end') {
      const c = connections[d.connId]
      const near = pinAt(e, c?.[d.end === 'fromPinId' ? 'toPinId' : 'fromPinId'])
      const t = near ? pinMap.get(near) : pointerAt(e, pinMap.get(c?.[d.end])?.h ?? 0)
      setHoverPin(near)
      if (t) setEndDrag({ connId: d.connId, end: d.end, cursor: { x: t.x, y: t.y, h: t.h ?? 0 } })
      return
    } else if (d?.type === 'wire' && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 6) d.moved = true
    const near = d?.type === 'segment' || d?.type === 'point' || d?.type === 'part' ? null : pinAt(e, draft?.fromPinId)
    setHoverPin(near)
    if (!d || d.type === 'wire') setHoverPart(near ? pinMap.get(near)?.part.id : pickPart(e))
    if (draft) {
      const t = near ? pinMap.get(near) : pointerAt(e, draftH())
      if (t) setDraft(dr => dr && { ...dr, cursor: { x: t.x, y: t.y, h: t.h ?? 0 } })
    }
  }

  const onUp = (e) => {
    const d = drag.current; drag.current = null
    if (d?.type === 'orbit' || d?.type === 'pan') { orbited.current = d.moved; return }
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
    // Pulled a wire's end onto another pin: the wire now goes there.
    if (d?.type === 'end') {
      const c = connections[d.connId]
      const other = d.end === 'fromPinId' ? c?.toPinId : c?.fromPinId
      const near = e?.type === 'mouseup' ? pinAt(e, other) : null
      if (c && near && near !== c[d.end] && !isDuplicate(connections, near, other)) { updateWire(d.connId, { [d.end]: near }); snapshot('reconnect wire') }
      setEndDrag(null); setHoverPin(null)
    }
  }

  const pinDown = (pinId) => (e) => {
    if (e.button !== 0) return                         // right button: let the bench turn
    e.stopPropagation(); e.preventDefault(); surfRef.current.focus({ preventScroll: true })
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
    setDraft({ fromPinId: pinId, route: [], cursor: { x: p.x, y: p.y, h: p.h } })
  }
  const pinUp = (pinId) => (e) => {
    e.stopPropagation()
    const d = drag.current
    if (d?.type !== 'wire') { onUp(e); return }
    drag.current = null
    if (pinId !== d.from) finish(pinId)                 // drag pin → pin
  }

  // `index` = where in the route a point sits (or would be inserted).
  const bendDown = (type, connId, index, h) => (e) => {
    if (draft || e.button !== 0) return
    e.stopPropagation(); surfRef.current.focus({ preventScroll: true })
    setSelWire(connId)
    drag.current = { type, connId, index, h, route: connections[connId].route ?? [], sx: e.clientX, sy: e.clientY, moved: false }
  }
  const endDown = (connId, end) => (e) => {
    if (draft || e.button !== 0) return
    e.stopPropagation(); surfRef.current.focus({ preventScroll: true })
    drag.current = { type: 'end', connId, end }
  }
  // Double-click a wire to put a bend point there (then drag it).
  const addPoint = (connId, index, h) => (e) => {
    e.stopPropagation()
    const w = pointerAt(e, h)
    if (!w) return
    const route = [...(connections[connId].route ?? [])]
    route.splice(index, 0, { x: w.x, y: w.y })
    updateWire(connId, { route })
    setSelWire(connId)
    snapshot('add wire point')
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
    if (selWire && /^[0-9]$/.test(e.key)) { stop(); updateWire(selWire, { color: KEY_COLORS[+e.key] }); snapshot('wire colour'); return }
    if (e.key === '+' || e.key === '=') { stop(); zoomAt(1.2, size.w / 2, size.h / 2) }
    else if (e.key === '-' || e.key === '_') { stop(); zoomAt(1 / 1.2, size.w / 2, size.h / 2) }
    else if (e.key === 'f' || e.key === 'F') { stop(); fit() }
  }

  const connList = Object.entries(connections)
  const sel = selWire ? connections[selWire] : null
  const selShape = sel ? wire3(sel, selWire) : null
  const hp = hoverPin ? pinMap.get(hoverPin) : null
  const ppc = size.h / (2 * view.dist * Math.tan(FOV * Math.PI / 360)) || 1   // screen px per cm at the centre
  const dot = clamp(ppc * 0.2, 10, 18)              // the click area around a pin
  // Pins that already carry a wire show that wire's colour.
  const wiredColor = new Map()
  for (const [id, c] of connList) {
    const col = wireStyle(id, c).color
    wiredColor.set(c.fromPinId, col); wiredColor.set(c.toPinId, col)
  }
  // Dense parts (breadboards) get smaller dots so the holes stay readable.
  const pinCount = new Map()
  for (const p of pinMap.values()) pinCount.set(p.part.id, (pinCount.get(p.part.id) ?? 0) + 1)

  return (
    <div className="absolute inset-0 flex flex-col" style={{ background: 'rgb(var(--g-950))' }}>
      <div className="flex items-center gap-3 px-4 h-11 shrink-0" style={{ background: 'rgb(var(--g-900))', borderBottom: '1px solid rgb(var(--g-700) / 0.55)' }}>
        <span className="flex items-center gap-1.5 text-sm font-bold" style={{ color: 'rgb(var(--g-100))' }}>
          Wiring
        </span>
        <span className="text-[13px] truncate min-w-0 flex-1" style={{ color: 'rgb(var(--g-400))', fontFamily: "'Trebuchet MS', 'Segoe UI', 'Helvetica Neue', sans-serif" }}>
          {reconnect ? 'Click the new pin for this wire (Esc to cancel)'
            : draft ? 'Click to bend the wire · click a pin to finish · Backspace removes a point · Esc cancels'
            : endDrag ? 'Let go on a pin to move this end of the wire'
            : 'Click a pin to start a wire · drag a part to move it · drag empty space to turn · right-drag to pan · scroll to zoom'}
        </span>
        <button onClick={() => fit(true)} className="ui-btn" title="Show everything (F)">Fit</button>
        <button onClick={onClose} className="ui-btn ui-btn-primary">Done</button>
      </div>

      <div
        ref={surfRef}
        className="relative flex-1 overflow-hidden select-none outline-none"
        style={{
          outline: 'none',   // the bench takes keys (colour, Delete); no focus frame around it
          background: 'linear-gradient(#f4f7fb, #ffffff 70%)',
          cursor: draft || reconnect ? 'crosshair' : drag.current?.type === 'orbit' ? 'grabbing' : 'default',
        }}
        onPointerDown={(e) => { pointerId.current = e.pointerId }}
        onMouseDown={onSurfaceDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={onUp}
        onContextMenu={(e) => { e.preventDefault(); if (draft && !orbited.current) setDraft(null) }}
        onKeyDown={onKey}
        tabIndex={-1}
      >
        {/* The WebGL canvas with the parts and wires is prepended here. */}
        <svg className="absolute inset-0" width="100%" height="100%" style={{ pointerEvents: 'none' }}>
          {/* Invisible grab lines along each wire: drag to bend, double-click to add a point, right-click for more. */}
          {connList.map(([id, c]) => {
            const w = wire3(c, id)
            if (!w) return null
            const pts = w.mids.map(toScreen)
            return (
              <g key={id}>
                {pts.slice(1).map((q, i) => (
                  <line key={i} x1={pts[i].x} y1={pts[i].y} x2={q.x} y2={q.y} stroke="transparent" strokeWidth="16"
                    style={{ pointerEvents: draft ? 'none' : 'stroke', cursor: 'grab' }}
                    onMouseDown={bendDown('segment', id, i, w.H)}
                    onDoubleClick={addPoint(id, i, w.H)}
                    onContextMenu={(e) => {
                      e.preventDefault(); e.stopPropagation()
                      if (orbited.current) return
                      setSelWire(id); setMenu({ connId: id, x: e.clientX, y: e.clientY })
                    }} />
                ))}
              </g>
            )
          })}
          {draft && pinMap.has(draft.fromPinId) && (() => {
            const a = pinMap.get(draft.fromPinId), h = draftH()
            const pts = [a, { x: a.x, y: a.y, h }, ...draft.route.map(r => ({ ...r, h })), draft.cursor].map(toScreen)
            return (
              <g>
                <path d={polyPath(pts)} fill="none" stroke="#f97316" strokeWidth="3" strokeDasharray="7 5" strokeLinejoin="round" />
                {pts.slice(2, -1).map((q, i) => <circle key={i} cx={q.x} cy={q.y} r="5" fill="#fff" stroke="#f97316" strokeWidth="2.5" />)}
              </g>
            )
          })()}
          {/* The selected wire's ends: drag one onto another pin to move that end. */}
          {!draft && selShape && [['fromPinId', selShape.A], ['toPinId', selShape.B]].map(([end, q]) => {
            const s2 = toScreen(q)
            return (
              <circle key={end} data-wire-end cx={s2.x} cy={s2.y} r="6.5" fill="#fff" stroke="#0f172a" strokeWidth="2"
                style={{ pointerEvents: 'all', cursor: 'grab' }} onMouseDown={endDown(selWire, end)}>
                <title>Drag onto another pin to move this end</title>
              </circle>
            )
          })}
          {/* The selected wire's bend points: drag to move, double-click to remove. */}
          {!draft && selShape && selShape.route.map(toScreen).map((q, i) => (
            <circle key={i} data-wire-point cx={q.x} cy={q.y} r="6" fill="#fff" stroke="#f97316" strokeWidth="2.5"
              style={{ pointerEvents: 'all', cursor: 'move' }}
              onMouseDown={bendDown('point', selWire, i, selShape.H)} onDoubleClick={removePoint(selWire, i)}>
              <title>Drag to move. Double-click to remove.</title>
            </circle>
          ))}
        </svg>

        {[...pinMap].map(([pinId, p]) => {
          const q = toScreen(p), hot = hoverPin === pinId
          // The selected wire's end handles sit on these pins: let them take the click.
          if (sel && !draft && (pinId === sel.fromPinId || pinId === sel.toPinId)) return null
          const behind = hiddenPins.has(pinId)            // behind / under the part from this angle
          const dense = (pinCount.get(p.part.id) ?? 0) > 60
          const wired = wiredColor.get(pinId)
          const target = draft || endDrag
          const mark = dense && !hot && !wired ? clamp(dot * 0.3, 3, 5) : behind && !hot ? clamp(dot * 0.5, 6, 8) : clamp(dot * 0.62, 7, 10)
          return (
            <button key={pinId} data-tour={`pin-${pinId}`}
              onMouseDown={(e) => pinDown(pinAt(e, draft?.fromPinId) ?? pinId)(e)} onMouseUp={(e) => pinUp(pinAt(e) ?? pinId)(e)}
              aria-label={`${p.part.name} pin ${p.pin.label}`}
              title={`${p.part.name}: ${p.pin.label}`}
              className="absolute flex items-center justify-center"
              style={{ left: q.x - dot / 2, top: q.y - dot / 2, width: dot, height: dot, cursor: 'crosshair', background: 'transparent', zIndex: hot ? 3 : behind ? 0 : wired ? 2 : 1 }}>
              <span data-pin-mark style={{
                width: hot ? mark + 5 : mark, height: hot ? mark + 5 : mark, borderRadius: '50%',
                // A pin behind the part is a hollow ring in its colour; still clickable.
                background: behind && !hot ? '#ffffff' : wired ?? ROLE_DOT[pinRole(p.pin.name)] ?? ROLE_DOT.signal,
                border: behind && !hot ? `2px solid ${wired ?? ROLE_DOT[pinRole(p.pin.name)] ?? ROLE_DOT.signal}` : 'none',
                opacity: dense && !hot && !wired && !target ? 0.55 : behind && !hot ? 0.85 : 1,
                // White ring so the dot reads on any board colour; green = a pin you can finish on.
                boxShadow: hot ? `0 0 0 2px #fff, 0 0 0 4px ${target ? '#16a34a' : '#ef4444'}`
                  : draft?.fromPinId === pinId ? '0 0 0 2px #fff, 0 0 0 4px #16a34a'
                  : target ? '0 0 0 1.5px #fff, 0 0 0 3px rgb(22 163 74 / 0.55)'
                  : behind ? '0 1px 2px rgb(0 0 0 / 0.25)'
                  : '0 0 0 1.5px #fff, 0 1px 2px 1.5px rgb(0 0 0 / 0.35)',
                transition: 'width 80ms, height 80ms',
              }} />
            </button>
          )
        })}

        {/* Pointing at a part names all its pins (small parts; big boards use the pin tooltip). */}
        {hoverPart && !endDrag && (() => {
          const pins = [...pinMap].filter(([id, p]) => p.part.id === hoverPart && id !== hoverPin)
          if (!pins.length || pins.length > 16) return null
          return pins.map(([id, p]) => {
            const q = toScreen(p)
            return (
              <div key={'l' + id} className="absolute pointer-events-none px-1.5 rounded text-[10px] font-semibold whitespace-nowrap"
                style={{ left: q.x, top: q.y + 7, transform: 'translateX(-50%)', background: 'rgb(15 23 42 / 0.82)', color: '#fff', lineHeight: '15px', zIndex: 4 }}>
                {p.pin.label}
              </div>
            )
          })
        })()}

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

        {/* Key to the pin dots. */}
        {parts.length > 0 && (
          <div className="absolute left-3 bottom-3 flex items-center gap-3 px-3 py-1.5 rounded-full text-[11px] pointer-events-none"
            style={{ background: 'rgb(255 255 255 / 0.9)', color: '#475569', boxShadow: '0 1px 3px rgb(0 0 0 / 0.12)', zIndex: 4 }}>
            {[['Power', ROLE_DOT.power], ['Ground', ROLE_DOT.gnd], ['Signal', ROLE_DOT.signal]].map(([n, c]) => (
              <span key={n} className="flex items-center gap-1.5"><i style={{ width: 9, height: 9, borderRadius: '50%', background: c, boxShadow: '0 0 0 1.5px #fff, 0 0 0 2.5px rgb(0 0 0 / 0.15)' }} />{n}</span>
            ))}
            <span className="flex items-center gap-1.5"><i style={{ width: 9, height: 9, borderRadius: '50%', border: '2px solid #f97316', background: '#fff' }} />Pin behind the part</span>
          </div>
        )}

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
            <p className="text-[10.5px] leading-snug mb-2.5" style={{ color: 'rgb(var(--g-400))' }}>
              Number keys 0–9 change the colour. Double-click the wire to add a bend. Drag an end onto another pin to move it.
            </p>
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
