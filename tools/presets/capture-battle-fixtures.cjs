// Writes tests/net/fixtures/battle-robots/<slug>.json: exactly what the browser sends
// for each Battle Robots starter (serializeRobot + the measured body). Run it after a
// starter changes. It also prints the readiness gate's verdict on each one.
//
//   npm run dev                                   (must be running)
//   node tools/presets/capture-battle-fixtures.cjs [slug]
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')

const base = process.env.BASE || 'http://localhost:5173/Imaginarium/'
const OUT = path.join(__dirname, '..', '..', 'tests', 'net', 'fixtures', 'battle-robots')
const SLUGS = ['wedge', 'vertical-spinner', 'horizontal-spinner', 'lifter', 'flipper', 'drum', 'tracked', 'four-wheel']

;(async () => {
  let browser
  for (const ch of ['msedge', 'chrome']) { try { browser = await chromium.launch({ channel: ch }); break } catch {} }
  if (!browser) browser = await chromium.launch()
  let bad = 0
  for (const slug of SLUGS.filter(s => !process.argv[2] || s === process.argv[2])) {
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage()
    page.on('pageerror', e => console.log('[pageerror]', e.message.slice(0, 200)))
    await page.goto(base, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1500)
    const out = await page.evaluate(async ({ base, slug }) => {
      const urls = performance.getEntriesByType('resource').map(e => e.name)
      const mod = (p) => import(urls.find(u => u.includes(p)) ?? base + p)
      const data = await (await fetch(`${base}presets/battle-robot-${slug}.json`, { cache: 'no-cache' })).json()
      window.dispatchEvent(new CustomEvent('constructa:load-project', { detail: data }))
      await new Promise(r => setTimeout(r, 4500))
      const { useSceneStore } = await mod('src/stores/sceneStore.js')
      const { assessRobot } = await mod('src/combat/arenaReadiness.js')
      const { serializeRobot } = await mod('src/net/serializeRobot.js')
      const { combatManager } = await mod('src/managers/CombatManager.js')
      const root = useSceneStore.getState().objects[0].id
      const a = assessRobot(root), payload = serializeRobot(root)
      payload.body = combatManager.describeBody(root)
      return { payload, level: a.level, issues: a.issues.map(i => `${i.level}: ${i.msg}`), parts: a.fairness.parts, objects: a.fairness.objects, weapons: a.fairness.weapons, wheels: a.fairness.wheels, motors: a.fairness.motors, mass: +a.fairness.mass.toFixed(1) }
    }, { base, slug })
    const { payload, ...verdict } = out
    if (verdict.level === 'invalid') bad++
    else fs.writeFileSync(path.join(OUT, `${slug}.json`), JSON.stringify(payload))
    console.log(slug, JSON.stringify(verdict))
    await page.close()
  }
  await browser.close()
  process.exit(bad ? 1 : 0)
})()
