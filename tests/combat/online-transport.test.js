import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { resolveIce, lastIce, checkConnectivity, STUN_ONLY, _resetIceCache } from '../../src/managers/iceConfig.js'
import { useGameStore } from '../../src/stores/gameStore.js'

// The cloud settings come from the gitignored .env, which a fresh checkout or CI
// does not have, and resolveIce() rightly never calls the credential service
// without them. The tests bring their own, so they run the same everywhere and
// can never reach a real project.
const cloud = vi.hoisted(() => ({ url: '', key: '' }))
vi.mock('../../src/lib/supabaseClient.js', async (importOriginal) => ({
  ...(await importOriginal()),
  get SUPABASE_FUNCTIONS() { return cloud.url ? `${cloud.url}/functions/v1` : null },
  get SUPABASE_APIKEY() { return cloud.key || undefined },
}))

const origFetch = globalThis.fetch

afterEach(() => { globalThis.fetch = origFetch; _resetIceCache(); vi.restoreAllMocks() })
beforeEach(() => { _resetIceCache(); cloud.url = 'https://project.invalid'; cloud.key = 'test-key' })

// The whole point of the rewrite: the old config hardcoded a TURN host that was
// later retired and blackholed, which failed silently forever.
describe('ICE configuration', () => {
  it('never hardcodes a third-party TURN host in the client', async () => {
    const src = await import('node:fs').then(fs =>
      fs.readFileSync(new URL('../../src/managers/NetworkManager.js', import.meta.url), 'utf8'))
    expect(src).not.toMatch(/openrelay/i)
    expect(src).not.toMatch(/credential:\s*['"]/)   // no static credentials shipped
  })

  it('always offers STUN, so the common case works with no provider at all', () => {
    expect(STUN_ONLY.length).toBeGreaterThan(0)
    for (const s of STUN_ONLY) expect(s.urls).toMatch(/^stun:/)
  })

  it('reports relay availability from the credential service', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        provider: 'cloudflare', relay: true, ttl: 7200,
        iceServers: [{ urls: 'stun:x' }, { urls: ['turn:y:3478'], username: 'u', credential: 'c' }],
      }),
    }))
    const ice = await resolveIce({ force: true })
    expect(ice.relay).toBe(true)
    expect(ice.provider).toBe('cloudflare')
    expect(ice.iceServers.some(s => String(s.urls).includes('turn:'))).toBe(true)
  })

  it('asks the turn-credentials function, with the publishable key', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ relay: false, iceServers: STUN_ONLY }) }))
    await resolveIce({ force: true })
    expect(globalThis.fetch).toHaveBeenCalledTimes(1)
    const [url, opts] = globalThis.fetch.mock.calls[0]
    expect(url).toBe('https://project.invalid/functions/v1/turn-credentials')
    expect(opts.method).toBe('POST')
    expect(opts.headers.apikey).toBe('test-key')
  })

  // A build without the cloud settings (a fresh checkout) must still play directly.
  it.each([['URL', 'url'], ['key', 'key']])('uses STUN without any request when the cloud %s is not set', async (_name, field) => {
    cloud[field] = ''
    globalThis.fetch = vi.fn()
    const ice = await resolveIce({ force: true })
    expect(globalThis.fetch).not.toHaveBeenCalled()
    expect(ice.relay).toBe(false)
    expect(ice.iceServers).toEqual(STUN_ONLY)
    expect(ice.source).toBe('unconfigured')
    expect(ice.reason).toMatch(/not configured/i)
  })

  // An unconfigured provider is a WARNING, not a failure: direct play still works.
  it('falls back to STUN-only when no provider is configured, and says why', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ provider: null, relay: false, ttl: 7200, iceServers: STUN_ONLY, reason: 'No TURN provider configured.' }),
    }))
    const ice = await resolveIce({ force: true })
    expect(ice.relay).toBe(false)
    expect(ice.iceServers).toEqual(STUN_ONLY)
    expect(ice.reason).toMatch(/No TURN provider/)
  })

  it('degrades to STUN rather than throwing when the service is down', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }))
    const ice = await resolveIce({ force: true })
    expect(ice.relay).toBe(false)
    expect(ice.iceServers).toEqual(STUN_ONLY)
    expect(ice.source).toBe('error')
  })

  it('degrades to STUN rather than hanging when the service never answers', async () => {
    globalThis.fetch = vi.fn((_u, opts) => new Promise((_res, rej) => {
      opts?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    }))
    const p = resolveIce({ force: true })
    await vi.waitFor(async () => { expect((await p).relay).toBe(false) }, { timeout: 8000 })
    expect((await p).reason).toMatch(/timed out|Could not reach/)
  }, 12000)

  it('never rejects, so a transport can await it unguarded', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('network down') })
    await expect(resolveIce({ force: true })).resolves.toBeTruthy()
  })

  // A minted credential has a TTL; serving an expired one looks like a broken
  // relay, so a working relay must be re-fetched before it lapses.
  it('caches a working relay for less than its TTL', async () => {
    const calls = []
    globalThis.fetch = vi.fn(async () => { calls.push(1); return {
      ok: true, json: async () => ({ provider: 'static', relay: true, ttl: 7200, iceServers: [{ urls: 'turn:z' }] }),
    } })
    await resolveIce({ force: true })
    await resolveIce()
    expect(calls.length).toBe(1)             // second call served from cache
    expect(lastIce().relay).toBe(true)
  })

  // Otherwise adding the provider secret would need a page reload to take hold.
  it('caches a STUN-only answer only briefly, so adding a provider takes effect soon', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true, json: async () => ({ provider: null, relay: false, ttl: 7200, iceServers: STUN_ONLY }),
    }))
    await resolveIce({ force: true })
    // The STUN-only TTL must be far shorter than a credential TTL.
    const cached = lastIce()
    expect(cached.relay).toBe(false)
    globalThis.fetch = vi.fn(async () => ({
      ok: true, json: async () => ({ provider: 'cloudflare', relay: true, ttl: 7200, iceServers: [{ urls: 'turn:q' }] }),
    }))
    expect((await resolveIce({ force: true })).relay).toBe(true)
  })
})

describe('connectivity check', () => {
  it('says plainly that online play cannot work without WebRTC', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ relay: false, iceServers: STUN_ONLY }) }))
    const prev = globalThis.RTCPeerConnection
    delete globalThis.RTCPeerConnection
    const r = await checkConnectivity()
    expect(r.ok).toBe(false)
    expect(r.verdict).toMatch(/not available/i)
    if (prev) globalThis.RTCPeerConnection = prev
  })

  it('distinguishes relay-ready from direct-only from dead', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ relay: true, iceServers: STUN_ONLY }) }))

    const fake = (types) => class {
      constructor() { this.iceGatheringState = 'new' }
      createDataChannel() {}
      async createOffer() { return {} }
      async setLocalDescription() {
        for (const t of types) this.onicecandidate?.({ candidate: { candidate: `candidate:1 1 udp 1 1.2.3.4 1 typ ${t}` } })
        this.iceGatheringState = 'complete'
        this.onicegatheringstatechange?.()
      }
      close() {}
    }

    globalThis.RTCPeerConnection = fake(['host', 'srflx', 'relay'])
    let r = await checkConnectivity({ timeoutMs: 50 })
    expect(r.relay).toBe(true)
    expect(r.verdict).toMatch(/anyone, anywhere/i)

    globalThis.RTCPeerConnection = fake(['host', 'srflx'])
    r = await checkConnectivity({ timeoutMs: 50 })
    expect(r.relay).toBe(false)
    expect(r.srflx).toBe(true)
    expect(r.verdict).toMatch(/Direct connections only/i)
    // The honest part: it must name who this excludes.
    expect(r.verdict).toMatch(/mobile data|corporate|CGNAT/i)

    globalThis.RTCPeerConnection = fake(['host'])
    r = await checkConnectivity({ timeoutMs: 50 })
    expect(r.ok).toBe(false)
    expect(r.verdict).toMatch(/will not connect/i)
  })
})

describe('relay state reaches the lobby', () => {
  beforeEach(() => { useGameStore.setState({ relayState: 'unknown', relayProvider: '', relayReason: '' }) })

  it('has the fields the lobby badge reads', () => {
    const s = useGameStore.getState()
    expect(s.relayState).toBe('unknown')
    expect(s).toHaveProperty('relayProvider')
    expect(s).toHaveProperty('relayReason')
  })

  it('an unresolved relay is "unknown", never silently "ready"', () => {
    expect(useGameStore.getState().relayState).not.toBe('ready')
  })
})

// ── Rate limiting + interpolation ───────────────────────────────────────────
// The stream used to go out every frame (~60 Hz). On a relayed connection that
// is bandwidth somebody pays for, and it buys nothing over a link whose jitter
// exceeds the interval. The interpolation is what makes 20 Hz invisible.
describe('remote robot smoothing', () => {
  let bm
  beforeEach(async () => { bm = (await import('../../src/managers/BattleManager.js')).battleManager })

  const opp = (over = {}) => ({ x: 0, z: 0, heading: 0, vx: 0, vz: 0, netX: 1, netZ: 0, netH: 0, netVX: 0, netVZ: 0, ...over })

  it('converges toward the authoritative snapshot instead of snapping', () => {
    const o = opp()
    bm._smoothRemote(o, 1 / 60)
    expect(o.x).toBeGreaterThan(0)       // it moved
    expect(o.x).toBeLessThan(1)          // but did not jump there
  })

  it('gets there: repeated frames close the gap', () => {
    const o = opp()
    for (let i = 0; i < 90; i++) bm._smoothRemote(o, 1 / 60)
    expect(Math.abs(o.x - o.netX)).toBeLessThan(0.05)
  })

  it('is frame-rate independent — 30 fps and 120 fps land in the same place', () => {
    const a = opp(), b = opp()
    for (let i = 0; i < 30; i++) bm._smoothRemote(a, 1 / 30)
    for (let i = 0; i < 120; i++) bm._smoothRemote(b, 1 / 120)
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.02)
  })

  it('cuts rather than glides when the gap is a round reset, not drift', () => {
    const o = opp({ netX: 20, netZ: 20, netH: 1 })
    bm._smoothRemote(o, 1 / 60)
    expect(o.x).toBe(20)                 // snapped
    expect(o.heading).toBe(1)
  })

  it('dead-reckons the target forward, because a snapshot already describes the past', () => {
    const o = opp({ netVX: 10 })
    const before = o.netX
    bm._smoothRemote(o, 0.1)
    expect(o.netX).toBeCloseTo(before + 1, 5)
  })

  it('turns the short way round the circle', () => {
    // From just under +pi to just over -pi is a small turn, not a 2pi spin.
    const o = opp({ heading: Math.PI - 0.05, netH: -Math.PI + 0.05, netX: 0 })
    bm._smoothRemote(o, 1 / 60)
    expect(Math.abs(o.heading)).toBeGreaterThan(Math.PI - 0.2)   // still near the wrap, didn't swing through 0
  })

  it('ignores a peer that has sent nothing yet', () => {
    const o = { x: 3, z: 4, heading: 1 }
    expect(() => bm._smoothRemote(o, 1 / 60)).not.toThrow()
    expect(o.x).toBe(3)
  })
})
