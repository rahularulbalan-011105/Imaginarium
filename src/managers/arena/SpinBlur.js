import * as THREE from 'three'

// ─────────────────────────────────────────────────────────────────────────────
// SpinBlur — the smear a fast blade leaves on the eye.
//
// The part's own outline swept once round its axle, in the part's own metal. How
// solid it looks at each radius is how much of that circle the part really
// covers: a bar is dense at the hub and thin at its tips, a row of teeth is a
// faint band, and a plain round disc needs none. A child of the part, so it
// follows the robot, the arm it rides on, and a replay. Looks only.
// ─────────────────────────────────────────────────────────────────────────────

const RINGS = 20, SECTORS = 72
const noRaycast = () => {}
const AXIS = { x: 0, y: 1, z: 2 }

/** Coverage and height of a part per ring about its axle: [{ r, lo, hi, cover }]. */
export function sweepProfile(geometry, axis, pivot) {
  const pos = geometry.attributes.position, idx = geometry.index
  const k = AXIS[axis], u = (k + 1) % 3, v = (k + 2) % 3
  const n = idx ? idx.count : pos.count, P = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  let R = 0
  for (let i = 0; i < pos.count; i++) R = Math.max(R, Math.hypot(pos.getComponent(i, u) - pivot[u], pos.getComponent(i, v) - pivot[v]))
  if (!(R > 0)) return []
  const grain = R / RINGS / 1.5
  // Fewer sectors near the axle, where they would be finer than the samples.
  const rings = Array.from({ length: RINGS }, (_, i) => {
    const r = ((i + 0.5) / RINGS) * R
    return { r, n: Math.max(4, Math.min(SECTORS, Math.floor((Math.PI * 2 * r) / (grain * 1.5)))), lo: Infinity, hi: -Infinity, seen: new Set() }
  })
  for (let t = 0; t + 2 < n; t += 3) {
    for (let c = 0; c < 3; c++) {
      const i = idx ? idx.getX(t + c) : t + c
      P[c] = [pos.getComponent(i, u) - pivot[u], pos.getComponent(i, v) - pivot[v], pos.getComponent(i, k) - pivot[k]]
    }
    const side = Math.max(...[[0, 1], [1, 2], [2, 0]].map(([a, b]) => Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2])))
    const m = Math.max(1, Math.min(60, Math.ceil(side / grain)))
    for (let a = 0; a <= m; a++) for (let b = 0; b <= m - a; b++) {
      const A = a / m, B = b / m, C = 1 - A - B
      const x = P[0][0] * A + P[1][0] * B + P[2][0] * C, y = P[0][1] * A + P[1][1] * B + P[2][1] * C, h = P[0][2] * A + P[1][2] * B + P[2][2] * C
      const ring = rings[Math.min(RINGS - 1, Math.floor((Math.hypot(x, y) / R) * RINGS))]
      ring.lo = Math.min(ring.lo, h); ring.hi = Math.max(ring.hi, h)
      ring.seen.add(Math.floor((Math.atan2(y, x) / (Math.PI * 2) + 1) * ring.n) % ring.n)
    }
  }
  return rings.filter(g => g.seen.size).map(g => ({ r: g.r, lo: g.lo, hi: g.hi, cover: g.seen.size / g.n }))
}

/** The blur of one part, or null when it looks the same at every angle. */
export function makeSpinBlur(mesh, axis, pivot) {
  const rings = mesh.geometry?.attributes?.position ? sweepProfile(mesh.geometry, axis, pivot) : []
  if (rings.length < 2 || !rings.some(g => g.cover < 0.85)) return null
  // Up one face and back down the other, a hair inside the part's own faces.
  const alpha = (g) => (g.cover > 0.95 ? 0 : Math.min(0.6, Math.sqrt(g.cover) * 0.75))
  const line = [...rings.map(g => [g.r, g.hi * 0.96 + g.lo * 0.04, alpha(g)]), ...[...rings].reverse().map(g => [g.r, g.lo * 0.96 + g.hi * 0.04, alpha(g)])]
  const geo = new THREE.LatheGeometry(line.map(([r, h]) => new THREE.Vector2(r, h)), 48)
  const src = [].concat(mesh.material)[0], tint = src?.color || new THREE.Color(0xaab0b8)
  const rgba = new Float32Array(geo.attributes.position.count * 4)
  for (let i = 0; i < rgba.length / 4; i++) rgba.set([1, 1, 1, line[i % line.length][2]], i * 4)
  geo.setAttribute('color', new THREE.BufferAttribute(rgba, 4))
  // A lathe turns about Y: lay it along the axle.
  if (axis === 'z') geo.rotateX(Math.PI / 2)
  else if (axis === 'x') geo.rotateZ(-Math.PI / 2)
  geo.translate(...pivot)
  const blur = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: tint, roughness: src?.roughness ?? 0.4, metalness: Math.min(0.5, src?.metalness ?? 0.4),
    vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide,
  }))
  blur.userData.isArena = true; blur.raycast = noRaycast; blur.visible = false
  mesh.add(blur)
  return {
    set(k) { blur.visible = k > 0.01; blur.material.opacity = k },
    dispose() { blur.removeFromParent(); geo.dispose(); blur.material.dispose() },
  }
}
