// Rotate-gizmo rings that follow the mouse round the ring.
//
// three's TransformControls turns a part by how far the mouse has moved along
// one fixed screen direction (the tangent where the drag began), times a speed.
// So going round the ring turns the part forward, then stops, then BACK again,
// and one turn of the hand is never one turn of the part. Here the X/Y/Z rings
// use the real angle of the pointer about the axis instead, measured on the
// ring's own plane and unwrapped as the pointer goes round, so the part follows
// the hand smoothly through 360° (and on, turn after turn). The angle is shown
// and snapped like before.
//
// When the ring is seen edge-on its plane can't be hit reliably: the library's
// own behaviour is kept for that drag.
import * as THREE from 'three'

const UNIT = { X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) }
const EDGE_ON = 0.15        // |axis · eye| below this: ring nearly edge-on
const TAU = Math.PI * 2

const _ray = new THREE.Raycaster()
const _plane = new THREE.Plane()
const _hit = new THREE.Vector3()
const _q = new THREE.Quaternion()

/** Turn `tc` (a TransformControls) into a ring-following rotate gizmo. */
export function followRotateRing(tc) {
  const origDown = tc.pointerDown.bind(tc)
  const origMove = tc.pointerMove.bind(tc)
  let ring = null   // { axisW, center, ref, last, total } for the current drag

  const ringAxis = (axis) => {
    const a = UNIT[axis].clone()
    if (tc.space === 'local') a.applyQuaternion(tc.worldQuaternionStart)
    return a.normalize()
  }
  // Pointer → unit direction from the centre, in the ring's plane (null: missed).
  const dirOnRing = (pointer, axisW, center) => {
    _ray.setFromCamera(pointer, tc.camera)
    _plane.setFromNormalAndCoplanarPoint(axisW, center)
    if (!_ray.ray.intersectPlane(_plane, _hit)) return null
    const d = _hit.sub(center)
    d.addScaledVector(axisW, -d.dot(axisW))
    return d.lengthSq() > 1e-10 ? d.normalize().clone() : null
  }
  const angleOf = (d, ref, axisW) => Math.atan2(new THREE.Vector3().crossVectors(ref, d).dot(axisW), ref.dot(d))

  tc.pointerDown = function (pointer) {
    ring = null
    origDown(pointer)
    const axis = this.axis
    if (this.mode !== 'rotate' || !UNIT[axis] || !this.dragging || !this.object || !pointer) return
    const axisW = ringAxis(axis)
    const center = this.worldPositionStart.clone()
    const eye = this.camera.position.clone().sub(center).normalize()
    if (Math.abs(axisW.dot(eye)) < EDGE_ON) return          // edge-on: library behaviour
    const ref = dirOnRing(pointer, axisW, center)
    if (ref) ring = { axisW, center, ref, last: 0, total: 0 }
  }

  tc.pointerMove = function (pointer) {
    const axis = this.axis
    if (!ring || this.mode !== 'rotate' || !UNIT[axis] || !this.object || !this.dragging || (pointer && pointer.button !== -1)) {
      return origMove(pointer)
    }
    if (!pointer) return
    const d = dirOnRing(pointer, ring.axisW, ring.center)
    if (!d) return
    // Unwrap: add the shortest step from the last angle, so passing ±180° keeps counting.
    const a = angleOf(d, ring.ref, ring.axisW)
    let step = a - ring.last
    if (step > Math.PI) step -= TAU
    else if (step < -Math.PI) step += TAU
    ring.total += step
    ring.last = a

    let angle = ring.total
    if (this.rotationSnap) angle = Math.round(angle / this.rotationSnap) * this.rotationSnap
    this.rotationAngle = angle

    // Same application as the library: about the local axis, or the world axis
    // expressed in the parent's frame.
    const object = this.object
    if (this.space === 'local') {
      this.rotationAxis.copy(UNIT[axis])
      object.quaternion.copy(this._quaternionStart)
        .multiply(_q.setFromAxisAngle(this.rotationAxis, angle)).normalize()
    } else {
      this.rotationAxis.copy(UNIT[axis]).applyQuaternion(this._parentQuaternionInv)
      object.quaternion.copy(_q.setFromAxisAngle(this.rotationAxis, angle))
        .multiply(this._quaternionStart).normalize()
    }
    this.dispatchEvent({ type: 'change' })
    this.dispatchEvent({ type: 'objectChange' })
  }
  return tc
}

/**
 * The same orientation as Euler `e` (XYZ order), written the way closest to
 * `prev`. Euler angles have two spellings for every pose: (x, y, z) and
 * (x+180°, 180°−y, z+180°). three always returns the one with |y| ≤ 90°, so a
 * part turning past 90° about Y suddenly reads 180 / 80 / 180. Picking the
 * spelling nearest the last one keeps the numbers (and the part's typed
 * rotation) moving smoothly.
 */
export function closestEuler(prev, e) {
  const wrap = (v) => { v = ((v + Math.PI) % TAU + TAU) % TAU - Math.PI; return v <= -Math.PI + 1e-9 ? Math.PI : v }
  const a = { x: e.x, y: e.y, z: e.z }
  const b = { x: wrap(e.x + Math.PI), y: wrap(Math.PI - e.y), z: wrap(e.z + Math.PI) }
  if (!prev) return a
  const dist = (c) => Math.abs(wrap(c.x - prev.x)) + Math.abs(wrap(c.y - prev.y)) + Math.abs(wrap(c.z - prev.z))
  return dist(b) + 1e-6 < dist(a) ? b : a
}
