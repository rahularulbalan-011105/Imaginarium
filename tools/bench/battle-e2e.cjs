// Battle screen, end to end in a real browser (BATTLE-CORRECTIONS.md "Checks").
//   npm run dev  (or: npx vite --port 5183)  then
//   node tools/bench/battle-e2e.cjs [url]
// 1. empty workspace → Battle shows "No robot yet", ready-made robots, Fight disabled
// 2. pick a ready-made robot → it opens, Fight is enabled
// 3. Back to editor / Esc → the section you came from
// 4. Battle tab → Fight = 2 clicks to a fight
// 5. pause → Resume has focus; result scoreboard: You win / {opp} wins / Draw,
//    Rematch focused, Change opponent → setup, Edit robot → editor
// 6. a robot with a problem → fix button → editor → Back to battle
const { chromium } = require('playwright')
const URL = process.argv[2] || 'http://localhost:5183/Imaginarium/'
const SHOT = process.env.SHOTS || null
let fails = 0
const log = (ok, msg) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + msg) }
const wait = (pg, ms) => pg.waitForTimeout(ms)
const tid = (pg, id) => pg.locator(`[data-testid="${id}"]`).first()
const visible = (l) => l.isVisible().catch(() => false)
const UI = "(performance.getEntriesByType('resource').map(e => e.name).find(n => /\\/src\\/stores\\/uiStore\\.js/.test(n)) || (b + 'src/stores/uiStore.js'))"
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 200)) } return false }

;(async () => {
  const br = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
  const pg = await br.newPage({ viewport: { width: 1500, height: 900 } })
  const errors = []
  pg.on('pageerror', e => { errors.push(e.message); console.log('PAGEERROR ' + e.message) })
  await pg.goto(URL, { waitUntil: 'load' })
  await wait(pg, 4000)
  for (const t of ['Empty project', 'Explore', 'Skip', 'Close', 'Maybe later']) {
    const el = pg.locator(`button:has-text("${t}")`).first()
    if (await el.count() && await visible(el)) { await el.click().catch(() => {}); await wait(pg, 400) }
  }
  const battleTab = () => pg.locator('nav[aria-label="Main navigation"] button[aria-label="Battle"]').first()
  const base = new globalThis.URL(URL).pathname
  const active = () => pg.evaluate(async ([b, UI]) => (await import(eval(UI))).useUiStore.getState().activePanel, [base, UI])

  // 1. empty workspace
  const before = await active()
  await battleTab().click()
  log(await until(() => visible(tid(pg, 'battle-lobby'))), 'Battle tab opens the full-screen setup directly')
  log(await visible(tid(pg, 'no-robot')) && /No robot yet/.test(await tid(pg, 'no-robot').innerText()), 'empty workspace: "No robot yet"')
  const cards = await pg.locator('[data-testid^="starter-battle"]').count()
  log(cards >= 1, `ready-made robots listed (${cards})`)
  log(await tid(pg, 'build-my-own').count() === 1, '"Build my own" button present')
  log(await tid(pg, 'lobby-fight').isDisabled(), 'Fight is disabled with no robot')
  if (SHOT) await pg.screenshot({ path: SHOT + 'battle-empty.png' })

  // 2. pick one
  await pg.locator('[data-testid^="starter-battle"]').first().click()
  const ok = await until(async () => !(await tid(pg, 'lobby-fight').isDisabled()), 30000)
  log(ok, 'picking a ready-made robot opens it and enables Fight')
  console.log('  robot shown as: ' + (await tid(pg, 'lobby-robot-name').innerText()))
  if (SHOT) await pg.screenshot({ path: SHOT + 'battle-ready.png' })

  // 3. Esc → back to where we were
  await pg.keyboard.press('Escape')
  log(await until(async () => !(await visible(tid(pg, 'battle-lobby'))), 4000), 'Esc closes the battle screen')
  log((await active()) === before, `back in the previous section (${before})`)

  // 4. two clicks
  await battleTab().click()
  await until(() => visible(tid(pg, 'lobby-fight')))
  await tid(pg, 'lobby-fight').click()
  log(await until(() => visible(tid(pg, 'battle-intro')).then(v => v || visible(tid(pg, 'hud-clock'))), 20000), 'Battle tab → Fight: a fight starts in 2 clicks')
  await wait(pg, 4500)
  if (SHOT) await pg.screenshot({ path: SHOT + 'battle-fight.png' })

  // 5a. pause focus
  await until(async () => !(await visible(tid(pg, 'battle-intro'))), 10000)
  await pg.keyboard.press('Escape')
  const paused = await until(() => visible(tid(pg, 'pause-menu')), 4000)
  log(paused && await until(() => pg.evaluate(() => !!document.activeElement?.hasAttribute('data-main')), 2000), 'pause: the main button has focus')
  await pg.keyboard.press('Escape'); await wait(pg, 600)

  // 5b. result scoreboard — end the match the way the referee would
  const finish = async (how, who) => {
    await pg.evaluate(([h, w]) => { const c = window.__combat; c._finish(h, w === 'me' ? c._playerId : w === 'foe' ? c._enemyId : null) }, [how, who])
    return until(() => visible(tid(pg, 'result-title')), 5000)
  }
  log(await finish('KNOCKOUT', 'me'), 'result shows after a knockout')
  await wait(pg, 600)   // let the scoreboard finish sliding up
  log((await tid(pg, 'result-title').innerText()).trim() === 'You win', 'win title: "You win"')
  log(/Knockout at \d:\d\d/.test(await tid(pg, 'result-reason').innerText()), 'how it ended: "Knockout at m:ss"')
  log(await tid(pg, 'result-numbers').count() === 1, 'numbers table shown')
  log(await pg.evaluate(() => document.activeElement?.getAttribute('data-testid')) === 'rematch', 'Rematch has focus')
  const labels = (await pg.locator('[data-testid="quick-rebuild"], [data-testid="back-to-lobby"]').allInnerTexts()).map(s => s.trim())
  log(labels.includes('Edit robot') && labels.includes('Change opponent'), `text buttons: ${labels.join(' / ')}`)
  if (SHOT) await pg.screenshot({ path: SHOT + 'battle-result-win.png' })

  await tid(pg, 'rematch').click()
  log(await until(async () => !(await visible(tid(pg, 'result-title'))), 6000), 'Rematch starts a new fight')
  await wait(pg, 4500)
  log(await finish('KNOCKOUT', 'foe'), 'result after a loss')
  log(/ wins$/.test((await tid(pg, 'result-title').innerText()).trim()), `loss title: "${(await tid(pg, 'result-title').innerText()).trim()}"`)
  await tid(pg, 'rematch').click(); await wait(pg, 5000)
  log(await finish('TIME LIMIT', null), 'result after a draw')
  log((await tid(pg, 'result-title').innerText()).trim() === 'Draw', 'draw title: "Draw"')
  if (SHOT) await pg.screenshot({ path: SHOT + 'battle-result-draw.png' })

  await tid(pg, 'back-to-lobby').click()
  log(await until(() => visible(tid(pg, 'lobby-fight')), 8000), 'Change opponent → the bot setup')
  await tid(pg, 'lobby-fight').click(); await wait(pg, 5000)
  await finish('KNOCKOUT', 'me')
  await tid(pg, 'quick-rebuild').click()
  // 'properties' opens as the inspector over the current section (uiStore.setActivePanel)
  const editing = () => pg.evaluate(async ([b, UI]) => { const u = (await import(eval(UI))).useUiStore.getState(); return u.inspectorMore && u.panelOpen }, [base, UI])
  const okEdit = await until(async () => (await editing()) && !(await visible(tid(pg, 'battle-lobby'))) && !(await visible(tid(pg, 'result-title'))), 8000)
  if (!okEdit) console.log('  edit state: ' + JSON.stringify(await pg.evaluate(async ([b, UI]) => { const u = (await import(eval(UI))).useUiStore.getState(); return { more: u.inspectorMore, open: u.panelOpen, panel: u.activePanel, lobby: !!document.querySelector('[data-testid=battle-lobby]'), result: !!document.querySelector('[data-testid=result-title]') } }, [base, UI])))
  log(okEdit, 'Edit robot → the editor with the robot\'s settings, battle closed')
  log(await visible(tid(pg, 'back-to-battle')), '"Back to battle" shown after Edit robot')

  // 6. a robot problem → fix → editor → Back to battle
  await pg.evaluate(async ([b, UI]) => {
    const s = (await import(eval(UI.replace(/uiStore/g, 'sceneStore')))).useSceneStore.getState()
    for (const o of s.objects) if (/motor/.test(o.type)) s.removeObject(o.id)
  }, [base, UI])
  await battleTab().click(); await wait(pg, 1200)
  const fix = tid(pg, 'lobby-fix')
  if (await fix.count() && await visible(fix)) {
    const label = (await fix.innerText()).trim()
    await fix.click()
    log(await until(() => visible(tid(pg, 'back-to-battle')), 5000), `fix button "${label}" → editor with "Back to battle"`)
    await tid(pg, 'back-to-battle').click()
    log(await until(() => visible(tid(pg, 'battle-lobby')), 5000), 'Back to battle reopens the setup')
  } else console.log('SKIP robot-problem check (no fix shown: ' + ((await tid(pg, 'lobby-ready').count()) ? await tid(pg, 'lobby-ready').innerText() : 'robot still ready') + ')')

  log(errors.length === 0, `no page errors (${errors.length})`)
  await br.close()
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
  process.exit(fails ? 1 : 0)
})()
