import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { sceneManager } from './SceneManager.js'
import { lineResolution } from '../utils/selectionOutline.js'

// ─────────────────────────────────────────────────────────────────────────────
// AlignmentManager — the Smart Alignment & Dynamic Guideline system (Phase 5).
//
// While an object is dragged with the Move gizmo it magnetically snaps into
// alignment with nearby objects (centers, edges, faces / stacking) and draws a
// dotted magenta line for every edge / middle it lines up with — like Canva.
//
// Design principles:
//   • PRESENTATION + PLACEMENT ONLY. It nudges the dragged mesh's position
//     during the drag (exactly like the built-in grid snap) and draws guide
//     lines into a dedicated overlay group. It never touches physics, sim,
//     save/load, hierarchy, or any store — the caller (Viewport) reads the
//     snapped mesh.position and records history as it already does.
//   • Works on ANY object via world AABBs (Box3.setFromObject) — no per-type
//     code. Only the ground plane / wires / helpers are excluded by the caller.
//   • Cheap: other objects' boxes are cached once at drag start; each frame only
//     the dragged box is recomputed and compared against nearby cached boxes.
// ─────────────────────────────────────────────────────────────────────────────

const AXES = ['x', 'y', 'z']

const PIXEL_THRESHOLD = 7        // magnetic radius in screen pixels
const NEAR_RADIUS     = 40       // broad-phase: only consider objects this close
const MAX_OBJECTS     = 48       // hard cap on compared objects (perf)
const GUIDE_OPACITY   = 1
const FADE_LERP       = 0.45     // opacity easing per frame (fade in / out)
const SPAN_MARGIN     = 1.2      // guide-line overhang past the objects
const MM_PER_UNIT     = 10       // 1 scene unit = 1 cm, as the size labels show it
const MAX_GUIDES      = 6        // at most this many alignment lines at once

// Alignment lines are dotted magenta (Canva's guide colour): it stands out on
// the dark sky, the green grid and every shape colour. Line widths in px.
const GUIDE_COLOR = 0xff1aa8
const CENTER_COLOR = GUIDE_COLOR
const GUIDE_WIDTH = 3, REF_WIDTH = 2
const DASH_PX = 7, GAP_PX = 5
const REF_COLOR = 0xdc2626       // reference (distance) lines to the nearest part
const REF_RADIUS = 15            // reference lines only to a part this close (scene units)
const REF_MIN_GAP = 0.05         // closer than this they touch: nothing to measure

/** World box of what you can SEE of a part (hidden pins and labels don't count). */
export function visibleMeshBox(root) {
  const box = new THREE.Box3(), part = new THREE.Box3()
  const walk = (n) => {
    if (!n.visible || n.userData?.pinId != null) return
    if (n.isMesh && n.geometry) {
      n.geometry.boundingBox || n.geometry.computeBoundingBox()
      box.union(part.copy(n.geometry.boundingBox).applyMatrix4(n.matrixWorld))
    }
    n.children.forEach(walk)
  }
  root.updateMatrixWorld(true)
  walk(root)
  return box
}

class AlignmentManager {
  constructor() {
    this.scene = null
    this.camera = null
    this.renderer = null
    this._group = null          // overlay group holding guide lines + labels
    this._active = false        // a drag is in progress
    this._others = []           // cached { id, min, max, center, half } for other objects
    this._lines = new Map()     // key → { line, mat, target, current, label, labelMat }
    this._raf = null
    this._color = GUIDE_COLOR
  }

  init(scene, camera, renderer) {
    this.scene = scene
    this.camera = camera
    this.renderer = renderer
    if (!this._group) {
      this._group = new THREE.Group()
      this._group.name = 'SmartGuides'
      this._group.userData.isGuide = true
      this._group.renderOrder = 999
      this._group.raycast = () => {}          // never selectable / pickable
    }
    if (this._group.parent !== scene) scene.add(this._group)
  }

  /** The parts a drag can line up with: [{ id (mesh uuid), center, half }]. Empty when idle,
   *  and while placing a new part: that only follows the grid, so it has no centers to line up with. */
  targets() { return this._placing ? [] : this._others }

  // ── Drag lifecycle ─────────────────────────────────────────────────────────

  // otherMeshes = every scene object EXCEPT the dragged one (caller filters out
  // wires / helpers / the ground plane).
  beginDrag(draggedMesh, otherMeshes) {
    if (!this.scene || !draggedMesh) return
    this._placing = false
    this._others = []
    for (const m of otherMeshes) {
      if (!m) continue
      const box = visibleMeshBox(m)
      if (box.isEmpty()) continue
      const center = box.getCenter(new THREE.Vector3())
      const size = box.getSize(new THREE.Vector3())
      this._others.push({
        id: m.uuid,
        min: box.min.clone(), max: box.max.clone(), center,
        half: { x: size.x / 2, y: size.y / 2, z: size.z / 2 },
      })
    }
    this._active = true
    this._startLoop()
  }

  endDrag() {
    this._active = false
    this._others = []
    // Fade every guide out; the loop removes them when invisible, then stops.
    for (const g of this._lines.values()) g.target = 0
  }

  // ── Per-frame snap + guide computation (called from onTransformChange) ──────
  // opts: { object, surface, axis, flat }; flat = sliding on the grid (level guides).
  // `axis` is transformControls.axis (e.g.
  // 'X' | 'XY' | 'XYZ') so snapping is limited to the dragged axes. Mutates
  // draggedMesh.position in place.
  update(draggedMesh, opts = {}) {
    if (!this._active || !draggedMesh) return
    const wantObject  = opts.object !== false
    const wantSurface = opts.surface !== false
    if (!wantObject && !wantSurface) { this._deactivateAll(); return }

    // Restrict snapping to the axes actually being dragged, so an X-only drag
    // never nudges Y or Z. transformControls.axis is like 'X' | 'XY' | 'XYZ'.
    const axisStr = (opts.axis || '').toUpperCase()
    const allowed = new Set(axisStr
      ? AXES.filter(a => axisStr.includes(a.toUpperCase()))
      : AXES)
    if (allowed.size === 0) AXES.forEach(a => allowed.add(a))

    let box = visibleMeshBox(draggedMesh)
    if (box.isEmpty()) { this._deactivateAll(); return }
    let dc = box.getCenter(new THREE.Vector3())
    const dsize = box.getSize(new THREE.Vector3())
    const dhalf = { x: dsize.x / 2, y: dsize.y / 2, z: dsize.z / 2 }

    const thr = this._worldThreshold(dc)

    // Best snap per axis: { delta, dist, value, type, ref }
    const best = { x: null, y: null, z: null }

    for (const o of this._others) {
      // Broad-phase proximity cull (only nearby objects).
      if (dc.distanceTo(o.center) > NEAR_RADIUS) continue
      for (const a of AXES) {
        if (!allowed.has(a)) continue
        const cands = []
        if (wantObject) {
          cands.push({ v: o.center[a], type: 'center',  target: o.center[a] })
          cands.push({ v: o.min[a],    type: 'edge',    target: o.min[a] + dhalf[a] })
          cands.push({ v: o.max[a],    type: 'edge',    target: o.max[a] - dhalf[a] })
        }
        if (wantSurface) {
          cands.push({ v: o.max[a], type: 'surface', target: o.max[a] + dhalf[a] })
          cands.push({ v: o.min[a], type: 'surface', target: o.min[a] - dhalf[a] })
        }
        for (const c of cands) {
          const delta = c.target - dc[a]
          const dist = Math.abs(delta)
          if (dist > thr) continue
          const cur = best[a]
          if (!cur || dist < cur.dist) best[a] = { delta, dist, value: c.v, type: c.type, ref: o }
        }
      }
    }

    // Apply the winning snaps (magnetic).
    for (const a of AXES) if (best[a]) draggedMesh.position[a] += best[a].delta

    // Recompute the dragged box AFTER snapping so guides sit on the final edges.
    box = visibleMeshBox(draggedMesh)
    dc = box.getCenter(new THREE.Vector3())
    const dmin = box.min, dmax = box.max

    // Canva-style guides: every place where one of the moving part's edges or
    // its middle lines up exactly with an edge or the middle of another part
    // gets one dotted line, drawn through all the parts that share it. (Not
    // only the one snap that won: a part can line up with several at once.)
    const eps = Math.max(1e-3, thr * 0.02)
    const found = new Map()   // `${axis}:${value}` → { a, value, objs, near }
    for (const o of this._others) {
      const dist = dc.distanceTo(o.center)
      if (dist > NEAR_RADIUS) continue
      for (const a of AXES) {
        if (!allowed.has(a)) continue
        const mine = [dmin[a], dc[a], dmax[a]], theirs = [o.min[a], o.center[a], o.max[a]]
        for (const v of mine) for (const w of theirs) {
          if (Math.abs(v - w) > eps) continue
          const key = `${a}:${Math.round(v / eps)}`
          let g = found.get(key)
          if (!g) found.set(key, g = { a, value: v, objs: [], near: Infinity, center: false })
          if (!g.objs.includes(o)) g.objs.push(o)
          g.near = Math.min(g.near, dist)
          if (v === dc[a] && w === o.center[a]) g.center = true
        }
      }
    }

    const activeKeys = new Set()
    // The closest line-ups first; a handful is plenty to read.
    for (const g of [...found.values()].sort((p, q) => p.near - q.near).slice(0, MAX_GUIDES)) {
      const { a, value, objs } = g
      const others = AXES.filter(x => x !== a)
      // The line runs along the axis the parts are spread out on (on the grid:
      // the other floor axis), past both ends of all of them.
      const o0 = objs[0]
      const sepA = opts.flat && a !== 'y' ? (a === 'x' ? 'z' : 'x')
        : Math.abs(dc[others[0]] - o0.center[others[0]]) >= Math.abs(dc[others[1]] - o0.center[others[1]])
          ? others[0] : others[1]
      const third = others[0] === sepA ? others[1] : others[0]
      let lo = dmin[sepA], hi = dmax[sepA], floor = dmin.y
      for (const o of objs) { lo = Math.min(lo, o.min[sepA]); hi = Math.max(hi, o.max[sepA]); floor = Math.min(floor, o.min.y) }
      const p1 = new THREE.Vector3(), p2 = new THREE.Vector3()
      p1[a] = p2[a] = value
      p1[sepA] = lo - SPAN_MARGIN; p2[sepA] = hi + SPAN_MARGIN
      // Sliding on the grid: draw it on the floor the parts stand on (a floor
      // plan, like Canva's page); otherwise through the moving part's middle.
      p1[third] = p2[third] = third === 'y' && opts.flat ? floor + 0.02 : dc[third]
      const key = `align:${a}:${Math.round(value / eps)}`
      activeKeys.add(key)
      this._upsertGuide(key, p1, p2, null, null, g.center ? CENTER_COLOR : this._color, true)
    }

    // Fade out any guide that's no longer active (the reference lines are kept by _references).
    for (const [key, g] of this._lines) if (key.startsWith('align:') && !activeKeys.has(key)) g.target = 0
    this._references(box)
  }

  // ── Reference lines: how far the moving part is from its nearest neighbour ──
  // Red measuring lines from the moving part's sides to the nearest part's
  // facing sides (left/right, front/back, and above/below when stacked), each
  // with its distance in cm. A short leader runs along the neighbour's face when
  // the two are offset, so it's clear which side is measured. They follow the
  // part every frame and fade out when the drag (or placement) ends.
  _references(box) {
    const keys = ['ref:x', 'ref:y', 'ref:z', 'ref:x:lead', 'ref:y:lead', 'ref:z:lead']
    const hide = () => { for (const k of keys) { const g = this._lines.get(k); if (g) g.target = 0 } }
    if (!box || box.isEmpty()) return hide()
    const dmin = box.min, dmax = box.max
    const dc = box.getCenter(new THREE.Vector3())
    const gapOn = (a, o) => dmax[a] < o.min[a] ? o.min[a] - dmax[a] : dmin[a] > o.max[a] ? dmin[a] - o.max[a] : 0
    // The nearest part, by the empty space between the two boxes.
    let near = null, nearD = Infinity
    for (const o of this._others) {
      const d = Math.hypot(gapOn('x', o), gapOn('y', o), gapOn('z', o))
      if (d < REF_MIN_GAP || d > REF_RADIUS || d >= nearD) continue
      near = o; nearD = d
    }
    if (!near) return hide()
    const o = near
    const overlaps = (a) => dmax[a] >= o.min[a] && dmin[a] <= o.max[a]
    const shown = new Set()
    for (const a of AXES) {
      const gap = gapOn(a, o)
      if (gap < REF_MIN_GAP) continue
      // Up/down only when one is right above the other.
      if (a === 'y' && !(overlaps('x') && overlaps('z'))) continue
      const from = dmax[a] < o.min[a] ? dmax[a] : dmin[a]
      const to = dmax[a] < o.min[a] ? o.min[a] : o.max[a]
      const p1 = dc.clone(), p2 = dc.clone()
      // Side-by-side lines run just above the lower of the two bottoms (on the grid for parts standing on it).
      if (a !== 'y') { p1.y = p2.y = Math.max(dmin.y, o.min.y) + 0.02 }
      p1[a] = from; p2[a] = to
      this._upsertGuide(`ref:${a}`, p1, p2, `${(gap * MM_PER_UNIT / 10).toFixed(2)} cm`,
        p1.clone().add(p2).multiplyScalar(0.5), REF_COLOR)
      shown.add(`ref:${a}`)
      // Leader along the neighbour's face, from the line's end to the face itself.
      const end = p2.clone()
      for (const c of AXES) if (c !== a) end[c] = THREE.MathUtils.clamp(end[c], o.min[c], o.max[c])
      if (end.distanceTo(p2) > REF_MIN_GAP) {
        this._upsertGuide(`ref:${a}:lead`, p2, end, null, null, REF_COLOR)
        shown.add(`ref:${a}:lead`)
      }
    }
    for (const k of keys) if (!shown.has(k)) { const g = this._lines.get(k); if (g) g.target = 0 }
  }

  /**
   * Reference lines while a part from the library is being placed (no mesh yet):
   * the placement marker stands in for it — `pt` {x, z}, about 2 units across.
   * `meshes` = the parts in the scene. Call with pt = null to fade them out.
   */
  placementPreview(pt, meshes = []) {
    if (!this.scene) return
    if (!pt) { this._placing = false; if (!this._active) { this._others = []; this._deactivateAll() } return }
    if (this._active) return                     // a drag owns the guides
    // (Re)read the scene when placing starts, or after Shift-placing added a part.
    if (!this._placing || this._placingCount !== meshes.length) {
      this._placing = true
      this._placingCount = meshes.length
      this._others = []
      for (const m of meshes) {
        if (!m) continue
        const b = visibleMeshBox(m)
        if (b.isEmpty()) continue
        const size = b.getSize(new THREE.Vector3())
        this._others.push({ id: m.uuid, min: b.min.clone(), max: b.max.clone(), center: b.getCenter(new THREE.Vector3()), half: { x: size.x / 2, y: size.y / 2, z: size.z / 2 } })
      }
    }
    const R = 1.1   // the marker ring's radius
    this._references(new THREE.Box3(new THREE.Vector3(pt.x - R, 0, pt.z - R), new THREE.Vector3(pt.x + R, 2, pt.z + R)))
    this._startLoop()
  }

  // ── Guide line pool ─────────────────────────────────────────────────────────

  // A guide is a screen-space "fat" line (a plain WebGL line is always 1 px
  // and too faint to see). `dashed` = an alignment line; solid = a measurement.
  _upsertGuide(key, p1, p2, labelText, labelPos, color, dashed = false) {
    let g = this._lines.get(key)
    if (!g) {
      const geo = new LineGeometry()
      geo.setPositions([p1.x, p1.y, p1.z, p2.x, p2.y, p2.z])
      const mat = new LineMaterial({
        color, linewidth: dashed ? GUIDE_WIDTH : REF_WIDTH, dashed,
        transparent: true, opacity: 0, depthTest: false, depthWrite: false,
      })
      mat.uniforms.resolution.value = lineResolution()
      const line = new Line2(geo, mat)
      line.computeLineDistances()
      line.renderOrder = 1000
      line.frustumCulled = false
      line.raycast = () => {}
      this._group.add(line)
      g = { line, mat, target: GUIDE_OPACITY, current: 0, label: null, labelMat: null }
      this._lines.set(key, g)
    } else {
      // Move the ends in place: setPositions() / computeLineDistances() would
      // allocate new GPU buffers on every frame of the drag.
      const geo = g.line.geometry
      const buf = geo.attributes.instanceStart.data
      buf.array.set([p1.x, p1.y, p1.z, p2.x, p2.y, p2.z]); buf.needsUpdate = true
      const dist = geo.attributes.instanceDistanceStart.data
      dist.array[0] = 0; dist.array[1] = p1.distanceTo(p2); dist.needsUpdate = true
      geo.computeBoundingSphere()
      g.mat.color.setHex(color)
      g.target = GUIDE_OPACITY
    }
    if (dashed) {
      // Dots the same size on screen at any zoom.
      const per = this._worldPerPx(p1.clone().add(p2).multiplyScalar(0.5))
      g.mat.dashSize = DASH_PX * per; g.mat.gapSize = GAP_PX * per
    }
    this._updateLabel(g, labelText, labelPos)
  }

  _worldPerPx(at) {
    const cam = this.camera
    if (!cam) return 0.02
    const v = new THREE.Vector2(); this.renderer?.getSize(v)
    return (2 * Math.tan((cam.fov * Math.PI / 180) / 2) * cam.position.distanceTo(at)) / (v.y || 800)
  }

  _updateLabel(g, text, pos) {
    if (!text || !pos) {
      if (g.label) { g.label.visible = false }
      return
    }
    if (!g.label) {
      const sprite = this._makeLabelSprite(text)
      g.label = sprite
      g.labelText = text
      this._group.add(sprite)
    } else if (g.labelText !== text) {
      // Rebuild the texture only when the number changes.
      g.label.material.map?.dispose()
      const s = this._makeLabelSprite(text)
      g.label.material.map = s.material.map
      g.labelText = text
      s.material.dispose()
    }
    g.label.visible = true
    g.label.position.copy(pos)
    // Same size on screen at any zoom.
    if (this.camera) {
      const v = new THREE.Vector2(); this.renderer?.getSize(v)
      const perPx = (2 * Math.tan((this.camera.fov * Math.PI / 180) / 2) * this.camera.position.distanceTo(pos)) / (v.y || 800)
      g.label.scale.set(96 * perPx, 30 * perPx, 1)
    }
  }

  _makeLabelSprite(text) {
    const W = 96, H = 30, S = 2
    const canvas = document.createElement('canvas')
    canvas.width = W * S; canvas.height = H * S
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'rgba(15,23,42,0.9)'
    const r = 6 * S, w = W * S, h = H * S
    ctx.beginPath()
    ctx.moveTo(r, 0); ctx.lineTo(w - r, 0); ctx.arcTo(w, 0, w, r, r)
    ctx.lineTo(w, h - r); ctx.arcTo(w, h, w - r, h, r)
    ctx.lineTo(r, h); ctx.arcTo(0, h, 0, h - r, r)
    ctx.lineTo(0, r); ctx.arcTo(0, 0, r, 0, r); ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.font = `bold ${15 * S}px Arial, sans-serif`
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(text, w / 2, h / 2)
    const tex = new THREE.CanvasTexture(canvas)
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, toneMapped: false,
    }))
    sprite.renderOrder = 1001
    return sprite
  }

  _deactivateAll() {
    for (const g of this._lines.values()) g.target = 0
  }

  _worldThreshold(center) {
    const cam = this.camera
    if (!cam) return 0.3
    const dist = cam.position.distanceTo(center)
    let h = 800
    try { const v = new THREE.Vector2(); this.renderer?.getSize(v); if (v.y) h = v.y } catch (_) { /* */ }
    const worldPerPx = (2 * Math.tan((cam.fov * Math.PI / 180) / 2) * dist) / h
    return Math.min(2.0, Math.max(0.05, PIXEL_THRESHOLD * worldPerPx))
  }

  // ── Self-contained fade loop (independent of the render loop) ───────────────
  _startLoop() {
    if (this._raf) return
    const step = () => {
      sceneManager.requestRender(100, true)   // fading guides must paint (the renderer sleeps when idle)
      let anyVisible = false
      for (const [key, g] of this._lines) {
        g.current += (g.target - g.current) * FADE_LERP
        if (g.target === 0 && g.current < 0.02) {
          // Remove fully-faded guides.
          this._group.remove(g.line)
          g.line.geometry.dispose(); g.mat.dispose()
          if (g.label) { this._group.remove(g.label); g.label.material.map?.dispose(); g.label.material.dispose() }
          this._lines.delete(key)
          continue
        }
        g.mat.opacity = g.current
        if (g.label) g.label.material.opacity = g.current * 1.1
        anyVisible = true
      }
      if (this._active || anyVisible) {
        this._raf = requestAnimationFrame(step)
      } else {
        this._raf = null
      }
    }
    this._raf = requestAnimationFrame(step)
  }

  dispose() {
    this._active = false
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null }
    for (const g of this._lines.values()) {
      this._group?.remove(g.line); g.line.geometry.dispose(); g.mat.dispose()
      if (g.label) { this._group?.remove(g.label); g.label.material.map?.dispose(); g.label.material.dispose() }
    }
    this._lines.clear()
    this._others = []
  }
}

export const alignmentManager = new AlignmentManager()
