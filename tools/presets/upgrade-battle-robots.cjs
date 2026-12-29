// Stage 3 of the Battle Robots build: mounts each robot's catalogue weapons and
// tags its chassis with its stat profile (src/combat/battleProfiles.js).
//
//   node tools/presets/make-battle-robots.mjs
//   node tools/presets/upgrade-drivetrain.mjs
//   node tools/presets/upgrade-battle-robots.cjs [slug]      (needs `npm run dev`)
//   node tools/presets/merge-tracked.mjs                      (stage 4, after the tracked bot is rebuilt)
//   node tools/presets/slim-battle-robots.mjs                 (stage 5: at most 24 objects each)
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

// slug -> catalogue weapons, each with where it goes (see `place` in mergePreset.js:
// at front | deck | rear, x/y/z offset in the robot's frame, yaw). `scale` is the
// import scale (the default is 0.5). Two each: that is the Standard weapon limit
// (src/combat/fairnessRules.js), so a third would keep the robot out of a battle.
const front = (id, o = {}) => ({ id, at: 'front', ...o })
const deck = (id, o = {}) => ({ id, at: 'deck', ...o })
const rear = (id, o = {}) => ({ id, at: 'rear', ...o })
const PLAN = {
  'wedge':              [front('lifter-forks'), deck('crusher-jaw', { z: 4.5 })],
  'vertical-spinner':   [front('vertical-spinner'), deck('hammer-saw', { z: -0.9 })],
  'horizontal-spinner': [deck('horizontal-bar-spinner'), rear('horizontal-disc-spinner')],
  'lifter':             [front('lifter-forks'), deck('hammer', { z: 3.2 })],
  'flipper':            [front('flipper'), deck('pickaxe-sting', { z: 2.8 })],
  'drum':               [front('drum-spinner', { x: -2.1 }), front('eggbeater', { x: 2.5 })], // side by side
  'tracked':            [front('lifter-forks'), deck('hammer', { z: 3.5 })],
  'four-wheel':         [front('eggbeater'), rear('grabber-claws')],
}
// The primitive stand-ins for weapons: the catalogue models replace them.
const DROP = {
  'vertical-spinner':   [/disc support|Spinner disc|Disc axle|Disc centre cap|disc tooth/i],
  'horizontal-spinner': [/Spinner mount|Spinner shaft|Spinner bar|bar tip|Bar cap/i],
  'lifter':             [/fork|lift arm|pivot bracket|Arm pivot/i],
  'flipper':            [/Flipper plate|Flipper hinge|hinge block|support sleeve|support rod|Front lip/i],
  'drum':               [/drum cheek|^Drum$|Drum axle|Drum tooth/i],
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
    if (only && !only.split(',').includes(slug)) continue
    const file = path.join(DIR, `battle-robot-${slug}.json`)
    const body = JSON.parse(fs.readFileSync(file, 'utf8'))
    // always rebuild from the unarmed body: strip weapons left by an earlier run
    const dropRes = (DROP[slug] || []).map(r => r.source)
    const out = await page.evaluate(async ({ base, body, plan, dropRes, slug }) => {
      const urls = performance.getEntriesByType('resource').map(e => e.name)
      const mod = (p) => import(urls.find(u => u.includes(p)) ?? base + p)
      const { useSceneStore } = await mod('src/stores/sceneStore.js')
      const { useRigidStore } = await mod('src/stores/rigidStore.js')
      const { useElectronicsStore } = await mod('src/stores/electronicsStore.js')
      const { mergePresetIntoScene } = await mod('src/utils/mergePreset.js')
      const { mountFrameFor } = await mod('src/utils/weaponMount.js')
      const { buildProjectSnapshot } = await mod('src/utils/helpers.js')
      const { weaponById } = await mod('src/combat/weaponCatalogue.js')

      // the body, minus any weapon an earlier run mounted and minus the stand-in parts
      const drop = dropRes.map(s => new RegExp(s, 'i'))
      const gone = new Set(body.objects.filter(o => o.weaponAssembly || o.weaponId || drop.some(r => r.test(o.name))).map(o => o.id))
      body.objects = body.objects.filter(o => !gone.has(o.id))
      for (const [k, b] of Object.entries(body.rigid.bonds)) if (gone.has(b.childId) || gone.has(b.parentId)) delete body.rigid.bonds[k]
      body.objects[0].battleProfile = slug

      window.dispatchEvent(new CustomEvent('constructa:load-project', { detail: body }))
      await new Promise(r => setTimeout(r, 3500))
      const root = useSceneStore.getState().objects[0].id
      const done = []
      for (const w of plan) {
        const file = weaponById(w.id).model.file   // the library's own model
        const data = await (await fetch(`${base}presets/${file}.json`, { cache: 'no-cache' })).json()
        const { id, scale, ...place } = w
        const res = mergePresetIntoScene(data, { targetRootId: root, label: weaponById(id).name, weaponId: id, mountFrame: mountFrameFor(root), place, scale })
        if (!res.ok || !res.mounted) return { error: `${id}: ${res.reason || 'not mounted'}` }
        done.push(`${id} x${res.parts}`)
        await new Promise(r => setTimeout(r, 1200))
      }
      const snap = buildProjectSnapshot(useSceneStore.getState(), useElectronicsStore.getState())
      return { snap, done }
    }, { base, body, plan, dropRes, slug })
    if (out.error) { console.log(slug, 'FAILED:', out.error); continue }
    const snap = out.snap
    snap.name = body.name; snap.projectId = body.projectId
    snap.objects.forEach(o => { if (o.metadata) { o.metadata.createdAt = '2026-12-21T00:00:00.000Z'; o.metadata.updatedAt = '2026-12-21T00:00:00.000Z' } })
    snap.created = snap.modified = '2026-12-21T00:00:00.000Z'
    fs.writeFileSync(file, JSON.stringify(snap, null, 2) + '\n')
    console.log(slug, '->', snap.objects.length, 'parts:', out.done.join(', '))
  }
  await browser.close()
})()
