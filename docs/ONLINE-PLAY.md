# Online play — two players on different networks

**Status:** Robo-Sumo only. The Battle Arena (weapons, HUD, Broadcast View) has
no networking at all; that is a separate, unbuilt milestone.

---

## 1. What actually has to happen

When two browsers play each other, they try to open a direct peer-to-peer
connection. Three things can carry it, in descending order of preference:

| Candidate | Meaning | Who it serves |
|---|---|---|
| `host` | the machine's own LAN address | same house / same wifi only |
| `srflx` | a public address discovered via **STUN** | most home broadband pairs |
| `relay` | traffic bounced through a **TURN** server | **everyone else** |

STUN is free and needs no account: a STUN server just tells your browser what
its public address looks like from outside. It is enough whenever at least one
side's router cooperates.

TURN is different. It *forwards every byte of the match*, so it costs real
bandwidth, so every provider requires credentials. Without it, these players
cannot connect at all, with no fallback:

- anyone on **mobile data** (carrier NAT is almost always symmetric)
- **corporate, school and university** networks
- ISPs using **CGNAT** — common outside North America and Europe
- anyone behind a firewall that blocks inbound UDP

So "can two people from any end of the world play" comes down to: **is a TURN
relay available?**

## 2. Why the credentials are not in the app

The editor is a public static bundle built from a public repository. Anything
shipped in it can be read by anyone who opens devtools. A leaked TURN credential
is someone else's bandwidth bill, so it cannot live in the client.

Instead, `supabase/functions/turn-credentials/index.ts` holds the provider
secret server-side and mints **short-lived** credentials (2 h TTL) per request.
The client (`src/managers/iceConfig.js`) fetches them at connect time.

> **What broke before.** The old `NetworkManager` hardcoded the free
> `openrelay.metered.ca` TURN servers. That service has since been retired and
> its hostname now resolves to `192.0.2.1` and `100::1` — reserved blackhole
> addresses (RFC 5737, RFC 6666). It produced no relay candidates *and no
> error*: strict networks simply failed with nothing to show the player. A
> hardcoded third-party relay is exactly the thing that rots silently. The
> config is now resolved at connect time and reports what it got.

## 3. Turning the relay on

Nothing is configured by default, and that is deliberate — the app works
without it, for some people. To make it work for everyone, pick one provider.

### Cloudflare Realtime (recommended)

Generous free allowance, global anycast, no card for the free tier.

1. Cloudflare dashboard → **Realtime** → **TURN** → *Create*.
2. Copy the **Key ID** and **API token**.
3. Set them as Supabase secrets — **in the Supabase dashboard**
   (Project → Edge Functions → Secrets) or from a terminal:

   ```
   npx supabase secrets set CF_TURN_KEY_ID=xxx CF_TURN_API_TOKEN=yyy \
     --project-ref ywuvkzcnqqnjxqeogdnt
   ```

### Metered

```
npx supabase secrets set METERED_API_KEY=xxx METERED_DOMAIN=yourapp.metered.live \
  --project-ref ywuvkzcnqqnjxqeogdnt
```

### A TURN server you run yourself (coturn)

```
npx supabase secrets set TURN_URLS=turn:your.host:3478 TURN_USERNAME=u TURN_CREDENTIAL=p \
  --project-ref ywuvkzcnqqnjxqeogdnt
```

Static credentials are the weakest option — they do not expire. Prefer one of
the minted ones.

> **Never paste a provider token into a chat, an issue, or a commit.** Set it in
> the Supabase dashboard or from your own terminal. If one does leak, rotate it
> at the provider — the TTL limits the damage but does not end it.

No redeploy or rebuild is needed. The function reads the secret per request, and
the client caches a STUN-only answer for only 30 seconds, so the next match
picks it up.

## 4. Checking it

In the app: **SIMULATE → Battle → Online**, then
**"🌐 Can I play someone far away?"**. It gathers real ICE candidates with the
real config and tells you which of the three kinds arrived. Green means a relay
is reachable and anyone can play; amber means direct-only and names who that
excludes; red means this network blocks WebRTC outright.

Once connected, a badge under the status line says whether the live match has a
relay behind it.

From a terminal:

```
curl -s -X POST https://ywuvkzcnqqnjxqeogdnt.supabase.co/functions/v1/turn-credentials \
  -H "apikey: $VITE_SUPABASE_PUBLISHABLE_KEY" \
  -H "Authorization: Bearer $VITE_SUPABASE_PUBLISHABLE_KEY"
```

`{"relay":true,"provider":"cloudflare",…}` means it is live.
`{"relay":false,"provider":null,…}` carries a `reason` saying why not.

## 5. How the match itself is synchronised

**Split authority.** Each client simulates its own robot and streams the result;
neither is a server. There is no lockstep and no rollback, so the two views can
disagree slightly during a hard collision — acceptable for a pushing game, and
the reason the Arena will need a different design.

- **Signalling** is PeerJS's free public broker. A room code registers a peer id
  (`atumx-XXXXX`); the guest connects to it. The broker is only used for the
  handshake — after that the data path is direct or relayed, never through it.
- **Rate:** state goes out at **20 Hz** (`NET_HZ` in `BattleManager`), not once
  per frame as it did before. Over a link whose jitter exceeds 50 ms, a higher
  rate buys nothing and costs relay bandwidth.
- **Interpolation:** the remote robot is dead-reckoned by its last velocity and
  converged onto each snapshot (`_smoothRemote`), so 20 Hz does not read as
  choppy. A gap larger than `REMOTE_SNAP_DIST` cuts instead of gliding, because
  that means a round reset, not drift.
- **Geometry** is streamed once per match, per mesh, with backpressure.

## 6. Known limits

| | |
|---|---|
| **No matchmaking** | Invite by 5-character room code only. No lobby, no queue, no public games list. |
| **Free public signalling** | PeerJS's `0.peerjs.com` broker is a shared free service with rate limits and no uptime guarantee. Fine for testing; for an event, self-host PeerServer. |
| **No reconnect** | If the data channel drops mid-match, the match ends. There is no session resume. |
| **No spectators** | Two peers, one connection. Broadcast View shows a local match, not a remote one. |
| **Long-distance feel** | 20 Hz plus interpolation hides jitter, not latency. At 250 ms RTT, collisions resolve differently on each screen. |
| **Arena is local-only** | Everything here applies to Robo-Sumo. The Rapier arena has no netcode. |

---

**Files:** `src/managers/iceConfig.js` (resolution + diagnostic) ·
`src/managers/NetworkManager.js` (PeerJS transport) ·
`src/managers/BattleManager.js` (`NET_HZ`, `_smoothRemote`, `_sendState`) ·
`supabase/functions/turn-credentials/index.ts` (credential minting) ·
`tests/combat/online-transport.test.js`
