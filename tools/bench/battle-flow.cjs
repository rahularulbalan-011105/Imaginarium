// Battle flow in a real browser: Battle tab → Fight is 2 clicks, ready-made
// robots on an empty workspace, fix button + Back to battle, result buttons.
//
//   npm run dev                          (in another terminal; it must be a development
//                                         build, the fights use window.__combat)
//   node tools/bench/battle-flow.cjs     [url] [setup|fight|endings|leave|all] [folder for screenshots]
//
// The parts do not depend on each other. A small computer runs them best one at a time.
const { chromium } = require('playwright')
const path = require('path')
const URL = process.argv[2] || 'http://localhost:5173/Imaginarium/'
const PART = process.argv[3] || 'all', SHOTS = process.argv[4]
let failed = 0
const log = (ok, what) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`) }

async function part(name) {
  const opts = { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] }
  // Playwright's own browser, else the Chrome or Edge that is installed.
  const browser = await chromium.launch(opts).catch(() => chromium.launch({ ...opts, channel: 'chrome' })).catch(() => chromium.launch({ ...opts, channel: 'msedge' }))
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } })
  // a returning visitor: no welcome card or tour over the editor
  await ctx.addInitScript(() => { localStorage.setItem('arena.fx', JSON.stringify({ shake: 0, audio: false, cinematics: false, reducedMotion: true })); localStorage.setItem('tinkerbot.welcomeSeen.v1', '1') })
  const pg = await ctx.newPage()
  pg.setDefaultTimeout(12000)
  const errors = []
  pg.on('pageerror', (e) => errors.push(e.message))
  const id = (t) => pg.getByTestId(t)
  const shot = (n) => SHOTS && pg.screenshot({ path: path.join(SHOTS, `${n}.png`) })
  const visible = (t, timeout = 20000) => id(t).waitFor({ timeout }).then(() => true, () => false)
  const gone = (t, timeout = 20000) => id(t).waitFor({ state: 'detached', timeout }).then(() => true, () => false)
  const focused = (t) => pg.evaluate((q) => document.activeElement?.getAttribute('data-testid') === q, t)
  const rail = () => pg.locator('[data-tour="nav-battle"]')

  await pg.goto(URL)
  await rail().waitFor({ timeout: 60000 })
  await shot('00-editor')

  if (name === 'setup') {
  // empty workspace
  await pg.locator('[data-tour="nav-elec"]').click()
  await rail().click()
  log(await visible('ready-robots'), 'empty workspace: ready-made robots are offered')
  log(await id('build-my-own').isVisible(), 'empty workspace: "Build my own" is there')
  log(await id('lobby-fight').isDisabled(), 'empty workspace: Fight is disabled')
  await pg.waitForTimeout(1200); await shot('01-no-robot')
  await pg.keyboard.press('Escape')
  log(await gone('battle-lobby') && await pg.locator('section[aria-label="Electronics panel"]').isVisible(), 'Escape returns to the section it was opened from')
  await rail().click(); await visible('ready-robots')

  // a failed download says so
  await pg.route('**/presets/battle-bot-saw.json*', (r) => r.abort())
  await id('ready-battle-bot-saw').click()
  log(await pg.getByText('Saw Bot did not open. Check your connection and try again.').waitFor({ timeout: 5000 }).then(() => true, () => false), 'a failed load is explained')
  await pg.unroute('**/presets/battle-bot-saw.json*')

  await id('ready-battle-bot').click()
  log(await gone('ready-robots', 40000) && await id('lobby-fight').isEnabled(), 'picking Battle Bot stays here and enables Fight')
  await pg.waitForTimeout(2000); await shot('02-setup')
  await id('change-robot').click(); await pg.waitForTimeout(300); await shot('03-change-robot')
  await id('ready-battle-bot-hammer-saw').click()
  log(await pg.getByText('Open "Hammer Saw Bot"?').waitFor({ timeout: 5000 }).then(() => true, () => false), 'replacing a robot asks first')
  await shot('04-confirm')
  await pg.keyboard.press('Escape'); await pg.waitForTimeout(300)
  log(await id('battle-lobby').isVisible(), 'Escape on that question keeps the setup screen open')
  await id('change-robot').click()
  await id('lobby-back').click()
  log(await gone('battle-lobby'), 'Back to editor closes it')

  }

  const openRobot = async () => {
    await rail().click(); await id('ready-battle-bot').click(); await gone('ready-robots', 40000)
    await id('lobby-back').click(); await gone('battle-lobby')
  }
  if (name === 'fight') {
  await openRobot()
  // THE two clicks
  await rail().click()
  await id('lobby-fight').click()
  log(await visible('battle-intro', 30000), 'Battle tab → Fight starts a fight in 2 clicks')
  await pg.waitForTimeout(700); await shot('05-intro')
  await pg.keyboard.press('Space'); await pg.waitForTimeout(4500); await shot('06-fight')
  await pg.keyboard.press('Escape')
  await pg.waitForTimeout(200)
  log(await focused('resume'), 'pause: focus on Resume'); await shot('07-pause')
  await pg.getByRole('button', { name: 'Controls' }).click(); await pg.waitForTimeout(200)
  log(await focused('controls-done'), 'controls: focus on Done'); await shot('08-controls')
  await id('controls-done').click(); await pg.waitForTimeout(100)
  log(await focused('resume'), 'back on the pause screen: focus on Resume again')
  await id('resume').click()

  }
  // Real rules, less waiting: the clock is put close to the end of the match.
  const nearEnd = async (s) => { await pg.keyboard.press('Space'); await pg.waitForFunction(() => window.__combat && !window.__combat._introEnd, null, { timeout: 15000 }); await pg.evaluate((ms) => { window.__combat._startAt -= ms }, s * 1000) }
  const over = async (n) => {
    const ok = await visible('result-screen', 200000)
    await pg.waitForTimeout(600)
    if (ok) console.log(`      ${n}: ${await id('result-title').innerText()} | ${await id('result-reason').innerText()} | ${(await id('result-tip').allInnerTexts())[0]} | ${(await id('result-numbers').innerText()).replace(/\s+/g, ' ')}`)
    await shot(`09-result-${n}`)
    return ok
  }
  if (name === 'fight') {
    await nearEnd(168)
    log(await over('time'), 'the match ends by itself and shows the result')
    log(await focused('rematch'), 'result: focus on Rematch')
    await id('rematch').click()
    log(await gone('result-screen') && await visible('hud-player', 30000), 'Rematch starts the fight again')
  }

  if (name === 'endings') {
  await openRobot()
  // Robots are put over a pit (both: already below the fall line, so it is the same moment); the fall, the verdict and the result are the game's own.
  const drop = (who) => pg.evaluate((w) => {
    const c = window.__combat, at = c.plan.half - c.plan.pitSize / 2
    c._robots.filter((r) => w === 'both' || r.id === c._enemyId).forEach((r, i) => { r.body.setTranslation({ x: i ? -at : at, y: w === 'both' ? c.plan.fallY - 1 : r.body.translation().y + 1, z: at }, true) })
  }, who)
  for (const [n, title] of [['win', /^You win/i], ['draw', /^Draw/i]]) {
    await rail().click().catch(() => {}); await id('lobby-fight').click(); await visible('battle-intro', 30000)
    await nearEnd(10); await drop(n === 'win' ? 'enemy' : 'both')
    log(await over(n) && title.test(await id('result-title').innerText()) && /pit/i.test(await id('result-reason').innerText()), `${n}: right title and reason`)
    await id('back-to-lobby').click(); await visible('lobby-bot'); await id('lobby-back').click()
  }
  }

  if (name === 'leave') {
  await openRobot()
  for (const next of ['back-to-lobby', 'quick-rebuild']) {
    await rail().click().catch(() => {}); await id('lobby-fight').click(); await visible('battle-intro', 30000)
    await nearEnd(176); await over(next)
    await id(next).click()
    if (next === 'back-to-lobby') { log(await visible('lobby-bot'), 'Change opponent opens the bot setup'); await id('lobby-back').click() }
  }
  await pg.waitForTimeout(1000)
  log(!(await id('battle-lobby').count()) && await id('back-to-battle').isVisible(), 'Edit robot shows the editor, with Back to battle')
  await shot('10-edit-robot')
  await id('back-to-battle').click()
  log(await visible('lobby-bot') && !(await id('back-to-battle').count()), 'Back to battle returns to the setup')

  // a robot with something missing gets a button
  await id('lobby-back').click()
  await pg.evaluate(() => {
    const box = (id, x) => ({ id, name: id, type: 'box', position: { x, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 2, y: 2, z: 2 }, color: '#888888', material: 'standard', visible: true })
    const applied = new Promise((r) => window.addEventListener('constructa:project-applied', r, { once: true }))
    window.dispatchEvent(new CustomEvent('constructa:load-project', { detail: { name: 'Two blocks', objects: [box('a1', 0), box('b1', 2)], electronics: { connections: [], attachments: {}, code: '' }, rigid: { bonds: { x: { id: 'x', parentId: 'a1', childId: 'b1', relativeMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 1] } } } } }))
    return applied
  })
  await rail().click()
  await visible('lobby-fix'); await pg.waitForTimeout(800); await shot('11-fix')
  log(/Add a motor|Add a weapon/.test(await id('lobby-fix').innerText()), `a robot without a motor: "${await id('lobby-fix').innerText()}"`)
  await id('lobby-fix').click()
  log(await gone('battle-lobby') && await pg.locator('section[aria-label="Electronics panel"]').isVisible(), 'it opens Electronics')
  await shot('12-back-to-battle')
  await id('back-to-battle').click()
  log(await visible('lobby-bot'), 'Back to battle returns')

  }
  log(!errors.length, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`)
  await browser.close()
}

async function main() {
  for (const p of PART === 'all' ? ['setup', 'fight', 'endings', 'leave'] : [PART]) await part(p)
  console.log(failed ? `\n${failed} failed` : '\nall passed')
  process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
