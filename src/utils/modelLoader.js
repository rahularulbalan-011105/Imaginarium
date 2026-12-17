import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'
import { STLLoader } from 'three-stdlib'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

/**
 * Flatten a loaded model (a Group with any number of meshes) into ONE
 * BufferGeometry, baking each mesh's transform. Needed so a GLB/GLTF import can be
 * serialized into the project (survive save → reload instead of becoming a box)
 * and boolean-combined. STL is already a single BufferGeometry.
 */
export function flattenToGeometry(object3d) {
  if (!object3d) return null
  if (object3d.isBufferGeometry) return object3d
  object3d.updateMatrixWorld(true)
  const geos = []
  object3d.traverse((child) => {
    if (!child.isMesh || !child.geometry) return
    const g = child.geometry.clone()
    g.applyMatrix4(child.matrixWorld)
    // Normalize to position + normal only so every piece merges cleanly.
    const out = new THREE.BufferGeometry()
    if (g.attributes.position) out.setAttribute('position', g.attributes.position.clone())
    if (g.attributes.normal) out.setAttribute('normal', g.attributes.normal.clone())
    else if (g.attributes.position) { out.computeVertexNormals() }
    if (g.index) out.setIndex(g.index.clone())
    geos.push(out)
    g.dispose?.()
  })
  if (!geos.length) return null
  if (geos.length === 1) return geos[0]
  // Indexed and non-indexed pieces can't be merged as they are (that used to
  // keep only the first piece of the model).
  const mixed = geos.some((g) => g.index) && geos.some((g) => !g.index)
  const merged = mergeGeometries(mixed ? geos.map((g) => (g.index ? g.toNonIndexed() : g)) : geos, false)
  return merged || geos[0]
}

const loader = new GLTFLoader()
// Built-in GLBs are meshopt-compressed (tools/optimize-models.mjs); the decoder
// ships with three, so no extra dependency.
loader.setMeshoptDecoder(MeshoptDecoder)

// Scale to use for each model type (longest bounding-box dimension → this value)
export const MODEL_SCALE_TARGET = {
  arduino:  6.8,
  // ESP32 DevKit V1 is ~5.1 cm long vs the Uno's 6.8 cm — the same ratio keeps
  // the two boards correctly sized relative to each other in the workspace.
  esp32:    5.1,
  // NOTE: 'subo' has NO entry — subo.glb is generated from
  // tools/models/subo.model.js in scene units (8.2 cm board, same frame as
  // SUBO_PINS).
  // NOTE: 'l298n' has NO entry either — l298n.glb is generated from
  // tools/models/l298n.model.js in scene units (4.3 cm board, same frame as
  // L298N_PINS), so it is used as authored and the pins line up exactly.
  // Real-life sizes (longest side, cm = scene units for electronics):
  motor_bo: 7.0,      // TT / BO gear motor: 70 × 22.5 × 18.8 mm
  motor_dc: 3.5,      // 130-size DC motor: 25 mm can + 10 mm shaft
  led:      1.2,
  servo:    3.2,      // SG90: 23 × 12.2 mm body, 32 mm across the mounting tabs
  free_wheels: 6.5,   // TT robot wheel: 65 mm across
  ir_sensor:  3.1,    // FC-51 IR obstacle module: 31 × 14 mm
  ultrasonic: 4.5,    // HC-SR04: 45 × 20 mm
  buzzer:     2.2,
  oled:       2.7,    // 0.96" I2C OLED module: 27 × 27 mm
  gas_sensor: 3.2,    // MQ-2 module: 32 × 22 mm
  color_sensor: 2.8,  // TCS3200 colour module: 28 × 28 mm
  ldr_sensor:   3.0,  // LDR light-sensor module: 30 × 14 mm
  dht11:        2.8,  // DHT11 module: 28 × 12 mm
}

const BASE = import.meta.env.BASE_URL

const MODEL_PATHS = {
  arduino:  `${BASE}models/arduino_uno.glb`,
  esp32:    `${BASE}models/esp32.glb`,
  subo:     `${BASE}models/subo.glb`,
  motor_bo: `${BASE}models/motor_bo.glb`,
  motor_dc: `${BASE}models/motor_dc.glb`,
  led:      `${BASE}models/led.glb`,
  servo:    `${BASE}models/servo.glb`,
  free_wheels: `${BASE}models/free_wheels.glb`,
  ir_sensor:  `${BASE}models/ir_sensor.glb`,
  ultrasonic: `${BASE}models/ultrasonic.glb`,
  buzzer:     `${BASE}models/buzzer.glb`,
  oled:       `${BASE}models/oled.glb`,
  gas_sensor: `${BASE}models/gas_sensor.glb`,
  // color_sensor: no GLB exists — it always used the procedural model (was a 404 at boot)
  ldr_sensor:   `${BASE}models/ldr.glb`,
  dht11:        `${BASE}models/dht11.glb`,
  l298n:        `${BASE}models/l298n.glb`,   // generated: tools/models/l298n.model.js
  // Generated in scene units like l298n — no MODEL_SCALE_TARGET entry on purpose.
  stepper:      `${BASE}models/stepper.glb`, // tools/models/stepper.model.js (28BYJ-48)
  uln2003:      `${BASE}models/uln2003.glb`, // tools/models/uln2003.model.js
  pca9685:      `${BASE}models/pca9685.glb`, // tools/models/pca9685.model.js
  tft28:        `${BASE}models/tft28.glb`,   // tools/models/tft28.model.js (Waveshare 2.8" touch LCD, scene units)
}

// module-level cache: name → THREE.Group (scaled & centered) | null (not found)
const _cache = {}
let _done = false

// ── Weapons (lazy-loaded on arena entry, NOT preloaded at boot) ───────────────
const WEAPON_PATHS = {
  weapon_autocannon: `${BASE}models/weapon_autocannon.glb`,
  weapon_shotgun:    `${BASE}models/weapon_shotgun.glb`,
  weapon_rocket:     `${BASE}models/weapon_rocket.glb`,
  weapon_flame:      `${BASE}models/weapon_flame.glb`,
}
const WEAPON_SCALE = { weapon_autocannon: 3.2, weapon_shotgun: 2.6, weapon_rocket: 3.0, weapon_flame: 2.8 }

// Load a weapon model on demand; cached (and shares cloneModel with everything).
// Resolves to the THREE.Group or null (missing → weapon still works, just no mesh).
export function loadWeaponModel(key) { return loadModel(key) }

// ── On-demand loading ─────────────────────────────────────────────────────────
// Models are NOT preloaded at boot any more: the editor mounts immediately and a
// model is fetched the first time something needs it (library click, project
// load, hover prefetch, idle prefetch). cloneModel() stays synchronous — callers
// that create a component first `await ensureModels([...])`.
const _pending = {}   // key → Promise (dedupes concurrent requests: one fetch/parse per GLB)

// Turn rigged (skinned) meshes into plain meshes frozen in their loaded pose.
// A part never animates its skeleton, and keeping one breaks it: clone(true)
// leaves the copy bound to the cached model's bones, so it is drawn tiny at the
// workspace origin and can't be clicked (the Rocket pod).
export function bakeSkinnedMeshes(root) {
  root.updateMatrixWorld(true)
  const skinned = []
  root.traverse(c => { if (c.isSkinnedMesh) skinned.push(c) })
  const v = new THREE.Vector3()
  for (const m of skinned) {
    m.skeleton.update()
    const geo = m.geometry.clone()
    const xyz = new Float32Array(geo.attributes.position.count * 3)   // floats: the source may be quantised
    for (let i = 0; i < geo.attributes.position.count; i++) m.getVertexPosition(i, v).toArray(xyz, i * 3)
    geo.setAttribute('position', new THREE.BufferAttribute(xyz, 3))
    for (const name of ['skinIndex', 'skinWeight', 'tangent']) geo.deleteAttribute(name)
    geo.morphAttributes = {}
    geo.computeVertexNormals()
    geo.boundingBox = geo.boundingSphere = null
    const mesh = new THREE.Mesh(geo, m.material)
    mesh.name = m.name
    mesh.userData = { ...m.userData }
    mesh.position.copy(m.position); mesh.quaternion.copy(m.quaternion); mesh.scale.copy(m.scale)
    if (m.children.length) mesh.add(...m.children)
    m.parent.add(mesh)
    m.removeFromParent()
  }
  return root
}

function _prepare(key, root) {
  bakeSkinnedMeshes(root)
  // Geometry of cached models is SHARED by every clone (cloneModel copies the
  // hierarchy, not the buffers) — flag it so deleting one instance never
  // disposes the GPU buffers the cache and other instances still use.
  root.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; if (c.geometry) c.geometry.userData.__shared = true } })
  // target null/0 → use the GLB's own size as authored (already sized & centred
  // in Blender). Otherwise normalise the longest dim to target.
  if (MODEL_SCALE_TARGET[key]) scaleAndCenter(root, MODEL_SCALE_TARGET[key])
  if (WEAPON_SCALE[key]) scaleAndCenter(root, WEAPON_SCALE[key])
  return root
}

/** True once a model has resolved (loaded, or known-missing → procedural fallback). */
export function isModelLoaded(key) { return key in _cache }

// Part types that are drawn with another part's GLB (no file of their own).
const MODEL_ALIAS = { servo_cr: 'servo', motor_enc: 'motor_bo' }
/** The GLB key a part type is drawn with (its own type unless aliased). */
export function modelKeyOf(type) { return MODEL_ALIAS[type] ?? type }

/** Model keys that have a GLB (built-in electronics + library models). */
export function hasModel(key) { return key in MODEL_PATHS }

/** Load one model (deduplicated, cached). Resolves to the THREE.Group or null. */
export function loadModel(key) {
  if (key in _cache) return Promise.resolve(_cache[key])
  if (_pending[key]) return _pending[key]
  const path = MODEL_PATHS[key] ?? WEAPON_PATHS[key]
  if (!path) { _cache[key] = null; return Promise.resolve(null) }
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0
  _pending[key] = new Promise((resolve) => {
    loader.load(
      path,
      (gltf) => {
        _cache[key] = _prepare(key, gltf.scene)
        delete _pending[key]
        if (typeof performance !== 'undefined') _loadTimes[key] = Math.round(performance.now() - t0)
        _notify(key)
        resolve(_cache[key])
      },
      undefined,
      () => { _cache[key] = null; delete _pending[key]; _notify(key); resolve(null) },   // 404 → procedural fallback
    )
  })
  return _pending[key]
}

/** Load several models; onProgress(done, total). */
export async function ensureModels(keys, onProgress) {
  const list = [...new Set(keys)].filter(k => (k in MODEL_PATHS || k in WEAPON_PATHS) && !(k in _cache))
  let done = 0
  await Promise.all(list.map(k => loadModel(k).then(() => { done++; try { onProgress?.(done, list.length) } catch { /* ignore */ } })))
  return list.length
}

/** Which model keys a set of scene objects needs (electronics types + library models). */
export function modelKeysFor(objects) {
  const keys = new Set()
  for (const o of objects ?? []) {
    const k = o?.type && modelKeyOf(o.type)
    if (k && (k in MODEL_PATHS || k in WEAPON_PATHS)) keys.add(k)
    if (o?.modelKey && o.modelKey in MODEL_PATHS) keys.add(o.modelKey)
  }
  return [...keys]
}

/** Background prefetch at idle priority — never competes with interaction. */
export function prefetchModels(keys) {
  const queue = keys.filter(k => !(k in _cache) && !_pending[k])
  const idle = typeof requestIdleCallback === 'function' ? requestIdleCallback : (fn) => setTimeout(fn, 200)
  const next = () => {
    const k = queue.shift()
    if (!k) return
    loadModel(k).then(() => idle(next, { timeout: 4000 }))
  }
  idle(next, { timeout: 4000 })
}

// Listeners for "model X finished loading" (Viewport creates deferred meshes).
const _listeners = new Set()
const _loadTimes = {}
function _notify(key) { for (const fn of _listeners) { try { fn(key) } catch { /* ignore */ } } }
export function onModelLoaded(fn) { _listeners.add(fn); return () => _listeners.delete(fn) }
export function modelLoadTimes() { return { ..._loadTimes } }

/** @deprecated boot no longer waits for models; kept for compatibility. */
export async function preloadModels(onProgress) {
  await ensureModels(Object.keys(MODEL_PATHS), onProgress)
  _done = true
}

export function preloadDone() { return _done }

// Returns a deep clone with cloned materials (so state is per-instance), or null
export function cloneModel(name) {
  const src = _cache[name]
  if (!src) return null
  // Skinned models (the rocket pod GLB) need their skeleton cloned as well: a
  // plain clone keeps binding to the cached source's bones, so the copy renders
  // where the source is instead of following its own object.
  if (src.userData._hasSkin === undefined) {
    let s = false
    src.traverse(c => { if (c.isSkinnedMesh) s = true })
    src.userData._hasSkin = s
  }
  const clone = src.userData._hasSkin ? cloneSkinned(src) : src.clone(true)
  clone.traverse(c => { if (c.isMesh && c.material) c.material = c.material.clone() })
  return clone
}

// ── Helpers used by electronicsFactory ────────────────────────────────────────

// Scale + center a group in-place (scale to longest dim = targetSize, center at origin)
export function scaleAndCenter(group, targetSize) {
  group.scale.set(1, 1, 1)
  group.position.set(0, 0, 0)
  group.rotation.set(0, 0, 0)
  group.updateMatrixWorld(true)

  const box    = new THREE.Box3().setFromObject(group)
  const size   = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const maxDim = Math.max(size.x, size.y, size.z) || 1

  const s = targetSize / maxDim
  group.scale.setScalar(s)
  group.position.set(-center.x * s, -center.y * s, -center.z * s)
}

// Find the node in the motor GLB that should rotate (shaft / rotor / prop).
// First tries keyword match; falls back to geometric analysis.
// Key insight: the shaft is the SMALLEST-VOLUME mesh that is NOT at the model centre.
export function findRotorNode(group) {
  const ROTOR_KEYWORDS = [
    'rotor','shaft','prop','blade','fan','axle','spinning','rotate',
    'output','spindle','impeller','driveshaft','motor_shaft','gear_shaft',
    'horn','arm','servo_horn','output_shaft','lever',
  ]

  // Pass 1 — name keyword match
  let best = null
  group.traverse(child => {
    if (best) return
    const n = child.name.toLowerCase()
    if (ROTOR_KEYWORDS.some(k => n.includes(k))) best = child
  })
  if (best) return best

  // Pass 2 — geometric: smallest-volume protruding mesh
  // The shaft is almost always the smallest separate part that isn't the main body.
  // Score = volume / dist² → lower is better (tiny mesh far from centre wins).
  group.updateMatrixWorld(true)
  const modelBox    = new THREE.Box3().setFromObject(group)
  const modelCenter = modelBox.getCenter(new THREE.Vector3())
  const modelDiag   = modelBox.getSize(new THREE.Vector3()).length() || 1

  // Strategy: the output shaft is the most-protruding non-trivial mesh.
  // Filter out noise (tiny screws, flat discs, near-centre body parts, micro details),
  // then pick whichever surviving mesh has the HIGHEST dist from model centre.
  let bestMesh = null
  let bestDist = -Infinity

  group.traverse(child => {
    if (!child.isMesh) return
    child.updateMatrixWorld(true)
    const meshBox    = new THREE.Box3().setFromObject(child)
    const meshCenter = meshBox.getCenter(new THREE.Vector3())
    const s          = meshBox.getSize(new THREE.Vector3())
    const vol        = s.x * s.y * s.z

    const dist = meshCenter.distanceTo(modelCenter) / modelDiag
    if (dist < 0.10) return   // skip near-centre body meshes

    const dims = [s.x, s.y, s.z].sort((a, b) => a - b)

    // Reject tiny screws / bolts (cross-section under 3.5 % of model diagonal)
    if (dims[1] < modelDiag * 0.035) return

    // Reject flat discs / gear faces (min dim < 12 % of max dim)
    if (dims[0] < dims[2] * 0.12) return

    // Reject micro internal details (absolute volume < 0.05 units³ for a 5-unit model)
    if (vol < 0.05) return

    // Among survivors, pick the one furthest from the model centre = the shaft
    if (dist > bestDist) { bestDist = dist; bestMesh = child }
  })

  // Pass 3 — unfiltered fallback: if strict filters rejected everything, pick the
  // most-protruding non-trivial mesh regardless of size. This catches thin GLB
  // shafts whose cross-section is smaller than 3.5 % of the model diagonal.
  if (!bestMesh) {
    let fallbackDist = -Infinity
    group.traverse(child => {
      if (!child.isMesh) return
      child.updateMatrixWorld(true)
      const fb  = new THREE.Box3().setFromObject(child)
      const sz  = fb.getSize(new THREE.Vector3())
      if (sz.x * sz.y * sz.z < 1e-6) return  // skip degenerate/zero-size mesh
      const ctr = fb.getCenter(new THREE.Vector3())
      const d   = ctr.distanceTo(modelCenter) / modelDiag
      if (d < 0.05) return                    // skip meshes at the absolute centre
      if (d > fallbackDist) { fallbackDist = d; bestMesh = child }
    })
  }

  return bestMesh   // null only if model is a single undivided mesh or all centre
}

// Detect the primary spin axis of a rotor node (longest world-space dimension)
export function detectRotorAxis(rotorNode) {
  rotorNode.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(rotorNode)
  const s   = box.getSize(new THREE.Vector3())
  if (s.y > s.x && s.y > s.z) return 'y'
  if (s.z > s.x && s.z > s.y) return 'z'
  return 'x'
}

// ── User file import ──────────────────────────────────────────────────────────

function normalizeGeometry(geo) {
  geo.computeBoundingBox()
  const center = new THREE.Vector3()
  const size   = new THREE.Vector3()
  geo.boundingBox.getCenter(center)
  geo.boundingBox.getSize(size)
  geo.translate(-center.x, -center.y, -center.z)
  const maxDim = Math.max(size.x, size.y, size.z)
  if (maxDim > 0.001) {
    const s = 10 / maxDim
    geo.scale(s, s, s)
  }
}

export async function loadGLTFFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    loader.load(url, (gltf) => {   // the shared loader also reads meshopt-compressed files
      URL.revokeObjectURL(url)
      const root = gltf.scene

      // Collect all non-skinned meshes and their world matrices BEFORE modifying anything
      root.updateMatrixWorld(true)
      const pairs = []
      root.traverse(child => {
        if (!child.isMesh || child.isSkinnedMesh) return
        pairs.push({ worldMatrix: child.matrixWorld.clone(), geometry: child.geometry.clone() })
      })
      if (!pairs.length) { reject(new Error('No meshes in GLB')); return }

      // Normalization: compute bounding box of the WHOLE scene
      const box = new THREE.Box3().setFromObject(root)
      const center = new THREE.Vector3()
      const size   = new THREE.Vector3()
      box.getCenter(center)
      box.getSize(size)
      const maxDim = Math.max(size.x, size.y, size.z)
      const s = maxDim > 0.001 ? 10 / maxDim : 1

      // Build a flat Group: each mesh has its geometry baked to normalized world space,
      // local transform set to identity.  The Group itself stays at origin/scale-1.
      const group = new THREE.Group()
      for (const { worldMatrix, geometry } of pairs) {
        // Compressed files store positions as small integers: writing scaled
        // values back into those would crush the shape, so work in floats.
        const src = geometry.attributes.position
        const xyz = new Float32Array(src.count * 3)
        for (let i = 0; i < src.count; i++) xyz.set([src.getX(i), src.getY(i), src.getZ(i)], i * 3)
        geometry.setAttribute('position', new THREE.BufferAttribute(xyz, 3))
        geometry.deleteAttribute('normal')          // rebuilt below
        geometry.deleteAttribute('tangent')
        geometry.applyMatrix4(worldMatrix)          // local → world
        geometry.translate(-center.x, -center.y, -center.z)  // center
        geometry.scale(s, s, s)                     // normalize to ~10 units
        geometry.morphAttributes = {}
        geometry.computeVertexNormals()

        const mesh = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({
            color: new THREE.Color('#a8c8e8'),
            side: THREE.DoubleSide,
            roughness: 0.7,
            metalness: 0.1,
          })
        )
        mesh.castShadow = true
        mesh.receiveShadow = true
        group.add(mesh)
      }

      resolve(group)   // THREE.Group (not a BufferGeometry)
    }, undefined, (err) => { URL.revokeObjectURL(url); reject(err) })
  })
}

export async function loadSTLFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const geo = new STLLoader().parse(e.target.result)
        geo.computeVertexNormals()
        normalizeGeometry(geo)
        resolve(geo)
      } catch (err) { reject(err) }
    }
    reader.onerror = reject
    reader.readAsArrayBuffer(file)
  })
}

// ── LED glow meshes ───────────────────────────────────────────────────────────

// Collect the meshes that should glow on an LED model
export function findEmissiveMeshes(group) {
  const GLOW_KEYWORDS = ['dome','glass','lens','bulb','light','glow','led','body','diffuser']
  const named = []
  group.traverse(c => {
    if (!c.isMesh) return
    const n = c.name.toLowerCase()
    if (GLOW_KEYWORDS.some(k => n.includes(k))) named.push(c)
  })
  if (named.length) return named
  // Fallback: every mesh in the model
  const all = []
  group.traverse(c => { if (c.isMesh) all.push(c) })
  return all
}
