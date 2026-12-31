import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { SAMPLES, GENERATORS, arenaAudio } from '../../src/managers/arena/ArenaAudio.js'
import { getWeapon, allWeapons } from '../../src/combat/weaponRegistry.js'

// Which weapon class each sampled fire event belongs to, so a sample window can
// be checked against the fire rate of the weapon that actually triggers it.
const FIRE_EVENT_BY_CLASS = {
  sustained: 'fire_primary',
  burst: 'fire_shotgun',
  area: 'fire_rocket',
  denial: 'fire_flame',
}

const weaponOfClass = (cls) => allWeapons().find((w) => w.class === cls)

describe('weapon sound assets', () => {
  it('ships every file the sample registry asks for', () => {
    for (const [event, s] of Object.entries(SAMPLES)) {
      const p = resolve(process.cwd(), 'public/sounds', `${s.file}.mp3`)
      expect(existsSync(p), `${event} wants public/sounds/${s.file}.mp3`).toBe(true)
      // A zero-byte or near-empty file would decode to silence and the
      // fall-through would never fire, so the arena would just go quiet.
      expect(readFileSync(p).length).toBeGreaterThan(2048)
    }
  })

  it('keeps an editable source for each shipped sound', () => {
    for (const s of Object.values(SAMPLES)) {
      expect(existsSync(resolve(process.cwd(), 'assets-src/sounds', `${s.file}.mp3`)),
        `assets-src/sounds/${s.file}.mp3 missing — public/ is generated, not the source of truth`).toBe(true)
    }
  })

  // The whole point of keeping the synthesized voices: a missing or
  // undecodable file must downgrade to a placeholder, never to silence.
  it('has a synth fallback for every sampled one-shot', () => {
    for (const event of Object.keys(SAMPLES)) {
      if (SAMPLES[event].loop) continue   // held loops fall back via hold()
      expect(GENERATORS[event], `${event} has no synth fallback`).toBeTypeOf('function')
    }
  })
})

describe('sample windows vs. the weapons that fire them', () => {
  it('covers each mountable weapon class with a sound', () => {
    for (const cls of Object.keys(FIRE_EVENT_BY_CLASS)) {
      expect(weaponOfClass(cls), `no weapon of class ${cls}`).toBeTruthy()
      expect(SAMPLES[FIRE_EVENT_BY_CLASS[cls]], `class ${cls} has no sample`).toBeTruthy()
    }
  })

  // This is the tuning that breaks silently. If someone raises the autocannon's
  // fire rate, or drops in a longer boom, the window has to be retuned or the
  // shots pile into mush. Three concurrent voices is the budget.
  it('never lets a one-shot stack more than 3 voices at its fire rate', () => {
    for (const [cls, event] of Object.entries(FIRE_EVENT_BY_CLASS)) {
      const s = SAMPLES[event]
      if (!s || s.loop) continue
      const w = weaponOfClass(cls)
      const voices = s.dur * w.fireRateHz
      expect(voices, `${event} stacks ${voices.toFixed(1)} voices at ${w.fireRateHz} Hz`).toBeLessThanOrEqual(3)
    }
  })

  it('cuts the autocannon down to a burst, not a boom', () => {
    // 8 Hz is 125 ms between rounds; the source is a 1.58 s cannon report.
    expect(getWeapon('autocannon').fireRateHz).toBe(8)
    expect(SAMPLES.fire_primary.dur).toBeLessThan(0.4)
    expect(SAMPLES.fire_primary.release).toBeGreaterThan(0)   // or the cut clicks
  })

  it('fades out every truncated one-shot', () => {
    for (const [event, s] of Object.entries(SAMPLES)) {
      if (s.loop) continue
      expect(s.release, `${event} is cut short with no release`).toBeGreaterThan(0)
      expect(s.release).toBeLessThan(s.dur)
    }
  })

  it('varies the playback rate so repeats are not one sample played twice', () => {
    for (const [event, s] of Object.entries(SAMPLES)) {
      if (s.loop) continue
      expect(s.jitter, `${event} has no rate jitter`).toBeGreaterThan(0)
      expect(s.jitter, `${event} jitter is audible as a pitch wobble`).toBeLessThan(0.12)
    }
  })

  it('keeps the explosion the loudest thing in the match', () => {
    const others = Object.entries(SAMPLES).filter(([e]) => e !== 'explosion')
    for (const [event, s] of others) {
      expect(SAMPLES.explosion.gain, `${event} is louder than a rocket detonation`).toBeGreaterThan(s.gain)
    }
  })
})

describe('the flamethrower loop', () => {
  const flame = SAMPLES.fire_flame

  // A 14 Hz weapon is the one case a one-shot cannot serve.
  it('is the sustained weapon, and the only looped sample', () => {
    expect(getWeapon('flame').fireRateHz).toBe(14)
    expect(flame.loop).toBeTruthy()
    const looped = Object.entries(SAMPLES).filter(([, s]) => s.loop).map(([e]) => e)
    expect(looped).toEqual(['fire_flame'])
  })

  it('starts before the loop region so the ignition is heard once', () => {
    expect(flame.loop.from).toBeLessThan(flame.loop.start)
  })

  it('loops inside the steady part of the file, clear of both ends', () => {
    // Measured: igniter hiss runs to ~0.55 s, flame bed 0.60–5.85 s, then a
    // release. Looping across either edge would click once a cycle.
    expect(flame.loop.start).toBeGreaterThanOrEqual(0.6)
    expect(flame.loop.end).toBeLessThanOrEqual(5.85)
    expect(flame.loop.end - flame.loop.start).toBeGreaterThan(2)   // a short loop reads as a stutter
    expect(flame.fade).toBeGreaterThan(0)
  })
})

describe('audio engine guards', () => {
  beforeEach(() => { arenaAudio.setEnabled(true) })

  // Every one of these runs before the AudioContext exists (no WebAudio in
  // node). They must all be no-ops rather than throwing, because they are
  // called from the render loop and from hooks that fire before the first
  // user gesture unlocks audio.
  it('is safe to drive with no audio context', () => {
    expect(() => {
      arenaAudio.play('fire_primary')
      arenaAudio.hold('fire_flame')
      arenaAudio.release('fire_flame')
      arenaAudio.releaseAll()
      arenaAudio.move(0.5)
      arenaAudio.stopMove()
      arenaAudio.preload()
      arenaAudio.clear()
    }).not.toThrow()
  })

  it('reports no samples until they are decoded', () => {
    expect(arenaAudio.hasSample('fire_primary')).toBe(false)
  })

  it('stops held loops when audio is switched off', () => {
    arenaAudio.setEnabled(false)
    expect(() => arenaAudio.hold('fire_flame')).not.toThrow()
    arenaAudio.setEnabled(true)
  })
})
