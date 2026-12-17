// Marks the robots leave on the arena floor: black tyre skids when wheels slip
// or push, bright scratches when a robot is dragged on its side or lands hard.
// Visual only — nothing here touches physics or damage.

import * as THREE from 'three'
import { planOverPit } from '../../combat/arenaPlan.js'

const MAX_SKID = 900, MAX_SCRATCH = 500
const Y = 0.075
const UP = new THREE.Vector3(0, 1, 0)
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3()
const noRaycast = () => {}

function canvasTexture(draw) {
  const cv = document.createElement('canvas')
  cv.width = 64; cv.height = 256
  draw(cv.getContext('2d'), 64, 256)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

// Rubber: a thin soft band with tread lines running along it.
const skidPicture = (g, w, h) => {
  let s = 11
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let x = 6; x < w - 6; x += 4) {
    const edge = Math.sin((x / w) * Math.PI)
    g.fillStyle = `rgba(14,14,16,${(0.35 + r() * 0.5) * edge})`
    g.fillRect(x, 0, 3, h)
  }
}

// Metal dragged on the floor: a few thin bright lines over dark ones.
const scratchPicture = (g, w, h) => {
  let s = 23
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 14; i++) {
    const x = 6 + r() * (w - 12), y0 = r() * h * 0.35, y1 = h * (0.6 + r() * 0.4)
    g.lineCap = 'round'
    g.strokeStyle = 'rgba(10,10,12,0.75)'; g.lineWidth = 2.5 + r() * 2
    g.beginPath(); g.moveTo(x + 2, y0); g.lineTo(x + 2 + (r() - 0.5) * 8, y1); g.stroke()
    g.strokeStyle = `rgba(215,220,230,${0.5 + r() * 0.5})`; g.lineWidth = 1 + r() * 1.5
    g.beginPath(); g.moveTo(x, y0); g.lineTo(x + (r() - 0.5) * 8, y1); g.stroke()
  }
}

class Layer {
  constructor(scene, max, picture, opacity) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({
      map: canvasTexture(picture), transparent: true, opacity, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }), max)
    this.mesh.userData.isArena = true
    this.mesh.frustumCulled = false
    this.mesh.raycast = noRaycast
    this.mesh.renderOrder = 1
    this.mesh.count = 0
    this.max = max
    this.next = 0
    scene.add(this.mesh)
  }

  /** One strip from (ax, az) to (bx, bz). Oldest strips are reused. */
  strip(ax, az, bx, bz, width) {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz)
    if (len < 0.05) return
    _q.setFromAxisAngle(UP, Math.atan2(dx, dz))
    _m.compose(_p.set((ax + bx) / 2, Y + (this.next % 7) * 0.0006, (az + bz) / 2), _q, _s.set(width, 1, len * 1.02))
    this.mesh.setMatrixAt(this.next, _m)
    this.next = (this.next + 1) % this.max
    this.mesh.count = Math.min(this.max, this.mesh.count + 1)
    this.mesh.instanceMatrix.needsUpdate = true
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.geometry.dispose(); this.mesh.material.map.dispose(); this.mesh.material.dispose()
    this.mesh.dispose?.()
  }
}

export class FloorMarks {
  constructor() { this._skid = this._scratch = null; this._state = new Map() }

  configure(scene) {
    this.clear()
    this._skid = new Layer(scene, MAX_SKID, skidPicture, 0.14)
    this._scratch = new Layer(scene, MAX_SCRATCH, scratchPicture, 0.35)
  }

  /**
   * Call once a frame while the fight runs.
   * robots: [{ id, pos, quat, size, throttle, tipped }]; plan: the arena plan.
   * Returns where metal is scraping right now, for sparks.
   */
  step(dt, robots, plan) {
    const scraping = []
    if (!this._skid || dt <= 0) return scraping
    for (const r of robots) {
      const yaw = Math.atan2(2 * (r.quat.x * r.quat.z + r.quat.w * r.quat.y), 1 - 2 * (r.quat.x * r.quat.x + r.quat.y * r.quat.y))
      let st = this._state.get(r.id)
      if (!st) { this._state.set(r.id, { x: r.pos.x, y: r.pos.y, z: r.pos.z, yaw, vx: 0, vy: 0, vz: 0, floor: r.pos.y, trail: null, spin: 0, slip: 0, age: 0 }); continue }
      st.age += dt
      const vx = (r.pos.x - st.x) / dt, vy = (r.pos.y - st.y) / dt, vz = (r.pos.z - st.z) / dt
      const speed = Math.hypot(vx, vz)
      const teleported = speed > 120
      let turn = yaw - st.yaw
      turn = Math.atan2(Math.sin(turn), Math.cos(turn)) / dt
      st.floor = Math.min(st.floor, r.pos.y)
      const grounded = r.pos.y < st.floor + 1.2 && !(plan?.pits && planOverPit(plan, r.pos.x, r.pos.z))

      // A hard landing: a burst of scratches round the spot.
      if (grounded && st.vy < -14 && vy > -3 && !teleported) {
        const reach = Math.max(r.size.x, r.size.z) * 0.6
        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2 + yaw, d = reach * 0.8
          const x = r.pos.x + Math.cos(a) * d, z = r.pos.z + Math.sin(a) * d
          this._scratch.strip(x, z, x + Math.cos(a + 0.3) * reach * 0.7, z + Math.sin(a + 0.3) * reach * 0.7, reach * 0.25)
        }
        scraping.push({ x: r.pos.x, z: r.pos.z, hard: true })
      }

      // Sideways slide, a hard spin, a sudden stop/start, or pushing against something.
      const fx = Math.sin(yaw), fz = Math.cos(yaw)
      const side = Math.abs(vx * fz - vz * fx)
      const change = Math.hypot(vx - st.vx, vz - st.vz) / dt
      const pushing = Math.abs(r.throttle) > 0.5 && speed < 3
      // (not in the first moments: the robots are still settling onto the floor)
      const hardSlip = st.age > 0.6 && !teleported && (side > 7 || Math.abs(turn) > 4 || (change > 110 && speed > 3) || pushing)
      // held a moment, so one slide draws one unbroken line
      st.slip = hardSlip ? 0.18 : Math.max(0, st.slip - dt)
      const slipping = st.slip > 0

      let trail = null
      if (grounded && r.tipped) {
        // Over on its side: whatever is touching scrapes along.
        if (speed > 1.5) {
          trail = { kind: 'scratch', pts: [[r.pos.x, r.pos.z]] }
          scraping.push({ x: r.pos.x, z: r.pos.z, vx, vz })
        }
      } else if (grounded && slipping) {
        const half = r.size.x * 0.42, back = r.size.z * 0.3
        // Spinning wheels on the spot scrub back and forth a little.
        st.spin += dt * 22
        const scrub = pushing ? Math.sin(st.spin) * r.size.z * 0.12 : 0
        const cx = r.pos.x - fx * back + fx * scrub, cz = r.pos.z - fz * back + fz * scrub
        trail = { kind: 'skid', pts: [[cx + fz * half, cz - fx * half], [cx - fz * half, cz + fx * half]] }
      }

      if (trail && st.trail?.kind === trail.kind) {
        const moved = Math.hypot(trail.pts[0][0] - st.trail.pts[0][0], trail.pts[0][1] - st.trail.pts[0][1])
        if (moved > 8) st.trail = trail
        else if (moved > 0.2) {
          const layer = trail.kind === 'skid' ? this._skid : this._scratch
          const width = trail.kind === 'skid' ? Math.max(0.13, r.size.x * 0.11) : Math.max(0.4, r.size.x * 0.3)
          trail.pts.forEach(([x, z], i) => layer.strip(st.trail.pts[i][0], st.trail.pts[i][1], x, z, width))
          st.trail = trail
        }
      } else st.trail = trail

      st.x = r.pos.x; st.y = r.pos.y; st.z = r.pos.z; st.yaw = yaw
      st.vx = vx; st.vy = vy; st.vz = vz
    }
    return scraping
  }

  clear() {
    this._skid?.dispose(); this._scratch?.dispose()
    this._skid = this._scratch = null
    this._state.clear()
  }
}
