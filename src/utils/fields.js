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
/** Floor-reading sensors (IR line, colour, LDR) only see the floor this close (scene units, 1 su = 5 cm). */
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

// ── example sketches for the fields (tested on them; see tests + docs) ──────
export const LINE_FOLLOWER_SKETCH = `// Line follower: two IR modules facing the floor, either side of the line.
// Wiring: left IR OUT -> D2, right IR OUT -> D3 (both VCC -> 5V, GND -> GND)
//         left motor TERM_A -> D5, TERM_B -> D6; right motor TERM_A -> D9, TERM_B -> D10
// A line sensor (TCRT5000) reads HIGH over the black line, LOW over white.
// Turns spin on the spot (one wheel back, one forward), so it takes sharp corners.
const int SL = 2, SR = 3;                  // left / right sensor
const int ML = 5, ML2 = 6, MR = 9, MR2 = 10;
const int FAST = 170, TURN = 150;

// speed per side, -255 (back) ... 255 (forward)
void go(int l, int r) {
  analogWrite(ML, l > 0 ? l : 0); analogWrite(ML2, l < 0 ? -l : 0);
  analogWrite(MR, r > 0 ? r : 0); analogWrite(MR2, r < 0 ? -r : 0);
}

void setup() {
  pinMode(SL, INPUT);
  pinMode(SR, INPUT);
}

void loop() {
  int l = digitalRead(SL), r = digitalRead(SR);
  if (l == LOW && r == LOW)       go(FAST, FAST);     // line between the sensors
  else if (l == HIGH && r == LOW) go(-TURN, TURN);    // line under the left sensor: spin left
  else if (l == LOW && r == HIGH) go(TURN, -TURN);    // under the right sensor: spin right
  else                            go(FAST, FAST);     // both black: a crossing, straight on
  delay(5);
}
`

export const OBSTACLE_AVOIDER_SKETCH = `// Obstacle avoider: three IR modules (FC-51) across the front - one in the middle,
// one at each corner angled a little outward - so they see the whole width of the robot.
// They are ACTIVE LOW, like the real module: OUT = LOW when something is close.
// Wiring: left IR OUT -> D2, right IR OUT -> D3, middle IR OUT -> D4 (VCC -> 5V, GND -> GND)
//         left motor TERM_A -> D5, TERM_B -> D6; right motor TERM_A -> D9, TERM_B -> D10 (all PWM pins)
const int EYE_L = 2, EYE_R = 3, EYE_M = 4;
const int ML = 5, ML2 = 6, MR = 9, MR2 = 10;
int turning = 0;                       // 1 = turning right, -1 = left, 0 = driving

// speed per side, -255 (back) ... 255 (forward)
void go(int l, int r) {
  analogWrite(ML, l > 0 ? l : 0); analogWrite(ML2, l < 0 ? -l : 0);
  analogWrite(MR, r > 0 ? r : 0); analogWrite(MR2, r < 0 ? -r : 0);
}

void setup() {
  Serial.begin(9600);
  pinMode(EYE_L, INPUT);
  pinMode(EYE_R, INPUT);
  pinMode(EYE_M, INPUT);
}

void loop() {
  bool left = digitalRead(EYE_L) == LOW, right = digitalRead(EYE_R) == LOW;
  bool middle = digitalRead(EYE_M) == LOW;
  if (middle || (left && right)) {     // something straight ahead
    Serial.println("obstacle ahead - backing off");
    go(-160, -160); delay(500);
    go(-180, 180);  delay(800);        // and turn left
    turning = 0;
  } else if (left || right) {
    // Keep turning the way you started until BOTH are clear — otherwise in a
    // corner (one eye on each wall) it would wiggle left-right for ever.
    if (turning == 0) {
      turning = left ? 1 : -1;
      Serial.println(left ? "obstacle on the left - turning right" : "obstacle on the right - turning left");
    }
    go(180 * turning, -180 * turning);
  } else {
    turning = 0;
    go(170, 170);
  }
  delay(10);
}
`

export const COLOR_PATCH_SKETCH = `// Colour patches: drive up the lane, call out every colour, stop on black.
// Colour sensor (TCS3200) facing the floor, within ~15 cm of it.
// Wiring: S0 -> D2, S1 -> D3, S2 -> D4, S3 -> D7, OUT -> D8 (VCC -> 5V, GND -> GND)
//         left motor TERM_A -> D5, TERM_B -> GND; right motor TERM_A -> D6, TERM_B -> GND
#include <ColorSensor.h>

ColorSensor color(2, 3, 4, 7, 8);
const int ML = 5, MR = 6;
String last = "";

void setup() {
  Serial.begin(9600);
  color.begin();
}

void loop() {
  String seen = color.readColor();
  if (seen != last) {                 // print only when the colour changes
    RGB c = color.readRGB();
    Serial.print(seen);
    Serial.print("  (R="); Serial.print(c.r);
    Serial.print(" G="); Serial.print(c.g);
    Serial.print(" B="); Serial.print(c.b); Serial.println(")");
    last = seen;
  }
  if (seen == "Black") {              // the finish bar
    analogWrite(ML, 0); analogWrite(MR, 0);
  } else {
    analogWrite(ML, 120); analogWrite(MR, 120);
  }
  delay(20);
}
`

export const LDR_EDGE_SKETCH = `// LDR edge follower: ONE light sensor riding the edge of a thick black line.
// The LDR faces the floor (mount it low): about 870 over white, about 100 over black.
// Wiring: LDR AO -> A0 (VCC -> 5V, GND -> GND)
//         left motor TERM_A -> D5, TERM_B -> GND; right motor TERM_A -> D6, TERM_B -> GND
const int ML = 5, MR = 6;
const int EDGE = 485;                 // half-way between white and black

void setup() {
  Serial.begin(9600);
}

void loop() {
  int light = analogRead(A0);
  if (light < EDGE) {                 // over the line: veer off it (right)
    analogWrite(ML, 150); analogWrite(MR, 60);
  } else {                            // over white: veer back toward it (left)
    analogWrite(ML, 60);  analogWrite(MR, 150);
  }
  Serial.println(light);
  delay(10);
}
`

export const ULTRASONIC_AVOIDER_SKETCH = `// Obstacle avoider with an ultrasonic sensor (HC-SR04) facing forward.
// One sensor can't see the corners of the robot, so it also watches for being
// STUCK: driving forward but the distance ahead isn't shrinking.
// Wiring: TRIG -> D2, ECHO -> D3 (VCC -> 5V, GND -> GND)
//         left motor TERM_A -> D5, TERM_B -> D6; right motor TERM_A -> D9, TERM_B -> D10
const int TRIG = 2, ECHO = 3;
const int ML = 5, ML2 = 6, MR = 9, MR2 = 10;
long closest = 0;               // nearest the obstacle ahead has been while driving
unsigned long since = 0;        // when it last got nearer

void go(int l, int r) {      // -255 (back) ... 255 (forward) per side
  analogWrite(ML, l > 0 ? l : 0); analogWrite(ML2, l < 0 ? -l : 0);
  analogWrite(MR, r > 0 ? r : 0); analogWrite(MR2, r < 0 ? -r : 0);
}

long distanceCm() {
  digitalWrite(TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  return pulseIn(ECHO, HIGH) / 58;     // echo time (us) -> cm
}

void backOffAndTurn() {
  go(-160, -160); delay(400);          // back off a little
  go(-180, 180);  delay(700);          // turn left
  closest = 0; since = millis();
}

void setup() {
  Serial.begin(9600);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
}

void loop() {
  long d = distanceCm();
  if (d < 40) {
    Serial.print("wall at "); Serial.print(d); Serial.println(" cm - turning");
    backOffAndTurn();
  } else {
    go(190, 190);
    if (closest == 0 || d < closest - 3) { closest = d; since = millis(); }   // still closing in
    else if (d < 380 && millis() - since > 1500) {                            // not moving: wedged
      Serial.println("stuck on something - backing off");
      backOffAndTurn();
    }
  }
  delay(20);
}
`

export const SUMO_EDGE_SKETCH = `// Sumo: stay in the ring. Two IR modules facing the floor at the front corners.
// The ring is light grey with a black edge: a line sensor reads HIGH over black.
// Wiring: left IR OUT -> D2, right IR OUT -> D3 (VCC -> 5V, GND -> GND)
//         left motor TERM_A -> D5, TERM_B -> D6; right motor TERM_A -> D9, TERM_B -> D10
const int EDGE_L = 2, EDGE_R = 3;
const int ML = 5, ML2 = 6, MR = 9, MR2 = 10;

void go(int l, int r) {
  analogWrite(ML, l > 0 ? l : 0); analogWrite(ML2, l < 0 ? -l : 0);
  analogWrite(MR, r > 0 ? r : 0); analogWrite(MR2, r < 0 ? -r : 0);
}

void setup() {
  Serial.begin(9600);
  pinMode(EDGE_L, INPUT);
  pinMode(EDGE_R, INPUT);
}

void loop() {
  int l = digitalRead(EDGE_L), r = digitalRead(EDGE_R);
  if (l == HIGH || r == HIGH) {           // black edge under a front corner
    Serial.println(l == HIGH ? "edge on the left - backing off" : "edge on the right - backing off");
    go(-200, -200); delay(700);
    if (l == HIGH) go(200, -200);         // spin away from the edge
    else          go(-200, 200);
    delay(900);
  } else {
    go(170, 170);                         // hunt forward
  }
  delay(10);
}
`

export const MAZE_WALL_SKETCH = `// Maze solver: the RIGHT-hand rule, one cell at a time, until the floor turns red.
// At the middle of every cell: if the right is open, turn right and go; else if
// ahead is open, go; else turn left and look again. A colour sensor watches the floor.
// Wiring: front sonar TRIG -> D2, ECHO -> D3; right sonar TRIG -> D4, ECHO -> D7
//         colour sensor S0 -> A0, S1 -> A1, S2 -> A2, S3 -> A3, OUT -> D8 (facing the floor)
//         left motor TERM_A -> D5, TERM_B -> D6; right motor TERM_A -> D9, TERM_B -> D10
//         (every module: VCC -> 5V, GND -> GND)
// Numbers are for this robot in this maze: speed 200 is about 16 cm/s, a cell is 2 m.
#include <ColorSensor.h>

const int FT = 2, FE = 3, RT = 4, RE = 7;
const int ML = 5, ML2 = 6, MR = 9, MR2 = 10;
ColorSensor floorColour(A0, A1, A2, A3, 8);

const int SPEED = 200;
const int CELL = 12630;     // ms to drive one cell at SPEED (measured; only used past the sonar's range)
const int QUARTER = 1612;   // ms for a 90 degree turn on the spot (measured)
const int CELL_CM = 200;    // one cell
const int MID_CM = 62;      // a wall ahead reads this from the middle of a cell
const int OPEN = 150;       // cm: farther than this means no wall there (a wall beside you reads ~63)
bool done = false;            // set once the robot is on the red square

void go(int l, int r) {
  analogWrite(ML, l > 0 ? l : 0); analogWrite(ML2, l < 0 ? -l : 0);
  analogWrite(MR, r > 0 ? r : 0); analogWrite(MR2, r < 0 ? -r : 0);
}
void halt(int ms)   { go(0, 0); delay(ms); }
void turnRight()    { go(SPEED, -SPEED); delay(QUARTER); halt(300); centre(); }
void turnLeft()     { go(-SPEED, SPEED); delay(QUARTER); halt(300); centre(); }

long cm(int trig, int echo) {
  digitalWrite(trig, LOW);  delayMicroseconds(2);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  return pulseIn(echo, HIGH) / 58;
}

// After a turn, a wall ahead lets the robot square up to the middle of the cell
// (MID_CM from it). This undoes the sideways drift of the last straight run.
void centre() {
  long f = cm(FT, FE);
  if (f <= MID_CM + 40) {
    unsigned long t0 = millis();
    while ((f < MID_CM - 3 || f > MID_CM + 3) && millis() - t0 < 3000) {
      if (f > MID_CM) go(110, 110);
      else        go(-110, -110);
      delay(20);
      f = cm(FT, FE);
    }
    halt(200);
  }
}

// One cell forward, measured with the front sonar: stop when the wall ahead is
// one cell nearer, or MID_CM away (the middle of a cell). Past the
// sonar's 4 m range it falls back to timing.
void forwardCell() {
  long start = cm(FT, FE), r0 = cm(RT, RE);
  unsigned long t0 = millis();
  bool arrived = false;
  go(SPEED, SPEED);
  while (!arrived && millis() - t0 < CELL * 3 / 2) {
    long f = cm(FT, FE);
    arrived = f < MID_CM + 2 || (start < 380 && f <= start - CELL_CM) || (start >= 380 && millis() - t0 >= CELL);
    delay(20);
  }
  halt(300);
  // A wall on the right the whole way? Its distance changed by (cells driven x
  // sin(angle)) if we drove crooked: turn back by that angle (small, max 10 deg).
  long r1 = cm(RT, RE);
  if (r0 < OPEN && r1 < OPEN) {
    long fEnd = cm(FT, FE);
    long driven = (start < 380) ? start - fEnd : CELL_CM;
    if (driven > 50) {
      int deg = constrain((r1 - r0) * 57 / driven, -10, 10);   // + = drifted away from the wall
      int ms = abs(deg) * QUARTER / 90;
      if (deg > 0) go(SPEED, -SPEED);                           // turn back right
      else         go(-SPEED, SPEED);                           // turn back left
      delay(ms);
      halt(200);
    }
  }
}

void setup() {
  Serial.begin(9600);
  pinMode(FT, OUTPUT); pinMode(FE, INPUT);
  pinMode(RT, OUTPUT); pinMode(RE, INPUT);
  floorColour.begin();
}

void loop() {
  if (done) { delay(1000); return; }
  if (floorColour.readColor() == "Red") {          // the goal square
    halt(0);
    Serial.println("Found the red square!");
    done = true;
    return;
  }
  long right = cm(RT, RE), front = cm(FT, FE);
  Serial.print("right "); Serial.print(right); Serial.print(" cm, ahead "); Serial.print(front); Serial.print(" cm: ");
  if (right > OPEN)      { Serial.println("right is open - turn right"); turnRight(); forwardCell(); }
  else if (front > OPEN) { Serial.println("straight on");                forwardCell(); }
  else                   { Serial.println("blocked - turn left");        turnLeft(); }
}
`
