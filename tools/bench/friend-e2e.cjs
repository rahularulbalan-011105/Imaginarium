// Friend battle, two real browsers against the local battle server.
//   npm run dev  +  npm run server  then  node tools/bench/friend-e2e.cjs [url]
// Each player picks a ready-made robot, one makes a room, the other joins with
// the code, both press I'm ready, the fight starts; holding Space spins a
// spinner up; one player leaves and the other sees the scoreboard with
// "Back to room" and no Rematch-by-one.
const { chromium } = require('playwright')
const URL = process.argv[2] || 'http://localhost:5183/Imaginarium/'
const SHOT = process.env.SHOTS || null
let fails = 0
const log = (ok, msg) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + msg) }
const tid = (pg, id) => pg.locator(`[data-testid="${id}"]`).first()
const visible = (l) => l.isVisible().catch(() => false)
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => false)) return true; await new Promise(r => setTimeout(r, 200)) } return false }

async function player(br, robot, name) {
  const ctx = await br.newContext({ viewport: { width: 1300, height: 820 } })
  const pg = await ctx.newPage()
  pg.errors = []
  pg.on('pageerror', e => { pg.errors.push(e.message); console.log(`PAGEERROR(${name}) ${e.message}`) })
  await pg.goto(URL, { waitUntil: 'load' })
  await pg.waitForTimeout(4000)
  for (const t of ['Empty project', 'Explore', 'Skip', 'Close', 'Maybe later']) {
    const el = pg.locator(`button:has-text("${t}")`).first()
    if (await el.count() && await visible(el)) { await el.click().catch(() => {}); await pg.waitForTimeout(300) }
  }
  await pg.locator('nav[aria-label="Main navigation"] button[aria-label="Battle"]').first().click()
  await until(() => visible(tid(pg, `starter-${robot}`)))
  await tid(pg, `starter-${robot}`).click()
  log(await until(async () => !(await tid(pg, 'lobby-fight').isDisabled()), 30000), `${name}: ${robot} opened`)
  await tid(pg, 'lobby-mode-friend').click()
  await until(() => visible(tid(pg, 'friend-room')))
  const nm = tid(pg, 'player-name')
  if (await nm.count() && await visible(nm)) await nm.fill(name)
  return pg
}

;(async () => {
  const br = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
  const a = await player(br, 'battle-robot-vertical-spinner', 'Asha')
  const b = await player(br, 'battle-robot-wedge', 'Ben')

  await tid(a, 'create-room').click()
  log(await until(() => visible(tid(a, 'room-code')), 10000), 'Asha made a room')
  log(/Invite a friend|copied/.test(await tid(a, 'copy-invite').innerText().catch(() => '')), 'alone in the room: the big button invites a friend')
  if (SHOT) await a.screenshot({ path: SHOT + 'friend-invite.png' })
  const code = (await tid(a, 'room-code').innerText()).trim()
  await tid(b, 'join-code').fill(code)
  await tid(b, 'join-room').click()
  log(await until(() => visible(tid(b, 'ready-up')), 10000), `Ben joined room ${code}`)
  log(await until(() => visible(tid(a, 'ready-up')), 10000), 'Asha sees Ben in the room')
  log(/Ben/.test(await tid(a, 'seat-them').innerText()) && /Not ready yet/.test(await tid(a, 'seat-them').innerText()), "Ben's card: his name and \"Not ready yet\"")
  log(/I.m ready/.test(await tid(a, 'ready-up').innerText()), 'the big button is now "I\'m ready"')
  await a.waitForTimeout(2500)   // his robot arrives on the teal pedestal
  if (SHOT) await a.screenshot({ path: SHOT + 'friend-room.png' })

  for (const p of [a, b]) await tid(p, 'ready-up').click()
  const fighting = (p) => until(() => visible(tid(p, 'hud-clock')), 30000)
  log(await fighting(a) && await fighting(b), 'both players are in the fight')
  await until(async () => !(await visible(tid(a, 'battle-intro'))), 15000)
  await a.waitForTimeout(1000)

  // Hold Space: the spinner speeds up; let go: it slows down.
  const speed = async () => +(await tid(a, 'weapon-state-spin').getAttribute('data-speed').catch(() => null))
  await a.bringToFront(); await a.waitForTimeout(500)
  await a.keyboard.down('Space'); await a.waitForTimeout(1500)
  const held = await speed()
  await a.keyboard.down('Space'); await a.waitForTimeout(1500)   // still held (no key-up yet)
  const later = await speed()
  if (SHOT) await a.screenshot({ path: SHOT + 'friend-spin.png' })
  await a.keyboard.up('Space'); await a.waitForTimeout(1200)
  const released = await speed()
  log(held > 0 && later > held, `holding Space spins up online (${held}% → ${later}%)`)
  log(released < later, `letting go spins down (${later}% → ${released}%)`)

  // Asha leaves; Ben gets the scoreboard.
  await a.keyboard.press('Escape')
  await until(() => visible(tid(a, 'leave-match')), 4000)
  await tid(a, 'leave-match').click()                 // online it asks first: "Leave and lose?"
  await until(async () => /Leave and lose/.test(await tid(a, 'leave-match').innerText()), 3000)
  await tid(a, 'leave-match').click()
  await b.bringToFront()
  const shown = await until(() => visible(tid(b, 'result-title')), 20000)
  log(shown, 'Ben sees the result when Asha leaves')
  if (shown) {
    await b.waitForTimeout(600)
    console.log('  Ben: ' + (await tid(b, 'result-title').innerText()) + ' — ' + (await tid(b, 'result-reason').innerText()))
    log((await tid(b, 'back-to-lobby').innerText()).trim() === 'Back to room', '"Back to room" after a friend battle')
    if (SHOT) await b.screenshot({ path: SHOT + 'friend-result.png' })
  }
  log(a.errors.length + b.errors.length === 0, 'no page errors')
  await br.close()
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED')
  process.exit(fails ? 1 : 0)
})()
