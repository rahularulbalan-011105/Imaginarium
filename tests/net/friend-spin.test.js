// Spinning weapons in a Friend Battle: the real bundled server, real sockets, the eight real Battle
// Robots. Both players are told one speed; it climbs and falls as it does in practice; and nothing
// keeps spinning once somebody has gone. (npm run build:server first.)
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawn } from 'node:child_process'
import { io as connect } from 'socket.io-client'
import { C2S, S2C, PROTOCOL_VERSION } from '../../src/net/protocol.js'
import { CONTACT_WEAPONS, actionsOf } from '../../src/combat/contactWeapons.js'
import { BATTLE_ROBOTS, fixture, weaponsOf } from './weaponHits.js'

const PORT = 8797, URL = `http://127.0.0.1:${PORT}`
const SPINNERS = BATTLE_ROBOTS.flatMap((n) => weaponsOf(n).map((w) => [n, w])).filter(([, w]) => CONTACT_WEAPONS[w].channels.spin)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const ask = (s, ev, p = {}) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(`no answer to ${ev}`)), 8000); s.emit(ev, p, (r) => { clearTimeout(t); res(r) }) })
async function until(fn, ms = 20000) { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await wait(15) } throw new Error('never happened: ' + fn) }
const open = new Set()
/** Seconds of the match so far: a busy computer runs it slower than the clock on the wall. */
const now = (s) => s.snaps.at(-1).tick / 60
let proc, n = 0

function client(secret = `spin-${++n}-${Math.random()}`) {
  const s = connect(URL, { transports: ['websocket'], auth: { playerId: secret, protocol: PROTOCOL_VERSION }, reconnection: false, forceNew: true, extraHeaders: { 'x-forwarded-for': `10.0.0.${n % 250}` } })
  Object.assign(s, { secret, snaps: [], log: [], seq: 0, input: {} })
  s.on(S2C.room, (v) => { if (v.you) s.you = v.you; else s.room = v })
  s.on(S2C.snapshot, (x) => { s.snaps.push(x); s.log.push('snapshot') })
  s.on(S2C.paused, () => s.log.push('paused'))
  s.on(S2C.finished, (r) => { s.result = r; s.log.push('finished') })
  s.on(S2C.loadout, (l) => { s.loadout = l; s.emit(C2S.loaded, { match: l.match, arena: l.arena.id }) })
  // What a browser does: say what the keys are doing, thirty times a second.
  s.keys = setInterval(() => { if (s.connected && !s.mute) s.emit(C2S.input, { fwd: 0, turn: 0, ...s.input, seq: ++s.seq }) }, 33)
  open.add(s)
  return s
}

/** Ann with `robot`, Ben with another, fighting. `spin(s)` = Ann's blade as `s` was last told. */
async function friends(robot, weapon) {
  const a = client(), b = client(), made = await ask(a, C2S.createRoom, { name: 'Ann' })
  await ask(b, C2S.joinRoom, { code: made.code, name: 'Ben' })
  expect(await ask(a, C2S.submitRobot, { robot: fixture(robot) })).toMatchObject({ ok: true })
  expect(await ask(b, C2S.submitRobot, { robot: fixture(robot === 'flipper' ? 'wedge' : 'flipper') })).toMatchObject({ ok: true })
  for (const s of [a, b]) await ask(s, C2S.setMode, { mode: 'KNOCKOUT_ONLY' })
  for (const s of [a, b]) await ask(s, C2S.setReady)
  await until(() => a.snaps.at(-1)?.phase === 'active' && b.snaps.length)
  const slot = fixture(robot).body.weapons.findIndex((w) => w.weaponId === weapon), { max } = CONTACT_WEAPONS[weapon].channels.spin
  const me = a.you, of = (x) => x.robots.find((r) => r.id === me).w[slot].c
  const spin = (s) => of(s.snaps.at(-1)).spin[3] / max
  const press = (phase, s = a) => s.emit(C2S.action, { slot, action: actionsOf(weapon)[0].id, phase, mode: 'hold' })
  return { a, b, spin, press, of, max }
}

beforeAll(async () => {
  proc = spawn(process.execPath, ['server/dist/server.mjs'], { env: { ...process.env, PORT: String(PORT), ALLOWED_ORIGINS: '*', LOG_LEVEL: 'quiet', MATCH_DURATION: '60', RECONNECT_SECONDS: '4', LOADING_SECONDS: '10' }, stdio: 'ignore' })
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${URL}/health`)).ok) return } catch { /* not up yet */ } await wait(250) }
  throw new Error('server did not start')
}, 40000)
afterAll(() => { for (const s of open) { clearInterval(s.keys); s.close() } try { proc?.kill() } catch { /* already gone */ } })

describe.concurrent.each(SPINNERS)('friend battle: %s / %s', (robot, weapon) => {
  it('climbs, falls and picks up again, and both players are told the same speed', async () => {
    const { a, b, spin, press, of, max } = await friends(robot, weapon)
    const saw = CONTACT_WEAPONS[weapon].kind === 'saw', arm = () => of(b.snaps.at(-1)).arm[1]
    expect(spin(b)).toBe(0); if (saw) expect(arm()).toBeLessThan(0)
    const t0 = a.snaps.at(-1).tick, secs = (x) => (x.tick - t0) / 60
    press('press')
    await until(() => spin(b) > 0.99)
    const up = secs(b.snaps.at(-1)); expect(up).toBeGreaterThan(2.3); expect(up).toBeLessThan(3)
    if (saw) await until(() => arm() > 0.6)
    press('release'); await until(() => spin(b) < 0.6)
    const low = spin(b); expect(low).toBeGreaterThan(0.3)
    press('press'); await until(() => spin(b) > 0.8)
    press('release'); await until(() => spin(b) === 0)
    if (saw) await until(() => arm() < 0)
    await wait(80)
    // Tick for tick, one speed for both; and never a jump between two snapshots.
    const mine = new Map(a.snaps.map((x) => [x.tick, of(x).spin]))
    const both = b.snaps.filter((x) => mine.has(x.tick)); expect(both.length).toBeGreaterThan(100)
    for (const x of both) expect(of(x).spin).toEqual(mine.get(x.tick))
    for (let i = 1; i < b.snaps.length; i++) expect(Math.abs(of(b.snaps[i]).spin[3] - of(b.snaps[i - 1]).spin[3]) / max).toBeLessThan(0.012 * Math.max(1, b.snaps[i].tick - b.snaps[i - 1].tick))
  }, 60000)

  it('stops dead when either player drops, and works again when they are back', async () => {
    for (const who of ['a', 'b']) {
      const f = await friends(robot, weapon), gone = f[who], left = who === 'a' ? f.b : f.a
      f.press('press'); await until(() => f.spin(left) > 0.5)
      gone.close()
      await until(() => left.log.at(-1) === 'paused')
      expect(left.log.at(-2)).toBe('snapshot')                       // the last word before the silence...
      expect(left.snaps.at(-1).phase).toBe('paused'); expect(f.spin(left)).toBe(0)      // ...is "stopped"
      const back = client(gone.secret); if (who === 'a') back.seq = gone.seq
      await until(() => left.snaps.at(-1).phase === 'active' && back.snaps.at(-1)?.phase === 'active')
      await wait(300); expect(f.spin(left)).toBe(0)                   // it does not start by itself
      f.press('press', who === 'a' ? back : f.a); await until(() => f.spin(left) > 0.3); expect(f.spin(back)).toBeGreaterThan(0.2)
    }
  }, 90000)
})

describe.concurrent('friend battle: nobody at the keys', () => {
  const [robot, weapon] = ['tracked', 'hammer-saw']
  const spinning = async () => { const f = await friends(robot, weapon); f.press('press'); await until(() => f.spin(f.b) > 0.6); return f }

  it('a player who leaves ends the match with every blade stopped', async () => {
    const f = await spinning()
    f.a.emit(C2S.leaveRoom)
    await until(() => f.b.result)
    expect(f.b.result).toMatchObject({ method: 'forfeit', winner: f.b.you }); expect(f.spin(f.b)).toBe(0)
  }, 60000)
  it('a player who never comes back loses, with nothing spinning', async () => {
    const f = await spinning(); f.a.close()
    await until(() => f.b.result, 15000)
    expect(f.b.result.method).toBe('left'); expect(f.spin(f.b)).toBe(0)
  }, 60000)
  it('a line that goes dead without a goodbye slows the blade, then stops it', async () => {
    const f = await spinning(); f.a.mute = true
    const t = now(f.b); await until(() => f.spin(f.b) === 0)
    expect(now(f.b) - t).toBeLessThan(1.7)
    f.a.mute = false; await wait(100); f.press('press'); await until(() => f.spin(f.b) > 0.2)
  }, 60000)
  it('a player in another window has no spinning weapon until they return', async () => {
    const f = await spinning(); f.a.input = { away: true }
    const t = now(f.b); await until(() => f.spin(f.b) === 0); expect(now(f.b) - t).toBeLessThan(0.4)
    f.press('press'); await wait(300); expect(f.spin(f.b)).toBe(0)
    f.a.input = {}; await wait(100); f.press('press'); await until(() => f.spin(f.b) > 0.2)
  }, 60000)
  it('a reconnect so quick that the fight never pauses does not leave a blade stuck on', async () => {
    const f = await spinning(), back = client(f.a.secret); back.seq = f.a.seq     // the new line takes over from the old
    await until(() => back.loadout && f.spin(f.b) === 0)
    expect(f.b.log).not.toContain('paused')
    await wait(500); expect(f.spin(f.b)).toBe(0)
    f.press('press', back); await until(() => f.spin(f.b) > 0.2)
  }, 60000)
})
