// Device performance profile + quality presets + adaptive render resolution.
//
// Privacy: only what rendering decisions need is read, it stays in this tab, and
// nothing is stored or sent. The GPU string (when the browser exposes it) is only
// substring-matched into a coarse class (software / integrated / discrete).

export const PROFILES = ['low', 'medium', 'high']

// The effective quality in force (set by SceneManager.applyQuality) — lets other
// systems (physics, telemetry, effects) read it without importing the renderer.
let _current = null
export function setCurrentQuality(q) { _current = q }
export function getCurrentQuality() { return _current }

/**
 * The sun's shadow in a battle arena, worked out once before the match from the
 * finished arena's size and then left alone: a shadow map that moved, resized or
 * followed the camera would crawl.
 *
 * The floor is square to the world and the sun comes in over a corner, so the map
 * has to cover its DIAGONAL; anything less cuts shadows off near the pits. Biases
 * are in texels, because acne and gaps are a texel's size whatever the arena's.
 * @param half    arena half-width · `height` = how tall the robots (and their jumps) are
 * @param cap     the profile's largest map · @param maxTexture the GPU's
 */
export function arenaShadow(half, height, { cap = 2048, maxTexture = 4096 } = {}) {
  const dir = { x: 15, y: 25, z: 15 }, n = Math.hypot(dir.x, dir.y, dir.z), flat = Math.hypot(dir.x, dir.z) / n, up = dir.y / n
  const reach = half + 1, diag = reach * Math.SQRT2, air = height * 3
  const right = diag                                     // across the sun
  const top = diag * up + air * flat, bottom = -diag * up // along the floor, and up with what is in the air
  const depth = diag * flat + air * up + 4               // sun to the nearest thing it can meet
  const far = depth + diag * flat + 40 * up              // …and on down into the pits
  const width = Math.max(2 * right, top - bottom)
  let size = 1024
  while (width / size > 0.06 && size * 2 <= Math.min(cap, maxTexture)) size *= 2
  const texel = width / size
  return {
    size, texel, left: -right, right, top, bottom, near: 0.5, far,
    position: { x: (dir.x / n) * depth, y: (dir.y / n) * depth, z: (dir.z / n) * depth },
    normalBias: texel * 1.2, bias: -(texel * 0.5) / far,
  }
}

// What each profile means. Graphics profiles never change the simulation: every
// profile runs the robotics engine at its configured 240 Hz (measured: one robot
// costs ~1 ms per 60 fps frame — rendering, not physics, is what low-end laptops
// struggle with). The lighter 120 Hz "Preview" physics is an explicit opt-in
// (Settings → Performance → Physics quality), never applied automatically.
export const QUALITY_PRESETS = {
  low:    { minPixelRatio: 0.6,  maxPixelRatio: 1.0, shadows: false, shadowMapSize: 512,  arenaShadowMap: 1024, antialias: false, effects: 'low',    physicsMinTimestep: 1 / 240, telemetryHz: 5 },
  medium: { minPixelRatio: 0.75, maxPixelRatio: 1.5, shadows: true,  shadowMapSize: 1024, arenaShadowMap: 2048, antialias: true,  effects: 'medium', physicsMinTimestep: 1 / 240, telemetryHz: 10 },
  high:   { minPixelRatio: 1.0,  maxPixelRatio: 2.0, shadows: true,  shadowMapSize: 2048, arenaShadowMap: 4096, antialias: true,  effects: 'high',   physicsMinTimestep: 1 / 240, telemetryHz: 10 },
}

/** Capability snapshot (safe everywhere: every field degrades to a default). */
export function readCapabilities(gl = null) {
  const nav = typeof navigator !== 'undefined' ? navigator : {}
  const win = typeof window !== 'undefined' ? window : {}
  const caps = {
    cores:       Number(nav.hardwareConcurrency) || 4,
    memoryGB:    Number(nav.deviceMemory) || null,           // Chromium only
    dpr:         Number(win.devicePixelRatio) || 1,
    screenPx:    win.screen ? win.screen.width * win.screen.height : 1920 * 1080,
    mobile:      !!(nav.userAgentData?.mobile ?? /Mobi|Android/i.test(nav.userAgent || '')),
    webgl2:      false,
    maxTexture:  0,
    gpuClass:    'unknown',
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined' && !!win.crossOriginIsolated,
    webrtc:      typeof RTCPeerConnection !== 'undefined',
    indexedDB:   typeof indexedDB !== 'undefined',
  }
  try {
    let ctx = gl
    if (!ctx && typeof document !== 'undefined') {
      const c = document.createElement('canvas')
      ctx = c.getContext('webgl2') || c.getContext('webgl')
    }
    if (ctx) {
      caps.webgl2 = typeof WebGL2RenderingContext !== 'undefined' && ctx instanceof WebGL2RenderingContext
      caps.maxTexture = ctx.getParameter(ctx.MAX_TEXTURE_SIZE) || 0
      const ext = ctx.getExtension('WEBGL_debug_renderer_info')
      const name = String(ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER) || '').toLowerCase()
      caps.gpuClass =
        /swiftshader|llvmpipe|software|basic render/.test(name) ? 'software'
        : /nvidia|geforce|rtx|gtx|quadro|radeon rx|radeon pro|arc a/.test(name) ? 'discrete'
        : /apple m\d|apple gpu/.test(name) ? 'discrete'          // Apple silicon GPUs are strong
        : /intel|uhd|iris|mali|adreno|powervr|radeon|vega/.test(name) ? 'integrated'
        : 'unknown'
    }
  } catch { /* no WebGL → leave defaults; the app shows a compatibility message */ }
  return caps
}

/** Classify into low / medium / high from capabilities. */
export function classify(caps) {
  if (caps.gpuClass === 'software') return 'low'
  let score = 0
  score += caps.cores >= 8 ? 2 : caps.cores >= 4 ? 1 : 0
  if (caps.memoryGB != null) score += caps.memoryGB >= 8 ? 2 : caps.memoryGB >= 4 ? 1 : -1
  score += caps.gpuClass === 'discrete' ? 2 : caps.gpuClass === 'integrated' ? 0 : 1
  if (caps.maxTexture && caps.maxTexture < 8192) score -= 1
  if (!caps.webgl2) score -= 2
  if (caps.mobile) score -= 2
  // A huge high-DPI screen on a modest GPU is the classic laptop trap.
  if (caps.dpr >= 2 && caps.gpuClass !== 'discrete') score -= 1
  const profile = score >= 4 ? 'high' : score >= 1 ? 'medium' : 'low'
  // A fast CPU + lots of RAM doesn't make an integrated GPU fast: measured on Intel
  // UHD, a 42-part scene took 42 ms/paint at 1.5× resolution. Never start it on High.
  return profile === 'high' && caps.gpuClass === 'integrated' ? 'medium' : profile
}

/** Resolve the effective quality settings from the user's choice + overrides. */
export function resolveQuality(choice, detected, overrides = {}) {
  const profile = PROFILES.includes(choice) ? choice : detected
  const q = { profile, auto: !PROFILES.includes(choice), ...QUALITY_PRESETS[profile] }
  if (overrides.renderScale != null) { q.fixedPixelRatio = Math.max(0.5, Math.min(2, overrides.renderScale)) }
  if (overrides.shadows != null) q.shadows = !!overrides.shadows
  if (overrides.antialias != null) q.antialias = !!overrides.antialias
  if (overrides.effects) q.effects = overrides.effects
  if (overrides.telemetryHz) q.telemetryHz = overrides.telemetryHz
  if (overrides.physicsQuality === 'high') q.physicsMinTimestep = 1 / 240
  if (overrides.physicsQuality === 'low') q.physicsMinTimestep = 1 / 120
  return q
}

/**
 * Adaptive render resolution with hysteresis. Feed it the time between rendered
 * frames while the scene is actively animating; it returns the pixel ratio to
 * use. Drops fast when the GPU can't keep up, recovers slowly, never oscillates.
 */
export class AdaptiveResolution {
  constructor({ min = 0.75, max = 1.5, start = max, targetFps = 60 } = {}) {
    this.min = min; this.max = max
    this.ratio = Math.min(max, Math.max(min, start))
    this.budget = 1000 / targetFps
    this.avg = this.budget
    this._slow = 0; this._fast = 0
  }
  setRange(min, max) {
    this.min = min; this.max = max
    this.ratio = Math.min(max, Math.max(min, this.ratio))
  }
  /** @param frameMs time since the previous rendered frame. Returns the new ratio (or the same). */
  sample(frameMs) {
    if (!(frameMs > 0) || frameMs > 250) return this.ratio          // tab switch / hitch: ignore
    this.avg += (frameMs - this.avg) * 0.1                            // EMA over ~10 frames
    if (this.avg > this.budget * 1.25) { this._slow++; this._fast = 0 }        // < ~48 fps
    else if (this.avg < this.budget * 1.05) { this._fast++; this._slow = 0 }   // ≥ ~57 fps
    else { this._slow = 0; this._fast = 0 }
    // ~0.75 s consistently slow → step down; when frames take over twice the budget
    // (< 30 fps) step down after ~15 frames so a heavy scene recovers within a second.
    const veryslow = this.avg > this.budget * 2
    if (this._slow >= (veryslow ? 15 : 45) && this.ratio > this.min) {
      this.ratio = Math.max(this.min, +(this.ratio - 0.1).toFixed(2)); this._slow = 0
    } else if (this._fast >= 240 && this.ratio < this.max) {          // ~4 s consistently fast
      this.ratio = Math.min(this.max, +(this.ratio + 0.05).toFixed(2)); this._fast = 0
    }
    return this.ratio
  }
}
