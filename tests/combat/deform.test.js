import { describe, it, expect } from 'vitest'
import {
  DEFORM, DEFORM_PROFILES, profileFor, dentSize, falloff, pressCurve, depthAt, growthAt,
  cracksDue, crackPattern, hashString, dentSlot, subdivide,
  crackReachAt, crackStrengthAt, crackSize, nearestWithin, markSlot,
} from '../../src/combat/deform.js'

describe('visible damage maths', () => {
  it('a dent is deepest at the centre and smooth to a flat rim', () => {
    expect(falloff(0)).toBe(1)
    expect(falloff(1)).toBe(0)
    expect(falloff(1.2)).toBe(0)
    expect(falloff(0.5)).toBeGreaterThan(falloff(0.8))
    // flat at the rim: the last step in is tiny
    expect(falloff(0.98)).toBeLessThan(0.002)
  })

  it('presses in past its depth, then settles exactly on it', () => {
    expect(pressCurve(0)).toBe(0)
    const peak = Math.max(...Array.from({ length: 50 }, (_, i) => pressCurve(i / 50)))
    expect(peak).toBeGreaterThan(1.05)
    expect(pressCurve(1)).toBe(1)
    expect(pressCurve(3)).toBe(1)
  })

  it('damage is a function of time: earlier hits stay, later ones are not there yet', () => {
    const steps = [{ t: 1, d: 0.2 }, { t: 5, d: 0.1 }]
    expect(depthAt(steps, 0.5)).toBe(0)
    expect(depthAt(steps, 3)).toBeCloseTo(0.2)
    expect(depthAt(steps, 4.99)).toBeCloseTo(0.2)
    expect(depthAt(steps, 9)).toBeCloseTo(0.3)
    // mid-formation is between the two
    const mid = depthAt(steps, 5 + DEFORM.formTime * 0.2)
    expect(mid).toBeGreaterThan(0.2); expect(mid).toBeLessThan(0.35)
  })

  it('a crack runs out over its grow time and stays', () => {
    expect(growthAt(2, 1)).toBe(0)
    expect(growthAt(2, 2 + DEFORM.growTime / 2)).toBeGreaterThan(0.5)
    expect(growthAt(2, 10)).toBe(1)
  })

  it('materials look different under the same hit', () => {
    const hit = { frac: 0.06, family: 'striker', partSize: 20 }
    const al = dentSize({ ...hit, profile: profileFor('aluminium') })
    const fe = dentSize({ ...hit, profile: profileFor('iron') })
    const pl = dentSize({ ...hit, profile: profileFor('plastic') })
    expect(al.depth).toBeGreaterThan(fe.depth * 2)        // aluminium dents deep
    expect(al.depth).toBeGreaterThan(pl.depth)            // plastic dents less…
    expect(profileFor('plastic').crackFrom).toBeLessThan(profileFor('aluminium').crackFrom)   // …and cracks first
    expect(profileFor('aluminium').crackFrom).toBeLessThan(profileFor('iron').crackFrom)
    expect(profileFor('steel')).toBe(DEFORM_PROFILES.iron)
  })

  it('a harder hit makes a bigger dent, never wider than the part allows', () => {
    const p = profileFor('aluminium')
    expect(dentSize({ frac: 0.2, profile: p, partSize: 30 }).radius).toBeGreaterThan(dentSize({ frac: 0.01, profile: p, partSize: 30 }).radius)
    expect(dentSize({ frac: 0.9, profile: p, partSize: 2 }).radius).toBeLessThanOrEqual(2 * DEFORM.partShare + 1e-9)
  })

  it('cracks follow how much of the part is gone, not luck', () => {
    const pl = profileFor('plastic')
    expect(cracksDue(pl, 0, 0.05, 1)).toBe(0)
    expect(cracksDue(pl, 0.05, 0.1, 1)).toBe(1)
    expect(cracksDue(pl, 0.1, 0.12, 1)).toBe(0)
    expect(cracksDue(pl, 0.1, 0.12, 2)).toBe(1)                // plastic: a heavy hit past the threshold always cracks
    expect(cracksDue(profileFor('aluminium'), 0.4, 0.42, 2)).toBe(0)   // metal needs a critical one
    expect(cracksDue(profileFor('aluminium'), 0.4, 0.42, 3)).toBe(1)
    expect(cracksDue(pl, 0.1, 0.8, 1)).toBeGreaterThanOrEqual(3)
    expect(cracksDue(profileFor('iron'), 0, 0.4, 3)).toBe(0)   // iron holds the longest
  })

  it('a crack never fades: it only runs further and gets more pronounced with every hit', () => {
    const steps = [{ t: 1, add: DEFORM.crackFirst }]
    const r1 = crackReachAt(steps, 5)
    expect(r1).toBeCloseTo(DEFORM.crackFirst, 6)
    // 90 s later it is exactly as it was (no timer, no fade)
    expect(crackReachAt(steps, 95)).toBe(r1)
    expect(crackStrengthAt(steps, 95)).toBe(crackStrengthAt(steps, 5))
    // more hits in the same place: further and stronger, monotonic in time
    steps.push({ t: 6, add: DEFORM.crackExtend }, { t: 8, add: DEFORM.crackExtend })
    let prev = 0
    for (let t = 0; t < 20; t += 0.05) { const r = crackReachAt(steps, t); expect(r).toBeGreaterThanOrEqual(prev - 1e-12); prev = r }
    expect(crackReachAt(steps, 20)).toBeGreaterThan(r1)
    expect(crackStrengthAt(steps, 20)).toBeGreaterThan(crackStrengthAt(steps, 5))
    expect(crackReachAt(steps.concat(Array(20).fill({ t: 9, add: 0.3 })), 30)).toBe(1)
    // a replay of an earlier moment sees less of it, never something else
    expect(crackReachAt(steps, 0.5)).toBe(0)
    expect(crackReachAt(steps, 6.01)).toBeLessThan(crackReachAt(steps, 7))
  })

  it('a crack is big enough to read from the chase camera and never bigger than its part', () => {
    const p = profileFor('iron')
    expect(crackSize(0.1, p, 10)).toBeCloseTo(10 * DEFORM.minCrackShare, 6)
    expect(crackSize(50, p, 10)).toBeCloseTo(10 * DEFORM.maxCrackShare, 6)
    expect(crackSize(3, profileFor('plastic'), 10)).toBeGreaterThan(crackSize(3, p, 10))   // plastic cracks run longer
  })

  it('a hit near a crack extends that crack; one far away starts a new one', () => {
    const list = [{ c: { x: 0, y: 0, z: 0 }, size: 4 }, { c: { x: 10, y: 0, z: 0 }, size: 4 }]
    expect(nearestWithin(list, { x: 1, y: 0, z: 0 }, DEFORM.crackJoin)).toBe(0)
    expect(nearestWithin(list, { x: 9, y: 0.5, z: 0 }, DEFORM.crackJoin)).toBe(1)
    expect(nearestWithin(list, { x: 5, y: 0, z: 0 }, DEFORM.crackJoin)).toBe(-1)
  })

  it('impact marks are never dropped or recycled: past the budget they merge', () => {
    const A = {}, B = {}
    const marks = []
    const put = (host, type, x) => { const { merge } = markSlot(marks, host, type, { x, y: 0, z: 0 }, 3, 0.1); if (merge < 0) marks.push({ host, type, c: { x, y: 0, z: 0 } }); return merge }
    expect(put(A, 'bullet', 0)).toBe(-1)
    expect(put(A, 'bullet', 0.05)).toBe(0)          // right on top of one: merged even under budget
    expect(put(A, 'bullet', 5)).toBe(-1)
    expect(put(B, 'dent', 0)).toBe(-1)
    expect(marks.length).toBe(3)
    // budget full: a new mark merges into the nearest of its type on that part…
    expect(put(A, 'bullet', 4.6)).toBe(1)
    // …or the nearest mark of any type on that part
    expect(put(B, 'wear', 2)).toBe(2)
    expect(marks.length).toBe(3)                     // nothing was removed, nothing added
  })

  it('the same seed draws the same crack on every screen; different seeds differ', () => {
    const a = crackPattern(hashString('part1:12,3,4', 1), 'plastic')
    const b = crackPattern(hashString('part1:12,3,4', 1), 'plastic')
    const c = crackPattern(hashString('part1:12,3,5', 1), 'plastic')
    expect(a).toEqual(b)
    expect(JSON.stringify(a)).not.toEqual(JSON.stringify(c))
    expect(a.length).toBeGreaterThan(5)
    for (const s of a) { expect(Math.abs(s.x1)).toBeLessThanOrEqual(1.5); expect(s.o1).toBeGreaterThanOrEqual(s.o0) }
    expect(crackPattern(5, 'scrape').every(s => Math.abs(s.y1 - s.y0) < 0.1)).toBe(true)
  })

  it('a hit near a dent deepens it; one far away makes a new one', () => {
    const dents = [{ c: { x: 0, y: 0, z: 0 }, radius: 1 }]
    expect(dentSlot(dents, { x: 0.3, y: 0, z: 0 })).toBe(0)
    expect(dentSlot(dents, { x: 3, y: 0, z: 0 })).toBe(-1)
    const full = Array.from({ length: DEFORM.maxDents }, (_, i) => ({ c: { x: i * 10, y: 0, z: 0 }, radius: 1 }))
    expect(dentSlot(full, { x: 31, y: 5, z: 0 })).toBe(3)       // full: the nearest takes it
  })

  it('splits big triangles so a flat face can bend, keeping attributes and groups', () => {
    // two triangles of a 2×2 quad (position + uv), as two material groups
    const P = new Float32Array([0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 0, 0, 2, 2, 0, 0, 2, 0])
    const U = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1])
    const r = subdivide({ arrays: [P, U], sizes: [3, 2], count: 6, groups: [{ start: 0, count: 3, materialIndex: 0 }, { start: 3, count: 3, materialIndex: 1 }] }, 0.6, 4, 5000)
    expect(r.count).toBeGreaterThan(6)
    expect(r.arrays[0].length).toBe(r.count * 3)
    expect(r.arrays[1].length).toBe(r.count * 2)
    expect(r.groups[0].start).toBe(0)
    expect(r.groups[0].count + r.groups[1].count).toBe(r.count)
    expect(r.groups[1].start).toBe(r.groups[0].count)
    // area is preserved (every child lies in the original plane, total area 4)
    let area = 0
    const Q = r.arrays[0]
    for (let i = 0; i < r.count; i += 3) {
      const ax = Q[i * 3 + 3] - Q[i * 3], ay = Q[i * 3 + 4] - Q[i * 3 + 1], bx = Q[i * 3 + 6] - Q[i * 3], by = Q[i * 3 + 7] - Q[i * 3 + 1]
      area += Math.abs(ax * by - ay * bx) / 2
    }
    expect(area).toBeCloseTo(4, 5)
    // uvs interpolate with positions
    for (let v = 0; v < r.count; v++) { expect(r.arrays[1][v * 2]).toBeCloseTo(Q[v * 3] / 2, 5) }
    // a budget it cannot meet → null (caller keeps the original)
    expect(subdivide({ arrays: [P, U], sizes: [3, 2], count: 6, groups: null }, 0.01, 6, 100)).toBeNull()
  })
})
