// Test fields — ready-made floor mats and arenas to try sensor robots on.
//
// A field is DATA: a mat size, the marks printed on it (lines, rings, discs,
// rectangles) and its walls. The same data draws the mat's texture
// (drawField) and answers "what is the floor here?" (surfaceAt) for the
// downward IR sensors — so a line looks exactly where the sensor finds it,
// and thin lines / sharp corners read crisply (no pixel sampling).
//
// Field frame (scene units, the same scale as the parts: a robot of four TT
// motors is ≈ 13 × 13): x right, z forward, the mat's top at y = MAT_TOP.
// Robots start at `start`, facing +z (the arrow printed on the mat).

export const MAT_TOP = 0.04
export const LINE_W = 2.4                         // ≈ 19 mm electrical tape on a cm-scale robot

// Reflectance of what's printed (what a TCRT5000 sees): low = black.
export const INKS = {
  white: { hex: '#f4f4f0', r: 0.9 },
  black: { hex: '#141416', r: 0.04 },
  grey:  { hex: '#9a9ea6', r: 0.45 },
  dark:  { hex: '#3a3d44', r: 0.12 },
  green: { hex: '#3bb273', r: 0.4 },
  red:   { hex: '#d64545', r: 0.35 },
  brown: { hex: '#7a4a2a', r: 0.18 },
  floor: { hex: '#d9dbe0', r: 0.7 },
}
// Vivid patches for the colour-sorting mat (each one classifies as its name).
INKS.cRed    = { hex: '#e53935', r: 0.3 }
INKS.cGreen  = { hex: '#1fae4b', r: 0.38 }
INKS.cBlue   = { hex: '#1e5bd8', r: 0.25 }
INKS.cYellow = { hex: '#f4d03f', r: 0.75 }
/** Below this the module's comparator calls it "black" (no reflection → OUT HIGH). */
export const BLACK_BELOW = 0.3
/** Floor-reading sensors (IR line, colour, LDR) only see the floor this close (scene units, 1 su = 1 cm). */
export const SENSE_MAX_HEIGHT = 3

// ── what the floor-reading sensors report ──────────────────────────────────
// `floor` = ObjectManager.floorUnder(): { ink, reflectance, height } (ink is
// null on the plain floor, which reads like INKS.floor).
const hexRGB = (hex) => { const n = parseInt(hex.slice(1), 16); return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 } }

/**
 * TCS3200 colour sensor looking at the floor: the printed colour, dimming as
 * it's lifted (its own LEDs light the patch); too high → nothing comes back.
 */
export function colorSeen(floor) {
  if (!floor) return { r: 0, g: 0, b: 0 }
  const c = hexRGB(INKS[floor.ink ?? 'floor'].hex)
  const h = Math.max(0, floor.height)
  const k = h > SENSE_MAX_HEIGHT ? 0 : 1 - 0.35 * (h / SENSE_MAX_HEIGHT)   // a little dimmer when higher
  return { r: Math.round(c.r * k), g: Math.round(c.g * k), b: Math.round(c.b * k) }
}

/** Room light an LDR sees when it isn't down at the floor (0 dark … 1023 bright). */
export const LDR_AMBIENT = 700
/**
 * LDR module reading (0 dark … 1023 bright). Mounted low it reads the light
 * the floor under it reflects (white ≈ 870, black line ≈ 100) — a cheap
 * analog line sensor; mounted higher it reads the room's ambient light.
 */
export function ldrSeen(floor) {
  if (!floor || floor.height > SENSE_MAX_HEIGHT) return LDR_AMBIENT
  return Math.round(60 + 900 * floor.reflectance)
}
/** The LDR module's DO pin (LM393 comparator): HIGH when dark, LOW when lit. */
export const LDR_DARK_BELOW = 512

// ── path helpers ────────────────────────────────────────────────────────────
const P = (x, z) => [x, z]
function arc(cx, cz, r, a0, a1, n = 24) {
  return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return P(cx + r * Math.cos(a), cz + r * Math.sin(a)) })
}
const join = (...parts) => parts.flat()
/** Where a closed track runs along +z (its right-most point in the near half) — the robot starts there. */
const sideOf = (pts) => { const [x, z] = pts.filter(([, z]) => z < 0).reduce((a, b) => (b[0] > a[0] ? b : a)); return { x, z } }

/** Stadium: two straights along z joined by half circles. */
function stadium(straight, radius) {
  const h = straight / 2
  return join(
    [P(radius, -h), P(radius, h)],
    arc(0, h, radius, 0, Math.PI, 32),
    [P(-radius, h), P(-radius, -h)],
    arc(0, -h, radius, Math.PI, 2 * Math.PI, 32),
  )
}

/** Lemniscate (figure-8) standing along z, crossing at the origin. */
function figure8(a, n = 160) {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * Math.PI * 2, s = Math.sin(t)
    return P((a * s * Math.cos(t)) / (1 + s * s), (a * Math.cos(t)) / (1 + s * s))
  })
}

/** A track with gentle curves, an S-wave, and two sharp 90° corners. */
function curvyTrack() {
  const wave = Array.from({ length: 33 }, (_, i) => { const x = 8 - (i / 32) * 40; return P(x, 26 + 7 * Math.sin((i / 32) * Math.PI * 2)) })
  return join(
    [P(36, -30), P(36, 26)],                     // right straight (start here)
    [P(8, 26)],                                  // sharp 90° left at the top-right
    wave,                                        // S-wave along the top
    arc(-32, 14, 12, Math.PI / 2, Math.PI, 12),  // round into the left side
    [P(-44, -6)],
    [P(-20, -6)],                                // sharp 90° in toward the middle…
    arc(-20, -20, 14, Math.PI / 2, 0, 12).map(([x, z]) => P(x, z)),   // …and a curve down
    arc(10, -20, 16, Math.PI, 1.5 * Math.PI, 12),                      // along the bottom
    [P(24, -36)],
    arc(24, -30, 12, 1.5 * Math.PI, 2 * Math.PI, 12),                 // back up to the start
  )
}

// ── walls ───────────────────────────────────────────────────────────────────
const WALL_H = 7, WALL_T = 1.6
/** Four walls around a w × d mat (inside faces on its edge). */
function perimeter(w, d, h = WALL_H) {
  const hw = w / 2, hd = d / 2, t = WALL_T
  return [
    { x: 0, z: hd + t / 2, w: w + 2 * t, d: t, h }, { x: 0, z: -hd - t / 2, w: w + 2 * t, d: t, h },
    { x: hw + t / 2, z: 0, w: t, d, h }, { x: -hw - t / 2, z: 0, w: t, d, h },
  ]
}

/** Maze walls from a cell grid. `rows` of strings, top row = far end (+z):
 *  each cell is "|_" style: a '|' on its left side, a '_' on its bottom. */
function mazeWalls(cell, layout) {
  const R = layout.length, C = layout[0].length / 2
  const x0 = (-C * cell) / 2, z0 = (R * cell) / 2
  const walls = [], t = WALL_T
  layout.forEach((row, r) => {
    for (let c = 0; c < C; c++) {
      const left = row[2 * c] === '|', bottom = row[2 * c + 1] === '_'
      const x = x0 + c * cell, zt = z0 - r * cell
      if (left) walls.push({ x, z: zt - cell / 2, w: t, d: cell + t, h: WALL_H })
      if (bottom) walls.push({ x: x + cell / 2, z: zt - cell, w: cell + t, d: t, h: WALL_H })
    }
  })
  return walls
}
/**
 * A 5 × 5 perfect maze (exactly one route between any two cells), carved by a
 * recursive backtracker with a FIXED seed — the same maze every time. Encoded
 * like mazeWalls() reads it: per cell '|' = wall on its left, '_' = on its bottom.
 */
function carveMaze(R, C, seed) {
  let x = seed >>> 0
  const rnd = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const L = Array.from({ length: R }, () => Array(C).fill(true))   // wall on the cell's left
  const B = Array.from({ length: R }, () => Array(C).fill(true))   // wall on its bottom
  const seen = Array.from({ length: R }, () => Array(C).fill(false))
  const stack = [[R - 1, 0]]; seen[R - 1][0] = true
  while (stack.length) {
    const [r, c] = stack[stack.length - 1]
    const nb = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].filter(([a, b]) => a >= 0 && a < R && b >= 0 && b < C && !seen[a][b])
    if (!nb.length) { stack.pop(); continue }
    const [a, b] = nb[Math.floor(rnd() * nb.length)]
    if (a === r - 1) B[a][b] = false            // up: the cell above loses its bottom wall
    if (a === r + 1) B[r][c] = false
    if (b === c - 1) L[r][c] = false
    if (b === c + 1) L[a][b] = false
    seen[a][b] = true; stack.push([a, b])
  }
  return L.map((row, r) => row.map((l, c) => (l ? '|' : ' ') + (B[r][c] ? '_' : ' ')).join(''))
}
export const MAZE = carveMaze(5, 5, 7)
export const MAZE_CELL = 40        // scene units per maze cell (2 m)

// ── the fields ──────────────────────────────────────────────────────────────
export const FIELDS = {
  'line-oval': {
    label: 'Line track · Oval', group: 'Line following', w: 90, d: 110, mat: 'white',
    paints: [{ kind: 'line', pts: stadium(44, 26), w: LINE_W, ink: 'black', closed: true }],
    walls: [], start: { x: 26, z: -10 },
    hint: 'Two downward IR sensors either side of the line: steer toward the one that sees black.',
  },
  'line-curvy': {
    label: 'Line track · Curves & corners', group: 'Line following', w: 110, d: 100, mat: 'white',
    paints: [{ kind: 'line', pts: curvyTrack(), w: LINE_W, ink: 'black', closed: true }],
    walls: [], start: { x: 36, z: -16 },
    hint: 'S-bends and two sharp 90° corners: slow down, or use a third (middle) sensor.',
  },
  'line-figure8': {
    label: 'Line track · Figure 8', group: 'Line following', w: 80, d: 120, mat: 'white',
    paints: [{ kind: 'line', pts: figure8(48), w: LINE_W, ink: 'black', closed: true }],
    walls: [], start: sideOf(figure8(48)),
    hint: 'The crossing in the middle: both sensors see black for a moment — keep going straight.',
  },
  obstacles: {
    label: 'Obstacle course', group: 'Obstacles', w: 110, d: 110, mat: 'floor',
    paints: [{ kind: 'rect', x: 0, z: -46, w: 22, d: 10, ink: 'green' }],
    walls: [
      ...perimeter(110, 110),
      { x: -18, z: -18, w: 10, d: 10, h: WALL_H }, { x: 22, z: -4, w: 12, d: 8, h: WALL_H },
      { x: -6, z: 18, w: 34, d: 3, h: WALL_H }, { x: 30, z: 30, w: 6, d: 6, h: WALL_H },
      { x: -34, z: 34, w: 6, d: 6, h: WALL_H }, { x: 34, z: -34, w: 8, d: 8, h: WALL_H },   // the start lane (x = 0, z < -20) is clear
    ],
    start: { x: 0, z: -46 },
    hint: 'A forward IR sensor (LOW = something close) or an ultrasonic: stop, turn, try again.',
  },
  maze: {
    // 2 m cells (40 su): room for a 2-wheel chassis (≈ 85 × 75 cm) to turn on the spot even a little off-centre
    label: 'Maze', group: 'Obstacles', w: MAZE_CELL * 5, d: MAZE_CELL * 5, mat: 'floor',
    paints: [
      { kind: 'rect', x: -MAZE_CELL * 2, z: -MAZE_CELL * 2, w: MAZE_CELL - 4, d: MAZE_CELL - 4, ink: 'green' },   // start cell
      { kind: 'rect', x: MAZE_CELL * 2, z: MAZE_CELL * 2, w: MAZE_CELL - 4, d: MAZE_CELL - 4, ink: 'red' },       // goal cell
    ],
    walls: [...perimeter(MAZE_CELL * 5, MAZE_CELL * 5), ...mazeWalls(MAZE_CELL, MAZE)],
    start: { x: -MAZE_CELL * 2, z: -MAZE_CELL * 2 },
    goal: { x: MAZE_CELL * 2, z: MAZE_CELL * 2 },
    hint: 'Right-hand rule: at each cell turn right if you can, else go straight, else turn left — until the floor is red.',
  },
  sumo: {
    label: 'Sumo ring', group: 'Sumo', w: 100, d: 100, mat: 'white',
    paints: [
      { kind: 'disc', x: 0, z: 0, r: 38.5, ink: 'floor' },             // 77 cm dohyo, light grey
      { kind: 'ring', x: 0, z: 0, r0: 36, r1: 38.5, ink: 'black' },    // 2.5 cm black edge
      { kind: 'rect', x: -5, z: 0, w: 1, d: 10, ink: 'grey' },         // start lines (shikiri): pale, never read as the edge
      { kind: 'rect', x: 5, z: 0, w: 1, d: 10, ink: 'grey' },
    ],
    walls: [], start: { x: 0, z: -18 },
    hint: 'Downward IR sensors see the black edge (HIGH) — back off before you fall out.',
  },
  'color-sort': {
    label: 'Colour patches', group: 'Colour & light', w: 90, d: 110, mat: 'white',
    paints: [
      // a lane of patches straight ahead of the start, then a ring of them
      { kind: 'rect', x: 0, z: -24, w: 16, d: 10, ink: 'cRed' },
      { kind: 'rect', x: 0, z: -6,  w: 16, d: 10, ink: 'cGreen' },
      { kind: 'rect', x: 0, z: 12,  w: 16, d: 10, ink: 'cBlue' },
      { kind: 'rect', x: 0, z: 30,  w: 16, d: 10, ink: 'cYellow' },
      { kind: 'rect', x: 0, z: 46,  w: 16, d: 6,  ink: 'black' },       // finish bar
      { kind: 'rect', x: -30, z: 30, w: 14, d: 14, ink: 'cYellow' },
      { kind: 'rect', x: 30, z: 30,  w: 14, d: 14, ink: 'cBlue' },
      { kind: 'rect', x: -30, z: -20, w: 14, d: 14, ink: 'cGreen' },
      { kind: 'rect', x: 30, z: -20,  w: 14, d: 14, ink: 'cRed' },
    ],
    walls: [], start: { x: 0, z: -44 },
    hint: 'Colour sensor facing the floor (within 15 cm): drive up the lane and call out each patch; stop on the black bar.',
  },
  'ldr-greys': {
    label: 'Light & dark (LDR)', group: 'Colour & light', w: 90, d: 110, mat: 'white',
    paints: [
      // a grey-scale ladder down the middle: the LDR's analog value steps down
      { kind: 'rect', x: 0, z: -26, w: 20, d: 10, ink: 'floor' },
      { kind: 'rect', x: 0, z: -12, w: 20, d: 10, ink: 'grey' },
      { kind: 'rect', x: 0, z: 2,   w: 20, d: 10, ink: 'brown' },
      { kind: 'rect', x: 0, z: 16,  w: 20, d: 10, ink: 'dark' },
      { kind: 'rect', x: 0, z: 30,  w: 20, d: 10, ink: 'black' },
      // and a thick line round the outside to follow with one LDR on its edge
      { kind: 'line', pts: stadium(40, 30), w: LINE_W * 2, ink: 'black', closed: true },
    ],
    walls: [], start: { x: 0, z: -44 },
    hint: 'LDR facing the floor: analogRead() falls as the floor darkens (≈870 white … ≈100 black). Mounted high it just reads room light.',
  },
}
export const FIELD_KINDS = Object.keys(FIELDS)
export const fieldOf = (obj) => FIELDS[obj?.fieldKind] ?? null

// ── what's on the mat at (x, z) ─────────────────────────────────────────────
function distToSegment(px, pz, [ax, az], [bx, bz]) {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz
  const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L)) : 0
  return Math.hypot(px - ax - t * dx, pz - az - t * dz)
}
function inside(paint, x, z) {
  switch (paint.kind) {
    case 'line': {
      const pts = paint.pts, n = pts.length - (paint.closed ? 0 : 1)
      for (let i = 0; i < n; i++) if (distToSegment(x, z, pts[i], pts[(i + 1) % pts.length]) <= paint.w / 2) return true
      return false
    }
    case 'disc': return Math.hypot(x - paint.x, z - paint.z) <= paint.r
    case 'ring': { const d = Math.hypot(x - paint.x, z - paint.z); return d >= paint.r0 && d <= paint.r1 }
    case 'rect': return Math.abs(x - paint.x) <= paint.w / 2 && Math.abs(z - paint.z) <= paint.d / 2
    default: return false
  }
}
/**
 * The ink under a point of the mat (field frame), or null off the mat.
 * Later marks are printed over earlier ones.
 */
export function inkAt(field, x, z) {
  if (Math.abs(x) > field.w / 2 || Math.abs(z) > field.d / 2) return null
  let ink = field.mat
  for (const p of field.paints) if (inside(p, x, z)) ink = p.ink
  return ink
}
export const reflectanceAt = (field, x, z) => { const ink = inkAt(field, x, z); return ink == null ? null : INKS[ink].r }

// ── the mat texture (browser) ───────────────────────────────────────────────
/** Draw the mat into a 2D canvas context of `px` pixels per unit. */
export function drawField(ctx, field, px) {
  const W = field.w * px, D = field.d * px
  // The mat is a PlaneGeometry laid flat with rotateX(-π/2): the image's TOP
  // row lands at world z = -d/2, so -z is the top of the image. (Drawing +z at
  // the top mirrored the printed mat front-to-back against inkAt(): the sensors
  // read a different track from the one on screen.)
  const X = (x) => (x + field.w / 2) * px, Z = (z) => (z + field.d / 2) * px
  ctx.fillStyle = INKS[field.mat].hex; ctx.fillRect(0, 0, W, D)
  for (const p of field.paints) {
    ctx.fillStyle = ctx.strokeStyle = INKS[p.ink].hex
    if (p.kind === 'line') {
      ctx.lineWidth = p.w * px; ctx.lineJoin = 'miter'; ctx.miterLimit = 10; ctx.lineCap = 'butt'
      ctx.beginPath(); p.pts.forEach(([x, z], i) => (i ? ctx.lineTo(X(x), Z(z)) : ctx.moveTo(X(x), Z(z))))
      if (p.closed) ctx.closePath()
      ctx.stroke()
    } else if (p.kind === 'disc') { ctx.beginPath(); ctx.arc(X(p.x), Z(p.z), p.r * px, 0, Math.PI * 2); ctx.fill() }
    else if (p.kind === 'ring') {
      ctx.beginPath(); ctx.arc(X(p.x), Z(p.z), p.r1 * px, 0, Math.PI * 2); ctx.arc(X(p.x), Z(p.z), p.r0 * px, 0, Math.PI * 2, true); ctx.fill('evenodd')
    } else if (p.kind === 'rect') ctx.fillRect(X(p.x - p.w / 2), Z(p.z - p.d / 2), p.w * px, p.d * px)   // Z grows with z: anchor at the -z edge
  }
  // start arrow (pale, so it never reads as a line) + label
  const s = field.start
  ctx.strokeStyle = 'rgba(120,130,150,0.55)'; ctx.lineWidth = 0.5 * px; ctx.lineCap = 'round'
  ctx.beginPath(); ctx.moveTo(X(s.x), Z(s.z - 4)); ctx.lineTo(X(s.x), Z(s.z + 4)); ctx.lineTo(X(s.x - 2), Z(s.z + 2))
  ctx.moveTo(X(s.x), Z(s.z + 4)); ctx.lineTo(X(s.x + 2), Z(s.z + 2)); ctx.stroke()
  ctx.fillStyle = 'rgba(120,130,150,0.6)'; ctx.font = `700 ${2.2 * px}px Arial, sans-serif`; ctx.textAlign = 'center'
  // readable from behind the start, looking the way the robot faces (+z)
  ctx.save(); ctx.translate(X(s.x), Z(s.z - 6.5)); ctx.rotate(Math.PI); ctx.fillText('START', 0, 0); ctx.restore()
}

/** Field point (x, z) → the mat texture's pixel, for tests. */
export const fieldBounds = (field) => ({ minX: -field.w / 2, maxX: field.w / 2, minZ: -field.d / 2, maxZ: field.d / 2 })
