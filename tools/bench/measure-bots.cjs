// Measures the stock bots the way the lobby measures your robot (assessRobot →
// rateRobot), so the opponent card can show the same numbers. Paste the output
// into FOE_NUMBERS in src/combat/opponentDesigns.js.
//   npm run dev  then  node tools/bench/measure-bots.cjs [url]
const { chromium } = require('playwright')
const URL = process.argv[2] || 'http://localhost:5183/Imaginarium/'
;(async () => {
  const br = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
  const pg = await br.newPage()
  await pg.goto(URL, { waitUntil: 'load' }); await pg.waitForTimeout(4000)
  const out = await pg.evaluate(async (base) => {
    const im = (p) => import(base + p)
    const { spawnStockOpponent, removeStockOpponent } = await im('src/combat/stockOpponent.js')
    const { assessRobot } = await im('src/combat/arenaReadiness.js')
    const { rateRobot } = await im('src/combat/robotRating.js')
    const { foeFor } = await im('src/combat/opponentDesigns.js')
    const res = {}
    for (const d of ['easy', 'normal', 'hard']) {
      const { rootId, ids } = await spawnStockOpponent(foeFor(d))
      await new Promise(r => setTimeout(r, 300))
      const a = assessRobot(rootId), n = rateRobot(a, a.armor).numbers
      res[foeFor(d)] = { speed: Math.round(n.topSpeed), damage: Math.round(n.damagePerSecond), weight: +n.mass.toFixed(1) }
      removeStockOpponent(ids)
    }
    return res
  }, new globalThis.URL(URL).pathname)
  console.log(JSON.stringify(out))
  await br.close()
})()
