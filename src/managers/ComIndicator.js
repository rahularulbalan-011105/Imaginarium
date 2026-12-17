import * as THREE from 'three'
import { sceneManager } from './SceneManager.js'
import { objectManager } from './ObjectManager.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { effectiveMass } from './physics/MassCalculator.js'

// ─────────────────────────────────────────────────────────────────────────────
// ComIndicator — the editor's live centre-of-mass dot.
//
// A robot tips, spins and shoves according to where its mass really is, and
// that is invisible while you build: a heavy battery at the back is the
// difference between a robot that corners and one that pirouettes. This draws
// the mass-weighted centroid of the whole assembly as a dot, with a plumb line
// to the floor so you can read it against the robot's footprint.
//
// Same contract as FrontIndicator: editor-only, never raycastable, no store
// writes, re-computed on demand (selection change / transform / part added).
// ─────────────────────────────────────────────────────────────────────────────

const COLOR = 0xf59e0b          // amber — distinct from the cyan front arrow
const UP = new THREE.Vector3(0, 1, 0)

class ComIndicator {
  constructor() {
    this._group = null
    this._rootId = null
    this._pinned = null
    this._selected = null
    this._suppressed = false
    this._enabled = true
  }

  _build() {
    const g = new THREE.Group()
    g.userData.isComIndicator = true

    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 20, 16),
      new THREE.MeshBasicMaterial({ color: COLOR, depthTest: false, transparent: true, opacity: 0.95 }),
    )
    dot.renderOrder = 996

    // Plumb line to the floor: the dot alone is ambiguous in a perspective view.
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]),
      new THREE.LineDashedMaterial({ color: COLOR, depthTest: false, transparent: true, opacity: 0.55, dashSize: 0.22, gapSize: 0.16 }),
    )
    line.computeLineDistances()
    line.renderOrder = 995

    // Ground ring where the mass actually bears down.
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.2, 0.3, 24),
      new THREE.MeshBasicMaterial({ color: COLOR, depthTest: false, transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.renderOrder = 995

    const cv = document.createElement('canvas'); cv.width = 96; cv.height = 44
    const ctx = cv.getContext('2d')
    ctx.fillStyle = 'rgba(245,158,11,0.92)'; ctx.beginPath(); ctx.roundRect(4, 4, 88, 36, 9); ctx.fill()
    ctx.fillStyle = '#1f2937'; ctx.font = 'bold 20px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText('CoM', 48, 23)
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true }))
    tag.scale.set(0.9, 0.42, 1); tag.renderOrder = 997

    g.add(dot, line, ring, tag)
    g.userData.dot = dot; g.userData.line = line; g.userData.ring = ring; g.userData.tag = tag
    g.traverse(c => { c.raycast = () => {} })
    g.visible = false
    sceneManager.scene?.add(g)
    return g
  }

  select(rootId) { this._selected = rootId; this._sync() }
  pin(rootId) { this._pinned = rootId; this._sync() }
  suppress(v) { this._suppressed = !!v; this._sync() }
  /** Settings toggle — off hides it everywhere without losing the selection. */
  setEnabled(v) { this._enabled = !!v; this._sync() }

  _sync() {
    this._rootId = (this._suppressed || !this._enabled) ? null : (this._selected || this._pinned)
    this.update()
  }

  /**
   * The assembly's mass-weighted centroid, in world space, plus total mass.
   * Returns null when nothing in the assembly has a mesh yet (models still
   * loading) — the caller just hides the indicator.
   */
  static centroid(rootId) {
    const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
    const c = new THREE.Vector3()
    let total = 0
    for (const id of assemblyMembers(rootId)) {
      const o = byId.get(id)
      const mesh = objectManager.getMesh(id)
      if (!o || !mesh) continue
      const m = Math.max(1e-4, effectiveMass(o))
      mesh.updateWorldMatrix(true, false)
      c.addScaledVector(mesh.getWorldPosition(new THREE.Vector3()), m)
      total += m
    }
    return total > 0 ? { point: c.multiplyScalar(1 / total), mass: total } : null
  }

  update() {
    if (!sceneManager.scene) return
    const id = this._rootId
    if (!id) { if (this._group?.visible) { this._group.visible = false; sceneManager.requestRender() } return }
    if (!this._group) this._group = this._build()
    const g = this._group
    if (g.parent !== sceneManager.scene && sceneManager.scene) sceneManager.scene.add(g)   // the editor rebuilt its scene

    const com = ComIndicator.centroid(id)
    if (!com) { if (g.visible) { g.visible = false; sceneManager.requestRender() } return }

    // Floor = the bottom of the assembly, so the plumb line ends on the robot's
    // own footprint rather than at y=0 (which is wrong for a raised build).
    const box = new THREE.Box3()
    for (const mid of assemblyMembers(id)) {
      const m = objectManager.getMesh(mid)
      if (m) { m.updateWorldMatrix(true, true); box.expandByObject(m, true) }
    }
    const floor = box.isEmpty() ? 0 : box.min.y

    g.userData.dot.position.copy(com.point)
    g.userData.tag.position.copy(com.point).addScaledVector(UP, 0.55)
    g.userData.ring.position.set(com.point.x, floor + 0.02, com.point.z)
    const drop = Math.max(0.01, com.point.y - floor)
    g.userData.line.position.copy(com.point)
    g.userData.line.scale.set(1, drop, 1)
    g.userData.line.computeLineDistances()

    g.visible = true
    sceneManager.requestRender()
  }

  dispose() { if (this._group) { this._group.removeFromParent(); this._group = null } }
}

export const comIndicator = new ComIndicator()
export { ComIndicator }
