import { describe, it, expect, beforeEach, vi } from 'vitest'
import { CameraShake, SHAKE } from '../../src/managers/arena/CameraShake.js'
import { ArenaCameraManager } from '../../src/managers/arena/ArenaCameraManager.js'
import { CAMERA_MODES, MODE_KEYS, DEFAULT_MODE } from '../../src/managers/arena/ArenaCameraModes.js'
import { useCombatStore } from '../../src/stores/combatStore.js'
import { useGameStore } from '../../src/stores/gameStore.js'

describe('camera shake', () => {
  it('shakes as trauma squared, so a small hit is subtle and a big one is not', () => {
    const a = new CameraShake(); a.add(0.3)
    const b = new CameraShake(); b.add(0.6)
    a.update(0.016, 0); b.update(0.016, 0)
    const ra = a.positionOffset.length(), rb = b.positionOffset.length()
    // Twice the trauma is about four times the shake, not twice.
    expect(rb / Math.max(1e-6, ra)).toBeGreaterThan(2.5)
  })

  it('decays to nothing and parks the offset exactly at zero', () => {
    const s = new CameraShake()
    s.add('heavy')
    s.update(2, 1.3)
    expect(s.active).toBe(false)
    expect(s.positionOffset.length()).toBe(0)
    expect(s.rotationOffset.yaw).toBe(0)
  })

  it('never saturates past full trauma', () => {
    const s = new CameraShake()
    for (let i = 0; i < 50; i++) s.add('heavy')
    s.update(0.016, 0)
    expect(s.positionOffset.length()).toBeLessThan(2)
  })

  // The player's setting has to reach EVERY source, which is why it lives here
  // and not at the call sites.
  it('scales with the player preference', () => {
    const full = new CameraShake(); full.setScale(1); full.add(0.5)
    const half = new CameraShake(); half.setScale(0.5); half.add(0.5)
    full.update(0.016, 0); half.update(0.016, 0)
    expect(half.positionOffset.length()).toBeLessThan(full.positionOffset.length())
  })

  it('a scale of zero means no shake at all, not a little shake', () => {
    const s = new CameraShake()
    s.setScale(0)
    s.add('heavy'); s.add(1); s.add('medium')
    s.update(0.016, 0)
    expect(s.active).toBe(false)
    expect(s.positionOffset.length()).toBe(0)
  })

  it('clamps a nonsense scale instead of trusting it', () => {
    const s = new CameraShake()
    s.setScale(99); expect(s.scale).toBe(1.5)
    s.setScale(-5); expect(s.scale).toBe(0)
    s.setScale(undefined); expect(s.scale).toBe(1)
  })

  it('keeps the three named intensities ordered', () => {
    expect(SHAKE.small).toBeLessThan(SHAKE.medium)
    expect(SHAKE.medium).toBeLessThan(SHAKE.heavy)
  })

  it('never introduces roll — only position, yaw and pitch', () => {
    const s = new CameraShake()
    s.add(1); s.update(0.1, 0)
    expect(Object.keys(s.rotationOffset).sort()).toEqual(['pitch', 'yaw'])
  })
})

describe('the action camera mode', () => {
  it('exists, is low, and looks slightly up at the robot', () => {
    const m = CAMERA_MODES.action
    expect(m).toBeTruthy()
    expect(m.pitchDeg).toBeLessThan(0)                        // below the horizon = looking up
    expect(m.height).toBeLessThan(CAMERA_MODES.default.height)
    expect(m.distance).toBeLessThan(CAMERA_MODES.default.distance)
  })

  // It is the director's shot, so it must not steal a function key from the
  // player's existing views.
  it('is not bound to a function key', () => {
    expect(Object.values(MODE_KEYS)).not.toContain('action')
    expect(Object.values(MODE_KEYS).sort()).toEqual(['orbit', 'shoulder', 'tactical', 'topdown'])
  })
})

describe('broadcast director', () => {
  let cam
  beforeEach(() => {
    cam = new ArenaCameraManager()
    cam._active = true
    cam._playerId = 'r1'
  })

  it('does nothing until it is switched on', () => {
    expect(cam.directing).toBe(false)
    cam.cue(1)
    expect(cam.mode).toBe(DEFAULT_MODE)
  })

  it('starts on the combat view and returns to it when switched off', () => {
    cam.setDirector(true)
    expect(cam.directing).toBe(true)
    expect(cam.mode).toBe('default')
    cam.setDirector(false)
    expect(cam.directing).toBe(false)
    expect(cam.mode).toBe(DEFAULT_MODE)
  })

  it('cuts to the low action shot when something big lands', () => {
    cam.setDirector(true)
    cam.cue(0.9)
    expect(cam.mode).toBe('action')
  })

  it('ignores a graze', () => {
    cam.setDirector(true)
    cam.cue(0.1)
    expect(cam.mode).toBe('default')
  })

  // A camera that cuts on every hit is unwatchable. The hold is the feature.
  it('holds a shot rather than cutting on every event', () => {
    cam.setDirector(true)
    cam.cue(0.9)
    expect(cam.mode).toBe('action')
    cam.cue(0.1)                 // small event during the hold
    expect(cam.mode).toBe('action')
  })

  it('lets a really big moment interrupt a shot that is still held', () => {
    cam.setDirector(true)
    cam.cue(0.1)
    expect(cam.mode).toBe('default')
    cam.cue(1)
    expect(cam.mode).toBe('action')
  })

  it('pulls back to the wide view when the fight goes quiet', () => {
    cam.setDirector(true)
    cam.cue(0.9)
    expect(cam.mode).toBe('action')
    for (let i = 0; i < 40; i++) cam._stepDirector(0.5)   // 20 s of nothing
    expect(cam.mode).toBe('tactical')
  })

  it('hands the camera back the moment an operator touches a mode key', () => {
    cam.setDirector(true)
    cam._manual = true                 // what the F1–F4 handler sets
    expect(cam.directing).toBe(false)
    cam.cue(1)
    expect(cam.mode).toBe('default')   // the director no longer moves it
  })
})

describe('broadcast + ruleset store wiring', () => {
  beforeEach(() => {
    useCombatStore.setState({ broadcast: false, ticker: [] })
  })

  it('toggles broadcast, and can be forced either way', () => {
    const { setBroadcast } = useCombatStore.getState()
    setBroadcast()
    expect(useCombatStore.getState().broadcast).toBe(true)
    setBroadcast(true)
    expect(useCombatStore.getState().broadcast).toBe(true)
    setBroadcast(false)
    expect(useCombatStore.getState().broadcast).toBe(false)
  })

  it('records a callout with its tone', () => {
    useCombatStore.getState().callout('WHEEL DESTROYED!', 'break')
    const t = useCombatStore.getState().ticker
    expect(t).toHaveLength(1)
    expect(t[0].text).toBe('WHEEL DESTROYED!')
    expect(t[0].tone).toBe('break')
    expect(t[0].at).toBeGreaterThan(0)
  })

  // A long match must not grow an unbounded ticker.
  it('caps the ticker', () => {
    for (let i = 0; i < 100; i++) useCombatStore.getState().callout(`EVENT ${i}`)
    expect(useCombatStore.getState().ticker.length).toBeLessThanOrEqual(6)
    // …keeping the newest, which are the ones worth showing.
    expect(useCombatStore.getState().ticker.at(-1).text).toBe('EVENT 99')
  })

  it('leaving the arena always restores the normal player HUD', () => {
    useCombatStore.getState().setBroadcast(true)
    useCombatStore.getState().callout('x')
    useCombatStore.getState().reset()
    expect(useCombatStore.getState().broadcast).toBe(false)
    expect(useCombatStore.getState().ticker).toEqual([])
  })

  it('remembers the ruleset and keeps the pure read-out in step with it', async () => {
    const { currentRulesetKey } = await import('../../src/combat/fairnessRules.js')
    useCombatStore.getState().setRuleset('heavyweight')
    expect(useCombatStore.getState().ruleset).toBe('heavyweight')
    expect(currentRulesetKey()).toBe('heavyweight')
    useCombatStore.getState().setRuleset('garbage')
    expect(useCombatStore.getState().ruleset).toBe('standard')
    expect(currentRulesetKey()).toBe('standard')
  })
})

describe('feel settings', () => {
  it('clamps the shake preference instead of trusting the input', () => {
    useGameStore.getState().setFx({ shake: 99 })
    expect(useGameStore.getState().fx.shake).toBe(1.5)
    useGameStore.getState().setFx({ shake: -1 })
    expect(useGameStore.getState().fx.shake).toBe(0)
    useGameStore.getState().setFx({ shake: 1 })
  })

  it('keeps audio and shake independent', () => {
    useGameStore.getState().setFx({ audio: false })
    expect(useGameStore.getState().fx.shake).toBe(1)
    expect(useGameStore.getState().fx.audio).toBe(false)
    useGameStore.getState().setFx({ audio: true })
  })
})
