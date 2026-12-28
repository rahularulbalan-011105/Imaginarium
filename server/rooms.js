// ─────────────────────────────────────────────────────────────────────────────
// Rooms — private two-player battle rooms, and the public matchmaking queue.
//
// A room outlives its matches: it is where two friends meet, fight, and fight
// again. A player's SEAT is keyed by their player id, not their socket, so a
// dropped connection keeps its place for LIMITS.rejoinGraceMs.
//
// WHO A PLAYER IS: the browser holds a random secret. The id everyone else sees
// is a hash of it, so knowing an opponent's id does not let you sit in their
// seat. No accounts, emails or addresses are stored or sent.
// ─────────────────────────────────────────────────────────────────────────────

import { createHmac, randomBytes, randomInt } from 'node:crypto'
import { CODE_ALPHABET, CODE_LENGTH, LIMITS, PHASE } from '../src/net/protocol.js'

const SECRET = process.env.SESSION_SECRET || randomBytes(32).toString('hex')
const MAX_ROOMS = Number(process.env.MAX_ACTIVE_ROOMS) || LIMITS.maxRooms
const GRACE_MS = process.env.RECONNECT_SECONDS ? Number(process.env.RECONNECT_SECONDS) * 1000 : LIMITS.rejoinGraceMs
export { GRACE_MS }

const rooms = new Map()         // code → room
const byPlayer = new Map()      // playerId → code
let queue = []                  // public matchmaking: [{ playerId, name, joinedAt }]

/** A browser's secret → the public id. */
export function publicId(secret) {
  const s = typeof secret === 'string' && secret.length >= 8 && secret.length <= 100 ? secret : randomBytes(16).toString('hex')
  return createHmac('sha256', SECRET).update(s).digest('hex').slice(0, 16)
}

function makeCode() {
  let code
  do { code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('') } while (rooms.has(code))
  return code
}

export function createRoom({ hostPlayerId, name, isPublic = false }) {
  if (rooms.size >= MAX_ROOMS) return { ok: false, reason: 'The server is full right now. Try again in a minute.' }
  leaveRoom(hostPlayerId)                   // one seat each
  const room = {
    code: makeCode(), createdAt: Date.now(), touchedAt: Date.now(), isPublic,
    phase: PHASE.waiting,
    slots: [],          // { playerId, name, ready, robot, measured, goneAt, loaded, rematch }
    match: null,
  }
  rooms.set(room.code, room)
  const joined = joinRoom(room.code, { playerId: hostPlayerId, name })
  if (!joined.ok) { rooms.delete(room.code); return joined }
  return { ok: true, room }
}

export function joinRoom(code, { playerId, name }) {
  const room = rooms.get(code)
  if (!room) return { ok: false, reason: 'No room with that code. Check the letters and try again.' }
  // Already in it (a rejoin) — take the seat back.
  const mine = room.slots.find(s => s.playerId === playerId)
  if (mine) {
    mine.goneAt = null
    if (name) mine.name = cleanName(name)
    touch(room)
    byPlayer.set(playerId, code)
    return { ok: true, room, slot: mine, rejoined: true }
  }
  if (inMatch(room)) return { ok: false, reason: 'That battle has already started.' }
  prune(room)
  if (room.slots.length >= LIMITS.maxPlayersPerRoom) return { ok: false, reason: 'That room is already full.' }
  if (byPlayer.get(playerId) !== code) leaveRoom(playerId)
  const slot = { playerId, name: cleanName(name), ready: false, robot: null, measured: null, goneAt: null, loaded: false, rematch: false, mode: null }
  room.slots.push(slot)
  byPlayer.set(playerId, code)
  touch(room)
  return { ok: true, room, slot }
}

export function leaveRoom(playerId) {
  const code = byPlayer.get(playerId), room = rooms.get(code)
  byPlayer.delete(playerId)
  if (!room) return null
  room.slots = room.slots.filter(s => s.playerId !== playerId)
  for (const s of room.slots) { s.rematch = false; s.ready = false }
  touch(room)
  if (!room.slots.length) destroyRoom(code)
  return room
}

export const inMatch = (room) => [PHASE.loading, PHASE.countdown, PHASE.active, PHASE.paused].includes(room.phase)
export const roomOf = (playerId) => rooms.get(byPlayer.get(playerId) || '') || null
export const getRoom = (code) => rooms.get(code) || null
export const allRooms = () => rooms.values()
export const roomCount = () => rooms.size
export const playerCount = () => byPlayer.size
export const seatOf = (room, playerId) => room?.slots.find(s => s.playerId === playerId) || null

export function destroyRoom(code) {
  const room = rooms.get(code)
  if (!room) return
  clearTimeout(room.timer)
  room.match?.stop()
  room.match = null
  for (const s of room.slots) byPlayer.delete(s.playerId)
  rooms.delete(code)
}

export function touch(room) { room.touchedAt = Date.now() }

const expired = (s) => !!s.goneAt && Date.now() - s.goneAt > GRACE_MS
function prune(room) {
  for (const s of room.slots.filter(expired)) byPlayer.delete(s.playerId)
  room.slots = room.slots.filter(s => !expired(s))
}

/** Both seats filled and connected, both ready, both robots in. */
/** The mode both players picked, or null while they disagree (or one has not picked). */
export const agreedMode = (room) => (room.slots.length === LIMITS.maxPlayersPerRoom && room.slots[0].mode && room.slots.every(s => s.mode === room.slots[0].mode) ? room.slots[0].mode : null)
export const readyToStart = (room) => !inMatch(room) && room.slots.length === LIMITS.maxPlayersPerRoom && !!agreedMode(room) && room.slots.every(s => !s.goneAt && s.robot && s.ready)

/** What a client is told about the room. */
export function roomView(room) {
  return {
    code: room.code, phase: room.phase, isPublic: room.isPublic, match: room.match?.id || null,
    agreed: agreedMode(room), mode: inMatch(room) ? room.mode || null : null,
    players: room.slots.map(s => ({
      playerId: s.playerId, name: s.name, ready: s.ready, mode: s.mode, hasRobot: !!s.robot, connected: !s.goneAt, loaded: s.loaded, rematch: s.rematch,
      robot: s.measured ? {
        name: s.robot.name, parts: s.measured.fairness?.parts ?? s.robot.parts.length, rev: s.rev,
        mass: Math.round((s.measured.stats.mass || 0) * 10) / 10, cls: s.measured.stats.class,
        health: Math.round(s.measured.stats.armorMax + s.measured.stats.coreMax), speed: Math.round(s.measured.stats.maxSpeed * 10) / 10,
        weapons: [...s.robot.parts.map(p => p.weaponId).filter(Boolean), ...s.robot.weapons],
      } : null,
    })),
  }
}

function cleanName(n) {
  const s = String(n || '').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 16)
  return s || `Player ${randomInt(100, 1000)}`
}

// ── Public matchmaking ───────────────────────────────────────────────────────
// Pairs the two who have waited longest. It NEVER quietly substitutes an AI.
export function enqueue(playerId, name) {
  if (!queue.find(q => q.playerId === playerId)) queue.push({ playerId, name, joinedAt: Date.now() })
  return queue.length
}
export function dequeue(playerId) { queue = queue.filter(q => q.playerId !== playerId) }
export function queueLength() { return queue.length }
export function takePair() { return queue.length < 2 ? null : queue.splice(0, 2) }

// ── Housekeeping ────────────────────────────────────────────────────────────
export function sweep() {
  const now = Date.now()
  let swept = 0
  for (const [code, room] of [...rooms]) {
    if (!inMatch(room)) prune(room)
    if (!room.slots.length || now - room.touchedAt > LIMITS.roomIdleMs) { destroyRoom(code); swept++ }
  }
  queue = queue.filter(q => now - q.joinedAt < 5 * 60 * 1000)
  return swept
}
