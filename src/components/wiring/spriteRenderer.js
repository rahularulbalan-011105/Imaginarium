// Renders a part's real 3D model top-down into a transparent PNG, the way Tinkercad Circuits draws its
// parts: physically lit, with real materials/textures from the model (GLB) — not an illustration.
// Sprites are cached per key and drawn as an <image> in the Workbench; the shape's pin table stays the
// source of truth for terminals, so wiring/simulation are unaffected.
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

export const SPRITE_PPC = 320     // higher-resolution source keeps fine sensor details crisp when zoomed in
const MAX_SPRITE_PX = 3200        // keep any one sprite inside typical GPU/canvas limits
const SPRITE_PPC_BY_TYPE = { ultrasonic: 600 }

let _r = null, _env = null
function renderer() {
  if (_r) return _r
  _r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  _r.setPixelRatio(1)
  _r.outputColorSpace = THREE.SRGBColorSpace
  _r.toneMapping = THREE.NeutralToneMapping
  _r.shadowMap.enabled = false
  const pmrem = new THREE.PMREMGenerator(_r)
  _env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  return _r
}

/**
 * Orient a model for a top view: its THINNEST axis becomes "up", then `yaw` quarter turns about up, and
 * `flip` shows the underside instead (so a board can be viewed component-side up whatever way the GLB was authored).
 * Returns a new Group wrapping the model (the original is not modified).
 */
export function orientForTop(model, { up = 'thin', yaw = 0, flip = false } = {}) {
  const inner = new THREE.Group(); inner.add(model)
  const b = topBox(inner), sz = b.getSize(new THREE.Vector3())
  const ctr = b.getCenter(new THREE.Vector3())
  model.position.sub(ctr)                               // centre on the origin
  let face = up
  if (up === 'thin') face = (sz.x <= sz.y && sz.x <= sz.z ? '+x' : sz.y <= sz.z ? '+y' : '+z')
  const pivot = new THREE.Group(); pivot.add(inner)
  // rotate so the chosen model axis points at the camera (+Y)
  switch (face) {
    case '+x': pivot.rotation.z = Math.PI / 2; break
    case '-x': pivot.rotation.z = -Math.PI / 2; break
    case '+z': pivot.rotation.x = -Math.PI / 2; break
    case '-z': pivot.rotation.x = Math.PI / 2; break
    case '-y': pivot.rotation.x = Math.PI; break
    default: break                                       // '+y': as authored
  }
  const flipG = new THREE.Group(); flipG.add(pivot)
  if (flip) flipG.rotation.x = Math.PI
  const yawG = new THREE.Group(); yawG.add(flipG)
  yawG.rotation.y = yaw * Math.PI / 2
  return yawG
}

/** One-time unsharp pass (3×3) baked into the sprite, so silkscreen text and sockets stay crisp at no per-frame cost. */
function sharpenToUrl(src, amount = 0.45) {
  const w = src.width, h = src.height
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(src, 0, 0)
  try {
    const img = ctx.getImageData(0, 0, w, h), d = img.data, o = new Uint8ClampedArray(d)
    const k = amount
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4
      if (d[i + 3] === 0) continue
      for (let c = 0; c < 3; c++) {
        const v = d[i + c] * (1 + 4 * k) - k * (d[i - 4 + c] + d[i + 4 + c] + d[i - w * 4 + c] + d[i + w * 4 + c])
        o[i + c] = v < 0 ? 0 : v > 255 ? 255 : v
      }
    }
    img.data.set(o); ctx.putImageData(img, 0, 0)
  } catch { /* tainted/unsupported: ship the unsharpened render */ }
  return cv.toDataURL('image/png')
}

/** Top-down bounding box (x/z) of a group, ignoring helper overlays. */
export function topBox(group) {
  group.updateMatrixWorld(true)
  return new THREE.Box3().setFromObject(group)
}

/**
 * Render `group` looking straight down (+X right, +Z down the image, like the 3D "front").
 * Returns { url, w, h, x0, z0, ppc } — sprite pixel size and the world x/z of its top-left corner.
 */
export function renderTopDown(group, { ppc = SPRITE_PPC, pad = 0.0, tilt = 0 } = {}) {
  const box = topBox(group)
  const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3())
  ppc = Math.min(ppc, MAX_SPRITE_PX / Math.max(size.x + 2 * pad, size.z + 2 * pad, 0.01))
  const wpx = Math.max(8, Math.round((size.x + 2 * pad) * ppc)), hpx = Math.max(8, Math.round((size.z + 2 * pad) * ppc))
  const r = renderer()
  // crisp textures: mipmaps + the GPU's maximum anisotropic filtering on every map of the model
  const aniso = r.capabilities.getMaxAnisotropy()
  group.traverse((o) => {
    if (!o.isMesh) return
    for (const m of [].concat(o.material)) for (const k of ['map', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'normalMap']) {
      const t = m?.[k]; if (!t) continue
      t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true
    }
  })
  r.setSize(wpx, hpx, false)
  const scene = new THREE.Scene()
  scene.environment = _env
  scene.add(group)
  scene.add(new THREE.HemisphereLight(0xffffff, 0xcfd6e0, 0.85))
  const sun = new THREE.DirectionalLight(0xfff4e6, 1.9); sun.position.set(-3, 9, -4); scene.add(sun)
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.45); fill.position.set(4, 5, 6); scene.add(fill)
  const cam = new THREE.OrthographicCamera(-size.x / 2 - pad, size.x / 2 + pad, size.z / 2 + pad, -size.z / 2 - pad, 0.1, 200)
  cam.position.set(ctr.x, box.max.y + 20, ctr.z + tilt)
  cam.up.set(0, 0, -1)
  cam.lookAt(ctr.x, ctr.y, ctr.z)
  r.setClearColor(0x000000, 0)
  r.render(scene, cam)
  const url = sharpenToUrl(r.domElement)
  scene.remove(group)
  return { url, w: wpx, h: hpx, x0: ctr.x - size.x / 2 - pad, z0: ctr.z - size.z / 2 - pad, ppc }
}

// ── Which parts are drawn from their 3D model, and how each model is turned to face the camera ──────
// (chosen by eye from contact sheets of every orientation; `fn` = the electronicsFactory builder the
// 3D scene itself uses, so the Workbench shows exactly the model that is in the 3D view.)
import * as EF from '../../utils/electronicsFactory.js'
import { ensureModels, modelKeyOf } from '../../utils/modelLoader.js'

export const SPRITE_VIEW = {
  esp32:      { fn: 'createEsp32Group',      up: 'thin', yaw: 1 },
  ultrasonic: { fn: 'createUltrasonicGroup', up: 'thin', yaw: 0 },
  oled:       { fn: 'createOLEDGroup',       up: 'thin', yaw: 0 },
  l298n:      { fn: 'createL298NGroup',      up: 'thin', yaw: 0 },
  pca9685:    { fn: 'createPca9685Group',    up: 'thin', yaw: 0 },
  uln2003:    { fn: 'createUln2003Group',    up: 'thin', yaw: 0 },
  gas_sensor: { fn: 'createGasSensorGroup',  up: '+y',   yaw: 0 },
  ir_sensor:  { fn: 'createIRSensorGroup',   up: 'thin', yaw: 0 },
  dht11:      { fn: 'createDHT11Group',      up: 'thin', yaw: 0 },
  motor_dc:   { fn: 'createMotorDCGroup',    up: 'thin', yaw: 3 },
}

const _cache = new Map(), _pending = new Map()
/** Promise → { url, w, h } for a part type (cached), or null if it has no model view / fails. */
export function getSprite(type) {
  const v = SPRITE_VIEW[type]
  if (!v) return Promise.resolve(null)
  if (_cache.has(type)) return Promise.resolve(_cache.get(type))
  if (_pending.has(type)) return _pending.get(type)
  const p = (async () => {
    try {
      await ensureModels([modelKeyOf(type)])
      const g = orientForTop(EF[v.fn](), { up: v.up, yaw: v.yaw })
      const s = renderTopDown(g, { ppc: SPRITE_PPC_BY_TYPE[type] ?? SPRITE_PPC })
      _cache.set(type, s)
      return s
    } catch (e) {
      console.warn('[sprite]', type, e)
      _cache.set(type, null)
      return null
    } finally { _pending.delete(type) }
  })()
  _pending.set(type, p)
  return p
}
