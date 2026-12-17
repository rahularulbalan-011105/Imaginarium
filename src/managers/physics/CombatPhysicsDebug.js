import * as THREE from 'three'
import { physicsManager } from './PhysicsManager.js'

// ─────────────────────────────────────────────────────────────────────────────
// What Rapier actually sees in the arena: every collider, joint and contact,
// drawn over the match. For developers only; nothing in the app turns it on.
//
//   add ?physics=debug to the address, or run  window.__physicsDebug = true
// ─────────────────────────────────────────────────────────────────────────────

const wanted = () => {
  if (typeof window === 'undefined') return false
  if (window.__physicsDebug != null) return !!window.__physicsDebug
  return /[?&]physics=debug/.test(window.location.search)
}

class CombatPhysicsDebug {
  constructor() { this.lines = null; this.contacts = null }

  update(scene, plan = null, robots = []) {
    if (!wanted() || !physicsManager.world) { if (this.lines) this.clear(); return }
    if (!this.lines) {
      const mat = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true })
      this.lines = new THREE.LineSegments(new THREE.BufferGeometry(), mat)
      this.lines.frustumCulled = false; this.lines.renderOrder = 999
      this.contacts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: 0xff00ff, size: 9, sizeAttenuation: false, depthTest: false }))
      this.contacts.frustumCulled = false; this.contacts.renderOrder = 1000
      scene.add(this.lines, this.contacts)
    }
    const d = physicsManager.world.debugRender(), pos = Array.from(d.vertices), col = Array.from(d.colors)
    const line = (a, b, c) => { pos.push(...a, ...b); col.push(...c, 1, ...c, 1) }
    const square = (x, z, hx, hz, y, c) => { const p = [[x - hx, y, z - hz], [x + hx, y, z - hz], [x + hx, y, z + hz], [x - hx, y, z + hz]]; p.forEach((a, i) => line(a, p[(i + 1) % 4], c)) }
    if (plan) {
      // Red: the pits, and how far down counts as out. Cyan: start places. Green: robots' whole outlines.
      const m = plan.half - plan.pitSize / 2
      if (plan.pits) for (const sx of [1, -1]) for (const sz of [1, -1]) for (const y of [0.05, plan.fallY]) square(sx * m, sz * m, plan.pitSize / 2, plan.pitSize / 2, y, [1, 0.1, 0.1])
      plan.spawns.forEach((s, i) => square(s.x, s.z, plan.robots[i].l / 2, plan.robots[i].w / 2, 0.06, [0, 1, 1]))
      for (const r of robots) if (r.env) { const t = r.body.translation(); square(t.x, t.z, Math.max(r.env.w, r.env.l) / 2, Math.max(r.env.w, r.env.l) / 2, 0.08, [0.2, 1, 0.2]) }
      if (this._said !== plan.id) { this._said = plan.id; console.info('[arena]', plan) }
    }
    const g = this.lines.geometry
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4))
    const pts = [], w = physicsManager.world
    w.forEachCollider((c) => w.contactPairsWith(c, (o) => w.contactPair(c, o, (m) => {
      for (let i = 0; i < m.numSolverContacts(); i++) { const p = m.solverContactPoint(i); if (p) pts.push(p.x, p.y, p.z) }
    })))
    this.contacts.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  }

  clear() {
    for (const o of [this.lines, this.contacts]) if (o) { o.removeFromParent(); o.geometry.dispose(); o.material.dispose() }
    this.lines = this.contacts = null
  }
}

export const physicsDebug = new CombatPhysicsDebug()
