// ─────────────────────────────────────────────────────────────────────────────
// iceConfig — resolves the WebRTC ICE configuration for an online battle.
//
// Two players connect directly when their networks allow it (STUN is enough).
// When they don't — mobile data, corporate/university wifi, symmetric NAT,
// CGNAT — the connection needs a TURN server to relay the traffic, and TURN
// needs credentials. Those credentials are minted per request by the
// `turn-credentials` Supabase Edge Function, because this app is a public
// static bundle and anything shipped in it is readable by anyone.
//
// The old config hardcoded `openrelay.metered.ca`. That service has since been
// retired and its DNS now points at reserved blackhole addresses (192.0.2.1,
// RFC 5737), so it produced no relay candidates and no error — connections on
// strict networks simply failed with nothing to show the player. A hardcoded
// third-party relay is exactly the thing that rots silently; this resolves at
// connect time and reports what it got.
//
// NOTHING HERE BLOCKS A MATCH. If the function is unreachable, unconfigured or
// slow, we fall back to STUN-only and say so. Play still works for players on
// permissive networks; `relay: false` is what lets the Battle panel tell the
// rest the truth instead of showing a dead progress spinner.
// ─────────────────────────────────────────────────────────────────────────────

import { SUPABASE_FUNCTIONS, SUPABASE_APIKEY } from '../lib/supabaseClient.js'

// Public STUN. Free, no credentials, and enough on its own for most home
// broadband pairings.
export const STUN_ONLY = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

// A player waiting to connect should not stare at a spinner because a
// credential endpoint is slow. Past this, we go with STUN and get on with it.
const FETCH_TIMEOUT_MS = 5000

// Re-fetch well before the credentials expire. Minted TURN credentials carry a
// TTL; serving an expired one would look exactly like a broken relay.
const SAFETY = 0.8

let _cache = null        // { at, ttlMs, value }
let _inflight = null

const stunOnly = (reason, source) => ({
  iceServers: STUN_ONLY,
  relay: false,
  provider: null,
  reason,
  source,
})

/**
 * Resolve the ICE config to hand to RTCPeerConnection / PeerJS.
 * Always resolves — never rejects — so a transport can `await` it freely.
 */
export async function resolveIce({ force = false } = {}) {
  if (!force && _cache && Date.now() - _cache.at < _cache.ttlMs) return _cache.value
  if (!force && _inflight) return _inflight

  if (!SUPABASE_FUNCTIONS || !SUPABASE_APIKEY) {
    return stunOnly(
      'Cloud is not configured in this build, so no TURN relay can be issued. ' +
      'Players on strict networks (mobile data, corporate wifi, CGNAT) will not connect.',
      'unconfigured')
  }

  _inflight = (async () => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
    try {
      const res = await fetch(`${SUPABASE_FUNCTIONS}/turn-credentials`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_APIKEY,
          Authorization: `Bearer ${SUPABASE_APIKEY}`,
          'Content-Type': 'application/json',
        },
        signal: ctrl.signal,
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      const servers = Array.isArray(data?.iceServers) && data.iceServers.length ? data.iceServers : STUN_ONLY
      const value = {
        iceServers: servers,
        relay: !!data?.relay,
        provider: data?.provider ?? null,
        reason: data?.reason || '',
        source: 'edge',
      }
      // Only cache a usable relay for its TTL. A STUN-only answer is cached
      // briefly, so adding the provider secret takes effect on the next match
      // instead of after a page reload.
      const ttlMs = value.relay
        ? Math.max(60_000, (Number(data?.ttl) || 7200) * 1000 * SAFETY)
        : 30_000
      _cache = { at: Date.now(), ttlMs, value }
      return value
    } catch (e) {
      const why = e?.name === 'AbortError' ? `timed out after ${FETCH_TIMEOUT_MS} ms` : (e?.message || String(e))
      const value = stunOnly(`Could not reach the TURN credential service (${why}). Falling back to a direct connection.`, 'error')
      _cache = { at: Date.now(), ttlMs: 15_000, value }   // retry soon; this is usually transient
      return value
    } finally {
      clearTimeout(timer)
      _inflight = null
    }
  })()

  return _inflight
}

/** What the last resolve produced, without triggering one. */
export function lastIce() { return _cache?.value || null }

// ─────────────────────────────────────────────────────────────────────────────
// Connectivity check
//
// Answers the question a player actually has — "can I play against someone on
// the other side of the world?" — before two people coordinate a match and
// discover the answer the hard way. It gathers ICE candidates with the real
// config and reports which kinds arrived:
//
//   host   this machine's own addresses — same LAN only
//   srflx  a STUN-discovered public address — most home broadband pairs work
//   relay  a TURN relay is reachable — works from essentially any network
//
// No signalling, no peer: this is a local gathering test, so it is cheap and
// needs no opponent.
// ─────────────────────────────────────────────────────────────────────────────
export async function checkConnectivity({ timeoutMs = 9000 } = {}) {
  const ice = await resolveIce({ force: true })
  const types = new Set()
  const errors = []

  if (typeof RTCPeerConnection === 'undefined') {
    return { ok: false, types: [], relay: false, srflx: false, ice, errors: ['WebRTC is unavailable in this browser'], verdict: 'WebRTC is not available here, so online play cannot work in this browser.' }
  }

  let pc
  try {
    pc = new RTCPeerConnection({ iceServers: ice.iceServers })
    pc.onicecandidate = (e) => {
      const m = /typ (\w+)/.exec(e.candidate?.candidate || '')
      if (m) types.add(m[1])
    }
    pc.onicecandidateerror = (e) => {
      // A failing STUN/TURN server reports here. This is the signal that was
      // missing when the dead Open Relay hostname was hardcoded.
      if (e?.errorCode) errors.push(`${e.url || 'ICE server'} → ${e.errorCode}${e.errorText ? ' ' + e.errorText : ''}`)
    }
    pc.createDataChannel('probe')
    await pc.setLocalDescription(await pc.createOffer())
    await new Promise((res) => {
      const t = setTimeout(res, timeoutMs)
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') { clearTimeout(t); res() }
      }
    })
  } catch (e) {
    errors.push(e?.message || String(e))
  } finally {
    try { pc?.close() } catch (_) { /* already closed */ }
  }

  const relay = types.has('relay')
  const srflx = types.has('srflx')
  const verdict = relay
    ? 'Ready for anyone, anywhere — a TURN relay is reachable, so strict networks will still connect.'
    : srflx
      ? 'Direct connections only. Two ordinary home broadband players will usually connect; mobile data, corporate or university networks, and strict-NAT ISPs will not, with no fallback.'
      : 'No usable candidates. Online play will not connect from this network at all — check that WebRTC and UDP are not blocked.'

  return { ok: relay || srflx, types: [...types], relay, srflx, ice, errors, verdict }
}

/** Tests. */
export function _resetIceCache() { _cache = null; _inflight = null }
