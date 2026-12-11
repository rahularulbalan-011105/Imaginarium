import * as THREE from 'three'
import {
  DEFORM, profileFor, dentSize, falloff, depthAt, cracksDue,
  hashString, rng, dentSlot, subdivide, markSlot,
  crackReachAt, crackStrengthAt, crackSize,
} from '../../combat/deform.js'
import { DMG_MAX, KIND, LOOK, canDamage, damageMaterial, damageUniforms } from './damageShader.js'

// ─────────────────────────────────────────────────────────────────────────────
// Visible battle damage on robot parts (visual only — colliders, mass and the
// fight's numbers are never touched).
//
//  • REAL DENTS: the first time a part is dented, that mesh gets its OWN copy
//    of its geometry (never the cached GLB, the editor's or another robot's),
//    split finer where its faces are too big to bend (bounded), and the copy
//    is what bends: only the vertices inside the dent's radius move, along the
//    hit, with a smooth rim, animated pressing in. Repeated hits deepen it.
//  • SURFACE DAMAGE IN THE PART'S OWN MATERIAL: every part mesh draws with a
//    battle copy of its material (damageShader.js) that changes colour,
//    roughness, metalness and the shading normal where it is damaged — a crack
//    is a narrow recessed fracture, a scrape exposes bare metal that reflects
//    the arena (or stress-whitens plastic), a bullet leaves a small crater with
//    a chipped ring, fire leaves soot. Lit like the rest of the part; nothing
//    is a flat painted overlay, nothing floats or z-fights.
//  • PERMANENT: up to DMG_MAX damage features per mesh; a hit near one of its
//    kind extends it, and a full mesh CONSOLIDATES its two closest features of
//    a kind into one larger one — nothing is ever removed or hidden. Only
//    clear() (a new match / leaving) gives the parts their own geometry and
//    materials back.
//  • Damage is a function of match time: update(t) shows it as it was at t,
//    so a replay shows dents pressing in and cracks running, at replay speed.
// ─────────────────────────────────────────────────────────────────────────────

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _n = new THREE.Vector3()
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion()
const _s = new THREE.Vector3(), _box = new THREE.Box3()
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3()
const _fo = new THREE.Vector3(), _fn = new THREE.Vector3(), _p = new THREE.Vector3()

// Every profile shows every crack, scratch and dent (permanent damage is never
// a quality option); lower profiles bend coarser geometry.
const DETAIL = {
  low: { segments: 8, maxLevel: 3, maxVerts: 4000 },
  balanced: { segments: 16, maxLevel: 4, maxVerts: 9000 },
  high: { segments: 24, maxLevel: 5, maxVerts: 16000 },
}
const MAX_SOURCE_VERTS = 60000
const DENT_FEATURES = 8              // per mesh; further dents share the nearest one's shading (the geometry still bends)
// Exposed substrate under paint / at a torn edge (sRGB hex).
const BARE = { plastic: 0xe6e8ea, aluminium: 0xd5d9df, iron: 0x9a9da3 }
const KIND_NAME = { 1: 'dent', 2: 'crack', 3: 'scratch', 4: 'soot', 5: 'pit' }
const lookOf = (part) => {
  const p = profileFor(part.material || (part.isWeapon ? 'iron' : 'plastic'))
  return p === profileFor('aluminium') ? 'aluminium' : p === profileFor('iron') ? 'iron' : 'plastic'
}

export class MeshDeformer {
  constructor() {
    this._states = new Map()        // mesh → geometry (dent) state
    this._surfs = new Map()         // mesh → surface-damage state (battle material + features)
    this._detail = DETAIL.balanced
    this._t = 0
    this._hidden = false
    this._resetStats()
  }

  _resetStats() {
    this.stats = { dents: 0, cracks: 0, scratches: 0, pits: 0, soot: 0, extended: 0, consolidated: 0, meshes: 0, surfaces: 0, verts: 0, updates: 0, lastMs: 0 }
  }

  setDetail(level) { this._detail = DETAIL[level] || DETAIL.balanced }

  /**
   * Give every mesh of `part` its battle material (at the start of a match, so
   * the shader is compiled before the first blow, not during it).
   */
  adopt(part) {
    for (const m of part?.meshes || []) this._surf(m, part)
  }

  // ── A hit that met `part`'s surface ─────────────────────────────────────────
  // info: { point, normal, dir (world), frac (share of the robot's structure),
  //         family, rank, key (deterministic seed text), scratch }. t = match time.
  hit(part, info, t) {
    if (!part || !info?.point) return false
    const f = info.frac || 0
    // Too light to dent — but a blade or a ram dragging along still scratches it.
    if (f < DEFORM.minFrac) return info.scratch && f >= DEFORM.minFrac * 0.25 ? this.scratch(part, info, t) : false
    const profile = profileFor(part.material || (part.isWeapon ? 'iron' : 'plastic'))
    const mesh = this._meshNear(part, info.point)
    if (!mesh) return false
    const partSize = Math.max(part.size?.x || 0, part.size?.y || 0, part.size?.z || 0)
    const { radius, depth } = dentSize({ frac: f, family: info.family, profile, partSize })
    this._denting(mesh, part, info.point, info.normal, info.dir, radius, depth, profile, t)

    // Cracks follow how much of the part is gone (deterministic), plus a scrape
    // for anything dragging along the surface.
    const lost = Math.min(1, (part.damage || 0) / (part.cap || 1))
    const n = cracksDue(profile, part._lostSeen ?? 0, lost, info.rank || 0)
    part._lostSeen = Math.max(part._lostSeen ?? 0, lost)
    const key = `${part.id}:${info.key ?? ''}`
    for (let i = 0; i < n; i++) {
      this._feature(mesh, part, KIND.crack, info.point, info.normal, null, crackSize(radius, profile, partSize, 1 + 0.25 * i) / 2,
        hashString(key, i + 1), t + DEFORM.formTime * 0.6 + i * 0.1, { first: DEFORM.crackFirst, extend: DEFORM.crackExtend })
    }
    if (info.scratch) this.scratch(part, info, t, radius)
    return true
  }

  /**
   * A permanent scrape along the hit's travel (a blade or a ram dragging over
   * the surface, a glancing round). Repeated scraping over the same place runs
   * the same scrape further instead of stacking new ones.
   */
  scratch(part, info, t, radius = null) {
    if (!part || !info?.point) return false
    const mesh = this._meshNear(part, info.point)
    if (!mesh) return false
    const profile = profileFor(part.material || (part.isWeapon ? 'iron' : 'plastic'))
    const partSize = Math.max(part.size?.x || 0, part.size?.y || 0, part.size?.z || 0)
    if (radius == null) radius = dentSize({ frac: Math.max(info.frac || 0, 0.01), family: info.family, profile, partSize }).radius
    const R = crackSize(radius * 1.15, { crackScale: 1.3 }, partSize) / 2
    return !!this._feature(mesh, part, KIND.scratch, info.point, info.normal, info.dir, R,
      hashString(`${part.id}:s:${info.key ?? ''}`, 99), t, { first: DEFORM.scratchFirst, extend: DEFORM.scratchExtend })
  }

  /**
   * A surface mark that is not a dent: a round's crater ('bullet'), worn /
   * abraded metal from rounds clustering ('wear'), fire or blast soot
   * ('scorch', 'soot'), a torn mounting point ('torn'). 'dent' and 'hot' leave
   * nothing here (the real dent and the part's glow show those).
   */
  mark(part, point, normal, type, size, t, dir = null) {
    if (!part || !point) return null
    const mesh = this._meshNear(part, point)
    if (!mesh) return null
    const local = mesh.worldToLocal(_p.copy(point))
    const seed = hashString(`${part.id}:${type}:${Math.round(local.x * 40)},${Math.round(local.y * 40)},${Math.round(local.z * 40)}`)
    const look = lookOf(part)
    switch (type) {
      case 'bullet': {
        const R = Math.max(0.05, size * 0.42)
        return this._feature(mesh, part, KIND.pit, point, normal, dir, R, seed, t, { first: 1, extend: 0, depth: R * (look === 'iron' ? 0.16 : look === 'aluminium' ? 0.3 : 0.22) })
      }
      case 'wear':
        return this._feature(mesh, part, KIND.scratch, point, normal, dir, Math.max(0.12, size * 0.55), seed, t, { first: 0.8, extend: 0.3, strong: true })
      case 'scorch':
        return this._feature(mesh, part, KIND.soot, point, normal, null, size * 0.5, seed, t, { first: 0.85, extend: 0.15 })
      case 'soot':
        return this._feature(mesh, part, KIND.soot, point, normal, null, size * 0.45, seed, t, { first: 0.22, extend: 0.12 })
      case 'torn': {
        const profile = profileFor(part.material || 'plastic')
        const partSize = Math.max(part.size?.x || 0, part.size?.y || 0, part.size?.z || 0)
        return this._feature(mesh, part, KIND.crack, point, normal, null, crackSize(size * 0.5, profile, partSize, 1.2) / 2, seed, t, { first: 0.9, extend: 0.2, burst: true })
      }
      default: return null
    }
  }

  /** The part is finished (wrecked or torn off): a deep final dent and a burst of cracks. */
  wreck(part, point, normal, dir, t, key = '') {
    const mesh = this._meshNear(part, point)
    if (!mesh) return
    const profile = profileFor(part.material || (part.isWeapon ? 'iron' : 'plastic'))
    const partSize = Math.max(part.size?.x || 0, part.size?.y || 0, part.size?.z || 0)
    const { radius, depth } = dentSize({ frac: 0.25, family: 'striker', profile, partSize })
    this._denting(mesh, part, point, normal, dir || normal.clone().negate(), radius * 1.2, depth * 1.5, profile, t)
    for (let i = 0; i < 2; i++) {
      this._feature(mesh, part, KIND.crack, point, normal, null, crackSize(radius, profile, partSize, 1.5 + 0.4 * i) / 2,
        hashString(`${part.id}:wreck:${key}`, i), t + 0.05 + i * 0.12, { first: DEFORM.crackFirst * 1.5, extend: DEFORM.crackExtend * 2, burst: true })
    }
  }

  /**
   * Online after a reconnect: a part the server says is damaged but that shows
   * no damage gets dents (and the cracks / scrapes a part that far gone would
   * show) placed deterministically — the same on every screen. Never adds to a
   * part that already has its own.
   */
  ensureWear(part, lost, t) {
    if (!part || lost < 0.15 || part._wearSeeded) return
    if (part.meshes.some(m => this._surfs.get(m)?.feats.length || this._states.get(m)?.dents.length)) return
    part._wearSeeded = true
    const r = rng(hashString(part.id, 7))
    const count = Math.min(4, Math.floor(lost * 4) + 1)
    const profile = profileFor(part.material || (part.isWeapon ? 'iron' : 'plastic'))
    const partSize = Math.max(part.size?.x || 0, part.size?.y || 0, part.size?.z || 0)
    for (let i = 0; i < count; i++) {
      const mesh = part.meshes[Math.floor(r() * part.meshes.length)]
      if (!mesh?.geometry?.attributes?.position) continue
      const pos = mesh.geometry.attributes.position, nrm = mesh.geometry.attributes.normal
      const vi = Math.floor(r() * pos.count)
      mesh.updateWorldMatrix(true, false)
      const p = new THREE.Vector3(pos.getX(vi), pos.getY(vi), pos.getZ(vi)).applyMatrix4(mesh.matrixWorld)
      const nn = nrm ? new THREE.Vector3(nrm.getX(vi), nrm.getY(vi), nrm.getZ(vi)).transformDirection(mesh.matrixWorld) : new THREE.Vector3(0, 1, 0)
      const { radius, depth } = dentSize({ frac: 0.05, family: null, profile, partSize })
      this._denting(mesh, part, p, nn, nn.clone().negate(), radius, depth, profile, t - 1)
      if (lost >= profile.crackFrom && i < 2) {
        this._feature(mesh, part, KIND.crack, p, nn, null, crackSize(radius, profile, partSize, 1 + lost) / 2, hashString(part.id, 30 + i), t - 1, { first: Math.min(1, DEFORM.crackFirst + lost * 0.4), extend: 0, burst: lost > 0.6 })
      } else if (i === 0) {
        this._feature(mesh, part, KIND.scratch, p, nn, new THREE.Vector3(1, 0, 0), crackSize(radius, { crackScale: 1.3 }, partSize) / 2, hashString(part.id, 50), t - 1, { first: DEFORM.scratchFirst, extend: 0 })
      }
    }
  }

  // ── Show the damage as it was at match time t ────────────────────────────────
  update(t) {
    this._t = t
    const t0 = performance.now()
    for (const st of this._states.values()) {
      let dirty = null
      for (const dent of st.dents) {
        const target = depthAt(dent.steps, t)
        const delta = target - dent.applied
        if (Math.abs(delta) < 1e-6) continue
        dent.applied = target
        const { verts, weights, dir } = dent
        const P = st.pos
        for (let k = 0; k < verts.length; k++) {
          const i = verts[k] * 3, w = weights[k] * delta
          P[i] += dir.x * w; P[i + 1] += dir.y * w; P[i + 2] += dir.z * w
        }
        dirty = dirty || new Set()
        for (const tri of dent.tris) dirty.add(tri)
        this.stats.updates++
      }
      if (dirty) {
        this._normals(st, dirty)
        st.geo.attributes.position.needsUpdate = true
        st.geo.attributes.normal.needsUpdate = true
      }
    }
    for (const sf of this._surfs.values()) this._upload(sf, t)
    this.stats.lastMs = performance.now() - t0
  }

  /**
   * Dev preview (tuning only — no gameplay damage, nothing sent anywhere): put
   * one kind of damage on `part` at a surface point. kind: 'scratch' | 'dent' |
   * 'crack' | 'pit' | 'soot'; severity 0..1 (light scratch / small dent … heavy
   * scrape / severe dent / critical fracture).
   */
  preview(part, kind, point, normal, dir, severity, t) {
    const sev = Math.max(0, Math.min(1, severity))
    const profile = profileFor(part.material || (part.isWeapon ? 'iron' : 'plastic'))
    const partSize = Math.max(part.size?.x || 0, part.size?.y || 0, part.size?.z || 0)
    const mesh = this._meshNear(part, point)
    if (!mesh) return null
    const seed = hashString(`preview:${kind}:${point.x.toFixed(2)},${point.y.toFixed(2)},${point.z.toFixed(2)}`)
    const { radius, depth } = dentSize({ frac: 0.01 + sev * 0.2, family: 'striker', profile, partSize })
    switch (kind) {
      case 'dent': return this._denting(mesh, part, point, normal, dir, radius, depth * (0.5 + sev), profile, t)
      case 'scratch': return this._feature(mesh, part, KIND.scratch, point, normal, dir, crackSize(radius, { crackScale: 1.3 }, partSize) / 2, seed, t, { first: 0.5 + sev * 0.5, strong: sev > 0.6 })
      case 'crack': {
        if (sev > 0.6) this._denting(mesh, part, point, normal, dir, radius, depth, profile, t)
        const f = this._feature(mesh, part, KIND.crack, point, normal, null, crackSize(radius, profile, partSize, 1 + sev * 0.6) / 2, seed, t, { first: 0.45 + sev * 0.45, burst: sev > 0.8 })
        if (f && sev > 0.5) for (let i = 1; i <= Math.round(sev * 4); i++) f.steps.push({ t: t + 0.3 * i, add: DEFORM.crackExtend })
        return f
      }
      case 'pit': return this.mark(part, point, normal, 'bullet', 0.3 + sev * 0.3, t, dir)
      case 'soot': return this.mark(part, point, normal, 'scorch', 0.8 + sev, t)
      default: return null
    }
  }

  /** Dev: hide every dent and surface mark (true) to compare with the undamaged part, or show them again. */
  setHidden(on) {
    this._hidden = !!on
    for (const [mesh, st] of this._states) mesh.geometry = this._hidden ? st.original : st.geo
    for (const sf of this._surfs.values()) this._upload(sf, this._t)
  }

  clear() {
    for (const [mesh, sf] of this._surfs) {
      // Put the part's own material back (only if nothing else replaced ours meanwhile).
      const cur = mesh.material
      const ours = Array.isArray(cur) ? cur.every((m, i) => m === sf.clones[i]) : cur === sf.clones[0]
      if (ours) mesh.material = sf.original
      for (const m of sf.clones) if (m !== sf.original && !(Array.isArray(sf.original) && sf.original.includes(m))) m.dispose()
    }
    this._surfs.clear()
    for (const [mesh, st] of this._states) {
      if (mesh.geometry === st.geo || mesh.geometry === st.original) mesh.geometry = st.original
      st.geo.dispose()
    }
    this._states.clear()
    this._hidden = false
    this._resetStats()
  }

  /** Every surface damage feature on a robot (dev + tests). */
  marks(robotId = null) {
    const out = []
    for (const [mesh, sf] of this._surfs) {
      for (const f of sf.feats) {
        if (robotId != null && f.robot !== robotId) continue
        out.push({
          kind: KIND_NAME[f.kind], look: sf.look, hits: f.steps.length, reach: +f.x.toFixed(3), strength: +f.y.toFixed(3),
          visible: f.x > 0 && !this._hidden && mesh.visible, attached: !!mesh.parent, size: +(f.R * 2).toFixed(3), host: mesh.uuid,
          at: mesh.localToWorld(f.c.clone()).toArray().map(v => +v.toFixed(3)),
        })
      }
    }
    return out
  }

  // ── internals ────────────────────────────────────────────────────────────────

  _meshNear(part, point) {
    let best = null, bestD = Infinity
    for (const m of part.meshes || []) {
      if (!m?.isMesh || !m.geometry?.attributes?.position) continue
      m.updateWorldMatrix(true, false)
      const g = this._states.get(m)?.original || m.geometry
      if (!g.boundingBox) g.computeBoundingBox()
      _box.copy(g.boundingBox).applyMatrix4(m.matrixWorld)
      const d = _box.distanceToPoint(point)
      if (d < bestD) { bestD = d; best = m }
    }
    return best
  }

  // The battle material + feature list of one mesh (made once).
  _surf(mesh, part) {
    let sf = this._surfs.get(mesh)
    if (sf) return sf
    if (!mesh?.isMesh) return null
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (!list.some(canDamage)) return null
    const look = lookOf(part)
    const uni = damageUniforms()
    mesh.updateWorldMatrix(true, false)
    const scale = new THREE.Vector3(), quat = new THREE.Quaternion()
    mesh.matrixWorld.decompose(_v, quat, scale)
    uni.uDmgS.value.set(Math.abs(scale.x) || 1, Math.abs(scale.y) || 1, Math.abs(scale.z) || 1)
    const clones = list.map(m => canDamage(m) ? damageMaterial(m, uni, { look: LOOK[look], bare: BARE[look] }) : m)
    sf = { mesh, original: mesh.material, clones, uni, feats: [], look, scale: uni.uDmgS.value.clone(), quatInv: quat.clone().invert() }
    mesh.material = Array.isArray(mesh.material) ? clones : clones[0]
    this._surfs.set(mesh, sf)
    this.stats.surfaces++
    return sf
  }

  // A real dent on the geometry (when the mesh can bend) and its shading.
  _denting(mesh, part, pointW, normalW, dirW, radiusW, depthW, profile, t) {
    const st = this._prepare(mesh)
    const sf = this._surf(mesh, part)
    let dent = st ? this._dent(st, pointW, normalW, dirW, radiusW, depthW, profile, t) : null
    if (!sf) return dent
    if (st && sf) sf.uni.uDmgDentBump.value = st.fine ? 0.6 : 1
    if (dent) {
      if (sf.feats.some(f => f.dent === dent)) return dent
      if (sf.feats.filter(f => f.kind === KIND.dent).length >= DENT_FEATURES) return dent   // the geometry carries it
      const f = this._newFeature(sf, part, KIND.dent, pointW, normalW, dirW, radiusW, 0, t)
      f.dent = dent
      f.k = dent.kd || (sf.scale.x + sf.scale.y + sf.scale.z) / 3
      return dent
    }
    // Could not bend this mesh (too detailed, skinned…): the dent is shaded only.
    const local = mesh.worldToLocal(_p.copy(pointW))
    // (only shading-only dents take part: one tied to a geometric dent follows that dent)
    const sameDents = sf.feats.filter(f => f.kind === KIND.dent && f.own)
    const allDents = sf.feats.filter(f => f.kind === KIND.dent).length
    let f = null
    for (const g of sameDents) if (g.c.distanceTo(local) * ((sf.scale.x + sf.scale.y + sf.scale.z) / 3) < g.R * DEFORM.mergeRadius) { f = g; break }
    if (!f && (allDents >= DENT_FEATURES || sf.feats.length >= DMG_MAX) && sameDents.length) f = sameDents.reduce((a, b) => (a.c.distanceTo(local) < b.c.distanceTo(local) ? a : b))
    if (!f) {
      if (allDents >= DENT_FEATURES || sf.feats.length >= DMG_MAX) return null   // the dents already there carry the look
      f = this._newFeature(sf, part, KIND.dent, pointW, normalW, dirW, radiusW, 0, t); f.own = []; f.cap = radiusW * profile.maxRatio
    }
    const have = f.own.reduce((s, x) => s + x.d, 0)
    const add = Math.max(0, Math.min(depthW, f.cap - have))
    if (add > 1e-6) { f.own.push({ t, d: add }); f.steps.push({ t, add: 1 }) }
    sf.uni.uDmgDentBump.value = 1
    return null
  }

  // Add a surface feature, or grow the nearest of its kind.
  _feature(mesh, part, kind, pointW, normalW, dirW, R, seed, t, { first = 0.6, extend = 0.15, burst = false, depth = 0, strong = false } = {}) {
    const sf = this._surf(mesh, part)
    if (!sf) return null
    const local = mesh.worldToLocal(_p.copy(pointW))
    const sc = sf.scale
    const pS = { x: local.x * sc.x, y: local.y * sc.y, z: local.z * sc.z }
    const join = kind === KIND.pit ? 0.8 : kind === KIND.crack ? 1.2 : 1.0
    // Features of THIS kind on this mesh (dents never take part: they follow their geometric dent).
    const list = sf.feats.filter(f => f.kind === kind).map(f => ({ host: mesh, type: kind, c: f.cS, f }))
    let slot = markSlot(list, mesh, kind, pS, Infinity, R * join)
    if (slot.merge < 0 && sf.feats.length >= DMG_MAX && !this._consolidate(sf)) {
      // Full and nothing left to consolidate: the nearest of this kind takes it (or, if
      // there is none yet, the nearest feature of any non-dent kind grows instead).
      slot = markSlot(list, mesh, kind, pS, 0, Infinity)
      if (slot.merge < 0) {
        const any = sf.feats.filter(f => f.kind !== KIND.dent).map(f => ({ host: mesh, type: 0, c: f.cS, f }))
        const m = markSlot(any, mesh, 0, pS, 0, Infinity)
        if (m.merge < 0) return null
        slot = { merge: 0 }; list.length = 0; list.push(any[m.merge])
      }
    }
    if (slot.merge >= 0) {
      const f = list[slot.merge].f
      const last = f.steps[f.steps.length - 1]
      if (t - last.t < 0.05 && Math.abs(t - last.t) < 0.05) return f      // the same blow reported twice
      f.steps.push({ t: Math.max(t, last.t), add: extend * (burst ? 2 : 1) })
      if (kind === KIND.pit || kind === KIND.soot) f.R = Math.min(f.R0 * 1.6, f.R * 1.04)
      this.stats.extended++
      return f
    }
    const f = this._newFeature(sf, part, kind, pointW, normalW, dirW, R, seed, t)
    f.steps[0].add = Math.min(1, first * (burst ? 1.5 : 1))
    f.depth = depth
    f.strong = strong
    if (kind === KIND.crack) this.stats.cracks++
    else if (kind === KIND.scratch) this.stats.scratches++
    else if (kind === KIND.pit) this.stats.pits++
    else if (kind === KIND.soot) this.stats.soot++
    return f
  }

  _newFeature(sf, part, kind, pointW, normalW, dirW, R, seed, t) {
    const mesh = sf.mesh
    const local = mesh.worldToLocal(_p.copy(pointW)).clone()
    const sc = sf.scale
    const n = _n.copy(normalW).normalize().applyQuaternion(sf.quatInv).clone()
    let d = null
    if (dirW && dirW.lengthSq() > 1e-8) d = _d.copy(dirW).normalize().applyQuaternion(sf.quatInv).clone()
    if (!d || Math.abs(d.dot(n)) > 0.98) {
      // No travel (a crack, a crater): a roll from the seed, the same on every screen.
      const a = rng((seed >>> 0) ^ 0x9e37)() * Math.PI * 2
      const t1 = new THREE.Vector3(1, 0, 0)
      if (Math.abs(n.x) > 0.9) t1.set(0, 1, 0)
      t1.projectOnPlane(n).normalize()
      d = t1.applyAxisAngle(n, a)
    }
    const f = {
      kind, robot: part._robotId, c: local, cS: { x: local.x * sc.x, y: local.y * sc.y, z: local.z * sc.z },
      n, d, R, R0: R, seed: ((seed >>> 0) % 9973) / 9973, steps: [{ t, add: 1 }], depth: 0, x: 0, y: 0,
    }
    sf.feats.push(f)
    if (kind === KIND.dent) this.stats.dents++
    return f
  }

  // A full mesh folds its two closest features of one kind (not dents) into one
  // that covers both — the damage stays, it just takes one slot.
  _consolidate(sf) {
    let best = null, bestScore = Infinity
    for (let i = 0; i < sf.feats.length; i++) {
      const a = sf.feats[i]
      if (a.kind === KIND.dent) continue
      for (let j = i + 1; j < sf.feats.length; j++) {
        const b = sf.feats[j]
        if (b.kind !== a.kind) continue
        const d = Math.hypot(a.cS.x - b.cS.x, a.cS.y - b.cS.y, a.cS.z - b.cS.z)
        const score = d / (a.R + b.R)
        if (score < bestScore) { bestScore = score; best = [a, b, d] }
      }
    }
    if (!best) return false
    const [a, b, d] = best
    const wa = a.R / (a.R + b.R)
    a.c.lerp(b.c, 1 - wa)
    a.cS = { x: a.cS.x * wa + b.cS.x * (1 - wa), y: a.cS.y * wa + b.cS.y * (1 - wa), z: a.cS.z * wa + b.cS.z * (1 - wa) }
    a.R = Math.min(Math.max(a.R, b.R) + d * 0.5, Math.max(a.R, b.R) * 2)
    a.R0 = Math.max(a.R0, a.R)
    a.steps = [...a.steps, ...b.steps].sort((x, y) => x.t - y.t)
    a.depth = Math.max(a.depth, b.depth)
    sf.feats.splice(sf.feats.indexOf(b), 1)
    this.stats.consolidated++
    return true
  }

  // Features → the mesh's uniforms, as they were at match time t.
  _upload(sf, t) {
    const A = sf.uni.uDmg.value
    let n = 0
    for (const f of sf.feats) {
      let x = 0, y = 0, z = 0
      if (f.kind === KIND.dent) {
        if (f.dent) { x = depthAt(f.dent.steps, t) * (f.k || 1); y = Math.min(1, 0.35 + 0.2 * f.dent.steps.filter(s => s.t <= t).length) }
        else { x = depthAt(f.own, t); y = Math.min(1, 0.35 + 0.2 * f.own.filter(s => s.t <= t).length) }
      } else if (f.kind === KIND.crack || f.kind === KIND.scratch) {
        x = crackReachAt(f.steps, t); y = crackStrengthAt(f.steps, t)
        if (f.strong) y = Math.min(1, y + 0.3)
      } else if (f.kind === KIND.pit) {
        const hits = f.steps.filter(s => s.t <= t).length
        x = crackReachAt(f.steps.slice(0, 1), t) > 0 ? Math.min(1, (t - f.steps[0].t) / DEFORM.formTime + 0.15) : 0
        y = Math.min(1, 0.4 + 0.15 * (hits - 1)); z = f.depth * Math.min(2, 1 + 0.15 * (hits - 1))
      } else if (f.kind === KIND.soot) {
        x = crackReachAt(f.steps, t); y = 1
      }
      f.x = x; f.y = y
      const o = n * 16
      A[o] = f.c.x; A[o + 1] = f.c.y; A[o + 2] = f.c.z; A[o + 3] = f.R
      A[o + 4] = f.n.x; A[o + 5] = f.n.y; A[o + 6] = f.n.z; A[o + 7] = f.kind
      A[o + 8] = f.d.x; A[o + 9] = f.d.y; A[o + 10] = f.d.z; A[o + 11] = f.seed
      A[o + 12] = x; A[o + 13] = y; A[o + 14] = z; A[o + 15] = 0
      if (++n >= DMG_MAX) break
    }
    sf.uni.uDmgN.value = this._hidden ? 0 : n
  }

  // Can this mesh BEND (its own geometry copy)?
  _eligible(m) {
    if (!m?.isMesh || m.isSkinnedMesh || m.isInstancedMesh) return false
    const g = this._states.get(m)?.original || m.geometry
    if (!g?.attributes?.position || g.morphAttributes?.position?.length) return false
    return true
  }

  // The mesh's own, finer, bendable copy of its geometry (made once).
  _prepare(mesh) {
    let st = this._states.get(mesh)
    if (st) return st
    if (!this._eligible(mesh)) return null
    const src = mesh.geometry
    const srcCount = src.index ? src.index.count : src.attributes.position.count
    if (srcCount > MAX_SOURCE_VERTS) return null
    // Flatten every attribute to plain floats, one vertex per triangle corner
    // (quantized GLB attributes are de-normalised by getX…).
    const names = Object.keys(src.attributes).filter(n => src.attributes[n].itemSize <= 4)
    if (!names.includes('normal')) { /* computed below */ }
    const index = src.index
    const count = srcCount
    const sizes = [], arrays = []
    for (const n of names) {
      const a = src.attributes[n], s = a.itemSize, out = new Float32Array(count * s)
      for (let v = 0; v < count; v++) {
        const i = index ? index.getX(v) : v
        out[v * s] = a.getX(i)
        if (s > 1) out[v * s + 1] = a.getY(i)
        if (s > 2) out[v * s + 2] = a.getZ(i)
        if (s > 3) out[v * s + 3] = a.getW(i)
      }
      sizes.push(s); arrays.push(out)
    }
    const pi = names.indexOf('position')
    // position first (subdivide measures edges on arrays[0])
    if (pi > 0) { [names[0], names[pi]] = [names[pi], names[0]]; [sizes[0], sizes[pi]] = [sizes[pi], sizes[0]]; [arrays[0], arrays[pi]] = [arrays[pi], arrays[0]] }
    let res = { arrays, count, groups: src.groups.length ? src.groups : null }
    let fine = false
    const D = this._detail
    if (D.segments > 0 && count < D.maxVerts * 0.7) {
      if (!src.boundingBox) src.computeBoundingBox()
      const sz = src.boundingBox.getSize(_s)
      const edge = Math.max(sz.x, sz.y, sz.z) / D.segments
      let r = null
      for (let k = 0; k < 4 && !r && edge > 0; k++) r = subdivide({ arrays, sizes, count, groups: res.groups }, edge * Math.pow(1.6, k), D.maxLevel, D.maxVerts)
      if (r) { res = r; fine = true }
    }
    const geo = new THREE.BufferGeometry()
    names.forEach((n, i) => geo.setAttribute(n, new THREE.BufferAttribute(res.arrays[i], sizes[i])))
    for (const g of res.groups || []) geo.addGroup(g.start, g.count, g.materialIndex)
    if (!geo.attributes.normal) geo.computeVertexNormals()
    geo.boundingBox = (src.boundingBox || (src.computeBoundingBox(), src.boundingBox)).clone()
    geo.boundingSphere = (src.boundingSphere || (src.computeBoundingSphere(), src.boundingSphere)).clone()
    geo.userData.battleDeform = true
    const pos = geo.attributes.position.array
    st = {
      mesh, original: src, geo, pos,
      orig: pos.slice(), nrm0: geo.attributes.normal.array.slice(),
      dents: [], fine,
    }
    mesh.geometry = geo
    this._states.set(mesh, st)
    this.stats.meshes++
    this.stats.verts += res.count
    return st
  }

  // Add (or deepen) a dent at a world point.
  _dent(st, pointW, normalW, dirW, radiusW, depthW, profile, t) {
    const { mesh } = st
    mesh.updateWorldMatrix(true, false)
    mesh.getWorldScale(_s)
    const sc = (Math.abs(_s.x) + Math.abs(_s.y) + Math.abs(_s.z)) / 3 || 1
    const pL = mesh.worldToLocal(_v.copy(pointW)).clone()
    // Into the surface, leaning with the hit.
    _d.copy(normalW).negate().multiplyScalar(0.55).addScaledVector(dirW || _n.copy(normalW).negate(), 0.45)
    if (_d.lengthSq() < 1e-8) _d.copy(normalW).negate()
    _m.copy(mesh.matrixWorld).invert()
    const dirL = _d.normalize().transformDirection(_m).clone()
    const r = radiusW / sc
    // World length of one local unit along the dent (a stretched box is not as deep as it is wide).
    const kd = Math.hypot(dirL.x * _s.x, dirL.y * _s.y, dirL.z * _s.z) || sc
    // A dent never goes through the part: capped by its thickness along the dent.
    const bb = st.original.boundingBox
    const thick = Math.abs(dirL.x) * (bb.max.x - bb.min.x) + Math.abs(dirL.y) * (bb.max.y - bb.min.y) + Math.abs(dirL.z) * (bb.max.z - bb.min.z)
    const slot = dentSlot(st.dents, pL)
    let dent = slot >= 0 ? st.dents[slot] : null
    if (!dent) {
      const P = st.orig, verts = [], weights = [], tris = new Set()
      const r2 = r * r
      for (let i = 0, n = P.length / 3; i < n; i++) {
        const dx = P[i * 3] - pL.x, dy = P[i * 3 + 1] - pL.y, dz = P[i * 3 + 2] - pL.z
        const q = dx * dx + dy * dy + dz * dz
        if (q >= r2) continue
        verts.push(i); weights.push(falloff(Math.sqrt(q) / r)); tris.add(Math.floor(i / 3))
      }
      if (!verts.length) return null
      dent = {
        c: pL, radius: r, dir: dirL, steps: [], applied: 0,
        cap: Math.min(radiusW * profile.maxRatio / kd, thick * DEFORM.thinShare), kd,
        verts: Int32Array.from(verts), weights: Float32Array.from(weights), tris: Int32Array.from(tris),
      }
      st.dents.push(dent)
      this.stats.dents++
    }
    const have = dent.steps.reduce((s, x) => s + x.d, 0)
    const add = Math.max(0, Math.min(depthW / (dent.kd || kd), dent.cap - have))
    if (add > 1e-6) dent.steps.push({ t, d: add })
    return dent
  }

  // Keep the original smooth shading, turned by how much each touched triangle tilted.
  _normals(st, tris) {
    // Each touched corner turns by the AVERAGE tilt of every touched triangle that
    // shares its position (corners are unshared in the flattened copy), so the
    // bowl shades smoothly instead of showing its triangles.
    const P = st.pos, O = st.orig, N = st.geo.attributes.normal.array, N0 = st.nrm0
    const key = (i) => `${Math.round(O[i] * 1e4)},${Math.round(O[i + 1] * 1e4)},${Math.round(O[i + 2] * 1e4)}`
    const sum = new Map()
    for (const t of tris) {
      const i = t * 9
      _a.fromArray(O, i); _b.fromArray(O, i + 3); _c.fromArray(O, i + 6)
      _fo.subVectors(_c, _b).cross(_a.sub(_b))
      const area = _fo.length()
      if (area < 1e-12) continue
      _fo.divideScalar(area)
      _a.fromArray(P, i); _b.fromArray(P, i + 3); _c.fromArray(P, i + 6)
      _fn.subVectors(_c, _b).cross(_a.sub(_b)).normalize().sub(_fo).multiplyScalar(area)
      for (let v = 0; v < 3; v++) {
        const k = key(i + v * 3)
        let e = sum.get(k)
        if (!e) sum.set(k, e = [0, 0, 0, 0])
        e[0] += _fn.x; e[1] += _fn.y; e[2] += _fn.z; e[3] += area
      }
    }
    for (const t of tris) {
      const i = t * 9
      for (let v = 0; v < 3; v++) {
        const j = i + v * 3, e = sum.get(key(j))
        if (!e || e[3] <= 0) continue
        // A corner that did not move keeps its own normal: on big subdivided
        // triangles a far, unmoved corner would otherwise tilt and a glossy
        // panel would show the triangle as a patch of different reflection.
        if (Math.abs(P[j] - O[j]) + Math.abs(P[j + 1] - O[j + 1]) + Math.abs(P[j + 2] - O[j + 2]) < 1e-7) { N[j] = N0[j]; N[j + 1] = N0[j + 1]; N[j + 2] = N0[j + 2]; continue }
        _n.set(N0[j] + e[0] / e[3], N0[j + 1] + e[1] / e[3], N0[j + 2] + e[2] / e[3]).normalize()
        N[j] = _n.x; N[j + 1] = _n.y; N[j + 2] = _n.z
      }
    }
  }

}
