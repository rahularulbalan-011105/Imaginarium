// ─────────────────────────────────────────────────────────────────────────────
// Online battle client — the browser half of the authoritative protocol.
//
// It sends inputs and renders what the server says. It deliberately holds NO
// opinion about health, damage or who won: those arrive in snapshots and
// events. If this file ever starts computing damage locally, the two players
// will stop agreeing about the match, which is the exact failure the server
// exists to prevent.
//
// Socket.IO is loaded lazily, so a player who never goes online never
// downloads it.
// ─────────────────────────────────────────────────────────────────────────────

import { C2S, S2C, PHASE, RATES, PROTOCOL_VERSION, DEFAULT_SERVER_URL, normalizeRoomCode } from '../../net/protocol.js'
import { serializeRobot } from '../../net/serializeRobot.js'
import { robotName } from '../../combat/robotName.js'
import { useSceneStore } from '../../stores/sceneStore.js'
import { robotOptions, assemblyMembers } from '../../utils/robotAssembly.js'
import { useOnlineStore } from '../../stores/onlineStore.js'
import { recordResult } from './battleRecord.js'

const here = typeof location !== 'undefined' ? location.hostname : ''
const LOCAL = here === 'localhost' || here === '127.0.0.1'
// The dev server passes /socket.io on to the battle server (vite.config.js), so a
// page opened through a tunnel such as ngrok reaches it at its own address.
const TUNNEL = import.meta.env.DEV && typeof location !== 'undefined' ? location.origin : ''
// No address on a built site: online play is simply not set up.
const SERVER_PATH = import.meta.env.VITE_BATTLE_PATH || '/socket.io'
const SERVER_URL = import.meta.env.VITE_BATTLE_SERVER_URL || import.meta.env.VITE_BATTLE_SERVER || (LOCAL ? DEFAULT_SERVER_URL : TUNNEL)
export const onlineAvailable = () => !!SERVER_URL
const PLAYER_KEY = 'constructa.playerId'

// A random secret, kept for this tab, so a reload rejoins its own seat. It is not
// an account and carries nothing personal. (Per tab: two tabs are two players.)
function playerId() {
  try {
    let v = sessionStorage.getItem(PLAYER_KEY)
    if (!v) { v = crypto.randomUUID(); sessionStorage.setItem(PLAYER_KEY, v) }
    return v
  } catch { return crypto.randomUUID() }
}

class OnlineBattle {
  constructor() {
    this.socket = null
    this.code = null
    this.you = null
    this._seq = 0
    this._inputTimer = null
    this.sent = []               // recent inputs, for drawing our own robot
    this._input = { fwd: 0, turn: 0, primary: false, secondary: false }
    this.onSnapshot = null       // (snap) => void   — the renderer hook
    this.onEvent = null          // (evt) => void
    this.onFinished = null
  }

  get connected() { return !!this.socket?.connected }

  async connect() {
    if (this.socket) return this.socket
    this.code ||= lastRoom()
    const st = useOnlineStore.getState()
    st.set({ status: 'connecting', error: null })
    const { io } = await import('socket.io-client')
    this.socket = io(SERVER_URL, {
      path: SERVER_PATH, transports: ['websocket'],
      auth: { playerId: playerId(), protocol: PROTOCOL_VERSION },
      reconnectionDelay: 500, reconnectionDelayMax: 3000,
    })

    const s = this.socket
    s.on('connect', () => { useOnlineStore.getState().set({ status: 'online', error: null }); this._seq = Math.max(this._seq, Date.now() % 1e9) })
    s.on('connect_error', (e) => useOnlineStore.getState().set({
      status: 'offline',
      // The server being down is by far the likeliest cause, and "xhr poll
      // error" tells a child nothing.
      error: 'Could not reach the battle server. It may be offline.',
    }))
    s.on('disconnect', () => useOnlineStore.getState().set({ status: 'offline' }))

    s.on(S2C.room, (view) => {
      if (view?.you && !view.code) {
        this.you = view.you; this.scaled = !!view.scaled; this.bornAt = performance.now()
        // We had a room, and this copy of the server does not know us.
        if (this.code && view.has !== this.code && !this._seeking) this._seek()
        this._hello?.()
        return
      }
      this.code = view?.code || this.code
      remember(this.code)
      useOnlineStore.getState().set({ room: view, error: null })
    })
    s.on(S2C.rejected, (p) => useOnlineStore.getState().set({ rejected: p?.message || 'That robot was refused.' }))
    s.on(S2C.error, (p) => useOnlineStore.getState().set({ error: p?.message || 'Something went wrong.' }))
    s.on(S2C.countdown, (p) => useOnlineStore.getState().set({ countdown: p }))
    s.on(S2C.queue, (p) => useOnlineStore.getState().set({ queue: p }))
    s.on(S2C.opponentGone, (p) => useOnlineStore.getState().set({ opponentGone: p }))
    s.on(S2C.snapshot, (snap) => { this.onSnapshot?.(snap) })
    s.on(S2C.event, (evt) => { this.onEvent?.(evt) })
    s.on(S2C.robot, (p) => useOnlineStore.getState().set(st2 => ({ robots: { ...st2.robots, [p.playerId]: p } })))
    s.on(S2C.rematchOff, (p) => { if (p.playerId !== this.you) useOnlineStore.getState().set({ notice: `${p.name} went back to the room.` }) })
    s.on(S2C.cancelled, (p) => useOnlineStore.getState().set({ error: p?.message || 'The battle did not start.' }))
    s.on(S2C.finished, (res) => {
      this.stopInput()
      const them = useOnlineStore.getState().room?.players?.find(x => x.playerId !== this.you)?.playerId
      recordResult(res, { me: this.you, them, code: this.code })     // before the store, so the room redraws with it
      useOnlineStore.getState().set({ result: res })
      this.onFinished?.(res)
    })
    return s
  }

  /** A fresh connection, resolved once the server has greeted us. */
  _fresh() {
    return new Promise((res) => {
      const t = setTimeout(res, 6000)
      this._hello = () => { clearTimeout(t); this._hello = null; res() }
      this.socket.disconnect().connect()
    })
  }

  /** Take our seat, knocking again if this copy of the server has no such room. */
  async _knock(code, name, tries = 14) {
    for (let i = 0; ; i++) {
      const r = await new Promise((res) => this.socket.timeout(6000).emit(C2S.joinRoom, { code, name }, (e, x) => res(e ? { ok: false, reason: 'Could not reach the battle server.' } : x)))
      if (r.ok || !this.scaled || i >= tries || !/no room/i.test(r.reason || '')) return r
      await this._fresh()
    }
  }

  async _seek() {
    this._seeking = true
    const r = await this._knock(this.code)
    this._seeking = false
    if (!r.ok && this.code) { this.code = null; remember(null); useOnlineStore.getState().set({ room: null, error: 'That room has closed. Make a new one.' }) }
  }

  /** Before a fight: a connection young enough to last it. Some hosts cap them at five minutes. */
  async renew(olderThan = 45000) {
    if (!this.scaled || !this.socket?.connected || performance.now() - this.bornAt < olderThan) return
    this._seeking = true
    await this._fresh()
    if (this.code) await this._knock(this.code)
    this._seeking = false
  }

  async createRoom(name) {
    await this.connect()
    return new Promise((res) => this.socket.emit(C2S.createRoom, { name }, (r) => {
      if (r?.ok) { this.code = r.code; this.you = r.you }
      else useOnlineStore.getState().set({ error: r?.reason || 'Could not make a room.' })
      res(r)
    }))
  }

  async joinRoom(code, name) {
    await this.connect()
    const clean = normalizeRoomCode(code)
    this._seeking = true
    const r = await this._knock(clean, name)
    this._seeking = false
    if (r?.ok) { this.code = r.code; this.you = r.you; useOnlineStore.getState().set({ error: null }) }
    else useOnlineStore.getState().set({ error: r?.reason || 'Could not join that room.' })
    return r
  }

  /** Send the player's robot. The server decides what it weighs and whether it is legal. */
  async submitRobot(rootId) {
    let payload
    // The friend sees the same robot name you do (combat/robotName.js).
    const scene = useSceneStore.getState()
    const count = robotOptions().filter(o => !scene.objects.find(x => x.id === o.id)?.transient && assemblyMembers(o.id).length > 1).length
    const name = robotName({ rootName: scene.objects.find(o => o.id === rootId)?.name, projectName: scene.projectName, robotCount: count })
    try { payload = serializeRobot(rootId, { name }) } catch (e) { useOnlineStore.getState().set({ rejected: e.message }); return { ok: false } }
    if (!payload) {
      useOnlineStore.getState().set({ rejected: 'Pick a robot first.' })
      return { ok: false }
    }
    useOnlineStore.getState().set({ rejected: null })
    payload.body = (await import('../CombatManager.js')).combatManager.describeBody(rootId)
    return new Promise((res) => this.socket.emit(C2S.submitRobot, { robot: payload }, (r) => {
      if (!r?.ok) useOnlineStore.getState().set({ rejected: r?.reason || 'That robot was refused.' })
      res(r)
    }))
  }

  setMode(mode) {
    return new Promise((res) => this.socket?.emit(C2S.setMode, { mode }, res))
  }

  setReady(ready = true) {
    return new Promise((res) => this.socket?.emit(C2S.setReady, { ready }, res))
  }

  leave() {
    this.stopInput()
    this.socket?.emit(C2S.leaveRoom)
    this.code = null
    remember(null)
    useOnlineStore.getState().reset()
  }

  loaded(match, arena) { this.socket?.emit(C2S.loaded, { match, arena }) }
  rematch(want = true) { useOnlineStore.getState().set({ notice: null }); this.socket?.emit(C2S.rematch, { want }) }
  toLobby() { this.socket?.emit(C2S.toLobby) }
  askRobots() { this.socket?.emit(C2S.robots) }
  /** Round trip to the server, in ms. */
  ping() { return new Promise((res) => { if (!this.socket?.connected) return res(null); const t = performance.now(); this.socket.timeout(3000).emit(C2S.ping, t, (e) => res(e ? null : Math.round(performance.now() - t))) }) }

  forfeit() { this.socket?.emit(C2S.forfeit) }

  findMatch(name) {
    this.connect().then(() => this.socket.emit(C2S.queueJoin, { name }))
  }
  cancelFind() { this.socket?.emit(C2S.queueLeave) }

  // ── Input ─────────────────────────────────────────────────────────────────
  // Held locally and sent on a timer rather than per keypress: a key held down
  // is one state, not a stream of events, and a fixed rate is what the server's
  // sequence numbers expect.
  setInput(partial) { Object.assign(this._input, partial) }

  sendAction(a) { this.socket?.emit(C2S.action, a) }

  startInput() {
    if (this._inputTimer) return
    this._inputTimer = setInterval(() => {
      if (!this.socket?.connected) return
      this.socket.emit(C2S.input, { ...this._input, seq: ++this._seq, t: Date.now() })
      this.sent.push({ seq: this._seq, at: performance.now(), fwd: this._input.fwd || 0, turn: this._input.turn || 0 })
      if (this.sent.length > 45) this.sent.shift()
    }, 1000 / RATES.inputHz)
  }

  stopInput() {
    if (this._inputTimer) { clearInterval(this._inputTimer); this._inputTimer = null }
    this._input = { fwd: 0, turn: 0, primary: false, secondary: false, recover: false }
  }

  /** The shareable link for this room. */
  inviteLink() {
    if (!this.code) return null
    const u = new URL(window.location.href)
    u.searchParams.set('room', this.code)
    u.hash = ''
    return u.toString()
  }

  /** A room code in the page URL, for someone arriving from an invite. */
  static codeFromUrl() {
    try { return normalizeRoomCode(new URL(window.location.href).searchParams.get('room') || '') || null }
    catch { return null }
  }

  dispose() {
    this.stopInput()
    try { this.socket?.close() } catch { /* already closed */ }
    this.socket = null
    this.code = null
  }
}

const ROOM_KEY = 'constructa.room'
function remember(code) { try { if (code) sessionStorage.setItem(ROOM_KEY, code); else sessionStorage.removeItem(ROOM_KEY) } catch { /* private mode */ } }
/** The room this tab was in before a reload. */
export const lastRoom = () => { try { return sessionStorage.getItem(ROOM_KEY) } catch { return null } }

export const onlineBattle = new OnlineBattle()
if (import.meta.env?.DEV && typeof window !== 'undefined') window.__online = onlineBattle   // dev only: tools/bench/friend-e2e.cjs
export { PHASE, SERVER_URL }
