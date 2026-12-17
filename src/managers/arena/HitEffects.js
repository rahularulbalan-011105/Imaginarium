import * as THREE from 'three'
import { paintMark, MARK_VARIANTS } from './markTextures.js'

// ─────────────────────────────────────────────────────────────────────────────
// HitEffects — pooled, capped 3D combat VFX primitives for the arena.
//
// Pure presentation building blocks; WHAT to show for a given combat event is
// decided by CombatEffectsManager / RobotDamageView. Everything here is pooled
// and hard-capped, lives a short time and cleans itself up:
//   sparks  – two InstancedMeshes (hot core + thin amber rim): long streaks
//             that shorten into dashes and leave flickering embers behind
//   debris  – one InstancedMesh (tumbling metal fragments, bounce on the floor)
//   smoke   – small pool of soft puffs (need per-puff opacity)
//   flashes – brief additive impact flashes
//   rings   – ground shockwave rings (blasts)
//   decals  – scorch / dent marks stuck to a robot part (runtime only)
// All objects are tagged userData.isArena and never raycast.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_SPARKS = 900
const MAX_STREAK = 6         // longest a spark line gets (a robot is about 2 across)
const MAX_DEBRIS = 260
const MAX_SMOKE = 110
const MAX_FLASH = 14
const MAX_RINGS = 4
const MAX_WAVES = 6          // impact shockwaves (oriented to the struck surface)
const MAX_LIGHTS = 2         // brief impact lights: real lights are expensive, so two at most
const FLOOR_Y = 0.05
const SHOWER_COLORS = [0xfff0b0, 0xffdb70, 0xffc23c, 0xffa21e]
const GRAVITY = 42           // su/s² for sparks — light, so they read at arena scale
const DEBRIS_GRAVITY = 85    // fragments fall heavier (the physics world itself is ~196)

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3()
const _v = new THREE.Vector3()
const _head = new THREE.Vector3()
const _c = new THREE.Color()
const _Z = new THREE.Vector3(0, 0, 1)
const _ZERO = new THREE.Matrix4().makeScale(0, 0, 0)
const noRaycast = () => {}

export class HitEffects {
  constructor() {
    this._scene = null
    this._sparks = null; this._sparkData = []; this._sparkLive = 0
    this._debris = null; this._debrisData = []; this._debrisLive = 0
    this._smoke = []; this._smokeLive = []
    this._flashPool = []; this._flashes = []
    this._ringPool = []; this._rings = []
    this._decalPool = []
    this._decalGeo = null
    this._wavePool = []; this._waves = []
    this._lights = []            // { light, t, life, peak } — a fixed pool, made on first use
    // How much of each effect to draw: 1 = all of it. Low graphics and "Fewer
    // effects" turn it down; it never changes what happened, only how much
    // glitter shows it. `lights` / `waves` switch the expensive extras.
    this.detail = { scale: 1, lights: true, waves: true }
    this.size = 1                // sparks are drawn to the size of the robots fighting
  }

  /** `radius`: half the width of the bigger robot, in world units. */
  setScale(radius) { this.size = Math.max(1, Math.min(4.5, (radius || 2) / 1.6)) }

  setDetail({ scale = 1, lights = true, waves = true } = {}) {
    this.detail = { scale: Math.max(0.2, Math.min(1.5, scale)), lights, waves }
    if (!lights) for (const L of this._lights) { L.light.visible = false; L.t = L.life }
  }

  _n(count) { return count <= 0 ? 0 : Math.max(1, Math.round(count * this.detail.scale)) }

  configure(scene) {
    this._scene = scene
    if (this._sparks) return this
    // Sparks: a hair-thin spindle stretched along the way it flies — a hot core
    // inside an amber rim, which is what makes it read on a light floor.
    this._sparks = new THREE.InstancedMesh(
      needle(),
      new THREE.MeshBasicMaterial({ color: 0xffffff, depthWrite: false, toneMapped: false }),
      MAX_SPARKS,
    )
    this._glow = new THREE.InstancedMesh(
      needle(),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false }),
      MAX_SPARKS,
    )
    this._debris = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 0.6, 0.8),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.4 }),
      MAX_DEBRIS,
    )
    for (const im of [this._glow, this._sparks, this._debris]) {
      im.userData.isArena = true
      im.frustumCulled = false
      im.raycast = noRaycast
      im.count = 0
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      scene.add(im)
    }
    this._debris.castShadow = true
    for (let i = 0; i < MAX_SPARKS; i++) {
      this._sparkData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, max: 1, w: 0.03, r: 1, g: 1, b: 1, grav: 1, drag: 1, age: 0, run: 0, hold: 0, chase: 0, wait: 0, ember: false, bounce: false })
      this._sparks.setColorAt(i, _c.setRGB(0, 0, 0))
      this._glow.setColorAt(i, _c)
    }
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this._debrisData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), life: 0, max: 1, size: 0.2 })
      this._debris.setColorAt(i, _c.setRGB(0.2, 0.2, 0.22))
    }
    return this
  }

  // ── Emitters ────────────────────────────────────────────────────────────────

  // Spark spray off `normal` (unit), one-sided, along `bias` if there is one:
  // long hair-thin lines that are there at once, leave the hit, and break up
  // into embers. `life` is how long a line flies; `size` how heavy it is.
  sparks(pos, normal, { count = 8, speed = 12, spread = 0.7, color = 0xffb648, life = 0.3, size = 0.04, bias = null, grav = 1, drag = 2.4 } = {}) {
    hotMetal(_c.setHex(color))
    count = this._lines(count)
    throwAlong(_fan, normal, bias)
    const cone = Math.max(0.03, Math.min(0.2, spread * 0.16))
    for (let i = 0; i < count; i++) {
      const p = this._take()
      if (!p) return
      const big = this._launch(p, pos, _fan, cone, speed)
      p.life = p.max = life * (0.6 + big * 0.7)
      p.w = size * (0.34 + 0.7 * big * big) * this.size ** 0.8
      p.grav = grav * 0.55; p.drag = drag
      if (i % 2 === 0) this._ember(p, pos, speed, grav)
    }
    if (count >= 8) this.flash(pos, { size: 0.26 * this.size, color: 0xf4eeff, life: 0.05 })
  }

  // The heavy burst of metal on metal: longer lines, thrown further, their
  // ends skipping off the floor.
  shower(pos, normal, { count = 14, speed = 30, bias = null } = {}) {
    count = this._lines(count)
    throwAlong(_fan, normal, bias)
    for (let i = 0; i < count; i++) {
      const p = this._take()
      if (!p) return
      _c.setHex(SHOWER_COLORS[(Math.random() * SHOWER_COLORS.length) | 0])
      const big = this._launch(p, pos, _fan, 0.11, speed * 1.2)
      p.life = p.max = 0.22 + big * 0.38 + Math.random() * 0.1
      p.w = (0.017 + 0.038 * big * big) * this.size ** 0.8
      p.bounce = true
      p.grav = 0.6; p.drag = 2.2
      if (i % 2 === 0) this._ember(p, pos, speed, 1)
    }
    if (count >= 8) this.flash(pos, { size: 0.34 * this.size, color: 0xf4eeff, life: 0.06 })
  }

  // Fewer, clearer lines in a big burst; a small trickle is left as asked.
  _lines(count) { return this._n(count > 6 ? 6 + (count - 6) * 0.6 : count) }

  _take() { return this._sparkLive < MAX_SPARKS ? this._sparkData[this._sparkLive++] : null }

  // One line of a burst, in the colour now in `_c`. Its head starts already out
  // along the way it goes, so the whole line is there on the first frame.
  // Sizes are uneven on purpose, as off a grinder: mostly fine, a few long
  // heavy ones, and the odd stray to one side. Returns how big, 0..1.
  _launch(p, pos, fan, cone, speed) {
    const big = Math.random() ** 1.8
    const wide = Math.random() < 0.12 ? cone * 3 : cone
    const v = speed * (0.5 + big * 0.7 + Math.random() * 0.25) * this.size
    p.vel.set(rand(1), rand(1), rand(1)).multiplyScalar(wide).add(fan).normalize()
    const reach = Math.min(MAX_STREAK * 0.8 * this.size, v * (0.04 + 0.09 * big + 0.02 * Math.random()))
    p.pos.copy(pos).addScaledVector(p.vel, reach)
    if (p.pos.y < FLOOR_Y) p.pos.y = FLOOR_Y
    p.vel.multiplyScalar(v)
    p.age = 0; p.run = reach; p.wait = 0; p.ember = false; p.bounce = false
    p.hold = 0.04 + Math.random() * 0.04        // stays joined to the hit this long
    p.chase = v + reach / 0.14                  // then its tail catches it up
    p.r = _c.r; p.g = _c.g; p.b = _c.b
    return big
  }

  // A bead of hot metal left along the way a line went: it shows as the line
  // leaves, drifts, flickers and goes out.
  _ember(from, origin, speed, grav) {
    const p = this._take()
    if (!p) return
    const along = from.run * (0.45 + Math.random() * 1.5)
    _v.copy(from.vel).normalize()
    p.pos.copy(origin).addScaledVector(_v, along)
    p.pos.x += rand(0.25 * this.size); p.pos.y += rand(0.25 * this.size); p.pos.z += rand(0.25 * this.size)
    if (p.pos.y < FLOOR_Y) p.pos.y = FLOOR_Y
    p.vel.copy(_v).multiplyScalar(speed * this.size * (0.08 + Math.random() * 0.14))
    p.vel.x += rand(1.2); p.vel.y += rand(1.2); p.vel.z += rand(1.2)
    p.wait = 0.06 + Math.random() * 0.1
    p.life = p.max = 0.25 + Math.random() ** 2 * 0.85
    p.w = (0.028 + Math.random() * 0.032) * this.size ** 0.8
    p.r = from.r; p.g = from.g; p.b = from.b
    p.age = 0; p.ember = true; p.bounce = true
    p.grav = 0.2 * grav; p.drag = 3
  }

  // Tumbling fragments thrown along `dir` (unit), bouncing on the arena floor.
  debris(pos, dir, { count = 3, speed = 8, spread = 0.6, size = 0.16, color = 0x3a3f47, life = 1.1, up = 7 } = {}) {
    _c.setHex(color)
    count = this._n(count)
    for (let i = 0; i < count; i++) {
      if (this._debrisLive >= MAX_DEBRIS) return
      const idx = this._debrisLive++
      const p = this._debrisData[idx]
      p.pos.copy(pos)
      p.vel.set(rand(1), rand(1), rand(1)).multiplyScalar(spread).add(dir).normalize().multiplyScalar(speed * 1.7 * (0.5 + Math.random() * 0.8))
      p.vel.y += up * 2.6 * (0.4 + Math.random() * 0.8)
      p.rot.set(rand(3), rand(3), rand(3))
      p.spin.set(rand(14), rand(14), rand(14))
      p.life = p.max = life * 2 * (0.7 + Math.random() * 0.6)
      p.size = size * 1.5 * (0.6 + Math.random() * 0.9)
      const shade = 0.75 + Math.random() * 0.5
      this._debris.setColorAt(idx, _cTmp.setRGB(_c.r * shade, _c.g * shade, _c.b * shade))
    }
    if (this._debris.instanceColor) this._debris.instanceColor.needsUpdate = true
  }

  smoke(pos, { size = 0.6, rise = 1.4, life = 0.9, color = 0x8a8e96, opacity = 0.34, vel = null, grow = 2.4 } = {}) {
    let p
    if (this._smokeLive.length >= MAX_SMOKE) p = this._smokeLive.shift()      // recycle the oldest puff
    else {
      let mesh = this._smoke.pop()
      if (!mesh) {
        mesh = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._softTexture(), color: 0x8a8e96, transparent: true, opacity: 0.4, depthWrite: false }))
        mesh.userData.isArena = true; mesh.raycast = noRaycast
        this._scene.add(mesh)
      }
      p = { mesh, vel: new THREE.Vector3(), life: 0, max: 1, size: 1, grow: 2, op: 0.4 }
    }
    p.mesh.position.copy(pos)
    p.vel.set(rand(0.5), rise, rand(0.5))
    if (vel) p.vel.add(vel)
    p.life = p.max = life * (0.8 + Math.random() * 0.4)
    // the soft sprite falls off to nothing at its rim, so it needs more body than a flat puff
    opacity = Math.min(0.95, opacity * 1.9)
    p.size = size; p.grow = grow; p.op = opacity
    p.mesh.material.color.setHex(color)
    p.mesh.material.opacity = opacity
    p.mesh.material.rotation = Math.random() * Math.PI * 2
    p.mesh.scale.setScalar(size * 2.2)
    p.mesh.visible = true
    this._smokeLive.push(p)
  }

  // Very short additive flash at an impact point.
  flash(pos, { size = 0.5, color = 0xffe2b0, life = 0.07 } = {}) {
    if (this._flashes.length >= MAX_FLASH) return
    let mesh = this._flashPool.pop()
    if (!mesh) {
      mesh = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._softTexture(), color: 0xffffff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }))
      mesh.userData.isArena = true; mesh.raycast = noRaycast
      this._scene.add(mesh)
    }
    mesh.position.copy(pos)
    mesh.material.color.setHex(color)
    mesh.visible = true
    this._flashes.push({ mesh, t: 0, life, size })
  }

  // Expanding shockwave ring on the ground (blasts only).
  ring(pos, { radius = 6, color = 0xffc27a, life = 0.35 } = {}) {
    if (this._rings.length >= MAX_RINGS) return
    let mesh = this._ringPool.pop()
    if (!mesh) {
      mesh = new THREE.Mesh(
        new THREE.RingGeometry(0.82, 1, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      )
      mesh.userData.isArena = true; mesh.raycast = noRaycast
      this._scene.add(mesh)
    }
    mesh.position.set(pos.x, FLOOR_Y + 0.04, pos.z)
    mesh.material.color.setHex(color)
    mesh.visible = true
    this._rings.push({ mesh, t: 0, life, radius })
  }

  // A shockwave from a heavy impact: a thin ring that grows out of the struck
  // surface, facing along its normal, and fades. Cosmetic only — it pushes
  // nothing and hurts nothing.
  shockwave(pos, normal, { radius = 3, color = 0xffd9a0, life = 0.32, opacity = 0.7 } = {}) {
    if (!this.detail.waves || this._waves.length >= MAX_WAVES) return
    let mesh = this._wavePool.pop()
    if (!mesh) {
      mesh = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 1, 48),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      )
      mesh.userData.isArena = true; mesh.raycast = noRaycast; mesh.frustumCulled = false
      this._scene.add(mesh)
    }
    mesh.position.copy(pos)
    // RingGeometry lies in XY: turn its +Z to the surface normal.
    mesh.quaternion.setFromUnitVectors(_Z, _v.copy(normal).normalize())
    mesh.material.color.setHex(color)
    mesh.visible = true
    this._waves.push({ mesh, t: 0, life, radius, op: opacity })
  }

  // A brief real light at a big impact, so the hull around it lights up for a
  // moment. Two at most; the oldest is reused.
  light(pos, { color = 0xffb35c, intensity = 40, distance = 8, life = 0.12 } = {}) {
    if (!this.detail.lights || !this._scene) return
    let L = this._lights.find(x => x.t >= x.life)
    if (!L && this._lights.length < MAX_LIGHTS) {
      const light = new THREE.PointLight(0xffffff, 0, 8, 2)
      light.userData.isArena = true
      this._scene.add(light)
      L = { light, t: 1, life: 1, peak: 0 }
      this._lights.push(L)
    }
    if (!L) L = this._lights.reduce((a, b) => (a.t / a.life > b.t / b.life ? a : b))
    L.light.position.copy(pos)
    L.light.color.setHex(color)
    L.light.distance = distance
    L.light.intensity = intensity
    L.light.visible = true
    L.t = 0; L.life = life; L.peak = intensity
  }

  // Impact mark stuck to `host` (a robot part's root mesh) exactly at a world
  // point, lying ON the surface: its plane is oriented by the surface normal and
  // lifted a hair off it (plus polygon offset) so it never z-fights or floats.
  // `type` picks the look (see MARKS); all marks of a type share ONE material.
  // Returns the decal; give it back with releaseDecal().
  decal(host, worldPos, normal, { type = 'bullet', size = 0.3 } = {}) {
    size = fitMark(host, size * (MARK_SCALE[type] || 1), size)
    let d = this._decalPool.pop()
    if (!d) {
      d = new THREE.Mesh(this._decalGeo || (this._decalGeo = new THREE.PlaneGeometry(1, 1)), this._markMaterial(type))
      d.receiveShadow = false
      d.userData.isArena = true; d.userData.isCombatDecal = true
      d.raycast = noRaycast
      d.matrixAutoUpdate = false
    }
    d.material = this._markMaterial(type, (Math.random() * MARK_VARIANTS) | 0)
    d.userData.markType = type
    // Broad worn patches sit under the individual hits; glow sits on top.
    d.renderOrder = type === 'wear' || type === 'scorch' || type === 'soot' ? 1 : type === 'hot' ? 3 : 2
    const lift = type === 'wear' || type === 'scorch' || type === 'soot' ? 0.008 : type === 'hot' ? 0.02 : 0.014
    // World pose → host-local matrix (host may be non-uniformly scaled).
    _q.setFromUnitVectors(_Z, normal)
    _q.multiply(_qRoll.setFromAxisAngle(_Z, Math.random() * Math.PI * 2))
    _m.compose(_v.copy(worldPos).addScaledVector(normal, lift), _q, _s.set(size, size, size))
    host.updateWorldMatrix(true, false)
    d.matrix.copy(host.matrixWorld).invert().multiply(_m)
    d.matrixWorldNeedsUpdate = true
    host.add(d)
    return d
  }

  releaseDecal(d) {
    d.removeFromParent()
    this._decalPool.push(d)
  }

  // Soft round falloff shared by smoke + flash sprites.
  _softTexture() {
    if (this._softTex) return this._softTex
    const n = 64, cv = document.createElement('canvas')
    cv.width = cv.height = n
    const g = cv.getContext('2d')
    const grad = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2)
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.3, 'rgba(255,255,255,0.6)')
    grad.addColorStop(0.65, 'rgba(255,255,255,0.18)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, n, n)
    this._softTex = new THREE.CanvasTexture(cv)
    return this._softTex
  }

  // One shared material per mark type (never one per hit).
  _markMaterial(type, variant = 0) {
    if (!this._markMats) this._markMats = {}
    const key = type + ':' + variant
    let m = this._markMats[key]
    if (!m) {
      const tex = (canvas, colour) => {
        const t = new THREE.CanvasTexture(canvas)
        if (colour) t.colorSpace = THREE.SRGBColorSpace
        t.anisotropy = 4
        return t
      }
      const flat = type === 'hot'
      const art = flat ? null : paintMark(type, variant)
      const common = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }
      m = this._markMats[key] = flat
        ? new THREE.MeshBasicMaterial({ ...common, map: tex(hotCanvas(), true), toneMapped: false, blending: THREE.AdditiveBlending })
        : new THREE.MeshStandardMaterial({ ...common, map: tex(art.color, true), normalMap: tex(art.normal, false), roughness: 0.42, metalness: 0.35 })
    }
    return m
  }

  // ── Per-frame ───────────────────────────────────────────────────────────────
  step(dt) {
    // Sparks.
    let n = this._sparkLive
    for (let i = 0; i < n; i++) {
      const p = this._sparkData[i]
      if (p.wait > 0) {                                           // an ember not yet shed
        p.wait -= dt
        this._sparks.setMatrixAt(i, _ZERO); this._glow.setMatrixAt(i, _ZERO)
        continue
      }
      p.life -= dt
      if (p.life <= 0 || (p.pos.y < 0 && !p.bounce)) {
        // swap-remove
        const last = this._sparkData[--n]
        this._sparkData[n] = p; this._sparkData[i] = last
        i--
        continue
      }
      p.age += dt
      p.vel.y -= GRAVITY * p.grav * this.size * dt
      p.vel.multiplyScalar(Math.max(0, 1 - p.drag * 0.7 * dt))
      p.pos.addScaledVector(p.vel, dt)
      if (p.bounce && p.pos.y < FLOOR_Y && p.vel.y < 0) { p.pos.y = FLOOR_Y; p.vel.y *= -0.42; p.vel.x *= 0.7; p.vel.z *= 0.7 }
      const speed = p.vel.length()
      if (speed > 1e-3) _q.setFromUnitVectors(_Z, _v.copy(p.vel).divideScalar(speed))
      const k = p.life / p.max
      let w = p.w * Math.min(1, k * 2.5), L                        // it thins away as it dies
      if (p.ember) {
        if (Math.random() < 0.18) w *= 0.25                        // flicker
        L = Math.max(w * 1.6, speed * 0.02)
      } else {
        // The whole way back to the hit at first; then a shortening dash.
        p.run += speed * dt
        const left = p.run - Math.max(0, p.age - p.hold) * p.chase
        L = Math.max(w * 3, Math.min(left, speed * 0.3 * k, MAX_STREAK * this.size))
        if (p.age < p.hold) L = Math.min(p.run, MAX_STREAK * this.size)
      }
      const at = speed > 1e-3 ? _head.copy(p.pos).addScaledVector(_v, -L / 2) : p.pos
      _m.compose(at, _q, _s.set(w, w, L))
      this._sparks.setMatrixAt(i, _m)
      // White-hot when thrown, cooling to its own gold.
      this._sparks.setColorAt(i, _c.setRGB(p.r, p.g, p.b).lerp(HOT, Math.max(0, Math.min(1, k * 1.6 - 0.45))))
      _m.compose(at, _q, _s.set(w * 2.1, w * 2.1, L))
      this._glow.setMatrixAt(i, _m)
      // The rim is the same metal, redder (electric sparks keep their blue).
      const warm = p.r >= p.b
      this._glow.setColorAt(i, _c.setRGB(p.r, p.g * (warm ? 0.62 : 1), p.b * (warm ? 0.12 : 1)))
    }
    this._sparkLive = n
    this._sparks.count = this._glow.count = n
    if (n) {
      this._sparks.instanceMatrix.needsUpdate = this._glow.instanceMatrix.needsUpdate = true
      this._sparks.instanceColor.needsUpdate = this._glow.instanceColor.needsUpdate = true
    }

    // Debris.
    n = this._debrisLive
    let colorDirty = false
    for (let i = 0; i < n; i++) {
      const p = this._debrisData[i]
      p.life -= dt
      if (p.life <= 0) {
        const lastIdx = --n, last = this._debrisData[lastIdx]
        this._debrisData[lastIdx] = p; this._debrisData[i] = last
        if (lastIdx !== i) { this._debris.getColorAt(lastIdx, _c); this._debris.setColorAt(i, _c); colorDirty = true }
        i--
        continue
      }
      p.vel.y -= DEBRIS_GRAVITY * dt
      p.pos.addScaledVector(p.vel, dt)
      if (p.pos.y < FLOOR_Y + p.size * 0.3 && p.vel.y < 0) {
        p.pos.y = FLOOR_Y + p.size * 0.3
        p.vel.y *= -0.32; p.vel.x *= 0.6; p.vel.z *= 0.6
        p.spin.multiplyScalar(0.5)
        if (Math.abs(p.vel.y) < 1) p.vel.y = 0
      }
      p.rot.x += p.spin.x * dt; p.rot.y += p.spin.y * dt; p.rot.z += p.spin.z * dt
      const k = Math.min(1, p.life / (p.max * 0.25))            // shrink out at the end
      _m.compose(p.pos, _q.setFromEuler(p.rot), _s.setScalar(p.size * k))
      this._debris.setMatrixAt(i, _m)
    }
    this._debrisLive = n
    this._debris.count = n
    if (n) this._debris.instanceMatrix.needsUpdate = true
    if (colorDirty && this._debris.instanceColor) this._debris.instanceColor.needsUpdate = true

    // Smoke.
    for (let i = this._smokeLive.length - 1; i >= 0; i--) {
      const p = this._smokeLive[i]
      p.life -= dt
      if (p.life <= 0) { p.mesh.visible = false; this._smoke.push(p.mesh); this._smokeLive.splice(i, 1); continue }
      const k = p.life / p.max
      p.vel.multiplyScalar(Math.max(0, 1 - 1.2 * dt))
      p.mesh.position.addScaledVector(p.vel, dt)
      p.mesh.scale.setScalar(p.size * 2.2 * (1 + (1 - k) * p.grow))
      p.mesh.material.opacity = p.op * k
    }

    // Flashes.
    for (let i = this._flashes.length - 1; i >= 0; i--) {
      const f = this._flashes[i]
      f.t += dt
      const k = f.t / f.life
      if (k >= 1) { f.mesh.visible = false; this._flashPool.push(f.mesh); this._flashes.splice(i, 1); continue }
      f.mesh.scale.setScalar(f.size * 2.6 * (0.6 + k * 0.6))
      f.mesh.material.opacity = 1 - k
    }

    // Rings.
    for (let i = this._rings.length - 1; i >= 0; i--) {
      const r = this._rings[i]
      r.t += dt
      const k = r.t / r.life
      if (k >= 1) { r.mesh.visible = false; this._ringPool.push(r.mesh); this._rings.splice(i, 1); continue }
      r.mesh.scale.setScalar(r.radius * (0.15 + 0.85 * (1 - (1 - k) * (1 - k))))
      r.mesh.material.opacity = 0.55 * (1 - k)
    }

    // Shockwaves.
    for (let i = this._waves.length - 1; i >= 0; i--) {
      const w = this._waves[i]
      w.t += dt
      const k = w.t / w.life
      if (k >= 1) { w.mesh.visible = false; this._wavePool.push(w.mesh); this._waves.splice(i, 1); continue }
      w.mesh.scale.setScalar(w.radius * (0.12 + 0.88 * (1 - (1 - k) * (1 - k))))
      w.mesh.material.opacity = w.op * (1 - k) * (1 - k)
    }

    // Impact lights: a fast rise is implicit (they start at peak), then out.
    for (const L of this._lights) {
      if (L.t >= L.life) continue
      L.t += dt
      const k = Math.min(1, L.t / L.life)
      L.light.intensity = L.peak * (1 - k) * (1 - k)
      if (k >= 1) { L.light.visible = false; L.light.intensity = 0 }
    }
  }

  // Live object counts (dev/debug + tests).
  stats() {
    return { sparks: this._sparkLive, debris: this._debrisLive, smoke: this._smokeLive.length, flashes: this._flashes.length, rings: this._rings.length, waves: this._waves.length, lights: this._lights.filter(L => L.t < L.life).length }
  }

  clear() {
    const drop = (m, geo = false) => { if (geo) m.geometry?.dispose(); m.material?.dispose?.(); m.removeFromParent() }
    for (const im of [this._glow, this._sparks, this._debris]) if (im) { im.geometry.dispose(); im.material.dispose(); im.removeFromParent(); im.dispose?.() }
    this._glow = this._sparks = this._debris = null
    this._sparkData = []; this._debrisData = []; this._sparkLive = this._debrisLive = 0
    for (const p of this._smokeLive) drop(p.mesh)
    for (const m of this._smoke) drop(m)
    for (const f of this._flashes) drop(f.mesh)
    for (const m of this._flashPool) drop(m)
    for (const r of this._rings) drop(r.mesh, true)
    for (const m of this._ringPool) drop(m, true)
    for (const d of this._decalPool) d.removeFromParent()
    for (const m of Object.values(this._markMats || {})) { m.map?.dispose(); m.normalMap?.dispose(); m.dispose() }
    this._markMats = null
    this._decalGeo?.dispose(); this._softTex?.dispose()
    this._decalGeo = this._softTex = null
    this._smoke = []; this._smokeLive = []; this._flashes = []; this._flashPool = []
    this._rings = []; this._ringPool = []; this._decalPool = []
    for (const w of this._waves) drop(w.mesh, true)
    for (const m of this._wavePool) drop(m, true)
    this._waves = []; this._wavePool = []
    for (const L of this._lights) { L.light.removeFromParent(); L.light.dispose?.() }
    this._lights = []
  }

  /**
   * Put every live particle away at once (a replay is about to re-create the
   * moment it shows). Pooled objects stay pooled; nothing is freed.
   */
  hush() {
    this._sparkLive = 0; if (this._sparks) this._sparks.count = this._glow.count = 0
    this._debrisLive = 0; if (this._debris) this._debris.count = 0
    for (const p of this._smokeLive) { p.mesh.visible = false; this._smoke.push(p.mesh) }
    this._smokeLive = []
    for (const f of this._flashes) { f.mesh.visible = false; this._flashPool.push(f.mesh) }
    this._flashes = []
    for (const r of this._rings) { r.mesh.visible = false; this._ringPool.push(r.mesh) }
    this._rings = []
    for (const w of this._waves) { w.mesh.visible = false; this._wavePool.push(w.mesh) }
    this._waves = []
    for (const L of this._lights) { L.t = L.life; L.light.visible = false; L.light.intensity = 0 }
  }
}

// ── Impact mark painters (canvas → shared texture per type) ───────────────────
// Each reads on BOTH light and dark hulls: a dark pit/soot plus a bright
// bare-metal or glowing element.
// Marks are sized to read from the chase camera, but never wider than the part
// they sit on (a mark hanging off an edge floats in the air).
const MARK_SCALE = { bullet: 1.8, dent: 1.3, wear: 1.15, scorch: 1.1, soot: 1.2, torn: 1.25, hot: 1.2 }
const _fit = new THREE.Vector3()
function fitMark(host, wanted, least) {
  const geo = host.geometry
  if (!geo?.attributes?.position) return Math.max(least, wanted)
  if (!geo.boundingBox) geo.computeBoundingBox()
  geo.boundingBox.getSize(_fit).multiply(host.getWorldScale(new THREE.Vector3()))
  const dims = [Math.abs(_fit.x), Math.abs(_fit.y), Math.abs(_fit.z)].sort((a, b) => a - b)
  return Math.max(least, Math.min(wanted, dims[1] * 0.75 || wanted))
}

// The glow of a freshly worked hot spot.
function hotCanvas() {
  const n = 128, cv = document.createElement('canvas')
  cv.width = cv.height = n
  const g = cv.getContext('2d')
  const gr = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2)
  gr.addColorStop(0, 'rgba(255,214,150,1)'); gr.addColorStop(0.25, 'rgba(255,122,31,0.8)'); gr.addColorStop(0.6, 'rgba(200,50,10,0.3)'); gr.addColorStop(1, 'rgba(120,20,0,0)')
  g.fillStyle = gr; g.fillRect(0, 0, n, n)
  return cv
}

const HOT = new THREE.Color(0xfff3b8)
const GOLD = new THREE.Color(0xffc94a)

// Struck steel throws pale gold, whatever orange a caller asked for. Cold
// colours (electric arcs) and white are left alone.
function hotMetal(c) {
  return c.r >= c.b ? c.lerp(GOLD, 0.4) : c
}

// A unit spindle along +Z: a point at each end, widest toward the head. Eight
// triangles, shared by every spark.
function needle() {
  const tail = [0, 0, -0.5], head = [0, 0, 0.5]
  const ring = [[0.5, 0, 0.22], [0, 0.5, 0.22], [-0.5, 0, 0.22], [0, -0.5, 0.22]]
  const v = []
  for (let i = 0; i < 4; i++) {
    const a = ring[i], b = ring[(i + 1) % 4]
    v.push(...a, ...b, ...head, ...b, ...a, ...tail)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3))
  return g
}

// The one way a stream of sparks goes: off the surface and to one side of it,
// a little upward. Without a stated direction a side is picked at random, so a
// hit throws a fan and never a round firework.
function throwAlong(out, normal, bias) {
  out.copy(normal).normalize().multiplyScalar(0.55)
  if (bias && bias.lengthSq() > 1e-6) out.add(_tan.copy(bias).normalize())
  else {
    _tan.set(rand(1), rand(0.3), rand(1))
    _tan.addScaledVector(normal, -_tan.dot(normal))
    if (_tan.lengthSq() > 1e-6) out.add(_tan.normalize())
  }
  out.y += 0.3
  return out.lengthSq() > 1e-6 ? out.normalize() : out.set(0, 1, 0)
}

const _fan = new THREE.Vector3()
const _tan = new THREE.Vector3()
const _cTmp = new THREE.Color()
const _qRoll = new THREE.Quaternion()
function rand(m) { return (Math.random() - 0.5) * 2 * m }
