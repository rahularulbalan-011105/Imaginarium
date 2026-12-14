import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { VFX, DustGate, dustForRank, dustForWall, dustLook, overheatTargets, scrapeIntensity, scrapeLength } from '../../src/combat/vfxRules.js'
import { SHEETS, frameAt, cellRect, sheetUrl } from '../../src/managers/arena/SpriteSheets.js'
import { SheetEffects } from '../../src/managers/arena/SheetEffects.js'

const pngSize = (f) => { const b = fs.readFileSync(f); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } }

describe('sprite sheets', () => {
  it('every configured sheet ships, at a size its grid divides, with room for its frames', () => {
    for (const [key, s] of Object.entries(SHEETS)) {
      const { w, h } = pngSize(`public/${s.texturePath}`)
      expect([key, w % s.columns, h % s.rows]).toEqual([key, 0, 0])
      expect(s.firstFrame + s.frameCount).toBeLessThanOrEqual(s.columns * s.rows)
      // No frame reaches outside the picture or into its neighbour.
      const seen = new Set()
      for (let f = 0; f < s.frameCount; f++) {
        const c = cellRect(s, f, w, h)
        expect(c.x + c.w <= w && c.y + c.h <= h).toBe(true)
        seen.add(`${c.x},${c.y}`)
      }
      expect(seen.size).toBe(s.frameCount)
    }
  })

  it('follows the site base path and holds no disk path', () => {
    for (const s of Object.values(SHEETS)) {
      expect(sheetUrl(s, '/Imaginarium/')).toMatch(/^\/Imaginarium\/assets\/vfx\/[\w-]+\.png\?v=/)
      expect(s.texturePath).not.toMatch(/:|\\|^\//)
    }
  })

  it('a loop wraps, a one-shot ends', () => {
    const l = SHEETS.overheat, o = SHEETS.dust
    expect(frameAt(l, l.frameCount / l.fps + 0.001).a).toBe(0)
    expect(frameAt(l, 99).done).toBe(false)
    expect(frameAt(o, 0).a).toBe(0)
    expect(frameAt(o, o.frameCount / o.fps + 0.01)).toMatchObject({ done: true, a: o.frameCount - 1 })
  })
})

describe('dust', () => {
  it('a tap raises none; harder hits raise more, sized to the robot', () => {
    expect(dustLook(dustForRank(0))).toBeNull()
    const w = [1, 2, 3].map(r => dustLook(dustForRank(r), 3).width)
    expect(w[0] < w[1] && w[1] < w[2]).toBe(true)
    expect(dustLook('heavy', 5).width).toBeGreaterThan(dustLook('heavy', 2).width)
    expect(dustLook('critical', 99).width).toBe(VFX.dust.maxWidth)
    expect([3, 8, 15, 30].map(v => dustForWall(v))).toEqual([null, 'normal', 'heavy', 'critical'])
  })

  it('one contact is one cloud', () => {
    const g = new DustGate(), p = { x: 0, y: 0, z: 0 }
    expect(g.allow(1, p, 2, 'A|B')).toBe(true)
    expect(g.allow(1.02, { x: 0.5, y: 0, z: 0 }, 2, 'B|A')).toBe(false)     // the other robot's report of it
    expect(g.allow(1.2, { x: 9, y: 0, z: 0 }, 2, 'A|B')).toBe(false)        // the same two things again
    expect(g.allow(1.2, { x: 9, y: 0, z: 0 }, 2, 'C|D')).toBe(true)         // somebody else, elsewhere
    expect(g.allow(2, p, 2, 'A|B')).toBe(true)
  })
})

describe('overheat', () => {
  const part = (id, health, o = {}) => ({ id, damage: 100 - health * 100, cap: 100, ...o })
  const ids = (l) => l.map(t => t.id)
  it('starts at 15% of the part, not before, and never on a plain plate', () => {
    expect(overheatTargets([part('m', 0.4, { critical: 'motor' }), part('b', 0.2, { critical: 'battery' })])).toEqual([])
    expect(ids(overheatTargets([part('m', 0.1, { critical: 'motor' }), part('plate', 0)]))).toEqual(['m'])
    expect(ids(overheatTargets([part('d', 0.1, { type: 'l298n' })]))).toEqual(['d'])
  })
  it('keeps to the cap, burns a weapon once, and does not hop between parts', () => {
    const parts = [part('m', 0.1, { critical: 'motor' }), part('b', 0.1, { critical: 'battery' }), part('t1', 0, { isWeapon: true, group: 'w' }), part('t2', 0, { isWeapon: true, group: 'w' })]
    expect(ids(overheatTargets(parts, { max: 2 }))).toEqual(['b', 'm'])
    expect(ids(overheatTargets(parts, { max: 9 }))).toHaveLength(3)
    expect(ids(overheatTargets(parts, { max: 1, lit: new Set(['t2']) }))).toEqual(['t2'])
  })
  it('a robot with no systems burns at its body when it is nearly finished', () => {
    const parts = [part('root', 0.5, { isRoot: true }), part('x', 0)]
    expect(overheatTargets(parts, { robot: 0.5 })).toEqual([])
    expect(ids(overheatTargets(parts, { robot: 0.1 }))).toEqual(['root'])
  })
})

describe('floor sparks', () => {
  it('need metal, sliding and weight, all three', () => {
    const k = (o) => scrapeIntensity({ speed: 30, load: 0.5, material: 'iron', ...o })
    expect(k({})).toBeGreaterThan(0)
    expect([k({ speed: 2 }), k({ load: 0.05 }), k({ material: 'plastic' }), k({ material: 'rubber' })]).toEqual([0, 0, 0, 0])
    expect(k({ material: 'aluminium' })).toBeLessThan(k({}))
    expect(k({ speed: 60 })).toBeGreaterThan(k({}))
    expect(scrapeLength(1, 99)).toBe(VFX.scrape.maxLength)
  })
})

// The drawing is replaced; the decisions are the real ones.
function fx() {
  const E = new SheetEffects(), made = []
  E.sheets = {
    aspect: () => 0.6, count: (k) => made.filter(i => i.k === k && i.alive).length,
    play: (k, o) => { const i = { k, alive: true, ending: false, t: o.at || 0, size: o.size, opacity: o.opacity, pos: o.pos.clone(), dir: o.dir?.clone() }; made.push(i); return i },
    stop: (i) => { i.alive = false }, step: () => {}, hush: (k) => made.forEach(i => { if (i.k === k) i.alive = false }), clear: () => { made.length = 0 },
  }
  let t = 0
  E.clock = () => t
  return { E, made, at: (v) => { t = v } }
}
const P = (x, y = 0, z = 0) => ({ x, y, z })

describe('effects over time', () => {
  it('a replay draws the same dust again, at its moment, and records nothing twice', () => {
    const { E, made, at } = fx()
    at(5); E.dust(P(1, 0.1), 'heavy', 3)
    const n = E.stats().log
    E.hush()
    E.replayTo(4.9); expect(E.stats().dust).toBe(0)
    E.replayTo(4.97); expect(E.stats().dust).toBe(0)
    E.replayTo(5.01); expect(E.stats().dust).toBe(1)
    E.replayTo(5.2); expect(E.stats().dust).toBe(1)
    expect(made.at(-1).pos.x).toBe(1)
    expect(E.stats().log).toBe(n)
    E.replayTo(null)
    at(7); E.dust(P(20), 'heavy', 3); expect(E.stats().log).toBe(n + 1)
  })

  it('a part that keeps burning keeps its one sprite; burning parts differ; it ends when the calls end', async () => {
    const { Vector3 } = await import('three')
    const { E, made } = fx(), v = (x) => new Vector3(x, 2, 0)
    for (let i = 0; i < 30; i++) { E.burn('a', v(i), 4); E.burn('b', v(-i), 4); E.step(1 / 60) }
    expect(made).toHaveLength(2)
    expect(made[0].pos.x).toBe(29)
    expect(Math.abs(made[0].t - made[1].t)).toBeGreaterThan(0.3)
    for (let i = 0; i < 4; i++) E.step(1 / 60)
    expect(E.stats().burning).toBe(0)
  })

  it('sparks stop on their own when nobody reports the contact, and clear() leaves nothing', () => {
    const { E } = fx()
    E.scrape('s', P(0), P(1), 0.5); expect(E.stats().scraping).toBe(1)
    for (let i = 0; i < 12; i++) E.step(1 / 60)
    expect(E.stats().scraping).toBe(0)
    E.dust(P(0), 'heavy'); E.clear()
    expect(E.stats()).toEqual({ dust: 0, burning: 0, scraping: 0, log: 0 })
  })

  it('never draws more clouds than the graphics profile allows', () => {
    const { E } = fx()
    E.setQuality('low')
    for (let i = 0; i < 20; i++) E.dust(P(i * 30), 'heavy', 2)
    expect(E.stats().dust).toBe(VFX.quality.low.dust)
  })
})
