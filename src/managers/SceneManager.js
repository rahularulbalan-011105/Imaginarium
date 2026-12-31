import * as THREE from 'three'
import { bootProgress } from '../utils/bootProgress.js'
import { readCapabilities, classify, resolveQuality, AdaptiveResolution, setCurrentQuality } from '../utils/devicePerformance.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { followRotateRing } from './rotateRing.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { objectManager } from './ObjectManager.js'
import { wireManager } from './WireManager.js'
import { setOutlineResolution } from '../utils/selectionOutline.js'
import { raycastFirst } from '../utils/surfaceRaycast.js'
// Subscribed only to wake the renderer when the scene changes (see requestRender).
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useJointStore } from '../stores/jointStore.js'
import { useGearStore } from '../stores/gearStore.js'

// Transform-gizmo screen size (TransformControls' `size`; 1 = library default).
// Constant: the control already normalises for camera distance itself.
const GIZMO_SIZE = 0.6
// Workspace colours per theme (theme/theme.js sets <html data-theme>).
// light = the original white studio with the green work mat — unchanged.
// dark  = the SAME green work mat, grid, shadows, axes and lighting; only the
//         empty space around it (background) is charcoal.
const LIGHT_WORKSPACE = {
  background: 0xffffff, mat: 0xe3fbe7, centerLine: 0x4cc96a, line: 0x95e3a6,
  hemiGround: 0xd9dde6, shadow: 0x1b2a4a, shadowOpacity: 0.34,
  axes: [0xff0000, 0x00ff00, 0x0000ff],   // THREE.AxesHelper's own colours
}
const WORKSPACE_THEMES = {
  light: LIGHT_WORKSPACE,
  dark: { ...LIGHT_WORKSPACE, background: 0x1e1e1e },
}

// Workplane edge length in scene units (1 su = 1 cm): 180 cm.
const GRID_SIZE = 180
class SceneManager {
  constructor() {
    this.scene = null
    this.renderer = null
    this.camera = null
    this.orbitControls = null
    this.transformControls = null
    this.grid = null
    this.axes = null
    this.animationId = null
    this.onTransformChange = null
    this.onDraggingChanged = null
    // Adaptive rendering: paint every frame only while "awake"; otherwise fall
    // back to a low idle rate. requestRender() extends the awake window.
    this._wakeUntil = 0
    this._lastRender = 0
    this._shadowsDirty = true
  }

  /**
   * Wake the renderer to full frame-rate for a short window (default ~400ms).
   * `cameraOnly` = only the view changed (orbit, resize, hover): the shadow map
   * is still valid, so its pass is skipped. Anything that may move/alter objects
   * must use the default (it re-renders shadows).
   */
  requestRender(ms = 400, cameraOnly = false) {
    this._wakeUntil = Math.max(this._wakeUntil, performance.now() + ms)
    if (!cameraOnly) this._shadowsDirty = true
  }

  init(canvas, width, height) {
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0xffffff)
    // No fog: parts keep their colour however far you zoom out.

    // Quality profile. Antialiasing is a context attribute, so it's decided before
    // the renderer exists from cheap signals (no probe context); everything else
    // is refined from the real GPU right after (applyQuality).
    const perf = useUiStore.getState().perf
    const preCaps = readCapabilities({ getParameter: () => 0, getExtension: () => null })
    const preQ = resolveQuality(perf.profile, classify(preCaps), perf.overrides)
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: preQ.antialias, powerPreference: 'high-performance' })
    this.renderer.setSize(width, height)
    setOutlineResolution(width, height)
    this.caps = readCapabilities(this.renderer.getContext())
    this.detectedProfile = classify(this.caps)
    this._antialias = preQ.antialias
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    // The sun never moves, so the shadow map only changes when objects do: it is
    // re-rendered on scene changes (requestRender) instead of on every paint —
    // orbiting the camera no longer redraws every shadow caster a second time.
    this.renderer.shadowMap.autoUpdate = false
    this._shadowsDirty = true
    bootProgress.mark('renderer')
    // Studio look: Neutral tone mapping keeps bright plastic colours saturated
    // (ACES washed purples/oranges out to grey), and a soft studio environment
    // (procedural RoomEnvironment, prefiltered once — no network, ~1 ms) gives
    // every part the gentle gradients + highlights of a product render.
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.toneMappingExposure = 1.0
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this._envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    this.scene.environment = this._envMap
    this.scene.environmentIntensity = 0.55

    this.camera = new THREE.PerspectiveCamera(60, width / height, 0.01, 10000)
    this.camera.position.set(12, 10, 12)
    this.camera.lookAt(0, 0, 0)

    // Lights — sky/ground bounce + a warm key light with soft shadows
    // (the environment above does most of the fill).
    const hemi = new THREE.HemisphereLight(0xffffff, 0xd9dde6, 0.75)
    this.scene.add(hemi)
    this.hemi = hemi

    const sun = new THREE.DirectionalLight(0xfff6ea, 1.9)
    sun.position.set(14, 26, -10)   // high, back-right: shadows fall toward the viewer (visible), like a product shot
    sun.castShadow = true
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.02
    sun.shadow.radius = 3
    // 1024² shadow map — half the memory/fill of 2048² and visually near-identical
    // at this scene scale; a meaningful per-frame saving on integrated GPUs.
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.camera.near = 0.1
    sun.shadow.camera.far = 200
    this.scene.add(sun)
    this.sun = sun
    this.setShadowArea()
    // Never let devicePixelRatio be an uncontrolled multiplier: the profile caps it,
    // and in Auto the adaptive controller lowers it when frames run long.
    this.adaptive = new AdaptiveResolution()
    this.applyQuality()
    this._unsubPerf = useUiStore.subscribe((st, prev) => { if (st.perf !== prev.perf) this.applyQuality() })

    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.35)
    fill.position.set(-10, 5, -15)
    this.scene.add(fill)

    // Shadow catcher: an invisible floor that shows only the soft shadows parts
    // cast on the workplane, so they sit ON the ground instead of floating.
    // Not pickable (raycast is a no-op) and not part of the scene store/physics.
    const catcher = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID_SIZE * 3, GRID_SIZE * 3),
      new THREE.ShadowMaterial({ color: 0x1b2a4a, opacity: 0.34, depthWrite: false }),
    )
    catcher.rotation.x = -Math.PI / 2
    catcher.position.y = -0.002
    catcher.receiveShadow = true
    catcher.raycast = () => {}
    catcher.userData.isShadowCatcher = true
    catcher.renderOrder = -1
    this.scene.add(catcher)
    this.shadowCatcher = catcher

    // Grid
    this.grid = new THREE.GridHelper(GRID_SIZE, GRID_SIZE, 0x4cc96a, 0x95e3a6)
    this.grid.position.y = 0
    // Light green work mat under the lines. A child of the grid, so the grid
    // switch hides both; never pickable, and drawn before the shadows on it.
    const mat = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID_SIZE, GRID_SIZE),
      new THREE.MeshBasicMaterial({ color: 0xe3fbe7, toneMapped: false, depthWrite: false }),
    )
    mat.rotation.x = -Math.PI / 2
    mat.position.y = -0.004
    mat.renderOrder = -2
    mat.raycast = () => {}
    this.grid.add(mat)
    this.gridMat = mat
    this.scene.add(this.grid)

    // Axes
    this.axes = new THREE.AxesHelper(6)
    this.scene.add(this.axes)

    // Follow the light / dark theme: colour now, and again whenever the theme
    // toggle changes <html data-theme>.
    this.applyWorkspaceTheme(document.documentElement.dataset.theme)
    this._themeObserver = new MutationObserver(() => this.applyWorkspaceTheme(document.documentElement.dataset.theme))
    this._themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    // OrbitControls
    this.orbitControls = new OrbitControls(this.camera, this.renderer.domElement)
    this.orbitControls.enableDamping = true
    this.orbitControls.dampingFactor = 0.06
    this.orbitControls.minDistance = 0.5
    this.orbitControls.maxDistance = 500
    // Any camera move (incl. inertial damping frames) keeps the renderer awake.
    this.orbitControls.addEventListener('change', () => this.requestRender(400, true))
    // Pointer / wheel input over the viewport can change hover highlights, previews
    // and pickers in any tool — wake briefly so those always paint immediately.
    for (const ev of ['pointermove', 'pointerdown', 'pointerup', 'wheel']) {
      this.renderer.domElement.addEventListener(ev, () => this.requestRender(250, true), { passive: true })
    }

    // TransformControls — compact gizmo. TransformControls itself already keeps
    // the gizmo a constant size ON SCREEN (it scales its handles by the camera
    // distance every frame), so `size` is a fixed screen-size factor and must
    // NOT be re-scaled with distance — doing that shrank the gizmo to a speck
    // buried inside the selected part whenever you zoomed in on it.
    this.transformControls = new TransformControls(this.camera, this.renderer.domElement)
    this.transformControls.size = GIZMO_SIZE
    followRotateRing(this.transformControls)
    // The middle handle still works (drag to move freely) but its pale shape is not
    // drawn: the black dot (CenterLines) marks the spot, as in every other mode.
    const { translate } = this.transformControls._gizmo.gizmo
    for (const h of translate.children.filter((c) => c.name === 'XYZ')) translate.remove(h)
    this.transformControls.addEventListener('dragging-changed', (e) => {
      this.orbitControls.enabled = !e.value
      this.requestRender()
      if (this.onDraggingChanged) this.onDraggingChanged(e.value)
    })
    this.transformControls.addEventListener('objectChange', () => {
      this.requestRender()
      if (this.onTransformChange) this.onTransformChange()
    })
    this.scene.add(this.transformControls)

    // Repaint whenever any 3D-affecting store changes (add/move/delete, wiring,
    // bonds, joints, gears, patches, panel/tool toggles). The idle floor in the
    // loop is the safety net for anything not covered here.
    for (const store of [
      useSceneStore, useUiStore, useElectronicsStore,
      useRigidStore, useSurfaceStore, useJointStore, useGearStore,
    ]) {
      try { store.subscribe(() => this.requestRender()) } catch (_) { /* non-fatal */ }
    }

    objectManager.init(this.scene)
    wireManager.init(this.scene, this.camera)
    this._startLoop()
    return this
  }

  /**
   * Colour the workspace for the light or dark theme: background, work mat,
   * grid lines, floor shadows and axes. Only colours change — nothing is added,
   * removed or moved — so objects, picking, snapping, the camera and simulation
   * are untouched.
   */
  applyWorkspaceTheme(theme) {
    const t = WORKSPACE_THEMES[theme] ?? WORKSPACE_THEMES.light
    if (!this.scene || this._workspaceTheme === t) return
    this._workspaceTheme = t
    this.scene.background = new THREE.Color(t.background)
    this.hemi?.groundColor.set(t.hemiGround)
    if (this.shadowCatcher) {
      this.shadowCatcher.material.color.set(t.shadow)
      this.shadowCatcher.material.opacity = t.shadowOpacity
    }
    this.gridMat?.material.color.set(t.mat)
    if (this.grid) {
      // GridHelper bakes its two line colours into the geometry: swap in fresh lines.
      const fresh = new THREE.GridHelper(GRID_SIZE, GRID_SIZE, t.centerLine, t.line)
      this.grid.geometry.dispose()
      this.grid.geometry = fresh.geometry
      fresh.material.dispose()
    }
    this.axes?.setColors(...t.axes.map((c) => new THREE.Color(c)))
    this.requestRender()
  }

  // Injected by App so the loop can drive motor animation without a circular import
  onAnimationTick = null

  // Cheap counters for the performance overlay (no per-frame allocation).
  stats = { frames: 0, renderMs: 0, calls: 0, triangles: 0, intervals: new Float32Array(240), intervalN: 0 }

  /** Frame-interval percentile over the recent continuous (awake) frames, in ms. */
  frameTimePercentile(p = 0.95) {
    const st = this.stats, n = Math.min(st.intervalN, st.intervals.length)
    if (!n) return null
    const a = Array.from(st.intervals.subarray(0, n)).sort((x, y) => x - y)
    return a[Math.min(n - 1, Math.floor(n * p))]
  }

  /** (Re)apply the effective quality: pixel-ratio range, shadows, shadow map size. */
  /** How far out the sun casts shadows, su from the middle. The editor's is 30. */
  setShadowArea(r = 30) {
    const { sun } = this, c = sun.shadow.camera, k = r / 30
    sun.position.set(15 * k, 25 * k, 15 * k)
    c.left = c.bottom = -r; c.right = c.top = r; c.far = 200 * k
    c.updateProjectionMatrix()
  }

  applyQuality() {
    if (!this.renderer) return
    const perf = useUiStore.getState().perf
    const q = resolveQuality(perf.profile, this.detectedProfile, perf.overrides)
    this.quality = q
    setCurrentQuality(q)
    const dpr = window.devicePixelRatio || 1
    const max = Math.min(dpr, q.maxPixelRatio), min = Math.min(max, q.minPixelRatio)
    this.adaptive.setRange(min, max)
    const ratio = q.fixedPixelRatio != null ? Math.min(dpr, q.fixedPixelRatio) : (q.auto ? this.adaptive.ratio : max)
    if (!q.auto && q.fixedPixelRatio == null) this.adaptive.ratio = max
    this.renderer.setPixelRatio(ratio)
    const size = q.shadowMapSize
    if (this.sun) {
      this.sun.castShadow = q.shadows
      if (this.sun.shadow.mapSize.x !== size) {
        this.sun.shadow.mapSize.set(size, size)
        this.sun.shadow.map?.dispose(); this.sun.shadow.map = null   // re-allocated at the new size
      }
    }
    this.renderer.shadowMap.enabled = q.shadows
    this._shadowsDirty = true
    this.antialiasPendingReload = q.antialias !== this._antialias
    this.requestRender?.()
  }

  /**
   * Get everything now in the scene ready to draw, and resolve once it has been
   * drawn. A first paint compiles every new shader at once and can freeze the
   * page for many seconds; compiled in the background first, it does not. Never
   * waits for ever: a hidden window paints nothing.
   */
  async prepare(maxMs = 25000) {
    const until = performance.now() + maxMs
    const wait = (ms) => new Promise(res => setTimeout(res, ms))
    if (!this.renderer) return
    const hold = this._holdPaint = {}
    try { await Promise.race([this.renderer.compileAsync(this.scene, this.camera), wait(maxMs)]) }
    catch (e) { console.warn('[scene] shaders will compile as they are drawn', e) }
    if (this._holdPaint !== hold) return               // a newer scene is being prepared
    this._holdPaint = null
    this.requestRender()
    const from = this._lastRender
    while (this._lastRender === from && !document.hidden && performance.now() < until) await wait(16)
  }

  /** Left before it was ready: paint again at once. */
  cancelPrepare() { this._holdPaint = null }

  _startLoop() {
    // Safety-net repaint when nothing woke the renderer. Every scene change wakes it
    // (store subscriptions, gizmo, orbit, viewport input, model loads, simulation),
    // so this only covers a change that forgot to; it was 120 ms (~8 paints/s of a
    // static scene — up to a third of an integrated GPU idling on a large scene).
    const IDLE_INTERVAL = 1000
    const tick = () => {
      this.animationId = requestAnimationFrame(tick)
      this.orbitControls?.update()
      try { wireManager.update() } catch (_) { /* never block motor tick */ }
      try { objectManager.updateWires() } catch (_) { /* never block motor tick */ }
      try { if (this.onAnimationTick) this.onAnimationTick() } catch (e) { console.error('[tick]', e) }

      // Adaptive paint: full frame-rate while awake (interacting / simulating),
      // otherwise a low idle rate. The idle floor guarantees the view still
      // refreshes within ~120ms even if some change forgot to wake us.
      const now = performance.now()
      if (!this._holdPaint && (now < this._wakeUntil || now - this._lastRender >= IDLE_INTERVAL)) {
        // Adaptive resolution samples only continuous (awake) frames — idle
        // repaints are spaced out on purpose and would read as "slow".
        const awake = now < this._wakeUntil
        if (awake && this._lastAwake && this.quality?.auto && this.quality.fixedPixelRatio == null) {
          const r = this.adaptive.sample(now - this._lastRender)
          if (r !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(r)
        }
        this._lastAwake = awake
        // Shadows: re-render the shadow map only when objects may have changed
        // (safety-net paints refresh it too, in case a change forgot to say so).
        if (this._shadowsDirty || !awake) { this.renderer.shadowMap.needsUpdate = true; this._shadowsDirty = false }
        const t0 = performance.now()
        this.renderer.render(this.scene, this.camera)
        const st = this.stats
        // Continuous frames only: idle safety-net repaints are spaced out on purpose.
        if (awake && now - this._lastRender < 250) st.intervals[st.intervalN++ % st.intervals.length] = now - this._lastRender
        st.frames++; st.renderMs += (performance.now() - t0 - st.renderMs) * 0.1
        st.calls = this.renderer.info.render.calls; st.triangles = this.renderer.info.render.triangles
        this._lastRender = now
        if (!this._firstFrame) { this._firstFrame = true; bootProgress.mark('workspace') }
      }
    }
    tick()
  }

  // Keep the transform gizmo a constant apparent screen size by scaling with
  // the camera-to-object distance. Without this, arrows look huge when zoomed
  // in and tiny when zoomed out.
  _updateGizmoScale() {
    const tc = this.transformControls
    if (!tc?.object) return
    const dist = this.camera.position.distanceTo(tc.object.position)
    // ~14% of the distance gives a compact, professional-looking gizmo.
    // Clamp so it never becomes invisible or overwhelmingly large.
    tc.size = Math.max(0.55, Math.min(1.3, dist * 0.15))
  }

  stopLoop() {
    if (this.animationId) {
      cancelAnimationFrame(this.animationId)
      this.animationId = null
    }
  }

  resize(width, height) {
    if (!this.camera || !this.renderer) return
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
    setOutlineResolution(width, height)
    this.requestRender(400, true)
  }

  attachTransformTo(mesh) {
    if (mesh) this.transformControls.attach(mesh)
    else this.transformControls.detach()
  }

  detachTransform() {
    this.transformControls.detach()
  }

  setTransformMode(mode) {
    if (this.transformControls) this.transformControls.setMode(mode)
  }

  // Snap-to-grid for the gizmo. step in scene units (0/null = free movement);
  // rotDeg in degrees (0/null = free rotation).
  setSnap(step, rotDeg) {
    if (!this.transformControls) return
    this.transformControls.setTranslationSnap(step && step > 0 ? step : null)
    this.transformControls.setScaleSnap?.(step && step > 0 ? step : null)
    this.transformControls.setRotationSnap(rotDeg && rotDeg > 0 ? (rotDeg * Math.PI) / 180 : null)
  }

  // The grid shows only when the user wants it AND no test field is on the floor:
  // a field (line track, sumo ring…) is its own separate floor, not drawn on the grid.
  setGridVisible(v) { this._gridWanted = v; this._syncGrid() }
  setFieldActive(on) { this._fieldActive = !!on; this._syncGrid() }
  _syncGrid() {
    if (!this.grid) return
    this.grid.visible = (this._gridWanted ?? true) && !this._fieldActive
    this.requestRender?.()
  }
  setAxesVisible(v) { if (this.axes) this.axes.visible = v }

  // Show a 3D-printer build plate centred on the origin. sizeMm = bed width/depth
  // in millimetres (1 scene unit = 50 mm). Pass visible=false to remove it.
  setPrintBed(visible, sizeMm = 220) {
    if (!this.scene) return
    if (this._printBed) {
      this.scene.remove(this._printBed)
      this._printBed.traverse(c => { c.geometry?.dispose?.(); c.material?.dispose?.() })
      this._printBed = null
    }
    if (!visible) return
    const u = sizeMm / 50
    const group = new THREE.Group()
    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(u, u),
      new THREE.MeshBasicMaterial({ color: 0x4f46e5, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }),
    )
    plate.rotation.x = -Math.PI / 2
    plate.position.y = 0.002
    group.add(plate)
    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(u, u)),
      new THREE.LineBasicMaterial({ color: 0x4f46e5 }),
    )
    border.rotation.x = -Math.PI / 2
    border.position.y = 0.003
    group.add(border)
    group.userData.isPrintBed = true
    this._printBed = group
    this.scene.add(group)
  }

  /** Zoom toward / away from the orbit target. factor < 1 = closer. */
  zoomBy(factor) {
    if (!this.camera || !this.orbitControls) return
    const t = this.orbitControls.target
    const off = this.camera.position.clone().sub(t)
    const d = THREE.MathUtils.clamp(off.length() * factor, this.orbitControls.minDistance, this.orbitControls.maxDistance)
    this.camera.position.copy(t).add(off.setLength(d))
    this.orbitControls.update()
    this.requestRender(400, true)
  }

  /** Frame every visible part (or the given meshes), keeping the viewing direction. */
  fitAll(meshes = null) {
    if (!this.camera || !this.orbitControls) return
    const list = meshes ?? objectManager.getAllMeshes().filter((m) => m.visible && !m.userData.isWire)
    const box = new THREE.Box3()
    for (const m of list) box.expandByObject(m)
    if (box.isEmpty()) { this.resetCamera(); return }
    const center = box.getCenter(new THREE.Vector3())
    const r = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 1)
    const dir = this.camera.position.clone().sub(this.orbitControls.target).normalize()
    // Fit the tighter of the two directions: a narrow (portrait) view is limited
    // by its width, not by the vertical field of view.
    const vHalf = THREE.MathUtils.degToRad(this.camera.fov / 2)
    const hHalf = Math.atan(Math.tan(vHalf) * (this.camera.aspect || 1))
    const dist = r / Math.sin(Math.min(vHalf, hHalf)) * 1.1
    this.orbitControls.target.copy(center)
    this.camera.position.copy(center).addScaledVector(dir, dist)
    this.orbitControls.update()
    this.requestRender(400, true)
  }

  /**
   * Flat ("orthographic-style") view. Instead of swapping in a second camera
   * (several managers hold a reference to this one), the same camera narrows
   * its field of view and steps back by the same ratio: what is framed stays
   * framed, and perspective all but disappears — distances read true.
   */
  setFlatView(flat) {
    if (!this.camera || !this.orbitControls || !!this._flat === !!flat) return
    const t = this.orbitControls.target
    const fromFov = this.camera.fov, toFov = flat ? 4 : 60
    const ratio = Math.tan(THREE.MathUtils.degToRad(fromFov / 2)) / Math.tan(THREE.MathUtils.degToRad(toFov / 2))
    const off = this.camera.position.clone().sub(t).multiplyScalar(ratio)
    this.orbitControls.maxDistance = flat ? 8000 : 500
    this.orbitControls.minDistance = flat ? 5 : 0.5
    this.camera.fov = toFov
    this.camera.far = flat ? 100000 : 10000
    this.camera.position.copy(t).add(off)
    this.camera.updateProjectionMatrix()
    this.orbitControls.update()
    this._flat = !!flat
    this.requestRender(400, true)
  }
  get isFlatView() { return !!this._flat }

  resetCamera() {
    const d = this._flat ? Math.tan(THREE.MathUtils.degToRad(30)) / Math.tan(THREE.MathUtils.degToRad(2)) : 1
    this.camera.position.set(12 * d, 10 * d, 12 * d)
    this.orbitControls.target.set(0, 0, 0)
    this.orbitControls.update()
  }

  /**
   * Turn the view around the orbit target by angles in radians (View Cube drag).
   * Sideways turns without limit; up/down stops looking straight down or up.
   */
  orbitBy(dTheta, dPhi) {
    if (!this.camera || !this.orbitControls?.enabled) return
    const t = this.orbitControls.target
    const s = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(t))
    s.theta += dTheta
    s.phi = THREE.MathUtils.clamp(s.phi + dPhi, 1e-4, Math.PI - 1e-4)
    this.camera.up.set(0, 1, 0)   // the Top / Bottom views change it
    this.camera.position.setFromSpherical(s).add(t)
    this.camera.lookAt(t)
    this.orbitControls.update()
    this.requestRender(400, true)
  }

  // Snap the camera to a standard orthographic-style view, preserving the
  // current target and zoom distance.
  setView(name) {
    if (!this.camera || !this.orbitControls) return
    const target = this.orbitControls.target
    const dist = this.camera.position.distanceTo(target) || 20

    // Unit direction FROM target TO camera for each named view
    const dirs = {
      top:    [0,  1,  0],
      bottom: [0, -1,  0],
      front:  [0,  0,  1],
      back:   [0,  0, -1],
      right:  [1,  0,  0],
      left:   [-1, 0,  0],
      home:   [0.62, 0.52, 0.62],   // iso 3/4 view
    }
    const d = dirs[name] ?? dirs.home
    const len = Math.hypot(d[0], d[1], d[2])
    this.camera.position.set(
      target.x + (d[0] / len) * dist,
      target.y + (d[1] / len) * dist,
      target.z + (d[2] / len) * dist,
    )
    // Looking straight down/up needs an explicit up vector to avoid gimbal flip
    this.camera.up.set(0, 1, 0)
    if (name === 'top')    this.camera.up.set(0, 0, -1)
    if (name === 'bottom') this.camera.up.set(0, 0,  1)
    this.camera.lookAt(target)
    this.orbitControls.update()
  }

  // Name of the view the camera is currently closest to, or 'Perspective'.
  getViewLabel() {
    if (!this.camera || !this.orbitControls) return 'Perspective'
    const dir = this.camera.position.clone().sub(this.orbitControls.target).normalize()
    const axes = [
      ['Top',    new THREE.Vector3(0,  1,  0)],
      ['Bottom', new THREE.Vector3(0, -1,  0)],
      ['Front',  new THREE.Vector3(0,  0,  1)],
      ['Back',   new THREE.Vector3(0,  0, -1)],
      ['Right',  new THREE.Vector3(1,  0,  0)],
      ['Left',   new THREE.Vector3(-1, 0,  0)],
    ]
    for (const [label, v] of axes) {
      if (dir.dot(v) > 0.998) return label   // within ~3.6° of a pure axis
    }
    return 'Perspective'
  }

  fitToView(objectId) {
    const mesh = objectManager.getMesh(objectId)
    if (!mesh) return
    const box = new THREE.Box3().setFromObject(mesh)
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const dist = Math.max(size.x, size.y, size.z) * 2.5
    const dir = this.camera.position.clone().sub(this.orbitControls.target).normalize()
    this.camera.position.copy(center).addScaledVector(dir, dist)
    this.orbitControls.target.copy(center)
    this.orbitControls.update()
  }

  /**
   * Surface under the cursor for the 3D Design tools (Workplane / Ruler / Notes):
   * { point, normal (world, unit), objectId } on the nearest object face, or the
   * floor (y = 0) when the cursor is over empty space, or null (sky).
   */
  pickSurface(event, canvasBounds) {
    const raycaster = new THREE.Raycaster()
    const mouse = new THREE.Vector2(
      ((event.clientX - canvasBounds.left) / canvasBounds.width) * 2 - 1,
      -((event.clientY - canvasBounds.top) / canvasBounds.height) * 2 + 1
    )
    raycaster.setFromCamera(mouse, this.camera)
    const meshes = objectManager.getAllMeshes().filter(o => !o.userData.isWire && !o.userData.isJointHelper)
    const hit = raycaster.intersectObjects(meshes, true).find(h => h.face && !h.object.userData.isPatchMesh && !h.object.userData.isPinSphere && !h.object.userData.isPinLabel)
    if (hit) {
      const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
      return { point: hit.point.clone(), normal, objectId: objectManager.resolveId(hit.object) }
    }
    const p = new THREE.Vector3()
    if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p)) return { point: p, normal: new THREE.Vector3(0, 1, 0), objectId: null }
    return null
  }

  /** Put the grid on a workplane ({origin, normal}) — or back on the floor (null). */
  setWorkplane(wp) {
    if (!this.grid) return
    if (!wp) { this.grid.position.set(0, 0, 0); this.grid.quaternion.identity() }
    else {
      this.grid.position.set(wp.origin.x, wp.origin.y, wp.origin.z)
      this.grid.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(wp.normal.x, wp.normal.y, wp.normal.z).normalize())
    }
    this.requestRender()
  }

  /** The Ruler's 3D marker: an L of two 10-unit arms with 1-unit ticks (null hides it). */
  setRulerMarker(origin, quaternion = null) {
    if (this._ruler) { this.scene.remove(this._ruler); this._ruler.traverse(c => { c.geometry?.dispose?.(); c.material?.dispose?.() }); this._ruler = null }
    if (origin) {
      const g = new THREE.Group()
      const mat = new THREE.LineBasicMaterial({ color: 0xf97316, depthTest: false, transparent: true })
      const pts = [new THREE.Vector3(10, 0, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 10)]
      for (let i = 1; i <= 10; i++) {
        const t = i % 5 === 0 ? 0.35 : 0.18
        pts.push(new THREE.Vector3(i, 0, 0), new THREE.Vector3(i, 0, -t), new THREE.Vector3(i, 0, 0))
      }
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat))
      const zTicks = []
      for (let i = 1; i <= 10; i++) { const t = i % 5 === 0 ? 0.35 : 0.18; zTicks.push(new THREE.Vector3(0, 0, i), new THREE.Vector3(-t, 0, i)) }
      g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(zTicks), mat))
      g.position.set(origin.x, origin.y + 0.01, origin.z)
      if (quaternion) g.quaternion.copy(quaternion)
      g.renderOrder = 999
      g.userData.isRuler = true
      this.scene.add(g)
      this._ruler = g
    }
    this.requestRender()
  }

  pickObject(event, canvasBounds) {
    const raycaster = new THREE.Raycaster()
    const mouse = new THREE.Vector2(
      ((event.clientX - canvasBounds.left) / canvasBounds.width) * 2 - 1,
      -((event.clientY - canvasBounds.top) / canvasBounds.height) * 2 + 1
    )
    raycaster.setFromCamera(mouse, this.camera)
    // recursive=true so Group children are tested; skip wire lines and patch meshes
    // A hidden part must not catch clicks meant for the one you can see.
    const allObjects = objectManager.getAllMeshes().filter(o => !o.userData.isWire && o.visible)
    const hits = raycaster.intersectObjects(allObjects, true)
      .filter(h => !h.object.userData.isPatchMesh)
    if (hits.length === 0) return null

    // Prefer non-plane hits — a plane is almost always a floor/surface, and objects
    // placed on it should be selectable even when their bases touch the plane.
    const resolve = (hit) => {
      const id = objectManager.resolveId(hit.object)
      return id ? objectManager.getMesh(id) : hit.object
    }
    for (const hit of hits) {
      const root = resolve(hit)
      if (root?.userData.type !== 'plane') return root
    }
    return resolve(hits[0])
  }

  // Raycast against one specific object and return the hit point AND face normal
  // both expressed in that object's local space. Returns null on miss.
  pickSurfacePoint(event, canvasBounds, targetMesh) {
    if (!targetMesh || !this.camera) return null
    const raycaster = new THREE.Raycaster()
    const mouse = new THREE.Vector2(
      ((event.clientX - canvasBounds.left) / canvasBounds.width) * 2 - 1,
      -((event.clientY - canvasBounds.top) / canvasBounds.height) * 2 + 1
    )
    raycaster.setFromCamera(mouse, this.camera)

    const candidates = []
    targetMesh.traverse(c => {
      if (c.isMesh && !c.userData.isPinSphere && !c.userData.isPinLabel && !c.userData.isAttachMarker)
        candidates.push(c)
    })
    const hits = raycaster.intersectObjects(candidates, false)
    if (!hits.length) return null

    const hit = hits[0]

    // Hit point in targetMesh local space
    const localPoint = targetMesh.worldToLocal(hit.point.clone())

    // Face normal: hit.face.normal is in the sub-mesh geometry's local space.
    // Transform → world → targetMesh local so it's expressed relative to the root.
    let localNormal = null
    if (hit.face && hit.object.isMesh) {
      const n = hit.face.normal.clone().normalize()
      // to world space via the sub-mesh's normal matrix
      const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)
      n.applyMatrix3(normalMatrix).normalize()
      // to targetMesh local space
      const tq = new THREE.Quaternion()
      targetMesh.getWorldQuaternion(tq)
      n.applyQuaternion(tq.invert())
      localNormal = n
    }

    return { point: localPoint, normal: localNormal }
  }

  // Visible, pickable meshes of the given scene objects (default: all of them).
  // Raycaster ignores `visible`, so hidden pins/markers must be filtered here.
  surfaceCandidates(roots = objectManager.getAllMeshes()) {
    const out = []
    for (const root of roots) {
      if (root.userData.isWire) continue
      root.traverseVisible(c => {
        if (!c.isMesh || !c.geometry) return
        const u = c.userData
        if (u.isPatchMesh || u.isPinSphere || u.isPinLabel || u.isAttachMarker || u.isArena) return
        out.push(c)
      })
    }
    return out
  }

  // Surface under the cursor, for placing parts ON geometry. Like
  // pickSurfacePoint but scene-wide and in WORLD space: returns the nearest hit's
  // root id, point and a unit normal facing the viewer. The normal is the smooth
  // (vertex-interpolated) one when it agrees with the flat face normal, else the
  // face normal — curved parts glide, hard-edged GLBs with odd smoothing stay flat.
  // `candidates` = a cached surfaceCandidates() list (hot path during drags).
  pickSurfaceHit(event, canvasBounds, candidates = null) {
    if (!this.camera) return null
    const raycaster = new THREE.Raycaster()
    raycaster.setFromCamera(new THREE.Vector2(
      ((event.clientX - canvasBounds.left) / canvasBounds.width) * 2 - 1,
      -((event.clientY - canvasBounds.top) / canvasBounds.height) * 2 + 1
    ), this.camera)
    const hit = raycastFirst(raycaster, candidates ?? this.surfaceCandidates(), h => !!objectManager.resolveId(h.object))
    if (!hit) return { ray: raycaster.ray.clone() }

    const obj = hit.object
    const nm = new THREE.Matrix3().getNormalMatrix(obj.matrixWorld)
    const faceNormal = hit.face.normal.clone().applyMatrix3(nm).normalize()
    let normal = faceNormal.clone()
    const na = obj.geometry.attributes.normal
    if (na && !obj.isSkinnedMesh) {           // skinned: attributes are bind-pose
      const pa = obj.geometry.attributes.position
      const { a, b, c } = hit.face
      const local = obj.worldToLocal(hit.point.clone())
      const smooth = THREE.Triangle.getInterpolation(
        local,
        new THREE.Vector3().fromBufferAttribute(pa, a),
        new THREE.Vector3().fromBufferAttribute(pa, b),
        new THREE.Vector3().fromBufferAttribute(pa, c),
        new THREE.Vector3().fromBufferAttribute(na, a),
        new THREE.Vector3().fromBufferAttribute(na, b),
        new THREE.Vector3().fromBufferAttribute(na, c),
        new THREE.Vector3(),
      )
      if (smooth && smooth.lengthSq() > 1e-8) {
        smooth.applyMatrix3(nm).normalize()
        if (smooth.dot(faceNormal) > Math.cos(THREE.MathUtils.degToRad(35))) normal = smooth
      }
    }
    // Double-sided / inverted geometry: always report the side facing the camera.
    if (faceNormal.dot(raycaster.ray.direction) > 0) { faceNormal.negate(); normal.negate() }
    return {
      rootId: objectManager.resolveId(obj), object: obj,
      point: hit.point.clone(), normal, faceNormal, distance: hit.distance,
      ray: raycaster.ray.clone(),
    }
  }

  // Raycast and classify the clicked spot as a corner / edge / face of the hit
  // object (Fusion-style joint origin). Returns world-space feature info or null.
  pickFeature(event, canvasBounds) {
    const raycaster = new THREE.Raycaster()
    const mouse = new THREE.Vector2(
      ((event.clientX - canvasBounds.left) / canvasBounds.width) * 2 - 1,
      -((event.clientY - canvasBounds.top) / canvasBounds.height) * 2 + 1
    )
    raycaster.setFromCamera(mouse, this.camera)
    const allObjects = objectManager.getAllMeshes().filter(o => !o.userData.isWire && !o.userData.isJointHelper)
    const hits = raycaster.intersectObjects(allObjects, true)
      .filter(h => !h.object.userData.isPatchMesh && !h.object.userData.isPinSphere && !h.object.userData.isAttachMarker)
    if (!hits.length) return null

    const hit = hits[0]
    const objectId = objectManager.resolveId(hit.object)
    if (!objectId) return null
    const rootMesh = objectManager.getMesh(objectId)
    if (!rootMesh) return null

    // Local-space extents of the hit sub-mesh (fall back to whole-object box)
    const subMesh = hit.object.isMesh ? hit.object : rootMesh
    let geom = subMesh.geometry
    if (geom && !geom.boundingBox) geom.computeBoundingBox()

    // Hit point in the sub-mesh's local space
    const local = subMesh.worldToLocal(hit.point.clone())

    let min, max
    if (geom?.boundingBox) {
      min = geom.boundingBox.min; max = geom.boundingBox.max
    } else {
      const b = new THREE.Box3().setFromObject(subMesh)
      const c = subMesh.worldToLocal(b.getCenter(new THREE.Vector3()))
      const s = b.getSize(new THREE.Vector3())
      min = new THREE.Vector3(c.x - s.x / 2, c.y - s.y / 2, c.z - s.z / 2)
      max = new THREE.Vector3(c.x + s.x / 2, c.y + s.y / 2, c.z + s.z / 2)
    }

    const center = new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5)
    const ext = new THREE.Vector3((max.x - min.x) / 2, (max.y - min.y) / 2, (max.z - min.z) / 2)

    // For each axis decide if the click sits near that face (within ~30% of the half-extent)
    const axes = ['x', 'y', 'z']
    const rel = new THREE.Vector3().subVectors(local, center)
    const atExtent = {}, sign = {}
    for (const a of axes) {
      const e = ext[a] || 0.0001
      const tol = Math.max(0.18, e * 0.32)
      atExtent[a] = (e - Math.abs(rel[a])) < tol
      sign[a] = rel[a] >= 0 ? 1 : -1
    }
    const hotAxes = axes.filter(a => atExtent[a])

    // Build the snapped feature point in local space + a direction
    const featLocal = center.clone()
    let kind, dirLocal = null
    if (hotAxes.length >= 3) {
      kind = 'corner'
      for (const a of axes) featLocal[a] = center[a] + sign[a] * ext[a]
    } else if (hotAxes.length === 2) {
      kind = 'edge'
      for (const a of hotAxes) featLocal[a] = center[a] + sign[a] * ext[a]
      const freeAxis = axes.find(a => !atExtent[a])
      dirLocal = new THREE.Vector3(freeAxis === 'x' ? 1 : 0, freeAxis === 'y' ? 1 : 0, freeAxis === 'z' ? 1 : 0)
    } else {
      kind = 'face'
      const faceAxis = hotAxes[0] ?? 'y'
      featLocal[faceAxis] = center[faceAxis] + sign[faceAxis] * ext[faceAxis]
      dirLocal = new THREE.Vector3(faceAxis === 'x' ? sign.x : 0, faceAxis === 'y' ? sign.y : 0, faceAxis === 'z' ? sign.z : 0)
    }

    // To world space
    const worldPoint = subMesh.localToWorld(featLocal.clone())
    let worldDir = null
    if (dirLocal) {
      const q = new THREE.Quaternion()
      subMesh.getWorldQuaternion(q)
      worldDir = dirLocal.clone().applyQuaternion(q).normalize()
    }

    return {
      objectId,
      kind,                                                    // 'corner' | 'edge' | 'face'
      point:  { x: worldPoint.x, y: worldPoint.y, z: worldPoint.z },
      dir:    worldDir ? { x: worldDir.x, y: worldDir.y, z: worldDir.z } : null,
    }
  }

  dispose() {
    this._unsubPerf?.(); this._unsubPerf = null
    this._themeObserver?.disconnect(); this._themeObserver = null; this._workspaceTheme = null
    this.stopLoop()
    this.orbitControls?.dispose()
    this.transformControls?.dispose()
    this.renderer?.dispose()
    objectManager.clearAll()
  }
}

export const sceneManager = new SceneManager()
