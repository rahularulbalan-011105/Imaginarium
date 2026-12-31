import { armorMaterialOf } from './armorSides.js'
import { Structure } from './structure.js'
import {
  MOUNT_STATE, PART_STATE, PART_TUNE, criticalOf, criticalStateOf, driveStateOf,
  isTyre, isWeaponObject, mountStateAt, toughnessOf, mountTransfer, partCaps, partHealthOf, roleOf, shieldOf,
} from './partRules.js'

// ─────────────────────────────────────────────────────────────────────────────
// A robot's parts with no screen: boxes in the robot's own frame. This is what
// the battle server uses to decide which part a hit landed on, when it stops
// working, and when it comes off.
// ─────────────────────────────────────────────────────────────────────────────

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
const near = (b, p) => ({ x: clamp(p.x, b.c.x - b.h.x, b.c.x + b.h.x), y: clamp(p.y, b.c.y - b.h.y, b.c.y + b.h.y), z: clamp(p.z, b.c.z - b.h.z, b.c.z + b.h.z) })
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

export class PartModel {
  /**
   * @param specs    [{ id, c, h, parent, wheel }] boxes in the robot frame
   * @param objects  id → the robot's scene parts (type, name, material…)
   */
  constructor({ specs, objects, rootId, structure, mass, links = null }) {
    const vol = (s) => Math.max(0.05, 8 * s.h.x * s.h.y * s.h.z)
    const total = specs.reduce((n, s) => n + vol(s), 0) || 1
    this.parts = specs.filter(s => objects.has(s.id)).map((s) => {
      const o = objects.get(s.id), isRoot = s.id === rootId, share = vol(s) / total, isWeapon = isWeaponObject(o)
      const role = roleOf(o, { isRoot, carriesWheel: s.wheel })
      const caps = partCaps({ structure, share, isRoot, isWeapon, material: armorMaterialOf(o) })
      return {
        id: s.id, c: s.c, h: s.h, parentId: s.parent, isRoot, isWeapon, role, critical: criticalOf(o, { carriesWheel: s.wheel }),
        tyre: isTyre(o), toughness: toughnessOf(o, role), breakable: o.breakable !== false, side: Math.sign(Math.round(s.c.x * 10) / 10),
        mass: Math.max(0.03, mass * clamp(share, 0.01, 0.6)),
        damage: 0, cap: caps.cap, state: PART_STATE.HEALTHY, wrecked: false,
        mount: isRoot ? null : { cap: caps.mountCap, damage: 0, state: MOUNT_STATE.HEALTHY },
      }
    })
    if (this.parts.length && !this.parts.some(p => p.isRoot)) { this.parts[0].isRoot = true; this.parts[0].mount = null }
    this.byId = new Map(this.parts.map(p => [p.id, p]))
    const root = this.parts.find(p => p.isRoot)
    // What holds what (combat/structure.js). Without links: each part on its parent.
    this.structure = new Structure(this.parts.map(p => p.id), root?.id, links || this.parts.filter(p => p.parentId && this.byId.has(p.parentId)).map(p => [p.parentId, p.id]))
    for (const p of this.parts) {
      if (!p.mount) continue
      p.parent = this.byId.get(p.parentId) || root
      if (p.parent === p) p.parent = root
      p.mount.at = near(p, near(p.parent, p.c))       // where the two meet
    }
  }

  get(id) { return this.byId.get(id) }
  health(id) { const p = this.byId.get(id); return p ? partHealthOf(p) : 1 }
  shield(id) { return shieldOf(this.byId.get(id)) }
  // Asked for several times a tick, but only a hit or wear can change the answer,
  // so a robot with many parts costs no more per tick than one with few.
  drive() { return (this._drive ??= driveStateOf(this.parts)) }
  critical() { return (this._critical ??= criticalStateOf(this.parts)) }
  _changed() { this._drive = this._critical = null }
  get lost() { return this.parts.filter(p => p.state === PART_STATE.DETACHED).map(p => p.id) }
  get wrecked() { return this.parts.filter(p => p.wrecked && p.state !== PART_STATE.DETACHED).map(p => p.id) }

  /** The still-attached part closest to a point (robot frame). */
  nearest(p) {
    let best = null, d = Infinity
    for (const q of this.parts) {
      if (q.state === PART_STATE.DETACHED) continue
      const e = dist(near(q, p), p)
      // Overlapping boxes: prefer the smaller, outer part over the hull behind it.
      if (e < d - 1e-3 || (e < d + 1e-3 && best && q.cap < best.cap)) { best = q; d = e }
    }
    return best
  }

  /** A weapon wearing itself out: the part's own integrity only, never its mount. */
  wear(id, amount) {
    const p = this.byId.get(id)
    if (!p || !(amount > 0) || p.state === PART_STATE.DETACHED) return
    this._changed()
    p.damage += amount * p.toughness
    const f = p.damage / p.cap
    p.state = Math.max(p.state, f >= PART_TUNE.severeAt ? PART_STATE.SEVERE : f >= PART_TUNE.damagedAt ? PART_STATE.DAMAGED : 0)
    if (f >= 1 && (!p.isRoot || p.critical)) p.wrecked = true
  }

  /** How much of its own integrity a part has left, 0..1. */
  integrity(id) { const p = this.byId.get(id); return !p || p.state === PART_STATE.DETACHED || p.wrecked ? 0 : Math.max(0, 1 - p.damage / p.cap) }

  /** A hit of `impact` on a part. Returns the parts that came off. */
  hit(id, impact, kind, at) {
    const p = this.byId.get(id), lost = []
    if (!p || !(impact > 0) || p.state === PART_STATE.DETACHED) return lost
    this._changed()
    const hurt = impact * p.toughness
    p.damage += hurt
    const f = p.damage / p.cap
    p.state = Math.max(p.state, f >= PART_TUNE.severeAt ? PART_STATE.SEVERE : f >= PART_TUNE.damagedAt ? PART_STATE.DAMAGED : 0)
    if (f >= 1 && (!p.isRoot || p.critical)) p.wrecked = true
    const load = hurt * (PART_TUNE.strainByKind[kind] ?? 1)
    const where = at || p.c
    if (p.mount) this._strain(p, load * mountTransfer(dist(p.mount.at, where)) * (p.wrecked ? PART_TUNE.wreckedStrain : 1), lost)
    for (const c of this.parts) {
      if (c.parent !== p || c.state === PART_STATE.DETACHED) continue
      const d = dist(c.mount.at, where)
      if (d < PART_TUNE.mountRadius) this._strain(c, load * (1 - d / PART_TUNE.mountRadius), lost)
    }
    return lost
  }

  _strain(p, amount, lost) {
    const m = p.mount
    if (m.state === MOUNT_STATE.FAILED) return
    m.damage += amount
    let next = mountStateAt(m.damage / m.cap)
    // It can only come off if it may. What it carries comes with it.
    if (next === MOUNT_STATE.FAILED && !p.breakable) next = MOUNT_STATE.CRITICAL
    if (next <= m.state) return
    m.state = next
    if (next !== MOUNT_STATE.FAILED) return
    const pieces = this.structure.breakMount(p.id)
    this.pieces = (this.pieces || []).concat(pieces)
    for (const id of pieces.flat()) {
      const q = this.byId.get(id)
      if (!q || q.state === PART_STATE.DETACHED) continue
      q.state = PART_STATE.DETACHED
      if (q.mount) q.mount.state = MOUNT_STATE.FAILED
      lost.push(q)
    }
  }
}
