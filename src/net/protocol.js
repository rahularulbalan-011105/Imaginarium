// ─────────────────────────────────────────────────────────────────────────────
// Online battle protocol — the ONE definition of the wire format.
//
// Imported by both the browser client and the Node server, so the two cannot
// drift. Nothing in here touches the DOM, three.js or a store: it is constants
// and pure helpers, which is what lets the server bundle it.
//
// AUTHORITY MODEL
// The server simulates; clients send inputs and render what comes back. A
// client never reports its own health, damage, energy or result — those arrive
// in snapshots. This is the whole reason the server exists: with split
// authority (what Robo-Sumo does) each side believes its own damage, and two
// players end a match disagreeing about who won.
//
// RATES
// Physics runs faster than the network on purpose. Inputs are cheap and want to
// be fresh; snapshots are the expensive payload and are interpolated on the
// client, so 20 Hz of them looks the same as 60 and costs a third as much.
// ─────────────────────────────────────────────────────────────────────────────

/** Bumped whenever the wire format changes incompatibly. Checked on join. */
export const PROTOCOL_VERSION = 5

/** Robot payload schema version — bumped when robotPayload's shape changes. */
export const ROBOT_SCHEMA_VERSION = 1

export const RATES = {
  physicsHz: 60,     // authoritative step
  inputHz: 30,       // client → server
  snapshotHz: 30,    // server → client
}

// A room code a child can read out over a voice call. No vowels (so it cannot
// spell anything), and no characters that look alike in either case.
export const CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ23456789'
export const CODE_LENGTH = 6

export function isRoomCode(s) {
  return typeof s === 'string' && new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(s.toUpperCase())
}

export function normalizeRoomCode(s) {
  return String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
}

// ── Events ──────────────────────────────────────────────────────────────────
// Named as <direction>:<thing>. C2S = client to server, S2C = server to client.
export const C2S = {
  createRoom: 'c:createRoom',
  joinRoom:   'c:joinRoom',
  leaveRoom:  'c:leaveRoom',
  submitRobot:'c:submitRobot',
  setReady:   'c:setReady',
  setMode:    'c:setMode',    // the battle mode I want (both must pick the same)
  input:      'c:input',
  action:     'c:action',     // one press or release of a weapon action
  forfeit:    'c:forfeit',
  loaded:     'c:loaded',     // my arena is built
  rematch:    'c:rematch',
  toLobby:    'c:toLobby',    // back to the room, keep my seat
  robots:     'c:robots',     // send me the robots in this room
  queueJoin:  'c:queueJoin',    // public matchmaking
  queueLeave: 'c:queueLeave',
  ping:       'c:ping',
}

export const S2C = {
  room:       's:room',         // full room state (players, readiness, phase)
  rejected:   's:rejected',     // your robot was refused, with a friendly reason
  countdown:  's:countdown',
  snapshot:   's:snapshot',     // authoritative state, snapshotHz
  event:      's:event',        // RELIABLE one-offs: damage, detach, weapon state
  finished:   's:finished',
  paused:     's:paused',       // somebody dropped; the fight is frozen
  cancelled:  's:cancelled',    // the match never started
  robot:      's:robot',        // a player's robot, for the lobby
  rematchOff: 's:rematchOff',
  opponentGone:'s:opponentGone',
  error:      's:error',
  pong:       's:pong',
  queue:      's:queue',
  // Both players' full robot payloads, once, as the match is staged — so each
  // client can BUILD the other's robot and see it in the arena.
  loadout:    's:loadout',
}

/** Match phases, in order. */
export const PHASE = {
  waiting: 'waiting',       // room open, fewer than two players or not both ready
  loading: 'loading',       // robots validated, world being built
  countdown: 'countdown',   // 3-2-1-GO; no movement or damage yet
  active: 'active',
  paused: 'paused',         // waiting for a dropped player
  over: 'over',
}

/** Reliable event kinds carried by S2C.event. Each has a monotonic `seq`. */
export const EVENT = {
  damage: 'damage',
  detach: 'detach',
  weapon: 'weapon',
  destroyed: 'destroyed',
  bump: 'bump',                    // a robot arrived hard against a wall (effects only)
}

// ── Input ───────────────────────────────────────────────────────────────────
// The ONLY thing a client is trusted to assert, and even this is clamped.
// `seq` lets the server drop duplicates and stale UDP-ish reordering; `t` is
// the client clock for round-trip measurement only, never for simulation.
export const INPUT_FIELDS = ['fwd', 'turn', 'primary', 'secondary', 'recover', 'seq', 't']

/**
 * Clamp an untrusted input to something physically expressible. A client that
 * sends fwd: 1e9 or NaN must not be able to launch its robot out of the arena,
 * so this runs on the SERVER on every packet — never only on the client.
 */
export function sanitizeInput(raw) {
  const num = (v) => (Number.isFinite(+v) ? +v : 0)
  const unit = (v) => Math.max(-1, Math.min(1, num(v)))
  return {
    fwd: unit(raw?.fwd),
    turn: unit(raw?.turn),
    primary: !!raw?.primary,
    secondary: !!raw?.secondary,
    recover: !!raw?.recover,
    aim: raw?.aim && ['x', 'y', 'z'].every(k => Number.isFinite(raw.aim[k]) && Math.abs(raw.aim[k]) < 300) ? { x: raw.aim.x, y: raw.aim.y, z: raw.aim.z } : null,
    seq: Math.max(0, Math.floor(num(raw?.seq))),
    t: num(raw?.t),
  }
}

export const NEUTRAL_INPUT = Object.freeze({ fwd: 0, turn: 0, primary: false, secondary: false, recover: false, seq: 0, t: 0 })

/** A weapon action from a client, or null. What it DOES is the server's business. */
export function sanitizeAction(raw) {
  const slot = Number(raw?.slot)
  if (!Number.isInteger(slot) || slot < 0 || slot > 7) return null
  if (typeof raw.action !== 'string' || raw.action.length > 20) return null
  return { slot, action: raw.action, phase: raw.phase === 'release' ? 'release' : 'press', mode: ['press', 'hold', 'toggle'].includes(raw.mode) ? raw.mode : null }
}

// ── Limits ──────────────────────────────────────────────────────────────────
// Server-enforced ceilings. These are abuse limits, not game balance — game
// balance lives in fairnessRules.js, which the server also applies.
export const LIMITS = {
  maxPlayersPerRoom: 2,
  maxRooms: 500,
  maxPartsPerRobot: 400,       // a 10k-part robot is a denial of service, not a design
  maxPayloadBytes: 1536 * 1024,
  roomIdleMs: 10 * 60 * 1000,  // an untouched room is swept
  rejoinGraceMs: 30 * 1000,    // how long a disconnected player's slot is held
  matchMs: 3 * 60 * 1000,      // spec §22: three minutes
  countdownMs: 3200,
  inputsPerSecond: 60,         // per socket, before throttling kicks in
}

/** Default public server URL, overridable at build time. */
export const DEFAULT_SERVER_URL = 'http://localhost:8787'
