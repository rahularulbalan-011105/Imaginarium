import Peer from 'peerjs'
import { useGameStore } from '../stores/gameStore.js'
import { resolveIce } from './iceConfig.js'

// WebRTC peer-to-peer transport for online battles, using PeerJS's free public
// signalling broker. One player hosts (gets a room code), the other joins with
// it; after that they're connected directly. `onData` routes game messages to
// BattleManager. No custom server required.

const PREFIX = 'atumx-'
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'   // no ambiguous chars

// The ICE config is RESOLVED AT CONNECT TIME by `iceConfig.js`, not hardcoded
// here. It used to be a fixed list pointing at the free Open Relay TURN
// servers; that service has since been retired and its DNS now resolves to
// reserved blackhole addresses, so it produced no relay candidates and no
// error — strict networks simply failed with nothing to show the player.
// Credentials now come from a Supabase Edge Function, are short-lived, and fall
// back to STUN-only rather than blocking a match.
const CONNECT_TIMEOUT_MS = 14000

function makeCode() {
  let s = ''
  for (let i = 0; i < 5; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]
  return s
}

class NetworkManager {
  constructor() {
    this.peer = null
    this.conn = null
    this.role = null
    this.onData = null     // (msg) => void
    this.onReady = null    // () => void  (connection open)
    this.onClose = null
    this._timer = null
    this._ice = null
    // Bumped by every host()/join()/disconnect(), so an ICE fetch that resolves
    // after the player backed out cannot create an orphaned peer.
    this._gen = 0
  }

  /** What the live connection is using: 'relay' available, or direct-only. */
  get relayAvailable() { return !!this._ice?.relay }

  _set(p) { useGameStore.getState().sync(p) }
  _clearTimer() { if (this._timer) { clearTimeout(this._timer); this._timer = null } }

  // Record what kind of connection this match can actually make, so the Battle
  // panel can warn BEFORE two people try and fail.
  _applyRelayState(ice) {
    this._ice = ice
    this._set({
      relayState: ice.relay ? 'ready' : 'none',
      relayProvider: ice.provider || '',
      relayReason: ice.reason || '',
    })
  }

  host() {
    this.disconnect()
    this.role = 'host'
    const code = makeCode()
    // The code is shown immediately; the ICE fetch happens behind it, so the
    // host can start reading the code out loud while credentials resolve.
    this._set({ role: 'host', connState: 'waiting', roomCode: code, netError: '', relayState: 'checking', relayReason: '' })
    const gen = ++this._gen
    resolveIce().then((ice) => {
      // The player may have backed out while we waited; don't resurrect a peer
      // after disconnect() — that leaves a live broker registration behind.
      if (gen !== this._gen) return
      this._applyRelayState(ice)
      this.peer = new Peer(PREFIX + code, { config: { iceServers: ice.iceServers }, debug: 1 })
      this.peer.on('open', () => this._set({ connState: 'waiting' }))
      this.peer.on('connection', (conn) => this._bind(conn))
      // The free broker drops idle peers; re-register so the room code stays alive.
      this.peer.on('disconnected', () => {
        console.warn('[net] host disconnected from broker — reconnecting')
        try { this.peer.reconnect() } catch (_) {}
      })
      this.peer.on('error', (e) => {
        console.error('[net] host peer error', e)
        this._set({ connState: 'error', netError: e?.type || String(e) })
      })
    })
    return code
  }

  join(code) {
    this.disconnect()
    this.role = 'guest'
    const clean = String(code || '').trim().toUpperCase()
    this._set({ role: 'guest', connState: 'connecting', roomCode: clean, netError: '', relayState: 'checking', relayReason: '' })
    this._joinTarget = PREFIX + clean
    this._joinTries = 0
    const gen = ++this._gen
    resolveIce().then((ice) => {
      if (gen !== this._gen) return
      this._applyRelayState(ice)
      this._startGuestPeer(ice)
    })
  }

  _startGuestPeer(ice) {
    this.peer = new Peer(undefined, { config: { iceServers: ice.iceServers }, debug: 1 })
    this.peer.on('open', () => this._attemptConnect())
    this.peer.on('disconnected', () => { try { this.peer.reconnect() } catch (_) {} })
    this.peer.on('error', (e) => {
      console.error('[net] guest peer error', e)
      // peer-unavailable can be transient (host still re-registering) — retry a few times
      if (e?.type === 'peer-unavailable' && this._joinTries < 4) {
        console.warn('[net] host not found yet — retrying', this._joinTries)
        this._clearTimer()
        this._timer = setTimeout(() => this._attemptConnect(), 1500)
        return
      }
      const msg = e?.type === 'peer-unavailable'
        ? 'no host with that code — make sure the host screen still shows the code and retry'
        : (e?.type || String(e))
      this._set({ connState: 'error', netError: msg })
    })
  }

  _attemptConnect() {
    if (!this.peer || this.peer.destroyed) return
    this._joinTries++
    const conn = this.peer.connect(this._joinTarget, { reliable: true })
    this._bind(conn)
    this._clearTimer()
    this._timer = setTimeout(() => {
      if (useGameStore.getState().connState !== 'connected') {
        if (this._joinTries < 4) { console.warn('[net] connect attempt timed out — retrying'); this._attemptConnect() }
        else {
          console.error('[net] connect failed after retries')
          // Distinguish the two very different causes. "Wrong code" is the
          // player's problem; "no relay" is ours, and saying so saves them
          // retrying a code that was never the issue.
          const netError = this.relayAvailable
            ? 'could not reach host. Check the code, that the host is still on the waiting screen, and retry.'
            : 'could not reach host — and there is no TURN relay available, so a direct connection was the only option. ' +
              'This is the expected result if either player is on mobile data, a corporate/university network, or a strict-NAT ISP. ' +
              'Try both players on home wifi, or configure a TURN provider (docs/ONLINE-PLAY.md).'
          this._set({ connState: 'error', netError })
          try { conn.close() } catch (_) {}
        }
      }
    }, CONNECT_TIMEOUT_MS)
  }

  _bind(conn) {
    this.conn = conn
    conn.on('open', () => {
      this._clearTimer()
      console.log('[net] connection open')
      this._set({ connState: 'connected' })
      this.onReady && this.onReady()
    })
    conn.on('data', (d) => { this.onData && this.onData(d) })
    conn.on('close', () => { this._set({ connState: 'closed' }); this.onClose && this.onClose() })
    conn.on('error', (e) => { console.error('[net] conn error', e); this._set({ connState: 'error', netError: e?.type || String(e) }) })
  }

  send(msg) {
    if (this.conn && this.conn.open) { try { this.conn.send(msg) } catch (_) {} }
  }

  isConnected() { return !!(this.conn && this.conn.open) }

  disconnect() {
    this._gen++          // abandon any in-flight ICE fetch for the old session
    this._clearTimer()
    try { this.conn?.close() } catch (_) {}
    try { this.peer?.destroy() } catch (_) {}
    this.conn = null
    this.peer = null
  }
}

export const networkManager = new NetworkManager()
