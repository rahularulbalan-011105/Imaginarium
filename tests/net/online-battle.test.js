import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { io as connect } from 'socket.io-client'
import { C2S, S2C, CODE_LENGTH, PROTOCOL_VERSION, ROBOT_SCHEMA_VERSION, sanitizeInput } from '../../src/net/protocol.js'

// Starts the REAL bundled server on a spare port and talks to it over real
// sockets. Nothing is stubbed. (npm run build:server first.)
const PORT = 8799
const URL = `http://127.0.0.1:${PORT}`
let proc, n = 0
const open = new Set()
const wait = (ms) => new Promise(r => setTimeout(r, ms))
const ask = (s, ev, p = {}) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(`no answer to ${ev}`)), 8000); s.emit(ev, p, (r) => { clearTimeout(t); res(r) }) })
const once = (s, ev, ms = 12000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(`timed out waiting for ${ev}`)), ms); s.once(ev, (p) => { clearTimeout(t); res(p) }) })
async function until(fn, ms = 10000) { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await wait(30) } throw new Error('never happened: ' + fn) }

/** A player: a socket that also keeps what it has been told. */
function client(secret = `secret-${++n}-${Math.random()}`, { load = true } = {}) {
  const s = connect(URL, { transports: ['websocket'], auth: { playerId: secret, protocol: PROTOCOL_VERSION }, reconnection: false, forceNew: true })
  Object.assign(s, { secret, snaps: [], events: [], room: null, you: null })
  s.on(S2C.room, (v) => { if (v.you) s.you = v.you; else s.room = v })
  s.on(S2C.snapshot, (x) => s.snaps.push(x))
  s.on(S2C.event, (x) => s.events.push(x))
  s.on(S2C.loadout, (l) => { s.loadout = l; if (load) s.emit(C2S.loaded, { match: l.match, arena: l.arena.id }) })
  open.add(s)
  return s
}

const robot = (name, extra = {}) => ({
  schema: ROBOT_SCHEMA_VERSION, rootId: 'chassis', name,
  parts: [
    { id: 'chassis', name: 'Chassis', type: 'box', position: { x: 0, y: 0.6, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1.6, y: 0.5, z: 2.2 }, color: '#888', physics: { material: 'iron' } },
    { id: 'plate', name: 'Nose plate', type: 'box', position: { x: 0, y: 0.9, z: -1.1 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1.5, y: 0.4, z: 0.25 }, color: '#999', physics: { material: 'aluminium' }, armorSide: 'front' },
    { id: 'gun', name: 'Auto Cannon', type: 'weapon_autocannon', position: { x: 0, y: 1.1, z: -0.3 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 0.4, y: 0.4, z: 0.9 }, color: '#777' },
  ],
  bonds: [{ parentId: 'chassis', childId: 'plate' }, { parentId: 'chassis', childId: 'gun' }], attachments: {}, ...extra,
})

async function room(opts) {
  const a = client(undefined, opts), b = client(undefined, opts)
  const made = await ask(a, C2S.createRoom, { name: 'Ann' })
  await ask(b, C2S.joinRoom, { code: made.code, name: 'Ben' })
  for (const [s, r] of [[a, 'Annbot'], [b, 'Benbot']]) expect((await ask(s, C2S.submitRobot, { robot: robot(r) })).ok).toBe(true)
  return { a, b, code: made.code }
}
const ready = async (a, b, mode = 'COMBINED') => { await ask(a, C2S.setMode, { mode }); await ask(b, C2S.setMode, { mode }); await ask(a, C2S.setReady); await ask(b, C2S.setReady) }
async function fight() {
  const r = await room()
  await ready(r.a, r.b)
  await until(() => r.a.snaps.length && r.b.snaps.length, 12000)
  return r
}
const at = (s, who) => s.snaps.at(-1).robots.find(r => r.id === who.you)

beforeAll(async () => {
  proc = spawn(process.execPath, ['server/dist/server.mjs'], { env: { ...process.env, PORT: String(PORT), ALLOWED_ORIGINS: '*', LOG_LEVEL: 'quiet', MATCH_DURATION: '12', RECONNECT_SECONDS: '3', LOADING_SECONDS: '2' }, stdio: ['ignore', 'pipe', 'pipe'] })
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${URL}/health`)).ok) return } catch { /* not up yet */ } await wait(250) }
  throw new Error('server did not start')
}, 40000)
afterEach(() => { for (const s of open) s.close(); open.clear() })
afterAll(() => { try { proc?.kill() } catch { /* already gone */ } })

describe('the server', () => {
  it('reports its health and its workings', async () => {
    expect(await (await fetch(`${URL}/health`)).json()).toMatchObject({ ok: true, protocol: PROTOCOL_VERSION })
    expect(await (await fetch(`${URL}/metrics`)).json()).toHaveProperty('tickMs')
  })
  it('turns away a browser that is out of date, in words', async () => {
    const s = connect(URL, { transports: ['websocket'], auth: { playerId: 'x'.repeat(10), protocol: 1 }, reconnection: false, forceNew: true })
    open.add(s)
    expect((await once(s, S2C.error)).message).toMatch(/reload/i)
  })
})

describe('rooms', () => {
  it('makes one, lets a friend in by code, and refuses a third', async () => {
    const { a, code } = await room()
    expect(code).toMatch(new RegExp(`^[A-Z0-9]{${CODE_LENGTH}}$`))
    await until(() => a.room?.players.length === 2)
    expect((await ask(client(), C2S.joinRoom, { code })).reason).toMatch(/full/i)
  })
  it('explains a wrong code', async () => {
    const s = client()
    expect((await ask(s, C2S.joinRoom, { code: 'ZZZZZZ' })).reason).toMatch(/no room with that code/i)
    expect((await ask(s, C2S.joinRoom, { code: 'no' })).reason).toMatch(/6 letters/i)
  })
  it('does not give away the secret that would let you sit in someone else’s seat', async () => {
    const { a, b } = await room()
    await until(() => a.room?.players.length === 2)
    const ben = a.room.players.find(p => p.name === 'Ben')
    expect(ben.playerId).not.toContain(b.secret)
    expect(JSON.stringify(a.room)).not.toContain(b.secret)
    const thief = client(ben.playerId)              // connect as the id everyone can see
    await until(() => thief.you)
    expect(thief.you).not.toBe(ben.playerId)
  })
  it('keeps rooms apart', async () => {
    const one = await fight(), two = await fight()
    const before = two.a.snaps.length, x0 = at(two.a, two.a).x
    for (let i = 1; i < 30; i++) { one.a.emit(C2S.input, { fwd: 1, seq: i }); await wait(30) }
    expect(Math.abs(at(one.a, one.a).x)).toBeLessThan(12)
    expect(at(two.a, two.a).x).toBeCloseTo(x0, 1)
    expect(two.a.snaps.length).toBeGreaterThan(before)
    expect(two.a.snaps.every(s => s.match === two.a.loadout.match)).toBe(true)
  }, 30000)
})

describe('robots', () => {
  it('weighs a robot itself, whatever the browser claims', async () => {
    const { a } = await room()
    const honest = await ask(a, C2S.submitRobot, { robot: robot('H') }), liar = robot('L')
    for (const p of liar.parts) p.physics = { ...p.physics, mass: 0.001, durability: 1e9 }
    expect((await ask(a, C2S.submitRobot, { robot: liar })).mass).toBeCloseTo(honest.mass, 3)
  })
  it('refuses nonsense politely', async () => {
    const { a } = await room(), send = (r) => ask(a, C2S.submitRobot, { robot: r })
    expect((await send({ schema: ROBOT_SCHEMA_VERSION, parts: [] })).reason).toMatch(/no parts/i)
    expect((await send({ ...robot('O'), schema: 999 })).reason).toMatch(/different version/i)
    expect((await send({ ...robot('H'), parts: Array.from({ length: 600 }, (_, i) => ({ id: `p${i}`, type: 'box', position: {}, rotation: {}, scale: {} })) })).reason).toMatch(/too many parts/i)
    const bad = robot('G'); bad.parts[1].geo = { v: '<script>', s: {}, o: {} }
    expect((await send(bad)).ok).toBe(false)
    const odd = robot('M'); odd.parts[1].physics = { material: 'unobtainium' }
    expect((await send(odd)).ok).toBe(true)          // unknown material → the default, not a crash
  })
  it('shows each player the other’s robot', async () => {
    const { a, b } = await room(); let last; a.on(S2C.robot, (r) => { last = r })
    await ask(b, C2S.submitRobot, { robot: robot('New one') })
    await until(() => last?.robot.name === 'New one')
  })
  it('will not start without both robots', async () => {
    const a = client(), b = client(), made = await ask(a, C2S.createRoom)
    await ask(b, C2S.joinRoom, { code: made.code })
    expect((await ask(a, C2S.setReady)).ok).toBe(false)
  })
})

describe('choosing a battle mode', () => {
  it('will not start until both pick the same mode', async () => {
    const { a, b } = await room()
    let view; a.on(S2C.room, (r) => { view = r })
    await ask(a, C2S.setMode, { mode: 'PIT_ELIMINATION' }); await ask(b, C2S.setMode, { mode: 'KNOCKOUT_ONLY' })
    await until(() => view?.players?.every(p => p.mode))
    expect(view.agreed).toBe(null)
    expect((await ask(a, C2S.setReady)).ok).toBe(false)
    await ask(b, C2S.setMode, { mode: 'PIT_ELIMINATION' })
    await until(() => view?.agreed === 'PIT_ELIMINATION')
    expect((await ask(a, C2S.setReady)).ok).toBe(true)
  })
  it('changing mind undoes everyone being ready', async () => {
    const { a, b } = await room()
    let view; a.on(S2C.room, (r) => { view = r })
    for (const s of [a, b]) await ask(s, C2S.setMode, { mode: 'KNOCKOUT_ONLY' })
    await ask(a, C2S.setReady)
    await until(() => view?.players?.find(p => p.ready))
    await ask(b, C2S.setMode, { mode: 'COMBINED' })
    await until(() => view && !view.players.some(p => p.ready) && !view.agreed)
  })
  it('refuses rubbish, and any change once the fight is on', async () => {
    const { a, b } = await room()
    expect((await ask(a, C2S.setMode, { mode: 'NUKES' })).ok).toBe(false)
    await ready(a, b, 'KNOCKOUT_ONLY')
    await until(() => a.loadout && b.loadout)
    expect(a.loadout.mode).toBe('KNOCKOUT_ONLY')
    expect(a.loadout.arena.pits).toBe(false)
    expect(b.loadout.arena).toEqual(a.loadout.arena)
    expect((await ask(a, C2S.setMode, { mode: 'COMBINED' })).ok).toBe(false)
  })
})

describe('a match', () => {
  it('waits for both screens before anybody can move', async () => {
    const { a, b } = await room({ load: false })
    let count = null; a.on(S2C.countdown, (c) => { count = c })
    await ready(a, b)
    await until(() => a.loadout && b.loadout)
    a.emit(C2S.loaded, { match: a.loadout.match, arena: a.loadout.arena.id })
    await wait(400); expect(count).toBeNull()
    b.emit(C2S.loaded, { match: b.loadout.match, arena: b.loadout.arena.id })
    await until(() => count)
    expect(a.loadout.arena).toEqual(b.loadout.arena)              // one arena, the server's
    expect(a.loadout.arena).toMatchObject({ ok: true, pits: true })
    expect(count.match).toBe(a.loadout.match)
  }, 20000)
  it('gives up, and says so, if a screen never loads', async () => {
    const { a, b } = await room({ load: false }), off = once(a, S2C.cancelled)
    await ready(a, b)
    expect((await off).message).toMatch(/could not load/i)
    await until(() => a.room.phase === 'waiting')
  }, 20000)
  it('moves robots by the keys, tells both players the same thing, and ends once', async () => {
    const { a, b } = await fight(), x0 = at(a, a).x
    for (let i = 1; i < 40; i++) { a.emit(C2S.input, { fwd: 1, seq: i }); await wait(25) }
    expect(Math.abs(at(a, a).x - x0)).toBeGreaterThan(0.5)
    const t = Math.min(a.snaps.at(-1).tick, b.snaps.at(-1).tick), pick = (s) => s.snaps.find(x => x.tick === t)
    await until(() => pick(a) && pick(b))
    expect(pick(a)).toEqual(pick(b))
    const ends = []; for (const s of [a, b]) s.on(S2C.finished, (r) => ends.push(r))
    b.emit(C2S.forfeit); b.emit(C2S.forfeit)
    await until(() => ends.length >= 2); await wait(200)
    expect(ends).toHaveLength(2)
    expect(ends[0]).toEqual(ends[1])
    expect(ends[0]).toMatchObject({ winner: a.you, method: 'forfeit' })
  }, 30000)
  it('is judged when time runs out', async () => {
    const { a } = await fight()
    expect((await once(a, S2C.finished, 20000)).method).toBe('decision')
  }, 40000)
  it('lets go of a key when the packets stop', async () => {
    const { a } = await fight()
    for (let i = 1; i < 15; i++) { a.emit(C2S.input, { fwd: 1, seq: i }); await wait(25) }
    await wait(1400)
    expect(Math.hypot(at(a, a).vx, at(a, a).vz)).toBeLessThan(1)
  }, 25000)
  it('a rematch needs both, keeps the room, and starts fresh', async () => {
    const { a, b, code } = await fight(), first = a.loadout.match
    b.emit(C2S.forfeit); await once(a, S2C.finished)
    await until(() => a.room.phase === 'over')
    a.emit(C2S.rematch, {}); await until(() => b.room.players.some(p => p.rematch))
    await wait(300); expect(a.loadout.match).toBe(first)
    a.snaps.length = 0
    b.emit(C2S.rematch, {})
    await until(() => a.loadout.match !== first && a.snaps.length, 12000)
    expect(a.room.code).toBe(code)
    const r = at(a, a); expect(r.state).toBe('active'); expect(a.snaps[0].remaining).toBeGreaterThan(11000)
  }, 40000)
})

describe('a dropped connection', () => {
  it('pauses the fight, and picks it up where it was', async () => {
    const { a, b } = await fight()
    for (let i = 1; i < 25; i++) { b.emit(C2S.input, { fwd: 1, seq: i }); await wait(25) }
    const was = at(a, b), left = a.snaps.at(-1).remaining, paused = once(a, S2C.paused)
    b.close()
    expect((await paused).ms).toBe(3000)
    await wait(800); const n0 = a.snaps.length
    await wait(500); expect(a.snaps.length).toBe(n0)                    // frozen for both
    const back = client(b.secret)
    await until(() => back.loadout)
    expect(back.you).toBe(b.you)                                         // same seat, same robot
    expect(back.loadout).toMatchObject({ match: a.loadout.match, rejoin: true })
    await until(() => a.snaps.length > n0 + 2 && a.snaps.at(-1).phase === 'active', 8000)
    expect(a.snaps.at(-1).robots).toHaveLength(2)
    expect(at(a, b).core).toBe(was.core)
    expect(left - a.snaps.at(-1).remaining).toBeLessThan(1500)           // the clock stopped too
  }, 30000)
  it('is given up after the grace time', async () => {
    const { a, b } = await fight(), end = once(a, S2C.finished)
    b.close()
    expect(await end).toMatchObject({ winner: a.you, method: 'left' })
  }, 30000)
})

describe('cheating and rubbish', () => {
  it('only listens for what a player may say', async () => {
    const { a, b } = await fight(), foe0 = at(a, b)
    for (const ev of ['s:snapshot', 's:event', 's:finished', 'damage']) a.emit(ev, { target: b.you, core: 0, armor: 0, winner: a.you })
    for (let i = 1; i < 20; i++) { a.emit(C2S.input, { seq: i, x: 99, y: 99, core: 1e9, health: 1e9, winner: a.you, robot: b.you, playerId: b.you, recover: true, fwd: 0 }); a.emit(C2S.action, { slot: 0, action: 'explode', playerId: b.you }) }
    await wait(700)
    expect(at(a, b).core).toBe(foe0.core); expect(at(a, b).x).toBeCloseTo(foe0.x, 1)
    expect(at(a, a).core).toBeLessThan(1e6); expect(Math.abs(at(a, a).x)).toBeLessThan(26)
  }, 25000)
  it('survives a flood of junk', async () => {
    const { a } = await fight()
    for (let i = 0; i < 400; i++) { a.emit(C2S.input, { fwd: 'banana', turn: { evil: 1 }, seq: i }); a.emit(C2S.input, null); a.emit(C2S.action, 'x'); a.emit(C2S.joinRoom, 7); a.emit(C2S.submitRobot, { robot: 'no' }) }
    const n0 = a.snaps.length
    await wait(1000)
    expect(a.connected).toBe(true); expect(a.snaps.length).toBeGreaterThan(n0 + 10)
    expect(Number.isFinite(at(a, a).x)).toBe(true)
  }, 25000)
  it('clamps input', () => {
    expect(sanitizeInput({ fwd: 1e9, turn: -1e9 })).toMatchObject({ fwd: 1, turn: -1 })
    expect(sanitizeInput({ fwd: NaN, turn: 'x', aim: { x: 1e9, y: 0, z: 0 } })).toMatchObject({ fwd: 0, turn: 0, aim: null })
    expect(sanitizeInput(null)).toMatchObject({ fwd: 0, primary: false })
  })
})

describe('two different Battle Robots', () => {
  const starter = (n) => JSON.parse(readFileSync(resolve(__dirname, 'fixtures/battle-robots', `${n}.json`), 'utf8'))

  const PAIRS = [['wedge', 'tracked'], ['vertical-spinner', 'four-wheel'], ['horizontal-spinner', 'lifter'], ['flipper', 'drum']]
  const ARENA = { COMBINED: 'Pit Arena', KNOCKOUT_ONLY: 'The Cage' }
  it.each(Object.keys(ARENA).flatMap(m => PAIRS.map(p => [...p, ARENA[m], m])))('%s v %s in %s: both are let in and fight', async (x, y, _arena, mode) => {
    const a = client(), b = client()
    const { code } = await ask(a, C2S.createRoom, { name: 'Ann' })
    await ask(b, C2S.joinRoom, { code, name: 'Ben' })
    expect(await ask(a, C2S.submitRobot, { robot: starter(x) })).toMatchObject({ ok: true })
    expect(await ask(b, C2S.submitRobot, { robot: starter(y) })).toMatchObject({ ok: true })
    await ready(a, b, mode)
    await until(() => a.snaps.length && b.snaps.length, 12000)
    expect(at(a, a).state).toBe('active')
    expect(at(b, b).state).toBe('active')
  }, 30000)

  it('refuses only the player whose robot breaks the rules', async () => {
    const a = client(), b = client()
    const { code } = await ask(a, C2S.createRoom, { name: 'Ann' })
    await ask(b, C2S.joinRoom, { code, name: 'Ben' })
    const over = starter('lifter')
    over.parts.push({ id: 'third', name: 'Hammer - base', type: 'csg', weaponId: 'hammer', position: { x: 0, y: 2, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } })
    over.bonds.push({ parentId: over.rootId, childId: 'third' })
    const no = await ask(a, C2S.submitRobot, { robot: over })
    expect(no.ok).toBe(false)
    expect(no.reason).toMatch(/3 \/ 2/)
    expect((await ask(b, C2S.submitRobot, { robot: starter('tracked') })).ok).toBe(true)
    expect((await ask(a, C2S.submitRobot, { robot: starter('lifter') })).ok).toBe(true)   // third weapon off again
  }, 30000)
})
