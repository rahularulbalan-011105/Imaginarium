import { describe, it, expect } from 'vitest'
import { roundRobin, BATTLE_ROBOTS } from './roundRobin.js'

// Every Battle Robot against every other one, 10 times each, on the battle server's own
// simulation (BATTLE-ROBOTS.md, correction 1). The aim: the best (Tracked) wins about
// 70% of its fights and the worst (Wedge) about 20%, with the rest in between.
// Off by default (minutes); BALANCE=1 turns it on. RR_MODE picks the mode
// (COMBINED = the Pit Arena, KNOCKOUT_ONLY = The Cage), RR_GAMES the games per pairing.
const LONG = !!process.env.BALANCE

describe.runIf(LONG)('Battle Robots round-robin', () => {
  it('ranks the best and the worst where they belong', async () => {
    const mode = process.env.RR_MODE || 'COMBINED', games = +(process.env.RR_GAMES || 10)
    const table = await roundRobin({ games, mode, log: process.env.RR_LOG ? console.log : null })
    const pct = (x) => `${Math.round(x * 100)}%`.padStart(4)
    console.log(`\n${mode}, ${games} games per pairing\n${'robot'.padEnd(20)} win  W   L   D   ` + BATTLE_ROBOTS.map((r) => r.slice(0, 6).padStart(7)).join(''))
    for (const r of BATTLE_ROBOTS) {
      const t = table[r]
      console.log(`${r.padEnd(20)} ${pct(t.winRate)} ${String(t.wins).padStart(3)} ${String(t.losses).padStart(3)} ${String(t.draws).padStart(3)}   ` +
        BATTLE_ROBOTS.map((o) => (o === r ? '     - ' : `${t.vs[o].w}-${t.vs[o].l}-${t.vs[o].d}`.padStart(7))).join(''))
    }
    const rate = (r) => table[r].winRate
    expect(rate('tracked')).toBeGreaterThanOrEqual(0.55)
    expect(rate('tracked')).toBeLessThanOrEqual(0.85)             // the best is not unbeatable
    expect(rate('wedge')).toBeLessThanOrEqual(0.3)
    for (const r of BATTLE_ROBOTS) if (r !== 'tracked') expect(rate(r), r).toBeLessThanOrEqual(rate('tracked'))
    for (const r of BATTLE_ROBOTS) if (r !== 'wedge') expect(rate(r), r).toBeGreaterThanOrEqual(rate('wedge'))
  }, 7200000)
})
