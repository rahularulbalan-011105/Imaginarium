// Tinkercad-style handles on the selected part (transformMode === 'handles'):
//
//   six dots       — one straight out from the middle of each side, always the
//                    same distance away on screen: pull one and only that side
//                    moves (Shift = evenly). Coloured like the Move arrows.
//   black dot      — in the middle of the part: the whole part, evenly. Up or
//                    right = bigger. Dragging the part itself doesn't move it.
//   Shift + drag   — on the selected part itself (any mode): an even resize;
//                    away from the part's middle = bigger (beginEqualDrag).
//   on a shaft     — only slide (arrow) and spin (ring), see shaftAdjust.js
//   attached       — four arrows slide the part along the face it is attached to,
//                    the ring turns it there (kind 'joint', see attachAdjust.js).
//                    The black dot moves everything attached: up / down and sideways.
//
// Everything works in the part's own rotated frame, so a turned part still
// resizes along its own sides. Sizes snap to the move-snap step. One undo step
// per drag. Wired parts (boards, sensors, motors…) keep their real size.
import * as THREE from 'three'
import { create } from 'zustand'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { shaftOf, turnOnShaft, saveShaftPose } from './shaftAdjust.js'
import { sceneManager } from './SceneManager.js'
import { objectManager } from './ObjectManager.js'
import { recordSnapshot } from './history/editorDispatch.js'
import { isNonPhysical } from './physics/robotics/sceneGraph.js'
import { keepAboveFloor } from './floor.js'
import { carryBonded, beginBondResize, refitBondResize } from './bondCarry.js'
import { jointOf, jointFrame, beginJointDrag, applyJointDrag, beginWholeDrag, applyWholeDrag, about, wholeOf } from './attachAdjust.js'
import { PIN_DEFS } from '../utils/electronicsFactory.js'
import { beginWeaponResize, applyWeaponResize, uniformFactor, weaponSizeLabel } from './weaponResize.js'
import { ELECTRONICS_TYPES } from '../utils/elecTypes.js'

/** Live read-out while a part is resized / lifted / turned: text + position in the
 *  3D view (px), drawn next to the pointer by DragReadout. */
export const useHandleDrag = create(() => ({ label: null, x: 0, y: 0 }))

const WHITE = 0xffffff, ORANGE = 0xf97316, INK = 0x111827
const DOT_GAP = 2.6        // part → dot, in handle sizes (≈ 11 px each)
const AXIS_COLOR = { x: 0xef4444, y: 0x22c55e, z: 0x3b82f6 }
/** Electronics keep their real size: no resize handles, no size labels to type in. */
export const isRealSize = (o) => !!PIN_DEFS[o.type] || ELECTRONICS_TYPES.has(o.type) || o.type.startsWith('weapon_')
/** Wheels and casters have their own size settings instead of handles. */
export const noResize = (o) => isRealSize(o) || o.type === 'wheel' || o.type === 'caster'

function mat(color) {
  return new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 1 })
}

class HandlesManager {
  constructor() {
    this.group = null
    this.targetId = null
    this.handles = []          // meshes with userData.handle = { kind, ... }
    this.hover = null
    this.drag = null
    this._ray = new THREE.Raycaster()
  }

  init() {
    if (this.group || !sceneManager.scene) return
    this.group = new THREE.Group()
    this.group.name = 'tinkercad-handles'
    this.group.userData.isHelper = true
    this.group.visible = false
    sceneManager.scene.add(this.group)
    sceneManager.orbitControls?.addEventListener('change', () => this._layout())
    useSceneStore.subscribe((s, prev) => { if (s.objects !== prev.objects && this.targetId && !this.drag) this._layout() })
  }

  dispose() {
    if (!this.group) return
    this.group.removeFromParent()
    this.group.traverse((n) => { n.geometry?.dispose?.(); n.material?.dispose?.() })
    this.group = null; this.handles = []; this.targetId = null
  }

  /** Show handles on one part (or none). `kind`: 'joint' for an attached part. */
  setTarget(id, kind = null) {
    if (!this.group) this.init()
    if (!this.group) return
    const inHoleTool = useUiStore.getState().holeToolActive
    const onShaft = !!useElectronicsStore.getState().attachments[id]
    if (id === this.targetId && kind === this.kind && inHoleTool === this.inHoleTool && onShaft === this.onShaft && this.handles.length) { this._layout(); return }
    this.onShaft = onShaft
    this.kind = kind
    this.targetId = id
    this.inHoleTool = inHoleTool
    this._build()
    this._layout()
  }

  get active() { return !!this.drag }
  /** Is one of the handles a dot in the middle of the part? */
  get hasDot() { return !!this.group?.visible && this.handles.some((h) => ['equal', 'joint-move'].includes(h.userData.handle.kind)) }

  // ── Build the handle meshes (sizes are unit; _layout scales them) ──────────
  _build() {
    for (const h of this.handles) {
      for (const n of [h, ...h.children, h.userData.stalk]) if (n) { n.removeFromParent(); n.geometry.dispose(); n.material.dispose() }
    }
    this.handles = []
    const obj = this._obj()
    if (!obj) { this.group.visible = false; return }
    const add = (geo, color, handle) => {
      const m = new THREE.Mesh(geo, mat(color))
      m.renderOrder = 1000
      m.userData.handle = handle
      m.userData.baseColor = color
      this.group.add(m); this.handles.push(m)
      return m
    }
    // A round dot with a white edge, turned to face the camera (_layout). A side
    // dot also gets a thin line back to the side it belongs to.
    const dot = (color, handle, stalk = false) => {
      const h = add(new THREE.CircleGeometry(0.5, 32), color, handle)
      const rim = new THREE.Mesh(new THREE.CircleGeometry(0.68, 32), mat(WHITE))
      rim.renderOrder = 999
      h.add(rim)
      if (stalk) {
        const line = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(6, 3)), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }))
        line.renderOrder = 998
        line.frustumCulled = false
        h.userData.stalk = line
        this.group.add(line)
      }
      return h
    }
    if (this.onShaft) {
      add(new THREE.ConeGeometry(0.5, 1.2, 20), ORANGE, { kind: 'slide' })
      add(new THREE.BufferGeometry(), AXIS_COLOR.z, { kind: 'spin' })
      return
    }
    if (this.kind === 'joint') {
      // One unit long, pointing up; _layoutJoint turns it.
      const arrow = () => mergeGeometries([
        new THREE.CylinderGeometry(0.035, 0.035, 0.7, 10).translate(0, 0.35, 0),
        new THREE.ConeGeometry(0.15, 0.36, 20).translate(0, 0.82, 0),
      ])
      for (const sign of [1, -1]) {
        add(arrow(), AXIS_COLOR.x, { kind: 'joint-slide', axis: 'u', sign })
        add(arrow(), AXIS_COLOR.y, { kind: 'joint-slide', axis: 'v', sign })
      }
      add(new THREE.BufferGeometry(), AXIS_COLOR.z, { kind: 'joint-spin' })
      if (wholeOf(this.targetId)) dot(INK, { kind: 'joint-move' })
      return
    }
    // In the Hole tool a hole is dragged by its mouth: the top dot and the even one
    // would be in the way there. (Depth is set in the tool's own bar.)
    const dragged = this.inHoleTool && obj.isHole && obj.holeFor
    if (!noResize(obj)) {
      for (const axis of ['x', 'y', 'z']) for (const sign of [1, -1]) {
        if (!(dragged && axis === 'y' && sign > 0)) dot(AXIS_COLOR[axis], { kind: 'side', axis, sign }, true)
      }
      if (!dragged) dot(INK, { kind: 'equal' })
    }
    // Size mode shows only the resize dots: moving and turning have their own
    // controls (Move / Turn in the top bar).
  }

  _obj() { return this.targetId ? useSceneStore.getState().objects.find((o) => o.id === this.targetId) : null }

  // The part's frame without scale (position + rotation) and its box in that frame.
  _frame(id = this.targetId) {
    const mesh = objectManager.getMesh(id)
    if (!mesh) return null
    mesh.updateMatrixWorld(true)
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3()
    mesh.matrixWorld.decompose(pos, quat, scl)
    const R = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1))
    const Rinv = R.clone().invert()
    const box = new THREE.Box3(), m = new THREE.Matrix4(), v = new THREE.Vector3()
    const shown = (n) => { for (let p = n; p && p !== mesh.parent; p = p.parent) if (!p.visible) return false; return true }
    mesh.traverse((n) => {
      if (!n.isMesh || isNonPhysical(n) || !n.geometry || !shown(n)) return
      if (n !== mesh && n.userData?.id && n.userData.id !== id) return   // another part riding on this one
      if (!n.geometry.boundingBox) n.geometry.computeBoundingBox()
      const bb = n.geometry.boundingBox
      m.multiplyMatrices(Rinv, n.matrixWorld)
      for (let i = 0; i < 8; i++) box.expandByPoint(v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(m))
    })
    if (box.isEmpty()) return null
    return { R, Rinv, quat, pos, box }
  }

  // ── Place + size every handle (screen-constant size) ───────────────────────
  _layout() {
    if (!this.group) return
    const f = this.targetId && this._frame()
    if (!f || !this.handles.length) { this.group.visible = false; sceneManager.requestRender?.(100); return }
    const { R, box } = f
    const cam = sceneManager.camera
    const px = (p) => p.distanceTo(cam.position) * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * 0.034   // ≈ 11 px
    const W = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(R)
    const mid = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    if (this.onShaft) { this._layoutShaft(px); return }
    if (this.kind === 'joint') { this._layoutJoint(f, px); return }
    const view = cam.position.clone().sub(W(mid.x, mid.y, mid.z)).normalize()
    for (const h of this.handles) {
      const k = h.userData.handle
      if (k.kind === 'side') {
        const side = mid.clone()
        side[k.axis] += k.sign * size[k.axis] / 2
        const from = W(side.x, side.y, side.z)
        const dir = new THREE.Vector3().setComponent('xyz'.indexOf(k.axis), k.sign).applyQuaternion(f.quat)
        const unit = px(from), at = from.clone().addScaledVector(dir, unit * DOT_GAP)
        this._setDot(h, at, unit)
        // Pointing (almost) at the camera it can't be pulled, and would cover the middle dot.
        h.visible = size[k.axis] > 1e-3 && (Math.abs(dir.dot(view)) < 0.9 || this.drag?.k === k)
        const line = h.userData.stalk, p = line.geometry.attributes.position
        p.setXYZ(0, from.x, from.y, from.z); p.setXYZ(1, at.x, at.y, at.z); p.needsUpdate = true
        line.visible = h.visible
      } else {
        const at = W(mid.x, mid.y, mid.z)
        this._setDot(h, at, px(at) * 1.2)
      }
    }
    this.group.visible = true
    sceneManager.requestRender?.(100)
  }

  _setDot(h, at, unit) {
    h.position.copy(at)
    h.quaternion.copy(sceneManager.camera.quaternion)
    h.scale.setScalar(unit * (h === this.hover ? 1.35 : 1.1))
  }

  // Slide arrow past the outer end of the part, spin ring around the shaft.
  _layoutShaft(px) {
    const s = shaftOf(this.targetId)
    if (!s) { this.group.visible = false; return }
    const size = new THREE.Box3().setFromObject(s.mesh).getSize(new THREE.Vector3())
    const radius = Math.max(size.x, size.y, size.z) / 2
    const unit = px(s.center)
    const reach = Math.abs(s.outward.x) * size.x / 2 + Math.abs(s.outward.y) * size.y / 2 + Math.abs(s.outward.z) * size.z / 2
    for (const h of this.handles) {
      if (h.userData.handle.kind === 'slide') {
        h.position.copy(s.center).addScaledVector(s.outward, reach + unit * 2.4)
        h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), s.outward)
        h.scale.setScalar(unit * 1.6)
      } else {
        h.geometry.dispose()
        h.geometry = new THREE.TorusGeometry(radius + unit * 1.2, unit * 0.24, 8, 96)
        h.position.copy(s.center)
        h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), s.outward)
      }
    }
    this.group.visible = true
    sceneManager.requestRender?.(100)
  }

  // How far a part reaches along a world direction from its middle.
  _reach(f, dir) {
    const s = f.box.getSize(new THREE.Vector3()).multiplyScalar(0.5)
    const d = dir.clone().applyQuaternion(f.quat.clone().invert())
    return Math.abs(d.x) * s.x + Math.abs(d.y) * s.y + Math.abs(d.z) * s.z
  }

  // Arrows along the face the part is attached to, and a ring to turn it there.
  _layoutJoint(f, px) {
    const joint = jointOf(this.targetId), fr = joint && jointFrame(joint)
    if (!fr) { this.group.visible = false; return }
    const center = f.box.getCenter(new THREE.Vector3()).applyMatrix4(f.R)
    const unit = px(center)
    const reach = { u: this._reach(f, fr.u), v: this._reach(f, fr.v) }
    for (const h of this.handles) {
      const k = h.userData.handle
      if (k.kind === 'joint-slide') {
        const dir = fr[k.axis].clone().multiplyScalar(k.sign)
        h.position.copy(center).addScaledVector(dir, reach[k.axis] + unit * 0.4)
        h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)
        h.scale.setScalar(unit * 4.6)
      } else if (k.kind === 'joint-move') {
        this._setDot(h, center, unit * 1.2)
      } else {
        h.geometry.dispose()
        h.geometry = new THREE.TorusGeometry(Math.hypot(reach.u, reach.v) + unit * 0.8, unit * 0.16, 8, 96)
        h.position.copy(center)
        h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), fr.n)
      }
    }
    this.group.visible = true
    sceneManager.requestRender?.(100)
  }

  _pick(e, bounds) {
    const hit = this._pickAt(e, bounds)
    if (hit) return hit
    // The dots are small and the arrows and ring thin: a near miss counts.
    for (const [dx, dy] of [[5, 0], [-5, 0], [0, 5], [0, -5]]) {
      const near = this._pickAt({ clientX: e.clientX + dx, clientY: e.clientY + dy }, bounds)
      if (near) return near
    }
    return null
  }

  _pickAt(e, bounds) {
    if (!this.group?.visible) return null
    const ndc = new THREE.Vector2(((e.clientX - bounds.left) / bounds.width) * 2 - 1, -((e.clientY - bounds.top) / bounds.height) * 2 + 1)
    this._ray.setFromCamera(ndc, sceneManager.camera)
    const hits = this._ray.intersectObjects(this.handles.filter((h) => h.visible), false)
    // The arrows win over a ring passing in front of them.
    const hit = hits.find((h) => h.object.userData.handle.kind !== 'joint-spin') ?? hits[0]
    return hit ? hit.object : null
  }

  /** Is there a handle under the pointer? */
  isAt(e, bounds) { return !!this._pick(e, bounds) }

  _setHover(h) {
    if (this.hover === h) return
    this.hover?.material.color.setHex(this.hover.userData.baseColor)
    this.hover = h
    if (h && h.userData.baseColor !== INK) h.material.color.setHex(ORANGE)   // the middle dot is always black
    if (!this.drag) this._layout()   // a dot grows a little under the mouse
    sceneManager.requestRender?.(100)
  }

  // ── Pointer: called by the Viewport ────────────────────────────────────────
  /** Returns true when the press landed on a handle (the drag has started). */
  pointerDown(e, bounds) {
    const h = this._pick(e, bounds)
    if (!h) return false
    const obj = this._obj(), f = this._frame()
    if (!obj || !f) return false
    const k = h.userData.handle
    const cam = sceneManager.camera
    if (k.kind === 'slide' || k.kind === 'spin') {
      const s = shaftOf(this.targetId)
      if (!s) return false
      const toCam = cam.position.clone().sub(s.center)
      const normal = k.kind === 'spin' ? s.outward : toCam.sub(s.outward.clone().multiplyScalar(toCam.dot(s.outward))).normalize()
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, k.kind === 'spin' ? s.center : h.position)
      const start = this._hit(e, bounds, plane)
      if (!start) return false
      this.drag = { k, s, plane, start, from: { position: s.mesh.position.clone(), quaternion: s.mesh.quaternion.clone() } }
      if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
      this._setHover(h)
      return true
    }
    if (k.kind.startsWith('joint')) {
      const drag = k.kind === 'joint-move' ? this._beginMove(e, bounds, h) : this._beginJoint(e, bounds, h, f)
      if (!drag) return false
      this.drag = { k, screen: true, ...drag }
      if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
      this._setHover(h)
      return true
    }
    if (k.kind === 'equal') {
      if (!this._startEqual(e, bounds, obj)) return false
      this._setHover(h)
      return true
    }
    // Measured on screen, not on a 3D plane: a plane seen edge-on (Top view)
    // made a handle dead or wildly over-sensitive.
    const out = new THREE.Vector3().setComponent('xyz'.indexOf(k.axis), k.sign).applyQuaternion(f.quat)
    this.drag = {
      k, f, screen: this._screenAxis(e, bounds, h.position, out),
      obj: JSON.parse(JSON.stringify({ position: obj.position, rotation: obj.rotation, scale: obj.scale })),
    }
    if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
    this._setHover(h)
    return true
  }

  pointerMove(e, bounds) {
    if (!this.drag) { this._setHover(this._pick(e, bounds)); return !!this.hover }
    const d = this.drag
    if (d.attached) {
      const label = d.k.kind === 'joint-move' ? this._dragMove(e, bounds, d) : this._dragJoint(e, bounds, d)
      if (label) { d.moved = true; useHandleDrag.setState({ label, x: e.clientX - bounds.left, y: e.clientY - bounds.top }) }
      this._layout()
      return true
    }
    const p = d.screen ? null : this._hit(e, bounds, d.plane)
    if (!p && !d.screen) return true
    if (d.k.kind === 'slide' || d.k.kind === 'spin') {
      const { s, from } = d
      if (d.k.kind === 'slide') {
        const dist = THREE.MathUtils.clamp(p.clone().sub(d.start).dot(s.outward), -3, 3)
        const scale = s.rotor.getWorldScale(new THREE.Vector3())[s.axis] || 1
        s.mesh.position.copy(from.position)
        s.mesh.position[s.axis] += (dist / scale) * s.sign
        s.mesh.updateMatrixWorld(true)
        useHandleDrag.setState({ label: `Slide ${Math.round(dist * 100) / 100}` })
      } else {
        const a = d.start.clone().sub(s.center), b = p.clone().sub(s.center)
        let ang = Math.atan2(a.clone().cross(b).dot(s.outward), a.dot(b))
        const step = THREE.MathUtils.degToRad(e.shiftKey ? 1 : 15)
        ang = Math.round(ang / step) * step
        // About the shaft's local axis; `sign` keeps the turn the way the mouse went.
        turnOnShaft(s, new THREE.Quaternion().setFromAxisAngle(s.axisLocal, ang * s.sign), from, s.center)
        useHandleDrag.setState({ label: `${Math.round(THREE.MathUtils.radToDeg(ang))}°` })
      }
      useHandleDrag.setState({ x: e.clientX - bounds.left, y: e.clientY - bounds.top })
      this._layout()
      return true
    }
    const ui = useUiStore.getState()
    const step = ui.snapTranslate > 0 ? ui.snapTranslate : 0.1
    const snapLen = (v) => Math.max(step, Math.round(v / step) * step)
    const { f, k } = d
    const s0 = d.obj.scale, P0 = new THREE.Vector3(d.obj.position.x, d.obj.position.y, d.obj.position.z)
    // Before anything moves: where the parts stuck to this one sit.
    // A part of an imported weapon: the whole weapon resizes, evenly.
    if (d.weapon === undefined) d.weapon = beginWeaponResize(this.targetId)
    if (!d.weapon && d.bondSnap === undefined) d.bondSnap = beginBondResize(this.targetId)
    // In the part's own turned frame, relative to its origin.
    const lo = f.box.min, hi = f.box.max
    const fac = { x: 1, y: 1, z: 1 }, anchor = { x: 0, y: lo.y, z: 0 }
    if (k.kind === 'equal') {
      // Every side by the same factor, about the middle of the base: the
      // handle follows the mouse out (bigger) or in (smaller).
      const big = Math.max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z, 1e-6)
      const u0 = Math.max((d.reach + this._pulled(e, d.screen)) / d.reach, 0)
      const u = snapLen(big * u0) / big
      fac.x = fac.y = fac.z = u
      anchor.x = (lo.x + hi.x) / 2; anchor.z = (lo.z + hi.z) / 2
    } else {
      // The side follows the mouse, the one across from it stays where it is.
      // With Shift the whole part changes evenly about the middle of that side.
      const old = hi[k.axis] - lo[k.axis]
      const u = old > 1e-6 ? snapLen(Math.max(old + this._pulled(e, d.screen), 0)) / old : 1
      if (e.shiftKey) {
        for (const ax of ['x', 'y', 'z']) { fac[ax] = u; anchor[ax] = (lo[ax] + hi[ax]) / 2 }
        if (k.axis !== 'y') anchor.y = lo.y
      } else fac[k.axis] = u
      anchor[k.axis] = k.sign > 0 ? lo[k.axis] : hi[k.axis]
    }
    if (d.weapon) {
      applyWeaponResize(d.weapon, uniformFactor(fac))
      useHandleDrag.setState({ label: weaponSizeLabel(d.weapon), x: e.clientX - bounds.left, y: e.clientY - bounds.top })
      this._layout()
      return true
    }
    // Scaling about the origin moves the anchor; shift the part to pin it.
    const dLocal = new THREE.Vector3(anchor.x * (1 - fac.x), anchor.y * (1 - fac.y), anchor.z * (1 - fac.z))
    const P = P0.clone().add(dLocal.applyQuaternion(f.quat))
    const next = { position: { x: P.x, y: P.y, z: P.z }, scale: { x: s0.x * fac.x, y: s0.y * fac.y, z: s0.z * fac.z } }
    const sz = f.box.getSize(new THREE.Vector3())
    const r2 = (v) => Math.round(v * 100) / 100
    useHandleDrag.setState({ label: `Size ${r2(sz.x * fac.x)} × ${r2(sz.z * fac.z)} × ${r2(sz.y * fac.y)} (W × D × H)` })
    useHandleDrag.setState({ x: e.clientX - bounds.left, y: e.clientY - bounds.top })
    useSceneStore.getState().updateObject(this.targetId, next)
    const mesh = objectManager.getMesh(this.targetId)
    if (mesh) {
      mesh.position.set(next.position.x, next.position.y, next.position.z)
      mesh.scale.set(next.scale.x, next.scale.y, next.scale.z)
      mesh.updateMatrixWorld(true)
    }
    // Parts stuck to it stay against the face they sit on (not stretched apart).
    if (d.bondSnap) refitBondResize(d.bondSnap)
    // Whatever is stuck to it (and to that) follows, store included.
    carryBonded(this.targetId)
    // A turned part grows about its own base, which can reach under the grid.
    keepAboveFloor(this.targetId)
    this._layout()
    return true
  }

  // ── Attached parts ─────────────────────────────────────────────────────────
  _beginJoint(e, bounds, h, f) {
    const attached = beginJointDrag(this.targetId)
    const fr = attached && jointFrame(attached.joint)
    if (!fr) return null
    const k = h.userData.handle
    const center = f.box.getCenter(new THREE.Vector3()).applyMatrix4(f.R)
    if (k.kind === 'joint-slide') {
      const dir = fr[k.axis].clone().multiplyScalar(k.sign)
      return { attached, dir, pull: this._screenAxis(e, bounds, h.position, dir), range: this._slideRange(attached.joint, dir) }
    }
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(fr.n, center)
    const view = sceneManager.camera.position.clone().sub(center).normalize()
    const start = Math.abs(fr.n.dot(view)) > 0.15 ? this._hit(e, bounds, plane) : null
    if (start) return { attached, n: fr.n, center, plane, start, total: 0, last: 0 }
    // The ring is seen from its edge: turn by pulling sideways along it.
    const side = new THREE.Vector3().crossVectors(fr.n, view).normalize()
    return { attached, n: fr.n, center, pull: this._screenAxis(e, bounds, center, side), radius: Math.max(this._reach(f, side), 0.5) }
  }

  // How far the part can slide and still touch the one it is attached to.
  _slideRange({ bond }, dir) {
    const span = (id) => {
      const box = this._frame(id)
      if (!box) return null
      const c = box.box.getCenter(new THREE.Vector3()).applyMatrix4(box.R).dot(dir), r = this._reach(box, dir)
      return [c - r, c + r]
    }
    const other = bond.childId === this.targetId ? bond.parentId : bond.childId
    const a = span(this.targetId), b = span(other)
    if (!a || !b) return [-Infinity, Infinity]
    const keep = Math.min(a[1] - a[0], b[1] - b[0]) * 0.1
    return [Math.min(0, b[0] - a[1] + keep), Math.max(0, b[1] - a[0] - keep)]
  }

  _dragJoint(e, bounds, d) {
    const ui = useUiStore.getState()
    if (d.k.kind === 'joint-slide') {
      const step = ui.snapTranslate > 0 ? ui.snapTranslate : 0.1
      const want = Math.round(this._pulled(e, d.pull) / step) * step
      const dist = THREE.MathUtils.clamp(want, d.range[0], d.range[1])
      const by = d.dir.clone().multiplyScalar(dist)
      applyJointDrag(d.attached, new THREE.Matrix4().makeTranslation(by.x, by.y, by.z))
      return `Slide ${Math.round(dist * 100) / 100}`
    }
    let ang
    if (d.pull) ang = this._pulled(e, d.pull) / d.radius
    else {
      const p = this._hit(e, bounds, d.plane)
      if (!p) return null
      const a = d.start.clone().sub(d.center), b = p.sub(d.center)
      const now = Math.atan2(a.clone().cross(b).dot(d.n), a.dot(b))
      // Keep counting past half a turn.
      d.total += THREE.MathUtils.euclideanModulo(now - d.last + Math.PI, Math.PI * 2) - Math.PI
      d.last = now
      ang = d.total
    }
    const step = THREE.MathUtils.degToRad(e.shiftKey ? 1 : (ui.snapRotateDeg > 0 ? ui.snapRotateDeg : 15))
    ang = Math.round(ang / step) * step
    applyJointDrag(d.attached, about(d.center, new THREE.Matrix4().makeRotationAxis(d.n, ang)))
    return `${Math.round(THREE.MathUtils.radToDeg(ang))}°`
  }

  // The black dot: everything attached follows the mouse on an upright plane facing
  // the view, so up lifts it. Seen from above there is no "up": it moves on the grid.
  _beginMove(e, bounds, h) {
    const attached = beginWholeDrag(this.targetId)
    if (!attached) return null
    const view = sceneManager.camera.getWorldDirection(new THREE.Vector3())
    const flat = Math.abs(view.y) > 0.9
    const n = flat ? new THREE.Vector3(0, 1, 0) : view.setY(0).normalize()
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, h.position)
    const start = this._hit(e, bounds, plane)
    return start && { attached, plane, start }
  }

  _dragMove(e, bounds, d) {
    const p = this._hit(e, bounds, d.plane)
    if (!p) return null
    const step = useUiStore.getState().snapTranslate
    const snap = (v) => (step > 0 ? Math.round(v / step) * step : v)
    const by = p.sub(d.start)
    const lift = applyWholeDrag(d.attached, new THREE.Matrix4().makeTranslation(snap(by.x), snap(by.y), snap(by.z))) || 0
    const up = Math.round((snap(by.y) + lift) * 100) / 100
    return up ? `${up > 0 ? 'Up' : 'Down'} ${Math.abs(up)}` : 'Move'
  }

  /**
   * Shift + drag on the selected part: resize it evenly (like the black dot).
   * `from` = the press ({ clientX, clientY }). Works in any mode (the part need
   * not show handles). Returns false when the part can't be resized.
   */
  beginEqualDrag(from, bounds, id) {
    if (this.drag) return false
    if (!this.group) this.init()
    const obj = useSceneStore.getState().objects.find((o) => o.id === id)
    if (!obj || noResize(obj) || obj.locked || obj.type === 'plane' || useElectronicsStore.getState().attachments[id]) return false
    return this._startEqual(from, bounds, obj)
  }

  _startEqual(from, bounds, obj) {
    const id = obj.id, prev = this.targetId
    this.targetId = id
    const f = this._frame()
    if (!f) { this.targetId = prev; return false }
    const cam = sceneManager.camera
    const center = f.box.getCenter(new THREE.Vector3()).applyMatrix4(f.R)
    const baseMid = f.box.getCenter(new THREE.Vector3()).setY(f.box.min.y).applyMatrix4(f.R)
    // How far the part reaches from the middle of its base (its far top corner).
    const lo = f.box.min, hi = f.box.max
    let reach = 0
    for (const x of [lo.x, hi.x]) for (const z of [lo.z, hi.z]) reach = Math.max(reach, new THREE.Vector3(x, hi.y, z).applyMatrix4(f.R).distanceTo(baseMid))
    // Away from the part's middle on screen = bigger (straight up-right if the press was at the middle).
    const n = center.clone().project(cam)
    const cx = bounds.left + (n.x + 1) / 2 * bounds.width, cy = bounds.top + (1 - n.y) / 2 * bounds.height
    const vx = from.clientX - cx, vy = from.clientY - cy, len = Math.hypot(vx, vy)
    const dir = len > 15 ? { x: vx / len, y: vy / len } : { x: Math.SQRT1_2, y: -Math.SQRT1_2 }
    const depth = Math.max(1e-3, center.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3())))
    const worldPerPx = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * depth) / (cam.zoom || 1) / bounds.height
    this.drag = {
      k: { kind: 'equal' }, f,
      screen: { x0: from.clientX, y0: from.clientY, dir, worldPerPx, ratio: 1, short: true },
      reach: Math.max(reach, 1e-3),
      obj: JSON.parse(JSON.stringify({ position: obj.position, rotation: obj.rotation, scale: obj.scale })),
      borrowed: prev !== id ? { prev } : null,
    }
    if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = false
    return true
  }

  pointerUp() {
    if (!this.drag) return false
    const { k, borrowed, attached, moved, weapon } = this.drag
    this.drag = null
    // A Shift-drag resize on a part that wasn't showing handles: give the handles back.
    if (borrowed) queueMicrotask(() => { if (!this.drag) { this.targetId = borrowed.prev; this._layout() } })
    useHandleDrag.setState({ label: null })
    if (sceneManager.orbitControls) sceneManager.orbitControls.enabled = true
    if (attached) {
      if (moved) recordSnapshot(k.kind === 'joint-slide' ? 'Slide' : k.kind === 'joint-spin' ? 'Turn' : k.kind === 'joint-move' ? 'Move' : 'Resize')
      this._layout()
      return true
    }
    if (k.kind === 'slide' || k.kind === 'spin') {
      saveShaftPose(this.targetId)
      recordSnapshot(k.kind === 'slide' ? 'Slide on shaft' : 'Spin on shaft')
      this._layout()
      return true
    }
    if (weapon) {
      recordSnapshot('Resize weapon')
      this._layout()
      return true
    }
    // A bonded child keeps its bond: refresh the bond's offset to the new pose.
    const o = this._obj()
    if (o) {
      for (const b of useRigidStore.getState().getBonds()) {
        if (b.childId !== o.id) continue
        const rel = objectManager.computeChildRelativeMatrix(b.parentId, o.position, o.rotation)
        if (rel) useRigidStore.getState().updateBond(b.id, { relativeMatrix: rel })
      }
    }
    recordSnapshot('Resize')
    this._layout()
    return true
  }

  /**
   * How mouse travel maps to travel along `axisW` at `at`: the axis's direction
   * on screen (unit, client px; mouse moving that way = +axis) and the world
   * length of one pixel at that depth. Seen end-on (looking straight down the
   * axis) the screen direction is meaningless, so dragging up the screen is +axis.
   */
  _screenAxis(e, bounds, at, axisW) {
    const cam = sceneManager.camera
    cam.updateMatrixWorld(true)
    const toPx = (v) => {
      const n = v.clone().project(cam)
      return { x: (n.x + 1) / 2 * bounds.width, y: (1 - n.y) / 2 * bounds.height }
    }
    const depth = Math.max(1e-3, at.clone().sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3())))
    const worldPerPx = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * depth) / (cam.zoom || 1) / bounds.height
    const a = toPx(at), b = toPx(at.clone().addScaledVector(axisW, worldPerPx * 40))
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    // Under ~25% of its full on-screen length: the axis points (almost) at the camera.
    const short = len <= 10
    const dir = !short ? { x: (b.x - a.x) / len, y: (b.y - a.y) / len } : { x: 0, y: -1 }
    // ratio: on-screen length of the axis vs. its full length (1 = square to the view).
    return { x0: e.clientX, y0: e.clientY, dir, worldPerPx, ratio: len / 40, short }
  }

  /** World distance the mouse has pulled along a _screenAxis() axis (foreshortening undone). */
  _pulled(e, ax) {
    const px = (e.clientX - ax.x0) * ax.dir.x + (e.clientY - ax.y0) * ax.dir.y
    return px * ax.worldPerPx / (ax.short ? 1 : Math.max(ax.ratio, 0.25))
  }

  _hit(e, bounds, plane) {
    const ndc = new THREE.Vector2(((e.clientX - bounds.left) / bounds.width) * 2 - 1, -((e.clientY - bounds.top) / bounds.height) * 2 + 1)
    this._ray.setFromCamera(ndc, sceneManager.camera)
    const p = new THREE.Vector3()
    return this._ray.ray.intersectPlane(plane, p) ? p : null
  }
}

export const handlesManager = new HandlesManager()
