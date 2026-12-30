import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { CONTACT_WEAPONS, makeChannels, command, stepChannel, spinFrac, partRole, stateWords, aiCommands, quiet } from '../../src/combat/contactWeapons.js'
import { WEAPONS_CATALOGUE } from '../../src/combat/weaponCatalogue.js'
import { actionsForKey, battleKeys, conflicts, keyFor, rejectKey } from '../../src/combat/battleControls.js'
import { mergePresetParts } from '../../src/utils/mergePreset.js'

const run = (ch, s, power = 1) => { for (let t = 0; t < s; t += 1 / 120) stepChannel(ch, 1 / 120, power); return ch }
const preset = (w) => JSON.parse(readFileSync(`public/presets/weapons/${w.model.file}.json`, 'utf8'))

describe('every supplied weapon has a working controller', () => {
  for (const w of WEAPONS_CATALOGUE) {
    it(w.name, () => {
      const def = CONTACT_WEAPONS[w.id]
      expect(def).toBeTruthy()
      // Every part it claims to move really exists in the supplied file.
      const roles = new Set(preset(w).objects.map(partRole))
      for (const g of def.groups) {
        for (const p of g.parts) expect(roles.has(p), `${w.id}: ${p}`).toBe(true)
        expect(def.channels[g.channel]).toBeTruthy()
      }
      for (const p of def.fixed) expect(roles.has(p), `${w.id}: ${p}`).toBe(true)
      // Every action reaches a real actuator and does something.
      for (const a of def.actions) expect(def.channels[a.channel], a.id).toBeTruthy()
      const ch = makeChannels(def)[def.actions[0].channel]
      const at = ch.angle
      expect(command(ch, def.actions[0].op)).toBe(true)
      run(ch, 0.1)
      expect(ch.angle).not.toBe(at)
    })
    it(`${w.name} is bolted on by a part that does not move`, () => {
      const out = mergePresetParts(preset(w), { weaponId: w.id })
      const def = CONTACT_WEAPONS[w.id]
      const hub = out.copies.find(c => c.id === out.hub)
      if (def.fixed.length) expect(def.fixed).toContain(hub.weaponPart)
    })
  }
})

describe('motors and arms', () => {
  it('a spinner starts, reaches full speed, slows and stops', () => {
    const ch = makeChannels(CONTACT_WEAPONS['drum-spinner']).spin
    command(ch, 'toggle'); run(ch, 0.2); expect(ch.state).toBe('starting')
    run(ch, 3); expect(ch.state).toBe('active'); expect(spinFrac(ch)).toBeCloseTo(1)
    command(ch, 'off'); run(ch, 0.2); expect(ch.state).toBe('stopping')
    run(ch, 4); expect(ch.state).toBe('idle')
  })
  it('one press is one swing, however often the key is hit', () => {
    const ch = makeChannels(CONTACT_WEAPONS.hammer).strike
    expect(command(ch, 'strike')).toBe(true)
    for (let i = 0; i < 20; i++) { run(ch, 0.02); expect(command(ch, 'strike')).toBe(false) }
    expect(ch.cycle).toBe(1)
    run(ch, 3); expect(ch.state).toBe('ready'); expect(ch.angle).toBe(ch.c.rest)
  })
  it('the hammer saw runs its blade and its arm separately', () => {
    const c = makeChannels(CONTACT_WEAPONS['hammer-saw'])
    command(c.spin, 'toggle'); command(c.arm, 'max'); run(c.spin, 2); run(c.arm, 2)
    command(c.spin, 'off'); run(c.spin, 3)
    expect(c.spin.state).toBe('idle'); expect(c.arm.state).toBe('atMax')
    expect(stateWords('hammer-saw', c)).toHaveLength(2)
  })
  it('letting go of a held arm stops it where it is', () => {
    const ch = makeChannels(CONTACT_WEAPONS['lifter-forks']).arm
    command(ch, 'min'); run(ch, 0.2); command(ch, 'min', 'release')
    const a = ch.angle; run(ch, 1)
    expect(ch.angle).toBe(a); expect(a).toBeGreaterThan(ch.c.min)
  })
  it('a wrecked weapon does nothing', () => {
    const ch = makeChannels(CONTACT_WEAPONS['vertical-spinner']).spin
    command(ch, 'toggle'); run(ch, 2, 0)
    expect(ch.speed).toBe(0); expect(ch.state).toBe('disabled')
  })
  it('the bell turns everything off', () => {
    const c = makeChannels(CONTACT_WEAPONS['hammer-saw'])
    command(c.spin, 'toggle'); command(c.arm, 'max'); quiet(c); run(c.spin, 3); run(c.arm, 1)
    expect(c.spin.speed).toBe(0); expect(c.arm.angle).toBe(c.arm.c.start)
  })
  it('the AI only ever asks for actions a player has', () => {
    for (const [id, def] of Object.entries(CONTACT_WEAPONS)) {
      const ids = def.actions.map(a => a.id)
      for (const s of [{ dist: 1, hit: true }, { dist: 40, hit: false }]) {
        for (const c of aiCommands(id, makeChannels(def), { ...s, reach: 4, facing: 0, t: 9 })) expect(ids).toContain(c)
      }
    }
  })
})

describe('battle keys', () => {
  const two = [{ slot: 0, weaponId: 'hammer' }, { slot: 1, weaponId: 'drum-spinner' }]
  it('Space works only the picked weapon', () => {
    expect(actionsForKey({}, ' ', two, 0).map(x => x.weapon.weaponId)).toEqual(['hammer'])
    expect(actionsForKey({}, ' ', two, 1).map(x => x.weapon.weaponId)).toEqual(['drum-spinner'])
  })
  it("a weapon's own key works whichever is picked", () => {
    const c = { weaponKeys: { hammer: { strike: 'f' } } }
    expect(actionsForKey(c, 'F', two, 1).map(x => x.action.id)).toEqual(['strike'])
    expect(actionsForKey(c, ' ', two, 0)).toEqual([])
  })
  it('finds clashes, but only on weapons that are mounted', () => {
    const c = { weaponKeys: { hammer: { strike: 'w' } } }
    expect(conflicts(c, ['hammer'])).toHaveLength(1)
    expect(conflicts(c, [])).toHaveLength(0)
    expect(conflicts({}, Object.keys(CONTACT_WEAPONS))).toHaveLength(0)
  })
  it('keeps keys saved before this existed', () => {
    const k = battleKeys({ p1: { up: 'i', down: 'k', left: 'j', right: 'l', fire: 'x', flip: 'b' } })
    expect([k.up, k.A, k.recover]).toEqual(['i', 'x', 'b'])
    expect(keyFor({ p1: { fire: 'x' } }, 'hammer', CONTACT_WEAPONS.hammer.actions[0]).key).toBe('x')
  })
  it('refuses the keys the game needs', () => {
    expect(rejectKey('Escape')).toBeTruthy(); expect(rejectKey('2')).toBeTruthy(); expect(rejectKey('f')).toBeNull()
  })
})

describe('hold Space to spin, let go to stop (every spinning weapon)', () => {
  const SPINNERS = ['hammer-saw', 'vertical-spinner', 'horizontal-bar-spinner', 'horizontal-disc-spinner', 'drum-spinner', 'eggbeater']
  const unitFor = async (id) => new (await import('../../src/combat/weaponUnit.js')).WeaponUnit(id)
  const steps = (u, s) => { for (let t = 0; t < s; t += 1 / 120) u.pre(1 / 120) }
  for (const id of SPINNERS) {
    it(id, async () => {
      const def = CONTACT_WEAPONS[id], a = def.actions.find(x => x.channel === 'spin')
      // Space holds; no separate Stop action is left on the weapon
      expect(a.key).toBe('A'); expect(a.mode).toBe('hold')
      expect(def.actions.some(x => x.channel === 'spin' && x.op === 'off')).toBe(false)
      const u = await unitFor(id), ch = u.channels.spin
      u.do(a.id, 'press')
      steps(u, 1); expect(spinFrac(ch)).toBeGreaterThan(0.3); expect(spinFrac(ch)).toBeLessThan(0.5)   // still climbing
      steps(u, 1.6); expect(spinFrac(ch)).toBeGreaterThan(0.99)                                        // full at about 2.5 s
      steps(u, 2); expect(spinFrac(ch)).toBeGreaterThan(0.99)                                          // stays while held
      u.do(a.id, 'release')
      steps(u, 0.6); const slowing = spinFrac(ch); expect(slowing).toBeGreaterThan(0.4); expect(slowing).toBeLessThan(0.7)
      // pressed again while slowing: it climbs from where it is, not from 0
      u.do(a.id, 'press'); steps(u, 1 / 60); expect(spinFrac(ch)).toBeGreaterThan(slowing - 0.01)
      u.do(a.id, 'release'); steps(u, 1.6); expect(spinFrac(ch)).toBe(0)                                // stopped in about 1.5 s
    })
  }
  it('the hammer saw lowers while Space is held and rises when it is let go', async () => {
    const u = await unitFor('hammer-saw'), arm = u.channels.arm
    u.do('disc', 'press'); expect(arm.target).toBe(arm.c.max)
    u.do('disc', 'release'); expect(arm.target).toBe(arm.c.min)
  })
  it('hammer, pickaxe and flipper are still one press per blow', () => {
    for (const id of ['hammer', 'pickaxe-sting', 'flipper']) {
      const a = CONTACT_WEAPONS[id].actions[0]
      expect(a.key).toBe('A'); expect(a.mode).toBe('press'); expect(CONTACT_WEAPONS[id].channels.strike.type).toBe('strike')
    }
  })
})
