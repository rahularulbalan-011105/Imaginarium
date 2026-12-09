// ─────────────────────────────────────────────────────────────────────────────
// Guns on the battle server. What a gun IS comes from the editor's weapon
// registry; this decides what each round meets in the server's own world.
//
// The client may say where it is aiming. It cannot say what it hit, and its aim
// is held to the weapon's real swivel limits.
// ─────────────────────────────────────────────────────────────────────────────

import RAPIER from '@dimforge/rapier3d-compat'
import { getWeapon } from '../src/combat/weaponRegistry.js'
import { statusEffectSystem } from '../src/combat/StatusEffectSystem.js'
import { GROUPS, axisOf } from '../src/combat/robotDynamics.js'

const D = Math.PI / 180
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

export class Guns {
  /** @param m the Match (world, robots, actors, damage, clock, reliable) */
  constructor(m) { this.m = m; this.flying = [] }

  /** Where a robot's gun points: its nose, turned toward the aim within its arc. */
  ray(r, def, aim) {
    const q = r.body.rotation(), p = r.body.translation(), f = axisOf(q, 0, 0, 1), up = axisOf(q, 0, 1, 0)
    const o = { x: p.x + up.x * r.half.y * 0.6, y: p.y + up.y * r.half.y * 0.6, z: p.z + up.z * r.half.y * 0.6 }
    let yaw = Math.atan2(f.x, f.z), pitch = Math.asin(clamp(f.y, -1, 1))
    const t = aim || this._foeAt(r)
    if (t) {
      const dx = t.x - o.x, dy = t.y - o.y, dz = t.z - o.z, a = def.aim || { yawDeg: 12, upDeg: 12, downDeg: 12 }
      // With no aim sent, only elevation is helped (as the easy AI's is).
      const turn = aim ? clamp(wrap(Math.atan2(dx, dz) - yaw), -a.yawDeg * D, a.yawDeg * D) : 0
      pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -a.downDeg * D, a.upDeg * D)
      yaw += turn
    }
    const c = Math.cos(pitch)
    return { o, d: { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: Math.cos(yaw) * c } }
  }

  _foeAt(r) { const f = this.m.robots.get(this.m.other(r.id)); return f ? f.body.translation() : null }

  /** One round, along a ray: { id, p } of the robot it meets, or { p } where it ends. */
  trace(from, d, range, ownerId) {
    const own = this.m.robots.get(ownerId).body
    const h = this.m.world.castRay(new RAPIER.Ray(from, d), range, true, undefined, GROUPS.query, undefined, own)
    const t = h ? h.timeOfImpact ?? h.toi : range
    return { id: h ? this.m.byHandle.get(h.collider.parent()?.handle) ?? null : null, p: { x: from.x + d.x * t, y: from.y + d.y * t, z: from.z + d.z * t } }
  }

  fire(id, actor, input) {
    const m = this.m, now = m.clock, r = m.robots.get(id)
    for (const w of actor.weapons) {
      const def = getWeapon(w.key)
      const wants = w.slot === 'primary' ? input.primary : input.secondary
      if (!def || !wants || actor.overheated || now < w.nextAt || r.lost.has(w.partId)) continue
      if (w.ammo <= 0) {
        if (w.reloading) { w.reloading = false; w.ammo = def.magSize } else { w.reloading = true; w.nextAt = now + def.reloadMs; continue }
      }
      const health = w.partId && r.parts ? r.parts.health(w.partId) : 1
      if (health <= 0) continue
      w.ammo--
      w.nextAt = now + 1000 / (def.fireRateHz || 1)
      actor.heat = Math.min(actor.heatMax, actor.heat + (def.heatPerShot || 0))
      m.tel(id).weaponTime += 1 / (def.fireRateHz || 1)
      for (const e of def.selfStatus || []) statusEffectSystem.add(actor, e, now)
      const { o, d } = this.ray(r, def, input.aim)
      const ends = []
      if (def.strategy === 'rocket') this.flying.push({ id, def, p: { ...o }, d: this._spread(d, def.spreadDeg), left: def.range })
      else if (def.strategy === 'shell') this.flying.push({ id, def, p: { ...o }, d: this._spread(d, def.spreadDeg + (1 - health) * 8), left: def.range })
      else {
        const reach = def.range + (def.key === 'melee' ? r.radius + 0.4 : 0)
        for (let i = 0; i < (def.pellets || 1); i++) {
          const dir = this._spread(d, def.spreadDeg + (1 - health) * 8), hit = this.trace(o, dir, reach, id)
          ends.push(hit.p)
          if (hit.id) this.hit(id, hit.id, def, dir, hit.p)
        }
      }
      m.weaponState(id, w, 'fired', { from: o, dir: d, ends: ends.slice(0, 3) })
    }
  }

  step(dt) {
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const s = this.flying[i], step = Math.min(s.left, s.def.projectileSpeed * dt)
      const hit = this.trace(s.p, s.d, step, s.id), moved = Math.hypot(hit.p.x - s.p.x, hit.p.y - s.p.y, hit.p.z - s.p.z)
      s.p = hit.p; s.left -= step
      if (s.def.gravity) s.d.y -= (s.def.gravity / s.def.projectileSpeed) * dt
      const done = hit.id || moved < step - 1e-3 || s.left <= 0.01
      if (!done) continue
      this.flying.splice(i, 1)
      if (s.def.splashRadius) this.blast(s)
      else if (hit.id) this.hit(s.id, hit.id, s.def, s.d, hit.p)
      if (!this.m.live) return
    }
  }

  hit(from, to, def, dir, p) {
    const m = this.m, t = m.robots.get(to), a = m.actors.get(to)
    if (!t || a.state === 'destroyed') return
    const dmg = def.damage, part = m.partAt(t, p), sh = part ? t.parts.shield(part.id) : { mul: 1, toCore: 0 }
    const armor = (dmg.armor || 0) * sh.mul
    m.damage.apply({
      targetId: to, sourceId: from, damageType: def.strategy === 'flame' ? 'burn' : def.key === 'melee' ? 'collision' : 'kinetic', weaponKey: def.key,
      amounts: { armor: armor * (1 - sh.toCore), core: (dmg.core || 0) * sh.mul + armor * sh.toCore, stability: dmg.stability || 0, heat: dmg.heat || 0 },
      crit: !!def.crit, critMul: def.critMul, impact: (dmg.armor || 0) + (dmg.core || 0), partId: part?.id, hitPoint: p, hitDir: dir,
    })
    for (const e of def.statusEffects || []) statusEffectSystem.add(a, e, m.clock)
    const k = (def.knockback || 0) * t.mass / Math.max(1, def.pellets || 1)
    if (k) t.body.applyImpulse({ x: dir.x * k, y: 0, z: dir.z * k }, true)
  }

  blast(s) {
    const { m } = this, { def, p } = s
    m.reliable('blast', { at: p, owner: s.id })
    for (const t of m.robots.values()) {
      const c = t.body.translation(), dx = c.x - p.x, dz = c.z - p.z, f = 1 - Math.hypot(dx, c.y - p.y, dz) / def.splashRadius
      if (f <= 0 || m.actors.get(t.id).state === 'destroyed') continue
      const n = Math.hypot(dx, dz) || 1, amounts = {}
      for (const k of ['armor', 'core', 'stability', 'heat']) amounts[k] = (def.damage[k] || 0) * f
      m.damage.apply({ targetId: t.id, sourceId: s.id, damageType: 'explosion', weaponKey: def.key, hitPoint: p, impact: amounts.armor + amounts.core, partId: m.partAt(t, p)?.id, amounts })
      const k = def.knockback * f * 0.8 * t.mass
      t.body.applyImpulse({ x: (dx / n) * k, y: k * 0.35, z: (dz / n) * k }, true)
      if (t.id === s.id && def.selfDamage) m.damage.apply({ targetId: t.id, damageType: 'explosion', amounts: { ...def.selfDamage } })
    }
  }

  _spread(d, deg) {
    const a = (Math.random() - 0.5) * deg * D, b = (Math.random() - 0.5) * deg * D
    const yaw = Math.atan2(d.x, d.z) + a, pitch = Math.asin(clamp(d.y, -1, 1)) + b, c = Math.cos(pitch)
    return { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: Math.cos(yaw) * c }
  }
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))
