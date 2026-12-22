// Stage 3 of the Battle Robots build: mounts each robot's catalogue weapon.
//
//   node tools/presets/make-battle-robots.mjs
//   node tools/presets/upgrade-drivetrain.mjs
//   node tools/presets/upgrade-battle-robots.cjs [slug]      (needs `npm run dev`)
//
// Runs the editor's OWN "Add to robot" (mergePresetIntoScene + mountFrameFor) in a real
// browser, so the weapon parts are tagged (weaponId / weaponAssembly / weaponPart) and
// bonded exactly as when a player mounts one. The body's primitive stand-in for the weapon
// is removed first. The result is saved with the editor's own buildProjectSnapshot.
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')

const base = process.env.BASE || 'http://localhost:5173/Imaginarium/'
const DIR = path.join(__dirname, '..', '..', 'public', 'presets')

// slug -> { weapon id, preset file, body parts the catalogue weapon replaces }
const PLAN = {
  'wedge':              { id: 'hammer',                file: 'model-hammer',                  drop: [] },
  'vertical-spinner':   { id: 'vertical-spinner',      file: 'model-vertical-spinner',        drop: [/disc support|Spinner disc|Disc axle|Disc centre cap|disc tooth/i] },
  'horizontal-spinner': { id: 'horizontal-bar-spinner', file: 'model-horizontal-bar-spinner', drop: [/Spinner mount|Spinner shaft|Spinner bar|bar tip|Bar cap/i] },
  'lifter':             { id: 'lifter-forks',          file: 'model-lifter-forks',            drop: [/fork|lift arm|pivot bracket|Arm pivot/i] },
  'flipper':            { id: 'flipper',               file: 'model-flipper',                 drop: [/Flipper plate|Flipper hinge|hinge block|support sleeve|support rod|Front lip/i] },
  'drum':               { id: 'drum-spinner',          file: 'model-drum-spinner',            drop: [/drum cheek|^Drum$|Drum axle|Drum tooth/i] },
  'tracked':            { id: 'crusher-jaw',           file: 'model-crusher-jaw',             drop: [] },
  'four-wheel':         { id: 'eggbeater',             file: 'model-eggbeater',               drop: [] },
}

;(async () => {
  const only = process.argv[2]
  let browser
  for (const ch of ['msedge', 'chrome']) { try { browser = await chromium.launch({ channel: ch }); break } catch {} }
  if (!browser) browser = await chromium.launch()
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage()
  page.on('pageerror', e => console.log('[pageerror]', e.message.slice(0, 200)))
  await page.goto(base, { waitUntil: 'networkidle' }); await page.waitForTimeout(1500)

  for (const [slug, plan] of Object.entries(PLAN)) {
    if (only && only !== slug) continue
    const file = path.join(DIR, `battle-robot-${slug}.json`)
    const body = JSON.parse(fs.readFileSync(file, 'utf8'))
    // always rebuild from the unarmed body: strip a weapon left by an earlier run
    const dropRes = plan.drop.map(r => r.source)
    const out = await page.evaluate(async ({ base, body, plan, dropRes }) => {
      const urls = performance.getEntriesByType('resource').map(e => e.name)
      const mod = (p) => import(urls.find(u => u.includes(p)) ?? base + p)
      const { useSceneStore } = await mod('src/stores/sceneStore.js')
      const { useRigidStore } = await mod('src/stores/rigidStore.js')
      const { useElectronicsStore } = await mod('src/stores/electronicsStore.js')
      const { mergePresetIntoScene } = await mod('src/utils/mergePreset.js')
      const { mountFrameFor } = await mod('src/utils/weaponMount.js')
      const { buildProjectSnapshot } = await mod('src/utils/helpers.js')

      // the body, minus any weapon an earlier run mounted and minus the stand-in parts
      const drop = dropRes.map(s => new RegExp(s, 'i'))
      const gone = new Set(body.objects.filter(o => o.weaponAssembly || o.weaponId || drop.some(r => r.test(o.name))).map(o => o.id))
      body.objects = body.objects.filter(o => !gone.has(o.id))
      for (const [k, b] of Object.entries(body.rigid.bonds)) if (gone.has(b.childId) || gone.has(b.parentId)) delete body.rigid.bonds[k]

      window.dispatchEvent(new CustomEvent('constructa:load-project', { detail: body }))
      await new Promise(r => setTimeout(r, 3500))
      const root = useSceneStore.getState().objects[0].id
      const data = await (await fetch(`${base}presets/weapons/${plan.file}.json`, { cache: 'no-cache' })).json()
      const res = mergePresetIntoScene(data, { targetRootId: root, label: plan.id, weaponId: plan.id, mountFrame: mountFrameFor(root) })
      if (!res.ok) return { error: res.reason }
      await new Promise(r => setTimeout(r, 1500))
      const snap = buildProjectSnapshot(useSceneStore.getState(), useElectronicsStore.getState())
      return { snap, warnings: res.warnings, mounted: res.mounted, parts: res.parts }
    }, { base, body, plan, dropRes })
    if (out.error) { console.log(slug, 'FAILED:', out.error); continue }
    const snap = out.snap
    snap.name = body.name; snap.projectId = body.projectId
    snap.objects.forEach(o => { if (o.metadata) { o.metadata.createdAt = '2026-12-21T00:00:00.000Z'; o.metadata.updatedAt = '2026-12-21T00:00:00.000Z' } })
    snap.created = snap.modified = '2026-12-21T00:00:00.000Z'
    fs.writeFileSync(file, JSON.stringify(snap, null, 2) + '\n')
    console.log(slug, '->', snap.objects.length, 'parts, weapon', plan.id, 'x' + out.parts, 'mounted', out.mounted, (out.warnings || []).join('; '))
  }
  await browser.close()
})()
