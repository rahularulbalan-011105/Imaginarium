import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three-stdlib'
import { FontLoader } from 'three/addons/loaders/FontLoader.js'
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js'
import helvetiker from 'three/examples/fonts/helvetiker_regular.typeface.json'

// Lazily parse the bundled font once — TextGeometry needs a parsed Font instance.
let _font = null
function getFont() {
  if (!_font) _font = new FontLoader().parse(helvetiker)
  return _font
}

/**
 * Build a centred 3D text solid. Stamps userData so updateMesh can detect when
 * the string / size changed and rebuild only then.
 */
export function createTextGeometry(text, size = 1, height = 0.4) {
  const str = String(text ?? '') || 'Text'
  const s   = Math.max(0.05, size || 1)
  const h   = Math.max(0.01, height || 0.4)
  const geo = new TextGeometry(str, { font: getFont(), size: s, height: h, curveSegments: 6, bevelEnabled: false })
  geo.computeBoundingBox()
  geo.center()
  geo.computeVertexNormals()
  geo.userData._txt = str
  geo.userData._tsz = s
  geo.userData._th  = h
  return geo
}

// Base dimensions of each fillable box type (matches createGeometry below)
const BOX_DIMS = {
  box:      [2, 2, 2],
  rectprism:[3, 1.5, 2],
}

/**
 * Create a RoundedBoxGeometry matching the base dimensions of a box/rectprism.
 * radius  — edge rounding radius in geometry-local units (same space as the default geometry).
 * segments — arc quality: 1 = chamfer (flat cut), 3+ = smooth fillet.
 */
export function createFilletedBoxGeometry(type, radius, segments = 3) {
  const [w, h, d] = BOX_DIMS[type] ?? [2, 2, 2]
  const maxR = Math.min(w, h, d) / 2 - 0.001
  const r    = Math.max(0.001, Math.min(radius, maxR))
  const segs = Math.max(1, Math.round(segments))
  return new RoundedBoxGeometry(w, h, d, segs, r)
}

/**
 * Build a centred rounded-rectangle Shape of size w×h.
 * `mask` = [bottomLeft, bottomRight, topRight, topLeft] — true rounds that corner.
 */
function roundedRectShape(w, h, r, mask) {
  const hw = w / 2, hh = h / 2
  const rbl = mask[0] ? r : 0
  const rbr = mask[1] ? r : 0
  const rtr = mask[2] ? r : 0
  const rtl = mask[3] ? r : 0
  const s = new THREE.Shape()
  s.moveTo(-hw + rbl, -hh)
  s.lineTo(hw - rbr, -hh)
  if (rbr > 0) s.absarc(hw - rbr, -hh + rbr, rbr, -Math.PI / 2, 0, false)
  s.lineTo(hw, hh - rtr)
  if (rtr > 0) s.absarc(hw - rtr, hh - rtr, rtr, 0, Math.PI / 2, false)
  s.lineTo(-hw + rtl, hh)
  if (rtl > 0) s.absarc(-hw + rtl, hh - rtl, rtl, Math.PI / 2, Math.PI, false)
  s.lineTo(-hw, -hh + rbl)
  if (rbl > 0) s.absarc(-hw + rbl, -hh + rbl, rbl, Math.PI, 1.5 * Math.PI, false)
  s.closePath()
  return s
}

/**
 * Create a box that rounds ONLY selected edges (not all 12).
 * The four edges that run parallel to `axis` are exposed as the four corners of
 * the extruded cross-section; `corners` (4 booleans) picks which to round.
 *  - axis 'z': cross-section is the X/Y face, depth runs along Z
 *  - axis 'x': cross-section is the Z/Y face, depth runs along X
 *  - axis 'y': cross-section is the X/Z face, depth runs along Y
 * radius   — rounding radius in geometry-local units
 * segments — 1 = chamfer (flat cut), >1 = smooth fillet arc
 */
export function createPartialFilletedBoxGeometry(type, radius, segments, axis, corners) {
  const [bw, bh, bd] = BOX_DIMS[type] ?? [2, 2, 2]
  const mask = Array.isArray(corners) && corners.length === 4 ? corners : [true, true, true, true]

  // Cross-section width/height (u,v) and depth (length along the extrude axis)
  let u, v, depth
  if      (axis === 'x') { u = bd; v = bh; depth = bw }
  else if (axis === 'y') { u = bw; v = bd; depth = bh }
  else                   { u = bw; v = bh; depth = bd }   // 'z' (default)

  const maxR = Math.min(u, v) / 2 - 0.001
  const r    = Math.max(0.001, Math.min(radius, maxR))
  const curveSegments = segments <= 1 ? 1 : Math.max(3, Math.round(segments) * 2)

  const shape = roundedRectShape(u, v, r, mask)
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments, steps: 1 })
  geo.translate(0, 0, -depth / 2)

  // Orient so the extrude axis (local +Z) aligns with the requested world axis
  if      (axis === 'x') geo.rotateY(Math.PI / 2)
  else if (axis === 'y') geo.rotateX(-Math.PI / 2)

  geo.computeVertexNormals()
  return geo
}

/**
 * A wedge: a 2x2x2 box whose front face (+Z) slopes down to the floor, so shots
 * and rammers ride up it instead of landing square. The classic combat chassis.
 *
 * Built face-by-face with its own vertices, exactly like THREE.BoxGeometry:
 *   - FLAT normals. Sharing six vertices between faces and calling
 *     computeVertexNormals() averages them, which smooth-shades a solid that is
 *     supposed to be faceted and lights every face wrongly.
 *   - A `uv` attribute. three-bvh-csg refuses to evaluate a boolean when the two
 *     operands carry different attributes, so a wedge without uv made every
 *     Union / Subtract / Intersect against it fail outright.
 * It stays a closed manifold of volume 4 su3 (half the box), which is what
 * MassCalculator's volume integral weighs it by.
 */
export function createWedgeGeometry() {
  //  A,B,C,D = bottom quad (y=-1)   E,F = top rear edge (y=+1, z=-1)
  const A = [-1, -1, -1], B = [1, -1, -1], C = [1, -1, 1], D = [-1, -1, 1]
  const E = [-1, 1, -1], F = [1, 1, -1]
  // Each face lists its corners wound so the normal points OUT, plus that
  // corner's uv in the face's own plane.
  const faces = [
    { tris: [[A, B, C], [A, C, D]], uv: (v) => [(v[0] + 1) / 2, (v[2] + 1) / 2] },   // bottom  -Y
    { tris: [[A, E, F], [A, F, B]], uv: (v) => [(v[0] + 1) / 2, (v[1] + 1) / 2] },   // back    -Z
    { tris: [[E, D, C], [E, C, F]], uv: (v) => [(v[0] + 1) / 2, (v[2] + 1) / 2] },   // slope
    { tris: [[A, D, E]],            uv: (v) => [(v[2] + 1) / 2, (v[1] + 1) / 2] },   // left    -X
    { tris: [[B, F, C]],            uv: (v) => [(v[2] + 1) / 2, (v[1] + 1) / 2] },   // right   +X
  ]

  const pos = [], uvs = [], nor = []
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
  for (const f of faces) {
    for (const t of f.tris) {
      // One geometric normal for the whole triangle — this is what makes it flat.
      const u = sub(t[1], t[0]), w = sub(t[2], t[0])
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
      const len = Math.hypot(n[0], n[1], n[2]) || 1
      for (const v of t) {
        pos.push(v[0], v[1], v[2])
        nor.push(n[0] / len, n[1] / len, n[2] / len)
        uvs.push(...f.uv(v))
      }
    }
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('normal',   new THREE.BufferAttribute(new Float32Array(nor), 3))
  g.setAttribute('uv',       new THREE.BufferAttribute(new Float32Array(uvs), 2))
  g.computeBoundingBox()
  return g
}

export function createGeometry(type) {
  switch (type) {
    // ── current shape set ──────────────────────────────────────────────────
    case 'cylinder':     return new THREE.CylinderGeometry(1, 1, 2, 32)
    case 'cone':         return new THREE.ConeGeometry(1, 2, 32)
    case 'box':          return new THREE.BoxGeometry(2, 2, 2)
    case 'sphere':       return new THREE.SphereGeometry(1, 32, 32)
    case 'tetrahedron':  return new THREE.TetrahedronGeometry(1.3, 0)
    case 'pyramid':      return new THREE.ConeGeometry(1.2, 2, 4)       // square pyramid
    case 'pentpyramid':  return new THREE.ConeGeometry(1.2, 2, 5)       // pentagonal pyramid
    case 'octahedron':   return new THREE.OctahedronGeometry(1.3, 0)
    case 'dodecahedron': return new THREE.DodecahedronGeometry(1.2, 0)
    case 'rectprism':    return new THREE.BoxGeometry(3, 1.5, 2)        // rectangular prism
    // ── legacy types (kept so saved projects still load) ──────────────────
    case 'torus':        return new THREE.TorusGeometry(1, 0.4, 16, 100)
    case 'plane':        return new THREE.PlaneGeometry(3, 3)
    case 'capsule':      return new THREE.CapsuleGeometry(0.6, 1.2, 4, 16)
    case 'prism':        return new THREE.CylinderGeometry(1, 1, 2, 3)
    case 'diamond':      return new THREE.OctahedronGeometry(1.2, 0)
    case 'hexagon':      return new THREE.CylinderGeometry(1, 1, 2, 6)
    case 'star':         return new THREE.TorusKnotGeometry(0.7, 0.25, 64, 8, 2, 3)
    case 'gear':         return createSpurGearGeometry()
    case 'wedge':        return createWedgeGeometry()
    default:             return new THREE.BoxGeometry(2, 2, 2)
  }
}

/**
 * Apply a cylindrical bend deformation to a BufferGeometry in-place.
 * The geometry is bent along `bAxis` and curves toward the first perpendicular axis.
 * Original positions are saved in geometry.userData.origPos on the first call.
 */
export function applyBendDeform(geometry, angleDeg, bAxis = 'y') {
  const pos = geometry.attributes.position
  if (!pos) return

  if (geometry.userData.currentBend     === angleDeg &&
      geometry.userData.currentBendAxis === bAxis) return
  geometry.userData.currentBend     = angleDeg
  geometry.userData.currentBendAxis = bAxis

  if (!geometry.userData.origPos) {
    geometry.userData.origPos = new Float32Array(pos.array.buffer.slice())
  }
  const orig = geometry.userData.origPos

  if (angleDeg === 0) {
    pos.array.set(orig)
    pos.needsUpdate = true
    geometry.computeVertexNormals()
    return
  }

  const idxH = bAxis === 'x' ? 0 : bAxis === 'y' ? 1 : 2
  let minH = Infinity, maxH = -Infinity
  for (let i = idxH; i < orig.length; i += 3) {
    if (orig[i] < minH) minH = orig[i]
    if (orig[i] > maxH) maxH = orig[i]
  }
  const H = maxH - minH
  if (H < 1e-4) return

  const θ = angleDeg * Math.PI / 180
  const R = H / θ   // radius of neutral axis (negative angle = reverse curve)

  for (let i = 0; i < pos.array.length; i += 3) {
    const ox = orig[i], oy = orig[i + 1], oz = orig[i + 2]
    // Map to (h, a, b): h = height along bend axis, a = displacement axis, b = unchanged
    let h, a, b
    if      (bAxis === 'y') { h = oy; a = oz; b = ox }
    else if (bAxis === 'z') { h = oz; a = ox; b = oy }
    else                    { h = ox; a = oy; b = oz }

    const alpha = ((h - minH) / H) * θ
    const Reff  = R - a

    const h_new = minH + Reff * Math.sin(alpha)
    const a_new = R   - Reff * Math.cos(alpha)
    const b_new = b

    if      (bAxis === 'y') { pos.array[i] = b_new; pos.array[i + 1] = h_new; pos.array[i + 2] = a_new }
    else if (bAxis === 'z') { pos.array[i] = a_new; pos.array[i + 1] = b_new; pos.array[i + 2] = h_new }
    else                    { pos.array[i] = h_new; pos.array[i + 1] = a_new; pos.array[i + 2] = b_new }
  }

  pos.needsUpdate = true
  geometry.computeVertexNormals()
}

// ── Spur Gear ─────────────────────────────────────────────────────────────────
export function createSpurGearGeometry({ teeth = 12, module: mod = 0.25, faceWidth = 0.5, bore = 0 } = {}) {
  const pitchR = (teeth * mod) / 2
  const outerR = pitchR + mod
  const rootR  = Math.max(mod * 0.25, pitchR - 1.25 * mod)

  const toothAng = (2 * Math.PI) / teeth
  const halfGap  = toothAng * 0.28

  const pts = []
  for (let i = 0; i < teeth; i++) {
    const base = i * toothAng
    pts.push(new THREE.Vector2(rootR * Math.cos(base + halfGap),                          rootR * Math.sin(base + halfGap)))
    pts.push(new THREE.Vector2(outerR * Math.cos(base + halfGap + 0.025),                 outerR * Math.sin(base + halfGap + 0.025)))
    pts.push(new THREE.Vector2(outerR * Math.cos(base + toothAng * 0.5),                  outerR * Math.sin(base + toothAng * 0.5)))
    pts.push(new THREE.Vector2(outerR * Math.cos(base + toothAng - halfGap - 0.025),      outerR * Math.sin(base + toothAng - halfGap - 0.025)))
    pts.push(new THREE.Vector2(rootR * Math.cos(base + toothAng - halfGap),               rootR * Math.sin(base + toothAng - halfGap)))
  }

  const shape = new THREE.Shape(pts)

  // bore=0 → solid gear; bore>0 → shaft hole with radius = bore * rootR (clamped 0.05–0.9)
  if (bore > 0) {
    const boreR  = Math.min(rootR * 0.9, Math.max(0.05, bore * rootR))
    const holePts = []
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2
      holePts.push(new THREE.Vector2(boreR * Math.cos(a), boreR * Math.sin(a)))
    }
    shape.holes.push(new THREE.Path(holePts))
  }

  const geo = new THREE.ExtrudeGeometry(shape, { depth: faceWidth, bevelEnabled: false })
  geo.translate(0, 0, -faceWidth / 2)
  geo.rotateX(-Math.PI / 2)
  geo.computeVertexNormals()
  return geo
}

// ── Bolt (hex head + cylindrical shaft) ───────────────────────────────────────
export function createBoltGroup(color = '#aaaaaa') {
  const group  = new THREE.Group()
  const mkMat  = () => new THREE.MeshStandardMaterial({ color, metalness: 0.75, roughness: 0.25 })
  const headH  = 0.28, headR = 0.30
  const shaftH = 0.85, shaftR = 0.15

  const head = new THREE.Mesh(new THREE.CylinderGeometry(headR, headR, headH, 6), mkMat())
  head.position.y = shaftH * 0.5 + headH * 0.5
  head.castShadow = true
  group.add(head)

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(shaftR, shaftR * 0.9, shaftH, 14), mkMat())
  shaft.castShadow = true
  group.add(shaft)

  return group
}

// ── Screw (disc head + threaded shaft) ────────────────────────────────────────
export function createScrewGroup(color = '#aaaaaa') {
  const group  = new THREE.Group()
  const mkMat  = () => new THREE.MeshStandardMaterial({ color, metalness: 0.75, roughness: 0.25 })
  const headH  = 0.18, headR = 0.32
  const shaftH = 0.85, shaftR = 0.12, tipH = 0.12

  const head = new THREE.Mesh(new THREE.CylinderGeometry(headR, headR, headH, 32), mkMat())
  head.position.y = shaftH * 0.5 + headH * 0.5
  head.castShadow = true
  group.add(head)

  const threadCount = 9
  const steps = threadCount * 6
  const thrPts = [new THREE.Vector2(0, -shaftH / 2 - tipH)]
  thrPts.push(new THREE.Vector2(shaftR, -shaftH / 2))
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const y = t * shaftH - shaftH / 2
    const bump = 0.022 * Math.abs(Math.sin(t * threadCount * Math.PI))
    thrPts.push(new THREE.Vector2(shaftR + bump, y))
  }

  const shaft = new THREE.Mesh(new THREE.LatheGeometry(thrPts, 20), mkMat())
  shaft.castShadow = true
  group.add(shaft)

  return group
}

export function createMaterial(color = '#3b82f6', materialType = 'standard') {
  switch (materialType) {
    case 'metallic':
      return new THREE.MeshStandardMaterial({ color, metalness: 0.8, roughness: 0.2 })
    case 'transparent':
      return new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.45, roughness: 0.3 })
    default:
      return new THREE.MeshStandardMaterial({ color, metalness: 0.05, roughness: 0.65 })
  }
}
