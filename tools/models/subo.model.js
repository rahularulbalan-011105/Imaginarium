// ─────────────────────────────────────────────────────────────────────────────
// SUBO board (AtumX) — the SOURCE of assets-src/models/subo.glb.
//
//   node tools/models/export-model.cjs subo        (needs `npm run dev` running)
//   npm run optimize:models subo                   (→ public/models/subo.glb)
//
// Traced from a front photo of the real board. SCENE UNITS (1 unit = 1 cm),
// lying flat, board centred on the origin, PCB top at y = 0.08, +z = the edge
// with the IO headers. No size target in modelLoader — the same frame as
// SUBO_PINS in src/utils/electronicsFactory.js.
//
// All coordinates below are PHOTO PIXELS; PX converts them to cm using the
// 2.54 mm pin pitch of the headers (21.4 px), which gives an 8.2 × 4.3 cm board.
//
// The 48 LED lenses are separate meshes led_1 … led_48 (row by row from the
// top-left star), each with its own material, so the app can light them one by one.
// ─────────────────────────────────────────────────────────────────────────────
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const PX = 0.254 / 21.4
const CX = 380, CY = 214.5                       // photo pixel at the board origin
const X = (u) => (u - CX) * PX
const Z = (v) => (v - CY) * PX
const T = 0.16
const TOP = T / 2

// Board outline, clockwise from the top edge. [u, v] is a straight corner;
// [u, v, cu, cv] curves to (u, v) around the control point (cu, cv).
const OUTLINE = [
  [205, 45], [563, 45], [588, 55, 578, 45], [711, 170], [723, 190, 723, 181],
  [723, 381], [711, 394, 723, 394], [551, 395], [537, 388, 542, 394], [477, 315],
  [459, 306, 470, 306], [313, 306], [292, 314, 300, 306], [238, 379], [216, 395, 227, 395],
  [50, 394], [36, 380, 36, 394], [36, 194], [43, 176, 36, 184], [73, 150],
  [55, 132], [56, 119, 51, 126], [141, 40], [158, 39, 150, 32], [176, 60], [205, 45, 189, 45],
]
const HOLES = [[272, 264, 13], [504, 263, 13]]    // mounting holes
const VIAS = [[142, 128], [232, 331], [547, 157], [544, 277]]
const LED_U = [292, 319, 346, 373, 400, 427, 455, 482]
const LED_V = [74, 99, 125, 150, 175, 200]
const HEADERS = [59.3, 141, 574, 659]             // x of each header's S pin (IO1 … IO4)
const PITCH = 21.4

const std = (color, roughness = 0.6, metalness = 0.05) => new THREE.MeshStandardMaterial({ color, roughness, metalness })
const M = {
  pcbEdge: std(0x0b0c0e, 0.65),
  black:   std(0x17181a, 0.5),
  plastic: std(0x121214, 0.65),
  tin:     std(0xc4c9d0, 0.32, 0.55),
  steel:   std(0x8d9096, 0.42, 0.6),
  gold:    std(0xcfa95a, 0.28, 0.65),
  cream:   std(0xe9d9a8, 0.5),
  ledBody: std(0xd9d8d0, 0.55),
  hole:    std(0x050506, 0.9),
}

// Static parts collect per material and are merged into one mesh each.
const bins = new Map()
function put(mat, geo) {
  if (!bins.has(mat)) bins.set(mat, [])
  bins.get(mat).push(geo.index ? geo.toNonIndexed() : geo)
}
// A box given in photo pixels: centre (u, v), size du × dv, from height y0 up by h (cm).
function slab(mat, u, v, du, dv, y0, h) {
  const g = new THREE.BoxGeometry(du * PX, h, dv * PX)
  g.translate(X(u), TOP + y0 + h / 2, Z(v))
  put(mat, g)
}
function disc(mat, u, v, r, y0, h) {
  const g = new THREE.CylinderGeometry(r * PX, r * PX, h, 24)
  g.translate(X(u), TOP + y0 + h / 2, Z(v))
  put(mat, g)
}

// THREE.Shape lives in XY; rotating −90° about X turns shape y into −z.
function boardShape() {
  const s = new THREE.Shape()
  const px = (u) => X(u), py = (v) => -Z(v)
  s.moveTo(px(OUTLINE[0][0]), py(OUTLINE[0][1]))
  for (const [u, v, cu, cv] of OUTLINE.slice(1)) {
    if (cu === undefined) s.lineTo(px(u), py(v))
    else s.quadraticCurveTo(px(cu), py(cv), px(u), py(v))
  }
  for (const [u, v, r] of HOLES) {
    const h = new THREE.Path()
    h.absarc(px(u), py(v), r * PX, 0, Math.PI * 2, true)
    s.holes.push(h)
  }
  return s
}

const BOUNDS = { u0: 36, u1: 723, v0: 32, v1: 395 }

function silkscreenTexture() {
  const N = 2048
  const c = document.createElement('canvas'); c.width = c.height = N
  const g = c.getContext('2d')
  // draw straight in photo pixels
  const sx = N / (BOUNDS.u1 - BOUNDS.u0), sy = N / (BOUNDS.v1 - BOUNDS.v0)
  g.setTransform(sx, 0, 0, sy, -BOUNDS.u0 * sx, -BOUNDS.v0 * sy)
  const grad = g.createLinearGradient(36, 32, 723, 395)
  grad.addColorStop(0, '#151619'); grad.addColorStop(1, '#0c0d0f')
  g.fillStyle = grad; g.fillRect(36, 32, 687, 363)

  // faint copper traces under the solder mask
  g.strokeStyle = 'rgba(120,130,145,0.16)'; g.lineWidth = 1.6; g.lineJoin = 'round'
  const trace = (...p) => { g.beginPath(); p.forEach(([u, v], i) => (i ? g.lineTo(u, v) : g.moveTo(u, v))); g.stroke() }
  trace([120, 190], [120, 176], [215, 176], [240, 152], [270, 152])
  trace([170, 235], [200, 205], [262, 205], [275, 190])
  trace([61, 285], [61, 262], [150, 250], [200, 250], [230, 225], [270, 225])
  trace([581, 285], [560, 255], [540, 255], [520, 235], [500, 235])
  trace([620, 190], [590, 165], [520, 165], [500, 150])
  trace([230, 330], [255, 292], [330, 292], [345, 285])
  trace([440, 285], [470, 292], [520, 300], [545, 330])

  const white = '#f2f3f5'
  g.fillStyle = white; g.strokeStyle = white
  const font = (size, weight = 700) => { g.font = `${weight} ${size}px Arial, Helvetica, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle' }
  // black text in a white box, like the board's labels
  const tag = (s, u, v, w, h, size, angle = 0) => {
    g.save(); g.translate(u, v); g.rotate(angle)
    g.fillStyle = white; g.fillRect(-w / 2, -h / 2, w, h)
    g.fillStyle = '#0d0e10'; font(size, 800); g.fillText(s, 0, 1, w - 2)
    g.restore()
  }

  tag('RESET', 210, 91.5, 38, 13, 12)
  tag('BOOT', 557, 91.5, 34, 13, 12)
  HEADERS.forEach((u, i) => {
    tag(`IO${i + 1}`, u + PITCH, 261, 27, 13, 13)
    ;['S', '5V', 'G'].forEach((s, k) => tag(s, u + k * PITCH, 279.5, k === 1 ? 17 : 12, 11, 11))
    g.lineWidth = 1.6; g.strokeRect(u - 12, 320, 2 * PITCH + 24, 33)
  })

  // ATUM X wordmark
  g.fillStyle = white; font(29, 900); g.textAlign = 'right'
  g.fillText('ATUM', 408, 233, 84)
  g.save(); g.translate(427, 229.5)
  g.beginPath()
  ;[[-19, -18], [-6, -18], [1, -7], [9, -18], [19, -18], [7, -1], [20, 17], [7, 17], [-1, 6], [-9, 17], [-19, 17], [-7, -1]]
    .forEach(([u, v], i) => (i ? g.lineTo(u, v) : g.moveTo(u, v)))
  g.closePath(); g.fill(); g.restore()

  // star beside the first LED
  g.beginPath()
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 3.4 : 8.5
    const p = [271 + r * Math.cos(a), 78 + r * Math.sin(a)]
    i ? g.lineTo(...p) : g.moveTo(...p)
  }
  g.fill()
  // LED footprints
  g.fillStyle = 'rgba(0,0,0,0.55)'
  for (const v of LED_V) for (const u of LED_U) g.fillRect(u - 11, v - 11, 22, 22)

  // power switch legend: OFF ↔ ON along the right chamfer
  const tilt = Math.PI / 4.2
  tag('OFF', 627, 109, 27, 12, 11, tilt)
  tag('ON', 672, 152, 22, 12, 11, tilt)
  g.save(); g.translate(649.5, 131); g.rotate(tilt)
  g.strokeStyle = white; g.fillStyle = white; g.lineWidth = 2.4
  g.beginPath(); g.moveTo(-9, 0); g.lineTo(9, 0); g.stroke()
  for (const d of [-1, 1]) { g.beginPath(); g.moveTo(d * 14, 0); g.lineTo(d * 7, -4.5); g.lineTo(d * 7, 4.5); g.fill() }
  g.restore()

  // battery / charging badge
  g.fillStyle = white
  g.beginPath(); g.roundRect(692, 216, 19, 27, 4); g.fill(); g.fillRect(697, 212, 9, 5)
  g.fillStyle = '#0d0e10'; g.beginPath()
  ;[[704, 219], [696, 231], [701, 231], [698, 240], [708, 227], [702, 227]].forEach(([u, v], i) => (i ? g.lineTo(u, v) : g.moveTo(u, v)))
  g.fill()

  // compliance marks on the tilted tab
  g.save(); g.translate(111, 100); g.rotate(-Math.PI / 4.2)
  g.strokeStyle = white; g.fillStyle = white; g.lineWidth = 2.2
  for (const [u, s] of [[-40, 'HF'], [-8, 'Pb']]) {
    g.beginPath(); g.arc(u, 6, 12, 0, Math.PI * 2); g.stroke()
    font(11, 800); g.fillText(s, u, 7)
    if (s === 'Pb') { g.beginPath(); g.moveTo(u - 8, -2); g.lineTo(u + 8, 14); g.stroke() }
  }
  g.strokeRect(-46, 21, 30, 15)
  for (let i = 0; i < 8; i++) g.fillRect(-42 + (i % 4) * 7, 24 + Math.floor(i / 4) * 6, 3, 3)
  // ESD warning triangle
  g.beginPath(); g.moveTo(24, -16); g.lineTo(46, 18); g.lineTo(2, 18); g.closePath(); g.fill()
  g.fillStyle = '#0d0e10'; g.beginPath(); g.arc(24, 5, 5, 0, Math.PI * 2); g.fill(); g.fillRect(14, 10, 22, 3)
  // crossed-out bin
  g.strokeRect(60, -8, 15, 18); g.fillRect(57, -13, 21, 3); g.fillRect(57, 16, 21, 5)
  g.beginPath(); g.moveTo(55, -15); g.lineTo(80, 13); g.moveTo(80, -15); g.lineTo(55, 13); g.stroke()
  g.restore()

  // plated rings: holes, vias, switch pads, USB shell pads
  for (const [u, v, r] of HOLES) { g.strokeStyle = '#5f636b'; g.lineWidth = 3; g.beginPath(); g.arc(u, v, r + 2, 0, Math.PI * 2); g.stroke() }
  const ring = (u, v, r) => { g.fillStyle = '#8a8266'; g.beginPath(); g.arc(u, v, r, 0, Math.PI * 2); g.fill(); g.fillStyle = '#050506'; g.beginPath(); g.arc(u, v, r * 0.5, 0, Math.PI * 2); g.fill() }
  for (const [u, v] of VIAS) ring(u, v, 5.5)
  ring(639, 122, 4); ring(660, 140, 4)
  for (const u of [348, 418]) for (const v of [251, 286]) {
    g.fillStyle = '#cfb36b'; g.beginPath(); g.roundRect(u - 5, v - 9, 10, 18, 5); g.fill()
    g.fillStyle = '#33291a'; g.beginPath(); g.roundRect(u - 2, v - 5, 4, 10, 2); g.fill()
  }
  g.fillStyle = '#34363b'
  for (let i = 0; i < 12; i++) g.fillRect(355 + i * 4.8, 254, 2.4, 7)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

export function buildSubo() {
  bins.clear()
  const root = new THREE.Group()
  root.name = 'SUBO'
  const shape = boardShape()

  const pcbGeo = new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: false, curveSegments: 24 })
  pcbGeo.rotateX(-Math.PI / 2); pcbGeo.translate(0, -TOP, 0)
  const pcb = new THREE.Mesh(pcbGeo, M.pcbEdge); pcb.name = 'pcb'
  root.add(pcb)

  const skinGeo = new THREE.ShapeGeometry(shape, 24)
  skinGeo.rotateX(-Math.PI / 2)
  const pos = skinGeo.attributes.position, uv = skinGeo.attributes.uv
  const w = (BOUNDS.u1 - BOUNDS.u0) * PX, d = (BOUNDS.v1 - BOUNDS.v0) * PX
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) - X(BOUNDS.u0)) / w, 1 - (pos.getZ(i) - Z(BOUNDS.v0)) / d)
  }
  const skin = new THREE.Mesh(skinGeo, new THREE.MeshStandardMaterial({ map: silkscreenTexture(), roughness: 0.55, metalness: 0.02 }))
  skin.position.y = TOP + 0.002; skin.name = 'pcb_silkscreen'
  root.add(skin)

  // ── 8 × 6 RGB LEDs: white package + a lens the app can light ───────────────
  const lensGeo = new THREE.BoxGeometry(12 * PX, 0.025, 12 * PX)
  LED_V.forEach((v, row) => LED_U.forEach((u, col) => {
    const n = row * LED_U.length + col + 1
    slab(M.ledBody, u, v, 17, 17, 0, 0.06)
    for (const [du, dv] of [[-9.5, -5], [-9.5, 5], [9.5, -5], [9.5, 5]]) slab(M.tin, u + du, v + dv, 3, 4, 0, 0.02)
    const mat = std(0xf1f0e9, 0.3)
    mat.name = `led_${n}`
    const lens = new THREE.Mesh(lensGeo, mat)
    lens.name = `led_${n}`
    lens.position.set(X(u), TOP + 0.0725, Z(v))
    root.add(lens)
  }))

  // ── RESET and BOOT: small side-terminal tactile switches ───────────────────
  for (const u of [209.5, 557.5]) {
    slab(M.tin, u, 115, 50, 29, 0, 0.16)
    for (const du of [-31, 31]) slab(M.tin, u + du, 115.5, 14, 9, 0, 0.05)
    for (const du of [-18, 18]) slab(M.black, u + du, 114.5, 7, 17, 0.16, 0.008)
    slab(M.cream, u - 1, 114, 22, 12, 0.16, 0.07)
  }

  // ── Two 6 × 6 mm push buttons ──────────────────────────────────────────────
  for (const u of [119, 636.5]) {
    const v = 220.5
    slab(M.black, u, v, 53, 51, 0, 0.2)
    slab(M.steel, u, v, 50, 48, 0.2, 0.04)
    for (const du of [-31, 31]) for (const dv of [-18, 18]) slab(M.tin, u + du, v + dv, 14, 8, 0, 0.05)
    for (const du of [-17, 17]) for (const dv of [-16, 16]) disc(M.black, u + du, v + dv, 5.5, 0.24, 0.035)
    disc(M.steel, u, v, 19, 0.24, 0.03)
    disc(M.plastic, u, v, 15.5, 0.27, 0.24)
  }

  // ── IO1 – IO4: right-angle 3-pin headers, pins pointing off the front edge ─
  for (const s of HEADERS) {
    for (let k = 0; k < 3; k++) {
      const u = s + k * PITCH
      slab(M.tin, u, 303, 9, 30, 0, 0.025)                 // solder pad
      slab(M.gold, u, 305, 5.4, 28, 0.025, 0.05)           // tail on the pad
      slab(M.gold, u, 321, 5.4, 6, 0.025, 0.14)            // bend up into the body
      slab(M.plastic, u, 329, PITCH - 1, 21, 0, 0.25)      // plastic block
      slab(M.gold, u, 365.5, 5.4, 53, 0.1, 0.064)          // mating pin
    }
  }

  // inner walls of the mounting holes
  for (const [u, v, r] of HOLES) {
    const g = new THREE.CylinderGeometry(r * PX, r * PX, T, 24, 1, true)
    g.scale(-1, 1, 1); g.translate(X(u), 0, Z(v))
    put(M.hole, g)
  }

  for (const [mat, geos] of bins) root.add(new THREE.Mesh(mergeGeometries(geos), mat))
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true } })
  return root
}
