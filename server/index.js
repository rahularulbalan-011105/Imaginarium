// ─────────────────────────────────────────────────────────────────────────────
// Constructa battle server — authoritative two-player robot battles.
//
// Independently deployable: nothing here imports the editor's UI, and the only
// configuration is environment variables (server/.env.example).
//
//   GET /health   is it up?
//   GET /metrics  what is it doing? (only with the METRICS_KEY header, if set)
// ─────────────────────────────────────────────────────────────────────────────

import http from 'node:http'
import { randomBytes } from 'node:crypto'
import { Server } from 'socket.io'
import { C2S, S2C, PHASE, LIMITS, PROTOCOL_VERSION, sanitizeAction, sanitizeInput, normalizeRoomCode, isRoomCode, CODE_LENGTH } from '../src/net/protocol.js'
import { sanitizeRobotPayload, payloadBytes } from '../src/net/robotPayload.js'
import { Match, measure, outline, initPhysics } from './match.js'
import { planArena } from '../src/combat/arenaPlan.js'
import { isMode } from '../src/combat/battleModes.js'
import {
  agreedMode, createRoom, joinRoom, leaveRoom, roomOf, seatOf, roomView, readyToStart, inMatch, allRooms, destroyRoom, touch,
  publicId, sweep, roomCount, playerCount, enqueue, dequeue, takePair, queueLength, GRACE_MS,
} from './rooms.js'

const env = process.env
const PORT = Number(env.PORT || 8787)
const MATCH_MS = Number(env.MATCH_DURATION || env.MATCH_SECONDS || 180) * 1000
const LOAD_MS = Number(env.LOADING_SECONDS || 45) * 1000
const ORIGINS = (env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean)
// Hosts like Vercel may run several copies, each with its own rooms. A browser is
// told, so it can keep knocking until it reaches the copy that has its room.
const SCALED = !!env.VERCEL
const QUIET = env.LOG_LEVEL === 'quiet'
const count = { connections: 0, rooms: 0, matches: 0, finished: 0, invalid: 0, rejected: 0, rejoins: 0, loadFailures: 0, errors: 0 }

// One line of JSON each. Never a token, a name or a robot.
const log = (event, data = {}) => { if (!QUIET) console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data })) }

const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)) }
const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0].replace('/api/battle', '') || '/'
  if (path === '/health' || path === '/') return json(res, 200, { ok: true, protocol: PROTOCOL_VERSION, rooms: roomCount(), players: playerCount(), queue: queueLength(), uptime: Math.round(process.uptime()) })
  if (path === '/metrics' && (!env.METRICS_KEY || req.headers['x-metrics-key'] === env.METRICS_KEY)) {
    const live = [...allRooms()].map(r => r.match).filter(m => m?._timer)
    const ticks = live.reduce((n, m) => n + m.stats.ticks, 0), ms = live.reduce((n, m) => n + m.stats.ms, 0)
    return json(res, 200, {
      ...count, sockets: io.engine.clientsCount, rooms: roomCount(), liveMatches: live.length,
      tickMs: ticks ? +(ms / ticks).toFixed(3) : 0, worstTickMs: +Math.max(0, ...live.map(m => m.stats.worst)).toFixed(2),
      memoryMb: Math.round(process.memoryUsage().rss / 1048576), cpuSeconds: +(process.cpuUsage().user / 1e6).toFixed(1), uptime: Math.round(process.uptime()),
    })
  }
  json(res, 404, { ok: false })
})

const io = new Server(server, {
  path: env.BATTLE_PATH || '/socket.io',
  transports: SCALED ? ['websocket'] : ['websocket', 'polling'],
  allowRequest: (req, ok) => { const o = req.headers.origin; ok(null, ORIGINS.includes('*') || !o || ORIGINS.includes(o)) },
  cors: { origin: ORIGINS.includes('*') ? true : ORIGINS, methods: ['GET', 'POST'] },
  // Above our own cap, so a robot that is too big gets an answer in words
  // instead of a dropped connection.
  maxHttpBufferSize: LIMITS.maxPayloadBytes * 2,
  // A player's screen can be busy for many seconds as it draws the arena for the
  // first time, and answers nothing meanwhile. That is not a lost connection.
  pingInterval: 8000, pingTimeout: 25000,
})

const toRoom = (room, event, data) => io.to(room.code).emit(event, data)
const tell = (room) => toRoom(room, S2C.room, roomView(room))

// ── Matches ─────────────────────────────────────────────────────────────────

async function beginMatch(room) {
  if (inMatch(room)) return
  room.phase = PHASE.loading
  room.mode = agreedMode(room)                // locked for this match
  const players = room.slots.map(s => ({ id: s.playerId, robot: s.robot }))
  for (const s of room.slots) { s.loaded = false; s.rematch = false }
  tell(room)
  try {
    room.match?.stop()
    const id = randomBytes(6).toString('hex')
    const match = new Match(players, (event, p) => {
      toRoom(room, S2C[event] || event, p)
      if (event === 'finished') ended(room, match)
    }, { matchMs: MATCH_MS, id, mode: room.mode })
    room.match = match
    await match.build()
    count.matches++
    log('match', { room: room.code, match: id })
    // Both screens build both robots before anybody can move.
    toRoom(room, S2C.loadout, loadoutOf(room))
    clearTimeout(room.timer)
    room.timer = setTimeout(() => cancelLoading(room, match), LOAD_MS)
    maybeCount(room)
  } catch (e) {
    count.errors++
    log('match-failed', { room: room.code, why: e?.message })
    abort(room, /too big/.test(e?.message) ? e.message : 'The battle could not be set up. Try again.')
  }
}

const loadoutOf = (room) => ({ match: room.match.id, mode: room.match.mode.id, arena: room.match.plan, robots: room.slots.map(s => ({ playerId: s.playerId, name: s.name, robot: s.robot })) })

function maybeCount(room) {
  const m = room.match
  if (room.phase !== PHASE.loading || !m || !room.slots.every(s => s.loaded)) return
  clearTimeout(room.timer)
  m.countdown()
  m.start()
  room.phase = PHASE.countdown
  tell(room)
}

function cancelLoading(room, match) {
  if (room.match !== match || room.phase !== PHASE.loading) return
  count.loadFailures++
  const slow = room.slots.filter(s => !s.loaded).map(s => s.name)
  abort(room, `${slow.join(' and ') || 'Someone'} could not load the arena. Try again.`)
}

/** Back to the room, no result. */
function abort(room, message) {
  clearTimeout(room.timer)
  room.match?.stop()
  room.match = null
  room.phase = PHASE.waiting
  for (const s of room.slots) { s.ready = false; s.loaded = false; s.rematch = false }
  toRoom(room, S2C.cancelled, { message })
  tell(room)
}

function ended(room, match) {
  if (room.match !== match || room.phase === PHASE.over) return
  clearTimeout(room.timer)
  room.phase = PHASE.over
  count.finished++
  for (const s of room.slots) { s.ready = false; s.loaded = false; s.rematch = false }
  log('finished', { room: room.code, match: match.id, method: match.result?.method, seconds: Math.round(match.activeMs / 1000), tickMs: +(match.stats.ms / Math.max(1, match.stats.ticks)).toFixed(2) })
  touch(room)
  tell(room)
}

/** A player's connection has gone. Hold the fight for them, for a while. */
function dropped(room, playerId) {
  const s = seatOf(room, playerId)
  if (!s || s.goneAt) return
  s.goneAt = Date.now()
  s.ready = false
  toRoom(room, S2C.opponentGone, { playerId, graceMs: GRACE_MS })
  if (room.phase === PHASE.loading) { abort(room, `${s.name} lost their connection.`); return }
  if (room.match?.pause(GRACE_MS)) {
    room.phase = PHASE.paused
    clearTimeout(room.timer)
    room.timer = setTimeout(() => {
      if (room.phase !== PHASE.paused) return
      const here = room.slots.filter(x => !x.goneAt)
      room.match?.finish(here.length === 1 ? here[0].playerId : null, 'left')
    }, GRACE_MS)
  }
  tell(room)
}

/** They are back. */
function returned(room, playerId, socket) {
  const s = seatOf(room, playerId)
  if (!s) return
  s.goneAt = null
  count.rejoins++
  // Back so fast that the fight never paused: a key let go meanwhile was never heard.
  if (room.phase === PHASE.active) room.match?.halt(playerId)
  toRoom(room, S2C.opponentGone, null)
  if (room.match && inMatch(room)) {
    socket.emit(S2C.loadout, { ...loadoutOf(room), rejoin: true })
    if (room.phase === PHASE.paused) {
      room.match.snapshot()
      if (room.slots.every(x => !x.goneAt)) { clearTimeout(room.timer); room.match.resume(); room.phase = PHASE.countdown }
    }
  }
  tell(room)
}

// The match moves itself from counting to fighting; the room follows.
setInterval(() => {
  for (const room of allRooms()) {
    const p = room.match?.phase
    if (room.phase === PHASE.countdown && p === PHASE.active) { room.phase = PHASE.active; tell(room) }
    if (room.phase === PHASE.active) touch(room)
  }
}, 200).unref()

// ── Connections ─────────────────────────────────────────────────────────────

function limiter(perSecond) {
  let n = 0, at = Date.now()
  return () => { const now = Date.now(); if (now - at > 1000) { at = now; n = 0 } return ++n <= perSecond }
}
const perAddress = new Map()      // address → { n, at }: rooms made in the last minute
function mayCreate(address) {
  const now = Date.now(), e = perAddress.get(address)
  if (!e || now - e.at > 60_000) { perAddress.set(address, { n: 1, at: now }); return true }
  return ++e.n <= 20
}

io.on('connection', (socket) => {
  count.connections++
  const playerId = publicId(socket.handshake.auth?.playerId)
  const version = Number(socket.handshake.auth?.protocol)
  if (version && version !== PROTOCOL_VERSION) {
    socket.emit(S2C.error, { message: 'Constructa has been updated. Reload the page to play.', fatal: true })
    socket.disconnect(true)
    return
  }
  // One live connection per player: a newer one takes over.
  for (const s of io.sockets.sockets.values()) if (s !== socket && s.data.playerId === playerId) { s.data.replaced = true; s.disconnect(true) }
  socket.data.playerId = playerId
  socket.emit(S2C.room, { you: playerId, protocol: PROTOCOL_VERSION, scaled: SCALED, has: roomOf(playerId)?.code || null })

  const allowInput = limiter(LIMITS.inputsPerSecond), allowAction = limiter(12), allowWeapon = limiter(40)
  const refuse = (ack, reason) => { count.rejected++; ack?.({ ok: false, reason }); socket.emit(S2C.error, { message: reason }) }
  // Every handler: rate limited, and a malformed message can never throw out.
  const on = (event, limit, fn) => socket.on(event, (raw, ack) => {
    if (typeof raw === 'function') { ack = raw; raw = {} }
    if (!limit()) return
    try { fn(raw && typeof raw === 'object' ? raw : {}, typeof ack === 'function' ? ack : null) } catch (e) { count.invalid++; log('bad-message', { event, why: e?.message }) }
  })
  const room = () => roomOf(playerId)

  // Reconnected into a seat that is still being held.
  if (room()) { socket.join(room().code); returned(room(), playerId, socket) }

  on(C2S.createRoom, allowAction, (req, ack) => {
    if (!mayCreate(String(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address).split(',')[0])) return refuse(ack, 'Too many rooms at once. Wait a minute and try again.')
    if (room() && inMatch(room())) return refuse(ack, 'Finish your battle first.')
    const was = room()
    const r = createRoom({ hostPlayerId: playerId, name: req.name })
    if (!r.ok) return refuse(ack, r.reason)
    if (was) { socket.leave(was.code); tell(was) }
    count.rooms++
    socket.join(r.room.code)
    ack?.({ ok: true, code: r.room.code, you: playerId })
    tell(r.room)
  })

  on(C2S.joinRoom, allowAction, (req, ack) => {
    const code = normalizeRoomCode(req.code)
    if (!isRoomCode(code)) return refuse(ack, `That is not a room code. They are ${CODE_LENGTH} letters and numbers.`)
    const was = room()
    if (was && was.code !== code && inMatch(was)) return refuse(ack, 'Finish your battle first.')
    const r = joinRoom(code, { playerId, name: req.name })
    if (!r.ok) return refuse(ack, r.reason)
    if (was && was !== r.room) { socket.leave(was.code); tell(was) }
    socket.join(code)
    ack?.({ ok: true, code, you: playerId, rejoined: !!r.rejoined })
    if (r.rejoined) returned(r.room, playerId, socket)
    tell(r.room)
  })

  on(C2S.submitRobot, allowAction, (req, ack) => {
    const rm = room(), no = (reason) => { count.rejected++; ack?.({ ok: false, reason }); socket.emit(S2C.rejected, { message: reason }) }
    const seat = seatOf(rm, playerId)
    if (!seat) return no('You are not in a room.')
    if (inMatch(rm)) return no('Wait until this battle is over.')
    if (payloadBytes(req.robot) > LIMITS.maxPayloadBytes) return no('That robot is too big to send. Try a simpler design.')
    const clean = sanitizeRobotPayload(req.robot)
    if (!clean.ok) return no(clean.reason)
    let measured
    try { measured = measure(clean.robot) } catch { return no('That robot could not be measured. Try a simpler design.') }
    const fits = planArena([outline(measured)])
    if (!fits.ok) return no(fits.reason)
    if (measured.fairness?.legal === false) return no(measured.fairness.violations?.[0]?.msg || 'That robot does not fit the rules.')
    Object.assign(seat, { robot: clean.robot, measured, ready: false, rematch: false, rev: (seat.rev || 0) + 1 })
    touch(rm)
    ack?.({ ok: true, mass: measured.stats.mass, cls: measured.stats.class })
    // The other player's lobby shows the real robot.
    toRoom(rm, S2C.robot, { playerId, rev: seat.rev, robot: clean.robot })
    tell(rm)
  })

  // "Show me what they are bringing" — after joining a room with a robot in it.
  on(C2S.robots, allowAction, () => {
    for (const s of room()?.slots || []) if (s.robot) socket.emit(S2C.robot, { playerId: s.playerId, rev: s.rev, robot: s.robot })
  })

  on(C2S.setReady, allowAction, (req, ack) => {
    const rm = room(), seat = seatOf(rm, playerId)
    if (!seat) return
    if (!seat.robot) return refuse(ack, 'Send your robot first.')
    if (inMatch(rm)) return refuse(ack, 'The battle is already starting.')
    if (req.ready !== false && !agreedMode(rm)) return refuse(ack, 'Choose the same Battle mode first.')
    if (rm.phase === PHASE.over) { rm.phase = PHASE.waiting }
    seat.ready = req.ready !== false
    touch(rm)
    ack?.({ ok: true })
    tell(rm)
    if (readyToStart(rm)) beginMatch(rm)
  })

  // Each player picks their own; a match needs both to pick the same one.
  on(C2S.setMode, allowAction, (req, ack) => {
    const rm = room(), seat = seatOf(rm, playerId)
    if (!seat) return
    if (inMatch(rm)) return refuse(ack, 'The battle has already started.')
    if (!isMode(req?.mode)) return refuse(ack, 'That is not a battle mode.')
    if (seat.mode !== req.mode) {
      seat.mode = req.mode
      // A new choice undoes the agreement: everyone says ready again.
      for (const s of rm.slots) { s.ready = false; s.rematch = false }
    }
    touch(rm)
    ack?.({ ok: true })
    tell(rm)
  })

  on(C2S.loaded, allowAction, (req) => {
    const rm = room(), seat = seatOf(rm, playerId)
    // Both screens must be showing the arena this fight is in.
    if (!seat || req.match !== rm.match?.id || req.arena !== rm.match.plan.id) return
    seat.loaded = true
    tell(rm)
    maybeCount(rm)
  })

  on(C2S.rematch, allowAction, (req) => {
    const rm = room(), seat = seatOf(rm, playerId)
    if (!seat || rm.phase !== PHASE.over) return
    seat.rematch = req.want !== false
    if (req.want === false) toRoom(rm, S2C.rematchOff, { playerId, name: seat.name })
    tell(rm)
    if (rm.slots.length === 2 && agreedMode(rm) && rm.slots.every(s => s.rematch && !s.goneAt)) beginMatch(rm)
  })

  // Back to the room to change robots. Everyone stays.
  on(C2S.toLobby, allowAction, () => {
    const rm = room(), seat = seatOf(rm, playerId)
    if (!seat || inMatch(rm)) return
    seat.rematch = seat.ready = false
    toRoom(rm, S2C.rematchOff, { playerId, name: seat.name })
    tell(rm)
  })

  on(C2S.input, allowInput, (raw) => { const m = room()?.match; if (m?.live) m.setInput(playerId, sanitizeInput(raw)) })
  on(C2S.action, allowWeapon, (raw) => { const a = sanitizeAction(raw); if (a) room()?.match?.action(playerId, a); else count.invalid++ })

  const quit = () => {
    const rm = room()
    if (!rm) return
    if (rm.match && inMatch(rm)) {
      if (rm.phase === PHASE.loading) abort(rm, 'Your friend left.')
      else rm.match.finish(rm.match.other(playerId), 'forfeit')
    }
  }
  on(C2S.forfeit, allowAction, quit)
  on(C2S.leaveRoom, allowAction, () => {
    quit()
    const rm = leaveRoom(playerId)
    if (!rm) return
    socket.leave(rm.code)
    toRoom(rm, S2C.opponentGone, { playerId, permanent: true })
    if (rm.slots.length && rm.phase !== PHASE.over) rm.phase = PHASE.waiting
    tell(rm)
  })

  on(C2S.queueJoin, allowAction, (req, ack) => {
    if (room()) return refuse(ack, 'Leave your room first.')
    const n = enqueue(playerId, req.name)
    ack?.({ ok: true, position: n })
    socket.emit(S2C.queue, { searching: true, position: n })
    const pair = takePair()
    if (!pair) return
    const r = createRoom({ hostPlayerId: pair[0].playerId, name: pair[0].name, isPublic: true })
    if (!r.ok) return
    joinRoom(r.room.code, { playerId: pair[1].playerId, name: pair[1].name })
    for (const q of pair) {
      const s = [...io.sockets.sockets.values()].find(x => x.data.playerId === q.playerId)
      if (s) { s.join(r.room.code); s.emit(S2C.queue, { searching: false, matched: true, code: r.room.code }) }
    }
    tell(r.room)
  })
  on(C2S.queueLeave, allowAction, () => { dequeue(playerId); socket.emit(S2C.queue, { searching: false }) })

  socket.on(C2S.ping, (t, ack) => { if (typeof ack === 'function') ack({ t, now: Date.now() }) })

  socket.on('disconnect', () => {
    dequeue(playerId)
    if (!socket.data.replaced && room()) dropped(room(), playerId)
  })
})

setInterval(() => {
  const n = sweep()
  if (n) log('swept', { rooms: n })
  for (const [a, e] of perAddress) if (Date.now() - e.at > 60_000) perAddress.delete(a)
}, 30_000).unref()

process.on('unhandledRejection', (e) => { count.errors++; log('unhandled', { why: e?.message }) })

// A deploy or a restart: say so, then go.
let closing = false
function shutdown() {
  if (closing) return
  closing = true
  log('shutdown')
  io.emit(S2C.error, { message: 'The battle server is restarting. Try again in a minute.' })
  for (const r of [...allRooms()]) destroyRoom(r.code)
  setTimeout(() => { io.close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref() }, 300)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)

await initPhysics()
if (!SCALED) server.listen(PORT, () => log('listening', { port: PORT, origins: ORIGINS, protocol: PROTOCOL_VERSION }))

export { io }
export default server
