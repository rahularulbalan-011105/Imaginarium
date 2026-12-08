// Test fields: what's printed where (what a downward IR sensor reads), walls,
// starts, and a solvable maze.
import { describe, it, expect } from 'vitest'
import { FIELDS, FIELD_KINDS, MAZE, inkAt, reflectanceAt, BLACK_BELOW, INKS, LINE_W, LINE_FOLLOWER_SKETCH, OBSTACLE_AVOIDER_SKETCH } from '../../src/utils/fields.js'
import { analyzeArduino } from '../../src/utils/arduinoDiagnostics.js'
import { parseAndTranspile } from '../../src/utils/arduinoParser.js'

describe('printed mats', () => {
  it('every line track starts ON the line, and the line is black, the mat white', () => {
    for (const k of ['line-oval', 'line-curvy', 'line-figure8']) {
      const f = FIELDS[k]
      expect(inkAt(f, f.start.x, f.start.z), k).toBe('black')
      expect(reflectanceAt(f, f.start.x, f.start.z)).toBeLessThan(BLACK_BELOW)
      expect(reflectanceAt(f, f.start.x + LINE_W * 2, f.start.z)).toBeGreaterThan(BLACK_BELOW)   // beside it: white
    }
  })
  it('the line has its real width: inside the edge black, just outside white', () => {
    const f = FIELDS['line-oval']                     // right straight runs along x = 26
    expect(inkAt(f, 26 + LINE_W / 2 - 0.05, 0)).toBe('black')
    expect(inkAt(f, 26 + LINE_W / 2 + 0.05, 0)).toBe('white')
  })
  it('the figure 8 crosses itself in the middle', () => {
    expect(inkAt(FIELDS['line-figure8'], 0, 0)).toBe('black')
  })
  it('sumo ring: light grey inside, a black edge, white beyond', () => {
    const f = FIELDS.sumo
    expect(inkAt(f, 20, 0)).toBe('floor')
    expect(reflectanceAt(f, 20, 0)).toBeGreaterThan(BLACK_BELOW)
    expect(inkAt(f, 37.2, 0)).toBe('black')
    expect(reflectanceAt(f, 37.2, 0)).toBeLessThan(BLACK_BELOW)
    expect(inkAt(f, 45, 0)).toBe('white')
    // the start lines must not read as the edge
    expect(reflectanceAt(f, 5, 0)).toBeGreaterThan(BLACK_BELOW)
  })
  it('off the mat there is no reading (the plain floor takes over)', () => {
    expect(inkAt(FIELDS['line-oval'], 100, 0)).toBeNull()
  })
  it('every ink is a known reflectance', () => {
    for (const k of FIELD_KINDS) for (const p of FIELDS[k].paints) expect(INKS[p.ink], `${k} ${p.ink}`).toBeTruthy()
  })
})

describe('arenas', () => {
  it('walled fields are closed by four perimeter walls; tracks have none', () => {
    expect(FIELDS.obstacles.walls.length).toBeGreaterThan(4)
    expect(FIELDS.maze.walls.length).toBeGreaterThan(4)
    expect(FIELDS['line-oval'].walls).toEqual([])
  })
  it('the robot starts clear of every wall', () => {
    for (const k of ['obstacles', 'maze']) {
      const { start, walls } = FIELDS[k]
      for (const w of walls) {
        const gap = Math.max(Math.abs(start.x - w.x) - w.w / 2, Math.abs(start.z - w.z) - w.d / 2)
        expect(gap, `${k}`).toBeGreaterThan(5)
      }
    }
  })
  it('the maze is perfect: every cell reachable from START (bottom-left), GOAL (top-right) included', () => {
    const R = MAZE.length, C = MAZE[0].length / 2
    const left = (r, c) => c === 0 || MAZE[r][2 * c] === '|'
    const bottom = (r, c) => r === R - 1 || MAZE[r][2 * c + 1] === '_'
    const seen = new Set(['4,0']), q = [[4, 0]]
    while (q.length) {
      const [r, c] = q.shift(), next = []
      if (!left(r, c)) next.push([r, c - 1])
      if (c < C - 1 && !left(r, c + 1)) next.push([r, c + 1])
      if (!bottom(r, c)) next.push([r + 1, c])
      if (r > 0 && !bottom(r - 1, c)) next.push([r - 1, c])
      for (const [a, b] of next) if (!seen.has(`${a},${b}`)) { seen.add(`${a},${b}`); q.push([a, b]) }
    }
    expect(seen.size).toBe(R * C)
    expect(seen.has('0,4')).toBe(true)
  })
})

describe('templates', () => {
  it('compile cleanly', () => {
    for (const sk of [LINE_FOLLOWER_SKETCH, OBSTACLE_AVOIDER_SKETCH]) {
      expect(analyzeArduino(sk, { board: 'arduino' }).errors).toEqual([])
      expect(parseAndTranspile(sk, new Set()).error).toBeFalsy()
    }
  })
})

// ── colour sensor + LDR read the mat ─────────────────────────────────────────
import { colorSeen, ldrSeen, LDR_AMBIENT, SENSE_MAX_HEIGHT, COLOR_PATCH_SKETCH, LDR_EDGE_SKETCH, ULTRASONIC_AVOIDER_SKETCH, SUMO_EDGE_SKETCH, MAZE_WALL_SKETCH } from '../../src/utils/fields.js'
import { classifyColor } from '../../src/arduino/sensorSim.js'

const under = (f, x, z, height = 1) => { const ink = inkAt(f, x, z); return { ink, reflectance: INKS[ink].r, height } }

describe('colour sensor on the mats', () => {
  const f = FIELDS['color-sort']
  it('every patch reads as its own colour; the mat as White; the finish bar as Black', () => {
    const want = { cRed: 'Red', cGreen: 'Green', cBlue: 'Blue', cYellow: 'Yellow', black: 'Black' }
    for (const p of f.paints) expect(classifyColor(colorSeen(under(f, p.x, p.z))), `${p.ink} at ${p.x},${p.z}`).toBe(want[p.ink])
    expect(classifyColor(colorSeen(under(f, f.start.x, f.start.z)))).toBe('White')
  })
  it('the maze start/goal squares read Green / Red', () => {
    const m = FIELDS.maze
    expect(classifyColor(colorSeen(under(m, m.start.x, m.start.z)))).toBe('Green')
    expect(classifyColor(colorSeen(under(m, m.goal.x, m.goal.z)))).toBe('Red')
  })
  it('the plain floor (no field) reads White', () => {
    expect(classifyColor(colorSeen({ ink: null, reflectance: INKS.floor.r, height: 1 }))).toBe('White')
  })
  it('lifted too high it sees nothing (Black); a bit higher is a bit dimmer', () => {
    expect(colorSeen(under(f, 0, -24, SENSE_MAX_HEIGHT + 1))).toEqual({ r: 0, g: 0, b: 0 })
    expect(colorSeen(under(f, 0, -24, 2.5)).r).toBeLessThan(colorSeen(under(f, 0, -24, 0.5)).r)
  })
})

describe('LDR on the mats', () => {
  it('white is bright, the black line dark, with a clear gap for a threshold', () => {
    const f = FIELDS['line-oval']
    const white = ldrSeen(under(f, 0, 0)), black = ldrSeen(under(f, f.start.x, f.start.z))
    expect(white).toBeGreaterThan(800)
    expect(black).toBeLessThan(150)
  })
  it('the grey ladder steps down from light to dark', () => {
    const f = FIELDS['ldr-greys']
    const steps = [-26, -12, 2, 16, 30].map((z) => ldrSeen(under(f, 0, z)))
    for (let i = 1; i < steps.length; i++) expect(steps[i], `rung ${i}`).toBeLessThan(steps[i - 1])
  })
  it('mounted high it reads the room light, whatever is below', () => {
    expect(ldrSeen(under(FIELDS['ldr-greys'], 0, 30, SENSE_MAX_HEIGHT + 2))).toBe(LDR_AMBIENT)
  })
  it('the LDR field starts on white, clear of its line', () => {
    const f = FIELDS['ldr-greys']
    expect(inkAt(f, f.start.x, f.start.z)).toBe('white')
  })
})

describe('every field', () => {
  it('starts on its mat, and every mark is printed on the mat', () => {
    for (const k of FIELD_KINDS) {
      const f = FIELDS[k]
      expect(inkAt(f, f.start.x, f.start.z), k).not.toBeNull()
      for (const p of f.paints) {
        const pts = p.kind === 'line' ? p.pts : [[p.x, p.z]]
        for (const [x, z] of pts) expect(Math.abs(x) <= f.w / 2 && Math.abs(z) <= f.d / 2, `${k} ${p.kind} ${x},${z}`).toBe(true)
      }
    }
  })
  it('new templates compile cleanly', () => {
    for (const sk of [COLOR_PATCH_SKETCH, LDR_EDGE_SKETCH, ULTRASONIC_AVOIDER_SKETCH, SUMO_EDGE_SKETCH, MAZE_WALL_SKETCH]) {
      expect(analyzeArduino(sk, { board: 'arduino' }).errors).toEqual([])
      expect(parseAndTranspile(sk, new Set()).error).toBeFalsy()
    }
  })
})

// The mat on screen and the mat the sensors read must be the SAME mat. The
// texture went up mirrored front-to-back once (drawField put +z at the image
// top; the laid-flat plane puts -z there): symmetric tracks hid it, but on the
// curvy track and the colour lane the robot followed marks nobody could see.
import { drawField } from '../../src/utils/fields.js'
import { matGeometry } from '../../src/utils/fieldMesh.js'

/** A 2D context that records what is painted, in canvas pixels. */
function recorder() {
  const marks = []
  let path = []
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '',
    fillRect: (x, y, w, h) => marks.push({ fill: ctx.fillStyle, x: x + w / 2, y: y + h / 2 }),
    beginPath: () => { path = [] }, moveTo: (x, y) => path.push([x, y]), lineTo: (x, y) => path.push([x, y]),
    closePath() {}, stroke: () => path.forEach(([x, y]) => marks.push({ stroke: ctx.strokeStyle, x, y })),
    arc: (x, y, r) => path.push([x, y, r]),
    // a disc: half-way out; a ring (outer + inner arc): the middle of its band
    fill: () => { const [x, y, r] = path[0], rr = path.length > 1 ? (r + path[1][2]) / 2 : r / 2; marks.push({ fill: ctx.fillStyle, x: x + rr, y }) },
    save() {}, restore() {}, translate() {}, rotate() {}, fillText() {},
  }
  return { ctx, marks }
}
/** Canvas pixel → world (x, z) through the mat geometry's own UVs (texture flipY: image top = v 1). */
function pixelToWorld(field, px, cx, cy) {
  const g = matGeometry(field), pos = g.attributes.position, uv = g.attributes.uv
  const u = cx / (field.w * px), v = 1 - cy / (field.d * px)
  // the plane is axis-aligned: interpolate x along u and z along v from its corners
  let x0, x1, z0, z1
  for (let i = 0; i < pos.count; i++) {
    if (uv.getX(i) === 0) x0 = pos.getX(i); else x1 = pos.getX(i)
    if (uv.getY(i) === 0) z0 = pos.getZ(i); else z1 = pos.getZ(i)
  }
  return { x: x0 + (x1 - x0) * u, z: z0 + (z1 - z0) * v }
}

describe('the printed mat matches what the sensors read', () => {
  const PX = 10
  for (const k of FIELD_KINDS) {
    it(k, () => {
      const f = FIELDS[k], { ctx, marks } = recorder()
      drawField(ctx, f, PX)
      const byHex = Object.fromEntries(f.paints.map((p) => [INKS[p.ink].hex, p.ink]))
      let checked = 0
      for (const m of marks) {
        const ink = byHex[m.fill ?? m.stroke]
        if (!ink || m.x === 0) continue                 // background fill / start arrow
        const { x, z } = pixelToWorld(f, PX, m.x, m.y)
        expect(inkAt(f, x, z), `${k}: ${ink} drawn at (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(ink)
        checked++
      }
      expect(checked).toBeGreaterThan(0)
    })
  }
  it('the START arrow is drawn at the start and points +z (the way the robot faces)', () => {
    for (const k of FIELD_KINDS) {
      const f = FIELDS[k], { ctx, marks } = recorder()
      drawField(ctx, f, PX)
      const arrow = marks.filter((m) => m.stroke?.startsWith('rgba')).map((m) => pixelToWorld(f, PX, m.x, m.y))
      expect(arrow[0].x, k).toBeCloseTo(f.start.x); expect(arrow[0].z, k).toBeCloseTo(f.start.z - 4)
      expect(arrow[1].z, k).toBeCloseTo(f.start.z + 4)
    }
  })
})
