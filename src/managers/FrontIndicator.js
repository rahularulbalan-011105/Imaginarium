import * as THREE from 'three'
import { sceneManager } from './SceneManager.js'
import { objectManager } from './ObjectManager.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { robotHeading } from '../combat/robotFront.js'
import { useUiStore } from '../stores/uiStore.js'

// Flipping the switch shows or hides the arrow at once.
useUiStore.subscribe((st, prev) => { if (st.showFront !== prev.showFront) frontIndicatorRef?._sync() })
let frontIndicatorRef = null

// ─────────────────────────────────────────────────────────────────────────────
// FrontIndicator — the editor's "this way is forward" arrow for a robot.
//
// One arrow, drawn from the robot's centre out past its front face along the
// declared front (robotFront.js), with a FRONT tag at the tip. Editor-only
// (hidden in simulation / battle), never raycastable, no store writes. Shown for
// the selected robot root (Viewport) or the robot picked in the Battle panel
// (pin); re-aimed on every transform change so it follows drags.
// ─────────────────────────────────────────────────────────────────────────────

const COLOR = 0x06b6d4
const UP = new THREE.Vector3(0, 1, 0)

class FrontIndicator {
  constructor() {
    this._group = null
    this._rootId = null       // currently shown root
    this._pinned = null       // Battle panel's pick
    this._selected = null     // viewport selection
    this._suppressed = false  // sim / battle on
  }

  _build() {
    const g = new THREE.Group()
    g.userData.isFrontIndicator = true
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 1, COLOR, 0.45, 0.28)
    arrow.line.material.depthTest = false; arrow.cone.material.depthTest = false
    arrow.line.material.transparent = arrow.cone.material.transparent = true
    arrow.line.material.opacity = 0.95; arrow.cone.material.opacity = 0.95
    arrow.line.renderOrder = arrow.cone.renderOrder = 997
    arrow.line.material.linewidth = 2
    // Tag
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 48
    const ctx = cv.getContext('2d')
    ctx.fillStyle = 'rgba(6,182,212,0.92)'; ctx.beginPath(); ctx.roundRect(4, 4, 120, 40, 10); ctx.fill()
    ctx.fillStyle = '#fff'; ctx.font = 'bold 22px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText('FRONT', 64, 25)
    const tex = new THREE.CanvasTexture(cv)
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }))
    tag.scale.set(1.2, 0.45, 1); tag.renderOrder = 998
    // A big flat chevron on the ground in front of the nose: readable from any
    // camera angle, even when the thin arrow is hidden behind the robot.
    const chev = new THREE.Shape([[-0.5, 0], [0, 0.55], [0.5, 0], [0.5, 0.28], [0, 0.83], [-0.5, 0.28]].map(([x, y]) => new THREE.Vector2(x, y)))
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(chev).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide }))
    floor.renderOrder = 996
    g.add(arrow); g.add(tag); g.add(floor)
    g.userData.arrow = arrow; g.userData.tag = tag; g.userData.floor = floor
    g.traverse(c => { c.raycast = () => {} })
    g.visible = false
    sceneManager.scene?.add(g)
    return g
  }

  /** Show one robot's arrow for a moment (after its front was changed). */
  flash(rootId, ms = 4000) {
    clearTimeout(this._flashT)
    this._flashed = rootId
    this._sync()
    this._flashT = setTimeout(() => { this._flashed = null; this._sync() }, ms)
  }

  /** The viewport's selection changed. */
  select(rootId) { this._selected = rootId; this._sync() }
  /** The Battle panel's pick (null to release). */
  pin(rootId) { this._pinned = rootId; this._sync() }
  /** Hide while simulation / battle own the robot. */
  suppress(v) { this._suppressed = !!v; this._sync() }

  _sync() {
    const off = useUiStore.getState().showFront === false
    const id = this._suppressed ? null : (this._flashed || (off ? null : this._selected || this._pinned))
    this._rootId = id
    this.update()
  }

  /** Re-aim from the live meshes (cheap; call after a drag / store change). */
  update() {
    if (!sceneManager.scene) return
    if (!this._group) this._group = this._build()
    const g = this._group
    // The editor can rebuild its scene (the viewport remounting): follow it, or
    // the arrow is drawn into a scene nobody looks at.
    if (g.parent !== sceneManager.scene) sceneManager.scene.add(g)
    const id = this._rootId
    const heading = id ? robotHeading(id) : null
    if (!heading) { if (g.visible) { g.visible = false; sceneManager.requestRender() } return }
    // Assembly bounds → arrow from the centre to just past the front face.
    const box = new THREE.Box3()
    for (const mid of assemblyMembers(id)) { const m = objectManager.getMesh(mid); if (m) { m.updateWorldMatrix(true, true); box.expandByObject(m, true) } }
    if (box.isEmpty()) { g.visible = false; return }
    const c = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const a = heading.axis
    const reach = Math.abs(size.x * a.x) / 2 + Math.abs(size.z * a.z) / 2
    const len = reach + 1.2
    const arrow = g.userData.arrow
    arrow.position.copy(c)
    arrow.setDirection(a)
    const k = Math.max(1, Math.min(4, Math.max(size.x, size.z) / 6))     // bigger robot, bigger marks
    arrow.setLength(len, 0.45 * k, 0.28 * k)
    g.userData.tag.scale.set(1.2 * k, 0.45 * k, 1)
    g.userData.tag.position.copy(c).addScaledVector(a, len + 0.5 * k).addScaledVector(UP, 0.25 * k)
    const across = Math.abs(size.x * a.z) + Math.abs(size.z * a.x)            // the robot's width, seen from the front
    const f = g.userData.floor
    f.scale.setScalar(Math.max(1.5, across * 0.6))
    f.position.set(c.x + a.x * (reach + 0.3), box.min.y + 0.02, c.z + a.z * (reach + 0.3))
    f.rotation.y = Math.atan2(a.x, a.z)
    g.visible = true
    sceneManager.requestRender()
  }

  dispose() { if (this._group) { this._group.removeFromParent(); this._group = null } }
}

export const frontIndicator = new FrontIndicator()
frontIndicatorRef = frontIndicator
