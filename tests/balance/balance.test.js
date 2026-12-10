import { describe, it, expect } from 'vitest'
import { play, robot, WEAPONS } from './harness.js'

// The long report: every weapon against every other, every material, all three
// modes. Off by default (minutes); BALANCE=1 turns it on.
const LONG = !!process.env.BALANCE

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0 }

describe.runIf(LONG)('balance report', () => {
  it('measures match lengths', async () => {
    const rows = []
    const add = async (label, a, b, mode) => {
      const r = await play(a, b, { mode })
      rows.push({ label, mode, ...r, m: undefined })
      console.log(`${label.padEnd(42)} ${mode.padEnd(16)} ${String(r.seconds).padStart(6)} s  ${String(r.method).padEnd(10)} winner ${r.winner ?? '-'}  dmg A ${r.damage.A}/${r.hp0.A} B ${r.damage.B}/${r.hp0.B}  first ${r.firstDamageAt}  hits ${r.hits}  parts ${r.partsLost}  weapons ${r.weaponsLost}`)
    }
    const mats = ['plastic', 'aluminium', 'iron']
    for (const mode of ['KNOCKOUT_ONLY', 'COMBINED', 'PIT_ELIMINATION']) {
      for (const w of WEAPONS) await add(`${w} v hammer`, robot({ name: 'A', weapon: w, plates: 2 }), robot({ name: 'B', weapon: 'hammer', plates: 2 }), mode)
      for (const ma of mats) for (const mb of mats) await add(`spinner ${ma} v drum ${mb}`, robot({ name: 'A', weapon: 'vertical-spinner', material: ma, plates: 2 }), robot({ name: 'B', weapon: 'drum-spinner', material: mb, plates: 2 }), mode)
      await add('flipper v lifter-forks', robot({ name: 'A', weapon: 'flipper', plates: 2 }), robot({ name: 'B', weapon: 'lifter-forks', plates: 2 }), mode)
      await add('heavy armour v bare', robot({ name: 'A', weapon: 'vertical-spinner', plates: 4, material: 'iron' }), robot({ name: 'B', weapon: 'vertical-spinner', plates: 0, material: 'plastic' }), mode)
    }
    for (const mode of ['KNOCKOUT_ONLY', 'COMBINED', 'PIT_ELIMINATION']) {
      const s = rows.filter(r => r.mode === mode).map(r => r.seconds)
      console.log(`${mode}: n ${s.length}  mean ${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1)} s  median ${median(s)} s  <60 s ${s.filter(x => x < 60).length}  ≥90 s ${s.filter(x => x >= 90).length}`)
    }
    expect(rows.length).toBeGreaterThan(0)
  }, 3600000)
})
