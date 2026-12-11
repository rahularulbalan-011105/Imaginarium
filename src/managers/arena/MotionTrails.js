import * as THREE from 'three'

// ─────────────────────────────────────────────────────────────────────────────
// MotionTrails — a fading ribbon behind a weapon part that is moving fast.
//
// Generic on purpose: nothing here knows what a spinner or a hammer is. For each
// moving weapon part it watches the eight corners of the part's own box, and the
// corner travelling fastest (relative to the robot carrying it) IS the tip — the
// rim of a disc, the head of a hammer, the end of a flipper plate. The ribbon is
// swept between that tip and the part's middle, so a spinner draws a blurred
// disc and a hammer draws the arc of its swing.
//
// It reads mesh positions only, so it shows whatever the weapon really did —
// live, or played back in a replay — and nothing when the part is still,
// disabled, or gone.
// ─────────────────────────────────────────────────────────────────────────────

const SAMPLES = 9            // points kept per trail (≈ 0.15 s at 60 fps)
const MIN_SPEED = 26         // su/s relative to the robot before a trail shows
const MAX_TRAILS = 8
const _v = new THREE.Vector3()
const _w = new THREE.Vector3()
const _c = new THREE.Vector3()
const noRaycast = () => {}

export class MotionTrails {
  constructor() {
    this._scene = null
    this._trails = []
    this.enabled = true
  }

  /** parts: [{ mesh, robotMesh }] — the moving weapon parts and what carries them. */
  configure(scene, parts) {
    this.clear()
    this._scene = scene
    for (const p of parts.slice(0, MAX_TRAILS)) {
      const box = new THREE.Box3()
      p.mesh.updateWorldMatrix(true, true)
      // The part's own box, in its own frame (children included).
      const inv = new THREE.Matrix4().copy(p.mesh.matrixWorld).invert()
      p.mesh.traverse((o) => {
        if (!o.isMesh || !o.geometry) return
        o.geometry.computeBoundingBox?.()
        const b = o.geometry.boundingBox?.clone()
        if (b) box.union(b.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)))
      })
      if (box.isEmpty()) continue
      const corners = []
      for (let i = 0; i < 8; i++) corners.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z))
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SAMPLES * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage))
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SAMPLES * 2 * 4), 4).setUsage(THREE.DynamicDrawUsage))
      const idx = []
      for (let i = 0; i < SAMPLES - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2) }
      geo.setIndex(idx)
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      }))
      mesh.userData.isArena = true; mesh.raycast = noRaycast; mesh.frustumCulled = false; mesh.visible = false
      scene.add(mesh)
      this._trails.push({
        part: p.mesh, carrier: p.robotMesh, corners, center: box.getCenter(new THREE.Vector3()),
        prev: corners.map(() => new THREE.Vector3()), prevCarrier: new THREE.Vector3(), primed: false,
        tips: [], mesh, color: p.color ?? new THREE.Color(0xfff1d6),
      })
    }
    return this
  }

  /** Once a frame, after the meshes were placed (live or from a replay). */
  step(dt) {
    if (!this._trails.length || dt <= 0) return
    for (const T of this._trails) {
      const part = T.part
      if (!this.enabled || !part.visible || !part.parent) { this._fade(T); continue }
      part.updateWorldMatrix(true, false)
      T.carrier?.getWorldPosition(_c)
      // The fastest corner, relative to the robot carrying it.
      let best = -1, speed = 0
      for (let i = 0; i < 8; i++) {
        _v.copy(T.corners[i]).applyMatrix4(part.matrixWorld)
        if (T.primed) {
          _w.copy(_v).sub(T.prev[i])
          if (T.carrier) _w.sub(_c).add(T.prevCarrier)
          const s = _w.length() / dt
          if (s > speed) { speed = s; best = i }
        }
        T.prev[i].copy(_v)
      }
      if (T.carrier) T.prevCarrier.copy(_c)
      T.primed = true
      if (best < 0 || speed < MIN_SPEED) { this._fade(T); continue }
      const tip = T.prev[best].clone()
      const mid = T.center.clone().applyMatrix4(part.matrixWorld).lerp(tip, 0.45)
      T.tips.unshift([tip, mid, Math.min(1, (speed - MIN_SPEED) / 60 + 0.35)])
      if (T.tips.length > SAMPLES) T.tips.length = SAMPLES
      this._draw(T)
    }
  }

  _fade(T) {
    if (!T.tips.length) { T.mesh.visible = false; return }
    T.tips.pop()
    if (T.tips.length < 2) { T.tips.length = 0; T.mesh.visible = false; return }
    this._draw(T)
  }

  _draw(T) {
    const n = T.tips.length
    if (n < 2) { T.mesh.visible = false; return }
    const pos = T.mesh.geometry.attributes.position, col = T.mesh.geometry.attributes.color
    for (let i = 0; i < SAMPLES; i++) {
      const [tip, mid, k] = T.tips[Math.min(i, n - 1)]
      pos.setXYZ(i * 2, tip.x, tip.y, tip.z)
      pos.setXYZ(i * 2 + 1, mid.x, mid.y, mid.z)
      const a = i < n ? k * (1 - i / n) * 0.55 : 0
      col.setXYZW(i * 2, T.color.r, T.color.g, T.color.b, a)
      col.setXYZW(i * 2 + 1, T.color.r, T.color.g, T.color.b, a * 0.15)
    }
    pos.needsUpdate = true; col.needsUpdate = true
    T.mesh.visible = true
  }

  /** Forget the history (a replay starts somewhere else in time). */
  reset() { for (const T of this._trails) { T.tips.length = 0; T.primed = false; T.mesh.visible = false } }

  get count() { return this._trails.filter(T => T.mesh.visible).length }

  clear() {
    for (const T of this._trails) { T.mesh.geometry.dispose(); T.mesh.material.dispose(); T.mesh.removeFromParent() }
    this._trails = []
  }
}
