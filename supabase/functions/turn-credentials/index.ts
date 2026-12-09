// ─────────────────────────────────────────────────────────────────────────────
// turn-credentials — hands the browser a WebRTC ICE config for online battles.
//
// WHY THIS EXISTS AT ALL
// Two players can only reach each other directly when their networks allow it.
// On mobile data, corporate/university wifi, and any ISP using symmetric NAT or
// CGNAT, they cannot — the connection needs a TURN server to relay the traffic.
// TURN costs bandwidth, so every provider requires credentials.
//
// Those credentials CANNOT live in the client. Constructa's editor is a public
// static site built from a public repo: anything in the bundle is readable by
// anyone, and a leaked TURN credential is someone else's bandwidth bill. So the
// provider secret lives here, as a Supabase secret, and the browser is handed
// SHORT-LIVED credentials minted per request.
//
// CONFIGURE (one provider; nothing is set by default):
//   Cloudflare Realtime  — generous free tier, recommended
//     npx supabase secrets set CF_TURN_KEY_ID=... CF_TURN_API_TOKEN=...
//   Metered
//     npx supabase secrets set METERED_API_KEY=... METERED_DOMAIN=yourapp.metered.live
//   Any TURN server you run yourself (static credentials; prefer the above)
//     npx supabase secrets set TURN_URLS=turn:host:3478 TURN_USERNAME=... TURN_CREDENTIAL=...
//
// UNCONFIGURED IS NOT AN ERROR. With no provider set this returns STUN only and
// `relay: false`, with 200. The client then still works for players whose
// networks permit a direct path, and the Battle panel can say plainly that
// strict networks will fail — which is far better than a blank failure.
// ─────────────────────────────────────────────────────────────────────────────

const TTL_SECONDS = 7200   // long enough for a match; short enough that a scraped credential is near-worthless

// Public STUN. Always included: TURN is the fallback, STUN is what lets the
// common case connect directly and for free.
const STUN = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })

const env = (k: string) => Deno.env.get(k)?.trim() || ''

// ── Cloudflare Realtime ─────────────────────────────────────────────────────
async function cloudflare() {
  const keyId = env('CF_TURN_KEY_ID'), token = env('CF_TURN_API_TOKEN')
  if (!keyId || !token) return null
  const res = await fetch(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TTL_SECONDS }),
    },
  )
  if (!res.ok) throw new Error(`cloudflare ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const data = await res.json()
  // Cloudflare returns ONE entry whose `urls` is an array; normalise to the
  // array-of-servers shape RTCPeerConnection expects.
  const s = data?.iceServers
  if (!s?.username || !s?.credential) throw new Error('cloudflare: no credentials in response')
  return {
    provider: 'cloudflare',
    iceServers: [...STUN, { urls: s.urls, username: s.username, credential: s.credential }],
  }
}

// ── Metered ─────────────────────────────────────────────────────────────────
async function metered() {
  const key = env('METERED_API_KEY'), domain = env('METERED_DOMAIN')
  if (!key || !domain) return null
  const host = domain.replace(/^https?:\/\//, '').replace(/\/+$/, '')
  const res = await fetch(`https://${host}/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`)
  if (!res.ok) throw new Error(`metered ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const list = await res.json()
  if (!Array.isArray(list) || !list.length) throw new Error('metered: empty credential list')
  return { provider: 'metered', iceServers: [...STUN, ...list] }
}

// ── A TURN server you run yourself ──────────────────────────────────────────
function staticTurn() {
  const urls = env('TURN_URLS'), username = env('TURN_USERNAME'), credential = env('TURN_CREDENTIAL')
  if (!urls || !username || !credential) return null
  return {
    provider: 'static',
    iceServers: [...STUN, { urls: urls.split(',').map((u) => u.trim()).filter(Boolean), username, credential }],
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })

  // Each provider is tried in turn. A provider that is CONFIGURED BUT FAILING
  // must not take the whole feature down — we report the error and still hand
  // back STUN, so direct-path players keep playing while it is fixed.
  const errors: string[] = []
  for (const attempt of [cloudflare, metered, () => Promise.resolve(staticTurn())]) {
    try {
      const got = await attempt()
      if (got) {
        return json({ ...got, relay: true, ttl: TTL_SECONDS })
      }
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e))
    }
  }

  return json({
    provider: null,
    relay: false,
    iceServers: STUN,
    ttl: TTL_SECONDS,
    reason: errors.length
      ? `TURN provider configured but failing: ${errors.join(' | ')}`
      : 'No TURN provider configured. Direct connections still work; strict networks (mobile data, corporate wifi, CGNAT) will not connect.',
  })
})
