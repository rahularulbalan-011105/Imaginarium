import { describe, it, expect } from 'vitest'
import {
  CINEMATIC, classifyImpact, weaponFamily, titleFor, ReplayBuffer, pickDecisive,
  replayRate, replayLength, chooseShot, segmentHitsSphere, rankOf,
} from '../../src/combat/cinematics.js'

describe('impact severity', () => {
  it('grades by the share of the robot the hit took', () => {
    expect(classifyImpact({ frac: 0.005 }).level).toBe('light')
    expect(classifyImpact({ frac: 0.03 }).level).toBe('normal')
    expect(classifyImpact({ frac: 0.08 }).level).toBe('heavy')
    expect(classifyImpact({ frac: 0.13 }).level).toBe('critical')
  })
  it('something breaking is destructive whatever the number', () => {
    expect(classifyImpact({ frac: 0.01, partBroke: true }).level).toBe('destructive')
    expect(classifyImpact({ frac: 0.01, weaponBroke: true }).rank).toBe(rankOf('destructive'))
  })
  it('only critical and up are worth a replay', () => {
    expect(classifyImpact({ frac: 0.08 }).rank).toBeLessThan(CINEMATIC.replayMinRank)
    expect(classifyImpact({ frac: 0.2 }).rank).toBeGreaterThanOrEqual(CINEMATIC.replayMinRank)
  })
})

describe('weapon families', () => {
  it('tells the twelve weapons apart by how they move', () => {
    expect(weaponFamily('contact:vertical-spinner')).toBe('spinner-v')
    expect(weaponFamily('contact:drum-spinner')).toBe('spinner-v')
    expect(weaponFamily('contact:eggbeater')).toBe('spinner-v')
    expect(weaponFamily('contact:horizontal-bar-spinner')).toBe('spinner-h')
    expect(weaponFamily('contact:horizontal-disc-spinner')).toBe('spinner-h')
    expect(weaponFamily('contact:hammer')).toBe('striker')
    expect(weaponFamily('contact:pickaxe-sting')).toBe('striker')
    expect(weaponFamily('contact:hammer-saw')).toBe('saw')
    expect(weaponFamily('contact:flipper')).toBe('flipper')
    expect(weaponFamily('contact:lifter-forks')).toBe('lifter')
    expect(weaponFamily('contact:crusher-jaw')).toBe('jaw')
    expect(weaponFamily('contact:grabber-claws')).toBe('grabber')
  })
  it('a plain collision is a ram; a gun is a gun', () => {
    expect(weaponFamily(null, 'collision')).toBe('ram')
    expect(weaponFamily('autocannon')).toBe('gun')
  })
})

describe('titles', () => {
  it('never claims what did not happen', () => {
    expect(titleFor({ level: 'heavy' })).toBeNull()
    expect(titleFor({ level: 'critical' })).toBe('CRITICAL HIT!')
    expect(titleFor({ level: 'destructive', weaponBroke: true })).toBe('WEAPON BROKEN!')
    expect(titleFor({ level: 'destructive', armorBreak: true })).toBe('ARMOUR DESTROYED!')
    expect(titleFor({ flip: true })).toBe('AMAZING FLIP!')
  })
})

describe('replay buffer', () => {
  const fill = (buf, frames) => {
    for (let f = 0; f < frames; f++) {
      const t = f / buf.hz
      buf.push(t, (i, d, o) => { d[o] = f + i * 100; d[o + 1] = 0; d[o + 2] = 0; d[o + 3] = 0; d[o + 4] = 0; d[o + 5] = 0; d[o + 6] = 1; d[o + 7] = f < 50 ? 1 : 0 })
    }
  }
  it('is fixed size: a long match never grows it', () => {
    const buf = new ReplayBuffer(40, { hz: 30, seconds: 10 })
    const bytes = buf.bytes()
    fill(buf, 30 * 180)
    expect(buf.bytes()).toBe(bytes)
    expect(buf.size).toBe(buf.cap)
    expect(buf.end - buf.start).toBeCloseTo(10, 0)
  })
  it('interpolates between frames and keeps the oldest window', () => {
    const buf = new ReplayBuffer(2, { hz: 10, seconds: 2 })
    fill(buf, 10)
    const out = new Float32Array(8)
    buf.sample(0.45, 0, out)
    expect(out[0]).toBeCloseTo(4.5, 3)
    buf.sample(0.45, 1, out)
    expect(out[0]).toBeCloseTo(104.5, 3)
  })
  it('never blends visibility: a part that went away stays away', () => {
    const buf = new ReplayBuffer(1, { hz: 10, seconds: 10 })
    fill(buf, 60)
    const out = new Float32Array(8)
    buf.sample(4.95, 0, out)      // between frame 49 (shown) and 50 (gone)
    expect(out[7]).toBe(1)
    buf.sample(5.0, 0, out)
    expect(out[7]).toBe(0)
    buf.sample(5.5, 0, out)
    expect(out[7]).toBe(0)
  })
  it('takes the short way round between rotations', () => {
    const buf = new ReplayBuffer(1, { hz: 10, seconds: 1 })
    buf.push(0, (i, d, o) => { d.set([0, 0, 0, 0, 0, 0, 1, 1], o) })
    buf.push(0.1, (i, d, o) => { d.set([0, 0, 0, 0, 0, 0, -1, 1], o) })   // same rotation, opposite sign
    const out = new Float32Array(8)
    buf.sample(0.05, 0, out)
    expect(Math.abs(out[6])).toBeCloseTo(1, 5)
  })
  it('drops events older than its frames', () => {
    const buf = new ReplayBuffer(1, { hz: 10, seconds: 1 })
    buf.note({ t: 0.05, type: 'hit' })
    fill(buf, 40)
    expect(buf.events.length).toBe(0)
  })
})

describe('the decisive moment', () => {
  const ev = [
    { t: 10, type: 'hit', attackerId: 'A', targetId: 'B', rank: 1 },
    { t: 14, type: 'hit', attackerId: 'B', targetId: 'A', rank: 2 },
    { t: 15, type: 'hit', attackerId: 'A', targetId: 'B', rank: 3 },
    { t: 15.2, type: 'ko', targetId: 'B' },
  ]
  it('a knockout replays the winner\'s last real hit', () => {
    const d = pickDecisive(ev, { winnerId: 'A', loserId: 'B', method: 'knockout' })
    expect(d.kind).toBe('knockout')
    expect(d.focusT).toBe(15)
    expect(d.from).toBeLessThan(15)
    expect(d.to).toBeGreaterThan(15.2)
  })
  it('a pit win without a hit replays the fall itself', () => {
    const d = pickDecisive([{ t: 30, type: 'pit', targetId: 'B' }], { winnerId: 'A', loserId: 'B', method: 'pit' })
    expect(d.focusT).toBe(30)
  })
  it('a pit fall a long time after the last hit is the fall, not the old hit', () => {
    const d = pickDecisive([{ t: 10, type: 'hit', attackerId: 'A', targetId: 'B', rank: 2 }, { t: 30, type: 'pit', targetId: 'B' }], { winnerId: 'A', loserId: 'B', method: 'pit' })
    expect(d.cause).toBeNull()
    expect(d.focusT).toBe(30)
  })
  it('a flip that sent it over beats a graze', () => {
    const d = pickDecisive([
      { t: 20, type: 'flip', attackerId: 'A', targetId: 'B' },
      { t: 20.5, type: 'hit', attackerId: 'A', targetId: 'B', rank: 0 },
      { t: 21, type: 'pit', targetId: 'B' },
    ], { winnerId: 'A', loserId: 'B', method: 'pit' })
    expect(d.cause.type).toBe('flip')
  })
  it('makes nothing up for time, judges, forfeits or a disconnection', () => {
    for (const method of ['time', 'decision', 'forfeit', 'left', 'stalemate']) {
      expect(pickDecisive(ev, { winnerId: 'A', loserId: 'B', method })).toBeNull()
    }
    expect(pickDecisive(ev, { winnerId: null, loserId: 'B', method: 'knockout' })).toBeNull()
  })
  it('a count-out long after any blow has no winning blow to show', () => {
    expect(pickDecisive([{ t: 1, type: 'hit', attackerId: 'A', targetId: 'B', rank: 2 }, { t: 40, type: 'ko', targetId: 'B' }], { winnerId: 'A', loserId: 'B', method: 'knockout' })).toBeNull()
  })
  it('a moment that fell out of the memory is not shown', () => {
    expect(pickDecisive(ev, { winnerId: 'A', loserId: 'B', method: 'knockout', start: 16 })).toBeNull()
  })
})

describe('slow motion', () => {
  const P = CINEMATIC.final
  it('is slow through the impact and normal outside it', () => {
    expect(replayRate(10, 10, P)).toBe(P.slow)
    expect(replayRate(5, 10, P)).toBe(1)
    expect(replayRate(10 + P.slowSpan[1] + 0.1, 10, P)).toBeGreaterThan(P.slow)
  })
  it('the final replay fits its time budget', () => {
    const d = pickDecisive([{ t: 15, type: 'hit', attackerId: 'A', targetId: 'B', rank: 3 }, { t: 15.2, type: 'ko', targetId: 'B' }], { winnerId: 'A', loserId: 'B', method: 'knockout' })
    const real = replayLength(d.from, d.to, d.focusT, P)
    expect(real).toBeGreaterThan(4)
    expect(real).toBeLessThanOrEqual(P.maxReal)
  })
})

describe('camera shots', () => {
  const a = { x: -2, y: 1, z: 0 }, b = { x: 2, y: 1, z: 0 }, focus = { x: 0, y: 1, z: 0 }
  it('stands to the side of the attack, inside the walls', () => {
    const s = chooseShot({ focus, a, b, ra: 2, rb: 2, half: 26 })
    expect(Math.abs(s.pos.z)).toBeGreaterThan(Math.abs(s.pos.x))       // side-on to an attack along x
    expect(Math.abs(s.pos.x)).toBeLessThan(26)
    expect(Math.abs(s.pos.z)).toBeLessThan(26)
    expect(s.blocked).toBe(false)
  })
  it('never looks through one robot at the other', () => {
    for (let i = 0; i < 20; i++) {
      const th = i * 0.7
      const A = { x: Math.cos(th) * 3, y: 1, z: Math.sin(th) * 3 }, Bp = { x: -A.x, y: 1, z: -A.z }
      const s = chooseShot({ focus: { x: 0, y: 1, z: 0 }, a: A, b: Bp, ra: 2.5, rb: 2.5, half: 30 })
      expect(segmentHitsSphere(s.pos, Bp, A, 2.5 * 0.7)).toBe(false)
    }
  })
  it('fits a tiny arena by coming closer, never through a wall', () => {
    const s = chooseShot({ focus: { x: 9, y: 1, z: 9 }, a: { x: 7, y: 1, z: 9 }, b: { x: 11, y: 1, z: 9 }, ra: 2, rb: 2, half: 13 })
    expect(Math.abs(s.pos.x)).toBeLessThanOrEqual(13)
    expect(Math.abs(s.pos.z)).toBeLessThanOrEqual(13)
  })
  it('frames a big robot from further away than a small one', () => {
    const small = chooseShot({ focus, a, b, ra: 1.5, rb: 1.5, half: 80, style: 'overview' })
    const big = chooseShot({ focus, a: { x: -9, y: 3, z: 0 }, b: { x: 9, y: 3, z: 0 }, ra: 9, rb: 9, half: 80, style: 'overview' })
    const d = (s) => Math.hypot(s.pos.x - s.target.x, s.pos.y - s.target.y, s.pos.z - s.target.z)
    expect(d(big)).toBeGreaterThan(d(small) * 2)
  })
})
