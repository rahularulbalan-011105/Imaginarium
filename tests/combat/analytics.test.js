import { describe, it, expect } from 'vitest'
import { BattleAnalytics, engineeringTips, nextStep, makeBattleTelemetry, fmtT } from '../../src/combat/BattleAnalytics.js'

const hit = (side, armor = 10, core = 0) => [{ armorDealt: armor, coreDealt: core, side }, { sourceId: 'B' }]

function match(build) {
  const a = new BattleAnalytics(['A', 'B'])
  build(a)
  return a.finish(60)
}

describe('battle telemetry', () => {
  it('buckets damage by the side it landed on', () => {
    const tel = match((a) => {
      a.onDamage('A', ...hit('rear', 70), 1)
      a.onDamage('A', ...hit('front', 30), 2)
    })
    expect(tel.A.bySide.rear).toBe(70)
    expect(tel.A.bySide.front).toBe(30)
    expect(tel.A.sideShare.rear).toBeCloseTo(0.7, 3)
    expect(tel.A.totalTaken).toBe(100)
  })

  it('credits the shooter and charges the target', () => {
    const tel = match((a) => a.onDamage('A', ...hit('front', 12, 8), 1))
    expect(tel.A.taken).toBe(20)
    expect(tel.B.dealt).toBe(20)
    expect(tel.B.hits).toBe(1)
  })

  it('counts a hit with no direction without losing it', () => {
    const tel = match((a) => a.onDamage('A', { armorDealt: 5, coreDealt: 0, side: null }, {}, 1))
    expect(tel.A.unknownSide).toBe(5)
    expect(tel.A.totalTaken).toBe(5)
  })

  it('ignores a zero-damage event', () => {
    const tel = match((a) => a.onDamage('A', { armorDealt: 0, coreDealt: 0, side: 'front' }, {}, 1))
    expect(tel.A.totalTaken).toBe(0)
    expect(tel.A.timeline).toHaveLength(0)
  })

  it('remembers the biggest single hit', () => {
    const tel = match((a) => {
      a.onDamage('A', ...hit('front', 5), 1)
      a.onDamage('A', ...hit('front', 44), 2)
      a.onDamage('A', ...hit('front', 9), 3)
    })
    expect(tel.A.peakImpact).toBe(44)
  })

  it('computes accuracy and dps', () => {
    const tel = match((a) => {
      for (let i = 0; i < 10; i++) a.onFire('B')
      for (let i = 0; i < 4; i++) a.onDamage('A', ...hit('front', 15), i)
    })
    expect(tel.B.accuracy).toBe(40)
    expect(tel.B.dps).toBeCloseTo(1, 1)       // 60 damage over 60 s
  })

  it('accuracy is null when nothing was fired, not zero', () => {
    expect(match(() => {}).A.accuracy).toBe(null)
  })
})

describe('failure timeline', () => {
  const part = (id, name, extra = {}) => ({ id, name, role: 'armor', damage: 50, ...extra })

  it('records breaks in order with timestamps', () => {
    const tel = match((a) => {
      a.onPartDetached('A', part('p2', 'Left wheel'), 42)
      a.onPartDetached('A', part('p1', 'Rear plate'), 18)
    })
    const breaks = tel.A.timeline.filter(e => e.kind === 'broke')
    expect(breaks.map(e => e.t)).toEqual([18, 42])
    expect(tel.A.firstBreakAt).toBe(18)      // the EARLIEST break, whatever order it was reported in
  })

  it('logs a part being damaged only once', () => {
    const tel = match((a) => {
      a.onPartDamage('A', part('p1', 'Plate'), 5)
      a.onPartDamage('A', part('p1', 'Plate'), 9)
      a.onPartDamage('A', part('p1', 'Plate'), 12)
    })
    expect(tel.A.timeline.filter(e => e.kind === 'damaged')).toHaveLength(1)
  })

  it('ranks the worst-hit parts', () => {
    const tel = match((a) => {
      a.onPartDamage('A', part('p1', 'Plate', { damage: 20 }), 1)
      a.onPartDamage('A', part('p2', 'Motor', { damage: 90 }), 2)
      a.onPartDamage('A', part('p3', 'Board', { damage: 55 }), 3)
    })
    expect(tel.A.worstParts.map(p => p.name)).toEqual(['Motor', 'Board', 'Plate'])
  })

  it('counts the events that shape a fight', () => {
    const tel = match((a) => {
      a.onOverheat('A', 1); a.onOverheat('A', 2)
      a.onTipOver('A', 3); a.onFlip('A', 4); a.onStagger('A', 5)
    })
    expect(tel.A.overheats).toBe(2)
    expect(tel.A.tipOvers).toBe(1)
    expect(tel.A.flips).toBe(1)
    expect(tel.A.staggers).toBe(1)
  })

  // A long fight must not produce an unbounded log.
  it('caps the timeline', () => {
    const tel = match((a) => { for (let i = 0; i < 200; i++) a.onOverheat('A', i) })
    expect(tel.A.timeline.length).toBeLessThanOrEqual(40)
  })

  it('formats timestamps as mm:ss', () => {
    expect(fmtT(0)).toBe('0:00')
    expect(fmtT(42)).toBe('0:42')
    expect(fmtT(125)).toBe('2:05')
  })
})

describe('engineering tips', () => {
  const tipsFor = (tel, stats, armor, ctx = {}) => engineeringTips(tel, stats, armor, { seconds: 60, ...ctx })
  const titles = (t) => t.map(x => x.title).join(' | ')

  it('names the side that took the beating, and whether it is plated', () => {
    const tel = match((a) => { a.onDamage('A', ...hit('rear', 80), 1); a.onDamage('A', ...hit('front', 20), 2) }).A
    const bare = tipsFor(tel, null, { sides: { rear: { plates: 0 } } })
    expect(titles(bare)).toMatch(/rear took 80%/i)
    expect(bare[0].body).toMatch(/bare|bolt a plate/i)

    const plated = tipsFor(tel, null, { sides: { rear: { plates: 2 } } })
    expect(plated[0].body).toMatch(/tougher material|turn faster/i)
  })

  it('stays quiet when damage was spread evenly', () => {
    const tel = match((a) => {
      a.onDamage('A', ...hit('rear', 25), 1); a.onDamage('A', ...hit('front', 25), 2)
      a.onDamage('A', ...hit('left', 25), 3); a.onDamage('A', ...hit('right', 25), 4)
    }).A
    expect(titles(tipsFor(tel, null, null))).not.toMatch(/took \d+% of the damage/i)
  })

  // The advice has to change with the cause, or it is just a slogan.
  it('blames a high centre of mass only when the mass IS high', () => {
    const tel = match((a) => { a.onTipOver('A', 1); a.onTipOver('A', 2) }).A
    expect(tipsFor(tel, { comFrac: 0.8 }, null)[0].body).toMatch(/centre of mass|low and wide/i)
    expect(tipsFor(tel, { comFrac: 0.2 }, null)[0].body).toMatch(/wheelbase|corner less/i)
  })

  it('does not mention tipping after a single tip', () => {
    const tel = match((a) => a.onTipOver('A', 1)).A
    expect(titles(tipsFor(tel, null, null))).not.toMatch(/tipped over/i)
  })

  it('calls out a critical part differently from a plate', () => {
    const plate = match((a) => a.onPartDetached('A', { id: 'p', name: 'Plate', damage: 9 }, 42)).A
    expect(tipsFor(plate, null, null).find(t => /broke off/i.test(t.title)).body).toMatch(/further inside|plate in front/i)

    const brain = match((a) => a.onPartDetached('A', { id: 'b', name: 'Board', damage: 9, critical: 'controller' }, 30)).A
    expect(tipsFor(brain, null, null).find(t => /broke off/i.test(t.title)).body).toMatch(/critical|out of the fight/i)
  })

  it('flags never firing, and poor accuracy', () => {
    expect(titles(tipsFor(makeBattleTelemetry(), null, null))).toMatch(/never fired/i)
    const miss = match((a) => { for (let i = 0; i < 40; i++) a.onFire('A'); a.onDamage('B', ...hit('front', 5), 1) }).A
    expect(titles(tipsFor(miss, null, null))).toMatch(/shots landed/i)
  })

  it('notices a robot with no drivetrain', () => {
    expect(titles(tipsFor(makeBattleTelemetry(), { drive: { wheels: 0 } }, null))).toMatch(/no wheels or motors/i)
  })

  // Never leave a player with an empty report.
  it('always says something, win or lose', () => {
    const clean = makeBattleTelemetry()
    clean.shots = 5
    const won = tipsFor(clean, { drive: { wheels: 4 } }, null, { won: true, seconds: 10 })
    expect(won.length).toBeGreaterThan(0)
    const lost = tipsFor(clean, { drive: { wheels: 4 } }, null, { won: false, seconds: 10 })
    expect(lost.length).toBeGreaterThan(0)
    expect(won[0].title).not.toBe(lost[0].title)
  })
})

describe('the one-line tip on the result screen', () => {
  const tips = [
    { level: 'high', key: 'no-shots', fix: 'shots' },
    { level: 'mid', fix: 'bursts' },
    { level: 'high', fix: 'plate' },
  ]
  it('takes the most serious fix', () => {
    expect(nextStep(tips, { armed: true })).toBe('plate')
  })
  it('does not say a contact weapon never fired', () => {
    expect(nextStep([tips[0]], { armed: true, won: true })).toMatch(/harder opponent/)
  })
  it('never offers a harder opponent after the hardest, nor claims nothing broke when parts were lost', () => {
    expect(nextStep([], { won: true, hardest: true })).not.toMatch(/harder opponent/)
    for (const hardest of [false, true]) expect(nextStep([], { won: true, partsLost: 2, hardest })).not.toMatch(/Nothing broke/)
  })
  it('asks for a weapon or wheels before anything else', () => {
    expect(nextStep(tips, { armed: false })).toMatch(/Add a weapon/)
    expect(nextStep([...tips, { level: 'mid', key: 'no-wheels', fix: 'wheels' }], { armed: false })).toBe('wheels')
  })
  it('still says something when there is no report', () => {
    expect(nextStep(undefined, { armed: true, won: false })).toMatch(/armour/)
  })
})
