import * as THREE from 'three'

// ─────────────────────────────────────────────────────────────────────────────
// SpriteSheets — plays the battle's sprite-sheet effects.
//
// A sheet is one PNG holding a grid of frames. It is loaded once, cut into a
// texture array (one layer per frame, so a frame can never bleed into the next,
// at any distance), and every playing copy of it is one instance in one draw
// call with its own frame, place, size and fade.
//
// Nothing here knows about robots: WHAT to play, and when, is SheetEffects.js.
// Time is whatever step(dt) is given, so pause, slow motion and instant replays
// work by passing less or no time.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Every sheet the battle uses. Add a new effect by adding an entry.
 *
 *   texturePath   under public/, relative to the app's base path
 *   columns/rows  the grid · firstFrame/frameCount  which cells hold pictures
 *   fps, loop     playback · fadeInDuration/fadeOutDuration in seconds
 *   scale/opacity multiplies every instance
 *   anchor        the point of the cell (0..1 from its top left) that sits at the
 *                 instance's position
 *   alt           further named anchors an instance may ask for
 *   facing        'upright' rises in world up and turns to the camera
 *                 'axial'   lies along the instance's direction (sparks, jets);
 *                           the picture itself points to its LEFT edge
 *   glow          0 = plain alpha (smoke, dust) … 1 = fully additive (light)
 *   pull          how far toward the camera it is drawn (su per su of size), so
 *                 it does not cut hard into the thing it sits on
 */
export const SHEETS = {
  dust: {
    texturePath: 'assets/vfx/dust-cloud-sheet.png', version: 1,
    columns: 8, rows: 8, firstFrame: 1, frameCount: 50, fps: 30, loop: false,
    scale: 1, opacity: 1, anchor: { x: 0.58, y: 0.86 }, alt: { centre: { x: 0.58, y: 0.5 } },
    facing: 'upright', glow: 0, pull: 0.12, fadeInDuration: 0, fadeOutDuration: 0.25, renderOrder: 6,
  },
  overheat: {
    texturePath: 'assets/vfx/engine-overheat-sheet.png', version: 1,
    columns: 10, rows: 9, firstFrame: 0, frameCount: 90, fps: 30, loop: true,
    scale: 1, opacity: 1, anchor: { x: 0.385, y: 0.86 },
    facing: 'upright', glow: 0.12, pull: 0.1, fadeInDuration: 0.6, fadeOutDuration: 0.8, renderOrder: 7,
  },
  sparks: {
    texturePath: 'assets/vfx/car-scrape-sparks-sheet.png', version: 1,
    columns: 6, rows: 5, firstFrame: 0, frameCount: 30, fps: 30, loop: true,
    scale: 1, opacity: 1, anchor: { x: 0.859, y: 0.64 },
    facing: 'axial', glow: 0.45, pull: 0.06, fadeInDuration: 0.04, fadeOutDuration: 0.16, renderOrder: 8,
  },
}

// ── Pure playback maths (tested) ────────────────────────────────────────────

/**
 * Which two frames to show at `t` seconds, and how far between them. Blending
 * neighbours keeps slow motion smooth instead of stepping.
 */
export function frameAt(sheet, t, out = { a: 0, b: 0, mix: 0, done: false }) {
  const n = sheet.frameCount, f = Math.max(0, t) * sheet.fps
  if (sheet.loop) {
    const i = Math.floor(f) % n
    out.a = i; out.b = (i + 1) % n; out.mix = f - Math.floor(f); out.done = false
  } else {
    const i = Math.min(n - 1, Math.floor(f))
    out.a = i; out.b = Math.min(n - 1, i + 1); out.mix = f >= n - 1 ? 0 : f - Math.floor(f); out.done = f >= n
  }
  return out
}

/** The grid cell of a frame, in pixels. */
export function cellRect(sheet, frame, width, height) {
  const w = Math.floor(width / sheet.columns), h = Math.floor(height / sheet.rows), i = sheet.firstFrame + frame
  return { x: (i % sheet.columns) * w, y: Math.floor(i / sheet.columns) * h, w, h }
}

export const sheetUrl = (s, base = import.meta.env?.BASE_URL || '/') => `${base.endsWith('/') ? base : `${base}/`}${s.texturePath}?v=${s.version}`

// ── Loading: once per page, shared by every battle ──────────────────────────

const cache = new Map()             // sheet key → { promise, texture, aspect, users, timer }
const RELEASE_MS = 60000            // kept this long after the last battle, for a rematch
const breathe = () => new Promise(r => setTimeout(r, 0))

async function cut(sheet) {
  const res = await fetch(sheetUrl(sheet))
  if (!res.ok) throw new Error(`${sheet.texturePath}: HTTP ${res.status}`)
  const img = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  const { w, h } = cellRect(sheet, 0, img.width, img.height)
  if (!w || !h) throw new Error(`${sheet.texturePath}: not a ${sheet.columns}×${sheet.rows} sheet`)
  const cv = document.createElement('canvas')
  cv.width = w; cv.height = h
  const g = cv.getContext('2d', { willReadFrequently: true })
  const size = w * h * 4, data = new Uint8Array(size * sheet.frameCount)
  for (let f = 0; f < sheet.frameCount; f++) {
    const c = cellRect(sheet, f, img.width, img.height)
    g.clearRect(0, 0, w, h)
    g.drawImage(img, c.x, c.y, w, h, 0, 0, w, h)
    const px = g.getImageData(0, 0, w, h).data, at = f * size
    // Premultiplied, so a soft edge keeps its own colour instead of a dark fringe.
    for (let i = 0; i < size; i += 4) {
      const a = px[i + 3]
      if (!a) continue
      data[at + i] = (px[i] * a + 127) / 255; data[at + i + 1] = (px[i + 1] * a + 127) / 255; data[at + i + 2] = (px[i + 2] * a + 127) / 255; data[at + i + 3] = a
    }
    if (f % 6 === 5) await breathe()         // never a long stall
  }
  img.close?.()
  const tex = new THREE.DataArrayTexture(data, w, h, sheet.frameCount)
  tex.format = THREE.RGBAFormat
  tex.type = THREE.UnsignedByteType
  tex.colorSpace = THREE.NoColorSpace        // shown exactly as painted
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  // Once it is on the graphics card the copy in memory is dead weight (~60 MB in all).
  tex.onUpdate = () => { tex.onUpdate = null; tex.image.data = null }
  return { texture: tex, aspect: w / h, cell: [w, h], bytes: data.length }
}

function acquire(key) {
  let c = cache.get(key)
  if (!c) {
    c = { users: 0, texture: null, aspect: 1, timer: null, error: null, loads: 1 }
    c.promise = cut(SHEETS[key]).then((r) => Object.assign(c, r), (e) => {
      // No stand-in picture: the effect is simply not drawn, and the console says why.
      c.error = e
      console.warn(`[vfx] "${key}" could not be loaded — that effect is off.`, e)
      return c
    })
    cache.set(key, c)
  }
  clearTimeout(c.timer)
  c.users++
  return c
}

function release(key) {
  const c = cache.get(key)
  if (!c || --c.users > 0) return
  c.timer = setTimeout(() => {
    if (c.users > 0) return
    cache.delete(key)
    c.promise.then(() => c.texture?.dispose())
  }, RELEASE_MS)
}

/** Dev/tests: what is loaded. */
export const sheetCache = () => Object.fromEntries([...cache].map(([k, c]) => [k, { ready: !!c.texture, users: c.users, cell: c.cell, megabytes: c.bytes ? Math.round(c.bytes / 1048576) : 0, error: c.error ? String(c.error.message || c.error) : null }]))

// ── Drawing ─────────────────────────────────────────────────────────────────

const VERT = /* glsl */`
  in vec4 iPos;      // anchor point · width
  in vec4 iDir;      // direction (axial) · height
  in vec4 iFrame;    // frame a, frame b, mix, opacity
  in vec2 iAnchor;   // the cell point that sits on iPos (0..1 from top left)
  uniform float uPull;
  uniform float uAxial;
  out vec2 vUv;
  out vec4 vFrame;
  void main() {
    vUv = uv; vFrame = iFrame;
    vec3 eye = normalize(cameraPosition - iPos.xyz);
    vec2 off = vec2(uv.x - iAnchor.x, iAnchor.y - uv.y) * vec2(iPos.w, iDir.w);
    vec3 right, up;
    if (uAxial > 0.5) {
      // The picture points left: its left edge lies along the direction.
      right = -iDir.xyz;
      up = cross(eye, right);
      float l = length(up);
      up = l > 0.02 ? up / l : vec3(0.0, 1.0, 0.0);
      if (up.y < 0.0) up = -up;
    } else {
      // Rises straight up in the world. Seen from overhead there is no "up" left to
      // face the camera with, so it turns to lie flat to the view instead.
      vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      float over = smoothstep(0.72, 0.96, abs(eye.y));
      vec3 u = normalize(mix(vec3(0.0, 1.0, 0.0), camUp, over));
      right = normalize(cross(u, eye));
      up = u;
    }
    vec4 mv = viewMatrix * vec4(iPos.xyz + right * off.x + up * off.y, 1.0);
    // Slide it toward the eye along its own line of sight: same picture, nearer depth.
    float d = length(mv.xyz);
    mv.xyz *= max(0.2, 1.0 - uPull * iDir.w / max(d, 0.001));
    gl_Position = projectionMatrix * mv;
  }`

const FRAG = /* glsl */`
  precision highp float;
  precision highp sampler2DArray;
  uniform sampler2DArray uMap;
  uniform float uGlow;
  in vec2 vUv;
  in vec4 vFrame;
  out vec4 outColor;
  void main() {
    vec4 c = mix(texture(uMap, vec3(vUv, vFrame.x)), texture(uMap, vec3(vUv, vFrame.y)), vFrame.z);
    // The outermost sliver of a cell is never drawn, so no frame shows its edge.
    vec2 e = smoothstep(vec2(0.0), vec2(0.03), vUv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - vUv);
    c *= vFrame.w * e.x * e.y;
    if (c.a < 0.004) discard;
    outColor = vec4(c.rgb, c.a * (1.0 - uGlow));
  }`

const MAX = 48                       // instances per sheet: far above any profile's budget
const _f = { a: 0, b: 0, mix: 0, done: false }

class SheetLayer {
  constructor(scene, key) {
    this.key = key
    this.sheet = SHEETS[key]
    this.live = []
    this.eye = new THREE.Vector3(0, 20, 40)
    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2))     // v runs down, like the picture
    geo.setIndex([0, 1, 2, 0, 2, 3])
    for (const [n, k] of [['iPos', 4], ['iDir', 4], ['iFrame', 4], ['iAnchor', 2]]) geo.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(MAX * k), k).setUsage(THREE.DynamicDrawUsage))
    geo.instanceCount = 0
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
      uniforms: { uMap: { value: null }, uGlow: { value: this.sheet.glow }, uPull: { value: this.sheet.pull }, uAxial: { value: this.sheet.facing === 'axial' ? 1 : 0 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    })
    this.mesh = new THREE.Mesh(geo, this.mat)
    this.mesh.frustumCulled = false
    this.mesh.raycast = () => {}
    this.mesh.renderOrder = this.sheet.renderOrder
    this.mesh.userData.isArena = true
    this.mesh.visible = false
    this.mesh.onBeforeRender = (r, s, camera) => { this.eye.setFromMatrixPosition(camera.matrixWorld) }
    scene.add(this.mesh)
    this.res = acquire(key)
  }

  write(cull) {
    const tex = this.res.texture, g = this.mesh.geometry.attributes, S = this.sheet
    let list = tex ? this.live.filter(i => i.shown > 0.003 && i.pos.distanceToSquared(this.eye) < cull * cull) : []
    this.mesh.visible = list.length > 0
    this.mesh.geometry.instanceCount = Math.min(MAX, list.length)
    if (!list.length) return
    if (this.mat.uniforms.uMap.value !== tex) this.mat.uniforms.uMap.value = tex
    // Far ones first, so near smoke lies over far smoke.
    if (list.length > 1) list = list.sort((a, b) => b.pos.distanceToSquared(this.eye) - a.pos.distanceToSquared(this.eye))
    for (let n = 0; n < this.mesh.geometry.instanceCount; n++) {
      const i = list[n], h = i.size / this.res.aspect
      frameAt(S, i.t, _f)
      const A = (i.anchor && S.alt?.[i.anchor]) || S.anchor
      g.iPos.setXYZW(n, i.pos.x, i.pos.y, i.pos.z, i.size * S.scale)
      g.iDir.setXYZW(n, i.dir.x, i.dir.y, i.dir.z, h * S.scale)
      g.iFrame.setXYZW(n, _f.a, _f.b, _f.mix, i.shown * S.opacity)
      g.iAnchor.setXY(n, A.x, A.y)
    }
    for (const a of [g.iPos, g.iDir, g.iFrame, g.iAnchor]) a.needsUpdate = true
  }

  dispose() {
    this.live.length = 0
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose()
    this.mat.dispose()
    release(this.key)
  }
}

export class SpriteSheets {
  constructor() {
    this._layers = null
    this._free = []             // spent instances, reused
    this.cull = 200
  }

  /** With a renderer, each sheet goes onto the graphics card as it arrives (during the count-in), not at the first hit. */
  configure(scene, { renderer = null, camera = null } = {}) {
    if (this._layers) return this
    this._layers = Object.fromEntries(Object.keys(SHEETS).map(k => [k, new SheetLayer(scene, k)]))
    if (renderer) for (const l of Object.values(this._layers)) l.res.promise.then(() => {
      if (!l.mesh.parent || !l.res.texture) return           // the battle is already over, or the sheet failed
      l.mat.uniforms.uMap.value = l.res.texture
      renderer.initTexture(l.res.texture)
      if (camera) renderer.compile(l.mesh, camera, scene)
    })
    return this
  }

  /** Resolves when every sheet has loaded (or failed). */
  ready() { return Promise.all(Object.values(this._layers || {}).map(l => l.res.promise)) }

  aspect(key) { return this._layers?.[key].res.aspect || 1 }

  /**
   * Start one copy. Returns the instance; move it by writing `pos`, `dir`,
   * `size` (su, the width of the whole cell) and `opacity`.
   */
  play(key, { pos, dir = null, size = 2, opacity = 1, speed = 1, at = 0, anchor = null }) {
    const layer = this._layers?.[key]
    if (!layer || layer.live.length >= MAX) return null
    const i = this._free.pop() || { pos: new THREE.Vector3(), dir: new THREE.Vector3() }
    i.pos.copy(pos)
    dir ? i.dir.copy(dir) : i.dir.set(1, 0, 0)
    Object.assign(i, { key, size, opacity, speed, t: at, anchor, fade: layer.sheet.fadeInDuration > 0 ? 0 : 1, shown: 0, ending: false, alive: true })
    i.shown = i.fade * opacity
    layer.live.push(i)
    return i
  }

  /** Let it go: it fades out where it is and is then reused. */
  stop(i) { if (i?.alive) i.ending = true }

  step(dt) {
    if (!this._layers) return
    for (const layer of Object.values(this._layers)) {
      const S = layer.sheet
      for (let n = layer.live.length - 1; n >= 0; n--) {
        const i = layer.live[n]
        i.t += dt * i.speed
        if (i.ending) i.fade -= dt / Math.max(1e-3, S.fadeOutDuration)
        else if (i.fade < 1) i.fade = Math.min(1, i.fade + dt / Math.max(1e-3, S.fadeInDuration))
        const left = S.loop ? Infinity : S.frameCount / S.fps - i.t
        if (i.fade <= 0 && i.ending || left <= 0) { this._drop(layer, n); continue }
        i.shown = Math.max(0, i.fade) * i.opacity * Math.min(1, left / Math.max(1e-3, S.fadeOutDuration))
      }
      layer.write(this.cull)
    }
  }

  _drop(layer, n) {
    const [i] = layer.live.splice(n, 1)
    i.alive = false
    if (this._free.length < MAX) this._free.push(i)
  }

  /** Put away every copy of one sheet (or of all) at once. */
  hush(key = null) {
    for (const layer of Object.values(this._layers || {})) {
      if (key && layer.key !== key) continue
      while (layer.live.length) this._drop(layer, layer.live.length - 1)
      layer.write(this.cull)
    }
  }

  count(key) { return this._layers?.[key].live.length || 0 }

  clear() {
    for (const l of Object.values(this._layers || {})) l.dispose()
    this._layers = null
    this._free.length = 0
  }
}
