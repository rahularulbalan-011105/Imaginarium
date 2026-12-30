# Online battles

Two people anywhere build their own robots, meet in a room by code or link, and fight in the same arena as practice. One server runs the fight; both screens draw it.

**Status:** live. The game is at https://constructa-battles.vercel.app/?app=1 and the battle server at https://constructa-battle-server.vercel.app (Vercel, Mumbai). Not yet tried by two people on two different internet connections.

## Try it here

```bash
npm run server        # builds and starts the battle server on :8787
npm run dev           # the editor, in another terminal
```

Open the editor in two tabs (each tab is a separate player), build a robot in each, then SIMULATE → Battle → Enter Battle Lobby → Play with a Friend.

### With a friend on another network, through ngrok

```bash
npm run server        # the battle server on :8787
npm run dev           # the editor on :5173 (check the port it prints)
ngrok http 5173       # one tunnel is enough
```

Both of you open the ngrok address. The dev server passes `/socket.io` on to the battle server (`vite.config.js`), so the battle server needs no tunnel of its own. Make the room from the ngrok address, not from localhost, or the Invite link will point at your own machine; a typed room code works either way.

## Put it on the internet

**As hosted now, on Vercel** (WebSockets are a beta there):

```bash
npm run pack:server && cd server/vercel && npx vercel deploy --prod --yes --scope consstructa   # the server
npx vercel deploy --prod --yes                                                                   # the game, from the project folder
```

Check the pack step really finished before deploying: `server/vercel/.vercel` is what points at the right project. Change the wire format and you must deploy both. Deploying the server ends fights in progress.

Two things Vercel does differently, both handled in `onlineBattle.js`: a connection lasts five minutes at most (it renews just before a fight), and a new one may reach a different copy of the server (it knocks again until it finds the one with your room). A normal one-machine host needs neither.

```bash
npm run pack:server   # everything needed ends up in server/dist
```

**Google Cloud Run** (HTTPS and WSS included). One instance, because rooms live in memory:

```bash
gcloud run deploy constructa-battle --source server/dist --region asia-south1 \
  --allow-unauthenticated --port 8787 --min-instances 1 --max-instances 1 \
  --cpu 1 --memory 512Mi --no-cpu-throttling --timeout 3600 --session-affinity \
  --set-env-vars "^;^ALLOWED_ORIGINS=https://constructa.atumx.in,https://constructa-battles.vercel.app;SESSION_SECRET=PUT-RANDOM-TEXT-HERE"
```

`--min-instances 1` costs money around the clock; with 0 it is nearly free but the first player waits a few seconds. **Render, Railway, Fly or any VPS** work too: run `server/dist` as a Node app (`npm install && npm start`), health check `/health`.

Then build the editor with the address, and deploy it as usual:

```bash
VITE_BATTLE_SERVER_URL=https://your-server-address npm run build
```

**Check it for real:** one player on home Wi-Fi, one on a phone hotspot. Settings: `server/.env.example`.

## How it works

```
keys → "go forward", "strike" → SERVER (physics, damage, rules) → 30 snapshots a second → both screens
```

| File | Job |
|---|---|
| `server/index.js` | connections, rooms, loading, reconnecting, rematch |
| `server/rooms.js` | who sits where |
| `server/match.js` | one fight |
| `server/guns.js` | what a shot hits |
| `src/net/protocol.js` | every message, and its limits |
| `src/net/robotPayload.js` | checking a robot someone sent |
| `src/net/predict.js` | drawing your own robot without delay |
| `src/managers/net/` | the browser's side |

Practice and online run the same `combat/` files: `weaponUnit`, `weaponPhysics`, `robotDynamics`, `partRules`, `DamageManager`, `CombatStats`, `judge`. Change a weapon once and both change.

**A match:** both ready → both screens load (or it is cancelled after 45 s) → 3-2-1 → fight → result → rematch if both agree, in the same room.

**A dropped connection** freezes the fight and its clock for both players for 30 s. Coming back resumes it; not coming back loses it.

**Delay:** the other robot is drawn just far enough in the past to move smoothly. Your own is drawn ahead, for plain driving only: never near the opponent, when blocked, or for anything that decides damage.

**Trust:** a browser may say which keys are pressed, which weapon action, where it aims, and how its robot is built. Weight, health, damage, position and results are the server's. A player's id is a hash of a secret that never leaves their tab, so seeing it does not let you take their seat. Messages are size- and rate-limited. No chat, accounts, emails or addresses.

## Practice and online, side by side

| | Online | Shared code | Tested by |
|---|---|---|---|
| Own robots, hand-made shapes | yes | editor | two browsers |
| All twelve weapons, every action | yes | weaponUnit, weaponPhysics | `online-weapons.test.js` |
| Hammer saw's separate blade and arm | yes | weaponUnit | same |
| Flipping, lifting, gripping | yes | weaponPhysics | same |
| Recovery | yes | robotDynamics | same |
| Ramming | yes | robotDynamics | not separately |
| Materials, side armour | yes | buildMaterials, armorSides | plastic vs iron |
| Parts breaking off | yes | partRules | same |
| Guns | yes, simpler swivel | weaponRegistry | cannon only |
| Own keys, several weapons | yes | battleControls | practice tests |
| Arena, cameras, effects, sound, HUD | yes | arena | two browsers |
| Judges, knockout, pits | yes | judge, arenaLayout | decision and knockout |
| Rematch, reconnect | online only | | `online-battle.test.js` |

## Not done

- Any test between two real internet connections.
- Loose parts fall separately on each screen, so they may come to rest in different spots.
- A weight typed in by hand in the editor is ignored online (it would be an easy cheat).
- Arduino and Blockly programs do not run online.
- Reloading the page mid-match only works if the same project is open again.
- Online matches are not recorded as replays.
- Public matchmaking exists on the server but has no button.

## Cost, measured

`node tools/bench/battle-load.mjs 20`: 20 fights at once used 23% of one core and 144 MB, at 25 KB/s down per player (on a developer's laptop).

## Spinning weapons online

- The server owns the speed (`combat/contactWeapons.js`, the same rules as Practice). Snapshots carry it; each screen draws blade, bar and hum from it, between two snapshots (`CombatManager._stepNet`, `ContactWeaponManager.drawSpin`).
- **Nobody at the keys = no spin.** Connection closed, player left, or `input.away` (another window or tab): stopped at once. Silent for 0.6 s: slowing. Silent for 1.2 s: stopped. (`Match.halt` / `letGo`)
- A pause sends one last snapshot first, so the player who stayed sees the blade stop. A screen that hears nothing for 0.7 s, or loses its own connection, stops its blades itself (`netLost`).
- After a reconnect nothing spins until the key is pressed again.
- Tests: `tests/net/friend-spin.test.js` (real server and sockets, all spinning weapons). The robots are `tests/net/fixtures/battle-robots`: run `node tools/presets/capture-battle-fixtures.cjs` after changing a Battle Robot; `battle-robot-limits.test.js` fails if you forget.
