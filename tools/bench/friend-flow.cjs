// A whole battle between two players in a real browser: room, a player without a
// robot, fight, result, rematch, Back to room, Edit robot → Back to battle.
//
//   MATCH_DURATION=20 npm run server     (in another terminal: a short match)
//   npm run dev                          (in another terminal; a development build)
//   node tools/bench/friend-flow.cjs     [url] [folder for screenshots]
const { chromium } = require('playwright')
const path = require('path')
const URL = process.argv[2] || 'http://localhost:5173/Imaginarium/'
const SHOTS = process.argv[3]
let failed = 0
const log = (ok, what) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`) }

async function main() {
  const opts = { args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] }
  const browser = await chromium.launch(opts).catch(() => chromium.launch({ ...opts, channel: 'chrome' })).catch(() => chromium.launch({ ...opts, channel: 'msedge' }))
  const errors = []
  const player = async (url) => {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 700 } })
    await ctx.addInitScript(() => { localStorage.setItem('arena.fx', JSON.stringify({ shake: 0, audio: false, cinematics: false, reducedMotion: true })); localStorage.setItem('tinkerbot.welcomeSeen.v1', '1') })
    const pg = await ctx.newPage(); pg.setDefaultTimeout(20000)
    pg.on('pageerror', (e) => errors.push(e.message))
    await pg.goto(url); await pg.locator('[data-tour="nav-battle"]').waitFor({ timeout: 60000 })
    const id = (t) => pg.getByTestId(t)
    return { pg, id, seen: (t, timeout = 30000) => id(t).waitFor({ timeout }).then(() => true, () => false), gone: (t, timeout = 30000) => id(t).waitFor({ state: 'detached', timeout }).then(() => true, () => false), shot: (n) => SHOTS && pg.screenshot({ path: path.join(SHOTS, `${n}.png`) }) }
  }

  const a = await player(URL)
  await a.pg.locator('[data-tour="nav-battle"]').click()
  await a.id('lobby-mode-friend').click()
  log(await a.seen('ready-robots') && await a.id('create-room').isDisabled(), 'no robot: ready-made robots are offered before a room is made')
  await a.id('ready-battle-bot').click(); await a.gone('ready-robots', 40000)
  await a.id('player-name').fill('Asha'); await a.shot('20-friend-start')
  await a.id('create-room').click()
  const code = (await a.id('room-code').innerText()).trim()
  log(code.length > 0, 'a room is made')

  const b = await player(`${URL}?room=${code}`)
  if (!(await b.id('battle-lobby').count())) { await b.pg.locator('[data-tour="nav-battle"]').click() }
  log(await b.seen('ready-robots'), 'the invited player has no robot and is offered one')
  await b.id('ready-battle-bot-saw').click(); await b.gone('ready-robots', 40000)
  await b.id('player-name').fill('Ravi'); await b.id('join-room').click()
  log(await b.seen('room-code'), 'the friend joins with the code')
  await a.pg.waitForTimeout(1500); await a.shot('21-friend-room')

  const enabled = (p, t) => p.pg.waitForFunction((q) => { const e = document.querySelector(`[data-testid="${q}"]`); return e && !e.disabled }, t, { timeout: 15000 }).then(() => true, () => false)
  log(await enabled(a, 'ready-up') && await enabled(b, 'ready-up'), 'both can get ready without picking an arena first')
  await a.id('ready-up').click(); await b.id('ready-up').click()
  const fighting = async (what) => { const r = await Promise.all([a.seen('hud-player', 60000), b.seen('hud-player', 60000)]); log(r.every(Boolean), what) }
  await fighting('the fight starts for both')
  const drive = async () => { await a.pg.keyboard.down('w'); await b.pg.keyboard.down('w'); await a.pg.waitForTimeout(6000); await a.shot('22-friend-fight'); await a.pg.keyboard.up('w'); await b.pg.keyboard.up('w') }
  const over = async (n) => {
    const r = await Promise.all([a.seen('result-screen', 90000), b.seen('result-screen', 90000)])
    await a.pg.waitForTimeout(700)
    log(r.every(Boolean), `${n}: both see the result`)
    const text = []
    for (const [who, p] of [['Asha', a], ['Ravi', b]]) { text.push(await p.id('result-title').innerText()); console.log(`      ${who}: ${text.at(-1)} | ${await p.id('result-reason').innerText()} | ${(await p.id('result-numbers').innerText().catch(() => 'no numbers')).replace(/\s+/g, ' ')}`) }
    const wins = text.filter((t) => /^You win/i.test(t)).length, draws = text.filter((t) => /^Draw/i.test(t)).length
    log((wins === 1 && !draws) || draws === 2, `${n}: the two screens agree`)
    await a.shot(`23-friend-result-${n}`)
  }
  await drive(); await over('first fight')
  await a.id('online-rematch').click()
  log(await b.pg.getByText('Asha wants a rematch!').waitFor({ timeout: 8000 }).then(() => true, () => false), 'the friend is told about the rematch')
  await b.id('online-rematch').click()
  log((await Promise.all([a.gone('result-screen'), b.gone('result-screen')])).every(Boolean), 'the rematch closes both results')
  await fighting('the rematch starts for both'); await drive(); await over('rematch')

  await a.id('back-to-lobby').click()
  log(await a.seen('room-code'), 'Back to room returns to the same room'); await a.pg.waitForTimeout(800); await a.shot('24-back-in-room')
  await b.id('quick-rebuild').click()
  log(await b.seen('back-to-battle') && !(await b.id('battle-lobby').count()), 'Edit robot shows the editor')
  await b.id('back-to-battle').click()
  log(await b.seen('room-code'), 'Back to battle returns to the friend room')
  log(!errors.length, `no page errors${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`)
  await browser.close()
  console.log(failed ? `\n${failed} failed` : '\nall passed')
  process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
