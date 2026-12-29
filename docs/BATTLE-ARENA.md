# Battle Arena in Constructa

The **BattleBot Arena** is Constructa's physics combat mode: you build a robot in
the editor, mount weapons on it, and fight an AI opponent in a walled arena where
real mass, real geometry and real collisions decide the outcome.

Nothing about the fight is scripted. Your robot's weight comes from the volume and
material of the parts you actually placed, its armour comes from that weight, and a
shot hits whichever component was really in the bullet's path. **The build decides
the fight.**

This document says exactly **what is in the deployed build today** and **what is
not yet**, so nobody plans a competition around something that doesn't exist.

**Live test build:** <https://constructa-battles.vercel.app/?app=1>

---

## 1. Getting in

| Step | Where |
|---|---|
| 1. Open the editor | `https://constructa-battles.vercel.app/?app=1` — the `?app=1` is required |
| 2. Build a robot | CAD → Library for shapes; bond parts together |
| 3. Mount a weapon | ELEC → Electronics → **Weapons**, then click or drag onto a robot surface |
| 4. Open the arena | **SIMULATE → Battle** |
| 5. Pick robot + opponent, set difficulty | Battle panel |
| 6. **Enter the Arena** | Button is gated by the pre-flight check ([§8](#8-pre-flight-check)) |

You can also skip building and use **Import JSON** for either side, or fight the
built-in **Scrapper** stock bot.

---

## 2. The build decides the fight

Mass is computed from the real assembly — volume × material density, plus fixed
electronics mass — by `MassCalculator`. Everything else follows from it.

| Mass | Class |
|---|---|
| under 2 kg | **light** |
| 2 – 8 kg | **medium** |
| 8 kg and over | **heavy** |

From that mass, `CombatStats` derives one stat block that the weapons, the AI and
the HUD all read:

| Stat | Formula | Range |
|---|---|---|
| Armour | `(40 + mass × 12) × 2.6` | 104 – 1040 |
| Core | `(60 + mass × 8) × 2.6` | 156 – 780 |
| Structure budget | `armourBase + coreBase` (unscaled) | 100 – 700 |
| Top speed | `20 − mass × 0.7` | 9 – 20 su/s |
| Turn rate | `5.4 − mass × 0.09` | 3.2 – 5.4 rad/s |
| Knockback resist | `mass / 20` | 0.05 – 0.9 |
| Explosion resist | `mass / 25` | 0.05 – 0.85 |

So a heavy steel bot soaks damage and shrugs off rockets but is slow and lazy to
turn; a light plastic one is quick and nimble but folds under sustained fire. A
heavy robot genuinely shoves a light one across the arena, because both are real
Rapier bodies carrying their real mass.

> `HP_SCALE = 2.6` exists for match pacing. Without it one Auto Cannon took a
> 300 HP robot apart in about 4.5 seconds — the robot died before any component
> could wear, sag or break off. Component structure is sized from the *unscaled*
> base, so parts still fail after a few seconds of focused fire while the robot
> fights on.

---

## 3. Weapons

Weapons are **scene objects** (`weapon_<key>`) that you mount on the robot in the
editor. The arena reads them off the assembly — there is no in-battle weapon
picker. **LMB** fires your primary (the mounted weapon); **RMB** is always the
built-in melee.

| Weapon | Style | Damage (armour/core/stab) | Range | Rate | Mag · reload | Notes |
|---|---|---|---|---|---|---|
| **Auto Cannon** | sustained | 5 / 3 / 1 | 70 | 8 Hz | 45 · 1.6 s | Ballistic shells (speed 150, drop 12). Recoil widens spread while held |
| **Shotgun** | burst | 6 / 2 / 3 *per pellet* | 24 | 1.2 Hz | 6 · 1.8 s | 9 hitscan pellets, 16° spread. Heavy knockback (10), slows the target |
| **Rocket Pod** | area | 20 / 14 / 20 at centre | 90 | 2.5 Hz | 3 · 3.2 s | Travels at 55, 11 su splash, **8 core self-damage** if you fire it too close |
| **Flamethrower** | denial | 1 / 1 / 1 *per tick* | 15 | 14 Hz | 140 · 2.6 s | 4 cone rays, applies **burning** 9 dps for 2.2 s. Slows you while firing |
| **Melee Strike** | brawl | 10 / 6 / 8 | 7 | 1.6 Hz | unlimited | Built in — every robot has it on RMB, no part needed |

A mounted weapon **swivels toward your mouse aim point** within its own arc
(e.g. the cannon: ±40° yaw, 22° up, 12° down, traversing at 140°/s). Aim outside
that arc and the HUD shows **OUT OF ARC**. Firing adds heat; overheating degrades
control ([§5](#5-what-modulates-control)).

Adding a new weapon is one `registerWeapon({...})` call — all damage numbers live
in `src/combat/weaponRegistry.js` so combat feel is tuned in one place.

---

## 4. Damage — two layers

Damage runs through **one funnel** (`DamageManager`), whatever the source: rams,
bullets, splash, burn. Every source emits the same `DamageEvent`.

**Layer 1 — the robot.** Armour absorbs first; overflow goes to core; core at zero
means destroyed. A hit landing while armour is already gone is a **critical**
(×1.5).

**Layer 2 — the components.** `RobotDamageView` is a separate, parallel model of
*which parts your robot is made of and how they hang together*:

- A shot is traced against your robot's **actual part meshes**, so it hits the
  specific component in its path — not an abstract hitbox.
- Parts accumulate **wear and marks** where they were hit, and visibly **sag** as
  their mount weakens.
- A mount that takes enough damage **breaks**, and the part **falls off**. Set
  `breakable: false` on a part in Properties to make its mount unbreakable.
- **Losing parts changes how you drive** — the drive state is read from this
  model, so shooting a wheel off is a real tactic.

Wrecking a component does **not** zero the robot. The two layers are independent:
you can be stripped to a chassis and still fighting, or intact but nearly dead.

---

## 5. What modulates control

| System | Effect |
|---|---|
| **Stability** | Enough impact staggers you — control is interrupted |
| **Heat** | Firing builds heat; overheating degrades you until it clears (hysteresis, so it doesn't flicker) |
| **Status effects** | `burning` (damage over time), `slow`, `disabled` — timed |

---

## 6. Controls

| Input | Action |
|---|---|
| **W / A / S / D** | Drive. A/D rotate the robot — the mouse never steers it |
| **Mouse** | Aim point. Mounted weapons swivel toward it within their arc |
| **LMB** | Primary — your mounted weapon |
| **RMB** | Secondary — built-in Melee Strike |
| **R** | Self-right when tipped over (cooldown ~3 s; needs power and a working drive) |
| **F1 – F4** | Camera: Shoulder · Tactical · Orbit · Top-Down |
| **Esc** | Pause |

Keys are remappable (`gameStore`, persisted to `localStorage`). If W drives
sideways, the robot's modelled front isn't its +Z face — set **Robot front** in
Properties, or the `front` axis in the control config.

### Cameras

**Combat** (default) · **Shoulder** · **Tactical** · **Orbit** (mouse-driven) ·
**Top-Down**. All blend over 300 ms and are critically damped, so they are smooth
and frame-rate independent. The arena snapshots the editor camera on entry and
restores it on exit.

---

## 7. Opponents and AI

Pick any second robot in the scene, **Import JSON**, or use the stock
**Scrapper** (auto-cannon bot, spawned for the match and removed after).

| Difficulty | Reaction | Accuracy | Turn gain |
|---|---|---|---|
| **Easy** | 420 – 650 ms | 0.62 | 1.5 |
| **Normal** | 280 – 480 ms | 0.68 | 1.8 |
| **Hard** | 170 – 290 ms | 0.88 | 2.3 |

The AI emits the *same input shape* as a human (`fwd`, `turn`, `primary`,
`secondary`) — it has no privileged access to the simulation. It sees a lagged,
smoothed estimate of where you are, which is what makes reaction time meaningful.
**Difficulty never changes robot stats**, only the AI's skill.

---

## 8. Pre-flight check

`arenaReadiness` reads your real design and gates the Start button. It never
mutates anything.

**Blocking:** no robot selected · robot no longer in the scene · a bonded part is
missing · duplicate component ids (re-import the file) · a bond has an invalid
transform · mass/stats could not be computed · both picks are the same robot, or
parts of the same robot.

**Warnings (you can still fight):** no weapon mounted — melee only · single part —
a chassis with mounted parts fights better.

The lobby shows this as a **pre-flight checklist** — robot selected, parts bonded,
weapon mounted, drivetrain, legal under the rules, opponent chosen — next to a
side-by-side **match-up card** (name, class, mass, loadout, legal badge) so the
fight is readable before it is fought.

### Fairness rules

`combat/fairnessRules.js` is the single place that decides whether a build is
legal. A **ruleset** caps eight things, and every one is a hard gate:

| Cap | What it stops |
|---|---|
| `massKg` | the weight limit |
| `points` | firepower (weapons dominate the scale; a plate costs 1) |
| `maxWeapons`, `maxDuplicateWeapon` | three rocket pods on a featherweight |
| `maxTotalParts` | too many components (50 on Standard). A mounted weapon counts as 1 however many pieces it is modelled in; tiny plain shapes that carry nothing (screws, hub caps, track cleats) count as 0 — `componentIds` |
| `maxObjects` | a 300-piece frame-rate attack: every piece, trim included (100 on Standard) |
| `maxArmorPlatesPerSide` | stacking slabs on one flank |
| `maxWheels`, `maxMotors` | a twenty-wheel traction exploit |
| `maxDimensions` | a wall parked across the arena |

Shipped rulesets: **Open** (nothing capped), **Standard** (the default, no weight cap),
**Featherweight** (2 kg), **Middleweight** (8 kg), **Heavyweight** (15 kg). A robot
may still carry its own `root.budget = { massKg, points }` override.

The lobby has no ruleset picker: the app runs on Standard. An **imported
opponent JSON is judged by the same rules**, from the file, before it is spawned —
`measureBuild` is pure, which is what makes that possible. The one cap it cannot
check on a file is armour-per-side, because deciding which side a plate is on
needs the live meshes; it is skipped rather than guessed, since a false block is
worse than a missed one.

> **Mind the two mass scales.** On the scale combat actually weighs robots (real
> mesh volume x material density), the shipped 4-Wheel Chassis preset comes out
> at about **35 kg** — far above the 2/8/15 kg the class names suggest, which are
> the same thresholds `CombatStats` uses for its light/medium/heavy label. That is
> why **Standard is the default and caps no weight**: a cap an ordinary build can
> exceed refuses robots that should be able to fight. The named
> classes are for an event that deliberately builds to them. Reconciling the two
> scales is a real outstanding job, not a quirk to design around.

---

## 9. Arena and match rules

A **square walled arena**, walls at ±26 su (1 su = 5 cm, so roughly 2.6 m across).
Four static wall bodies plus a built venue — floor plating, corner light towers,
perimeter truss, hazard bands. **The decoration never collides**: robots, shots,
the camera spring-arm and mouse aim only ever see the floor and the four walls.

**Ram damage is impulse-based:** reduced mass x closing speed, normalised so a
mid-weight pair lands near the old speed-only figure. A heavy robot genuinely
hits harder than a light one.

**A match is 3:00.** Three ways it ends:

| Method | When |
|---|---|
| **KNOCKOUT** | A robot's core reaches zero, or it spends 10 s powerless / immobile while over |
| **RING-OUT** | A robot goes down one of the four corner pits, or leaves the arena |
| **JUDGE'S DECISION** | The clock runs out with both alive — decided on the scorecard below |
| **REFEREE DECISION** | A human host ends it from the Battle panel |

**The judges' scorecard** uses the published BattleBots weighting, 11 points:

| Category | Points | Measured as |
|---|---|---|
| **Damage** | 5 | Net: dealt, less half of what you took |
| **Aggression** | 3 | Hits landed, time closing on the opponent, time firing |
| **Control** | 3 | Time holding the centre, moving, and upright — **minus** time loitering over a pit |

Every category is a *share* of the pair's total, so the 11 points always split
between the two robots and a category nobody contested splits evenly rather than
handing someone a free win. The card is shown after **every** match, not only a
decision, so you can see what the scoring rewards.

The result screen names the method, the duration, hits / damage dealt / damage
taken / parts lost, and the full scorecard.

> **There is no match timer, no pits and no ring-out in this build.** A match ends
> only when a robot's core reaches zero. See [§11](#11-not-in-this-build-yet).

---

## 10. Feedback

Hit sparks, smoke, debris, hit-flash, armour shards and destruction fire — all
pooled and hard-capped (320 sparks, 120 debris, 44 smoke puffs), so a heavy
exchange cannot allocate its way into a frame drop. Floating damage numbers (a DOM
overlay, aggregated per target). Subtle chassis lean, sway and suspension that are
**visual only** — the physics is untouched.

**What you hit matters.** The struck component's material scales the impact: steel
rings, throws a shower of hot sparks and barely marks; plastic cracks, throws big
slow shards of its own colour and almost no sparks; aluminium sits between them.
Each has its own synthesised clang, opened up by how hard the hit landed. The
weapon's own signature is scaled, never replaced — a shotgun on steel still reads
as a shotgun, and a flamethrower keeps its sizzle.

**Camera shake is continuous in impact force**, not three steps, and multiplied by
your own setting (SIMULATE → Battle → Feel, 0–150%; **0 really means none**).
Every source goes through it — impacts, recoil, explosions, parts breaking off.

Audio covers weapon fire and reloading, material impacts, part snap, an overheat
warning that sounds *before* the weapon cuts out, and a KO horn on every ending.
The context unlocks on your first click.

**The weapons use real recordings**; everything else is still synthesised. Five
samples live in `public/sounds/` (~157 KB, fetched on arena entry, never at
startup): the autocannon, the shotgun, the rocket's launch, the rocket's
detonation, and the flamethrower. `ArenaAudio` plays a sample when it has one
and falls through to the synthesised voice when it does not — which is also the
failure path, so a missing or undecodable file downgrades the sound instead of
silencing it.

A sample is not simply played, because a weapon's fire rate and its recording's
length are decided by different people:

- The **autocannon** fires at 8 Hz. Its recording is a 1.58 s cannon report —
  played whole, eight a second, it would stack twelve voices into mush. Only the
  first 300 ms is let through, with a fade so the cut does not click.
- Every repeat gets a **±3–6% playback-rate variation**. Without it, one buffer
  retriggered phase-combs into a buzz, and a three-rocket burst sounds like one
  rocket played three times rather than three rockets.
- The **flamethrower** fires at 14 Hz and is the one weapon a one-shot cannot
  serve. It is a **held loop**: the fire hook calls `hold()` at whatever rate the
  weapon already fires, the loop opens on the first call, cycles inside the
  steady part of the bed (0.7–5.7 s of a 6.18 s recording, so the seam is
  inaudible), and fades itself out 200 ms after the calls stop. Playback starts
  at 0.45 s — just before ignition — so the igniter whoosh is heard once when
  the trigger goes down and never again while it is held.
- Leading silence is **trimmed at encode time**. The shotgun source sat quiet for
  260 ms, which would have put a quarter-second between the trigger and the bang.

Sources live in `assets-src/sounds/`; `npm run optimize:sounds` re-encodes them
to mono at ≤96 kbps and trims both ends (450 KB → 157 KB). The playback windows
and loop points are in `ArenaAudio.SAMPLES`, measured off the shipped files'
RMS envelopes — **re-check them if a source file is replaced**, and note that
`tests/combat/weapon-audio.test.js` checks each window against the real fire
rate from `weaponRegistry`, so raising a weapon's rate will fail the suite until
its sound is retuned with it.

### The HUD

Player left / enemy right: large armour and HP bars with a **damage trail** (the
old value drains to meet the new one, so you see how big the hit was) and a pulse
under 25%, plus stability, heat, directional armour, critical systems, weapon and
ammo — then a crosshair, hit marker, camera legend and overheat vignette.

**Parts-status diagram.** A schematic of the robot as it is built: chassis in the
middle, drive units on the flank they really sit on, weapons above, the rest
below. Each cell is one component, shaded by how much of its integrity is used up —
green intact, cyan scratched, amber damaged, red destroyed, struck through once it
has come off. Fed from `RobotDamageView.partsStatus` at 4 Hz.

It shades by **wear**, not by health: `partHealth` is quantised to four functional
states, so a part reads 100% until it has taken 30% of its cap — most of a match on
a 780 HP robot. Wear moves from the first hit, which is the only thing that makes a
live diagram worth looking at.

### Broadcast View — press `B`

A clean overlay for a stream, a projector or a hall screen. It is not the player
HUD with things hidden: a viewer needs different information from a driver, so
there is no crosshair, no control legend and no weapon slots.

- Top band: both nameplates with large armour/HP bars, and the clock between them.
- Corner **compact parts diagrams**, so an audience sees a wheel go.
- An **event ticker** — `WHEEL TORN OFF`, `OVERHEAT!`, `CRITICAL HIT!`,
  `IN THE PIT!`, the closing `WINS BY …`. Capped at six lines, each living 4 s.
- An automatic **camera director**, because on a stream nobody is driving the
  camera. It cuts between Tactical (calm), the normal Combat chase, and a low
  close `action` shot when something big lands — each with a minimum hold, because
  a camera that cuts every half second is unwatchable. Pressing F1–F4 takes the
  camera back by hand and the director stands down.

Toggle it with `B` (skipped if you have bound `b` to driving — your keybinding
wins), the HUD button, or the Battle panel. It is per-match: leaving the arena
always restores the player HUD.

---

## 11. What is and is not in this build

Read this before planning an event around it.

### Landed since the first write-up

| Feature | How it works |
|---|---|
| **Chassis presets** | Box · Wedge · Long · Low · Wide in CAD → Library. The wedge is its own solid, sloped to the floor |
| **Wheels, grip and gearing** | Per-wheel size/tread/gear in Properties, averaged into the robot's speed, acceleration and turn rate |
| **Directional armour** | Plates are real parts; their side is derived from where they sit, and the material (`plastic`/`aluminium`/`steel`) scales incoming damage on that side |
| **Live CoM dot + stats card** | A mass-weighted centre-of-mass marker in the viewport, and a live Weight/Speed/Armour/Power/Stability card |
| **Fairness rulesets** | Open / Standard / Featherweight / Middleweight / Heavyweight, capping mass, points, weapons, parts, armour per side, wheels, motors and bounding size. Live capacity meters while you build; blocking violations at pre-flight with the exact numbers. An imported opponent JSON is judged by the same rules. Default **Standard** (no weight cap / 100 pts) — **set this to your event's rules** |
| **Parts-status diagram** | A schematic of the robot in the HUD, one cell per component, shaded by real wear — green intact through amber damaged to struck-through once it comes off |
| **Broadcast View (`B`)** | A clean TV overlay: nameplates with large bars, corner parts diagrams, an event ticker, and an automatic camera director that cuts between tactical, combat and a low action shot |
| **Material impact feel** | The struck component's material scales sparks, shards, flash and sound — steel rings, plastic cracks. Camera shake is continuous in impact force and has a player setting (0–150%, 0 = off) |
| **Sampled weapon audio** | Real recordings for the autocannon, shotgun, rocket launch, rocket detonation and flamethrower, windowed to each weapon's fire rate; the flamethrower is a held loop rather than a 14 Hz retrigger. Synth voices remain as the fall-back |
| **Real mass properties** | Composite mass, centre-of-mass offset and principal inertia computed from the actual parts and handed to Rapier |
| **Impulse-based ram damage** | Reduced mass × closing speed, normalised so a mid-weight pair lands near the old speed-only figure |
| **Tipping and self-flip** | Pitch and roll are free; an upright-assist torque scaled by how top-heavy the build is keeps ordinary robots planted. Tipped robots self-right on **R** (cooldown-gated); the AI rights itself too. `TIPPING_ENABLED = false` in `CombatManager.js` restores the old lock |
| **Match rules** | A 3:00 countdown with three win conditions: **knockout** (core destroyed, or 10 s counted out while powerless or immobile), **ring-out** (down one of the four corner pits), and a **judge's decision** on the BattleBots 5/3/3 weighting when the clock runs out |
| **Corner pits** | The floor is three butted slabs leaving the four corners open, with hazard rims and a catch floor below. The app's shared ground is switched off for the match and handed straight back on exit |
| **Referee / host mode** | A referee bar in the Battle panel ends a match by hand (player / opponent / draw), recorded as `REFEREE DECISION` |
| **Winner screen** | Names the method, the duration, hits / damage dealt / damage taken / parts lost, and the full judges' scorecard out of 11 |
| **Critical parts** | The board is the controller and motors are the drive, recognised automatically; any part can be tagged `battery`/`controller`/`motor` in Properties. Losing power or the controller leaves the robot `downed` — it keeps its HP and can still be shoved, but cannot drive, fire or self-right. A robot carrying neither is never power-killed |

### Still missing

| Wanted | Status |
|---|---|
| **Spinner / hammer / flipper / wedge** weapons | Not implemented. All five current weapons are shooters or melee; contact weapons are a different physics problem |
| **Online multiplayer** for the arena | **Not implemented.** The existing PeerJS netcode drives the *arcade Robo-Sumo*, not this Rapier arena. No signalling server, matchmaking, reconnect or live spectating. When it is built it will use **split authority** (each client simulates its own robot and streams state), not deterministic lockstep — see below. For what Robo-Sumo's online play does and does not do today, and how the TURN relay is configured, see **[docs/ONLINE-PLAY.md](./ONLINE-PLAY.md)** |
| **Replays** | **Implemented.** Every match is recorded automatically and saved to IndexedDB. Watch it back in the arena with play / pause / speed / scrub, and switch which robot the camera follows. Export to JSON. Poses are recorded, not re-simulated — see below |
| **Battle report** | **Implemented.** A tab on the result screen: a plan-view heat-map of which side took the damage, a ranked list of which components absorbed it, an ordered failure timeline, and engineering tips that each name a number from the match and a change to make |
| **Quick rebuild** | **Implemented.** “Edit bot” leaves the arena, restores the editor camera, selects the part that broke first and opens Properties on it |
| **Test Arena** | **Implemented.** Practice against a configurable dummy — Stationary / Moving / Fires back, three weight classes, three armour materials — with no round clock, infinite ammo, a live DPS and accuracy readout, and a repair button. Ramps and obstacle blocks are not built |
| **Real sound effects** | **Weapons are now real recordings** (autocannon, shotgun, rocket launch + detonation, flamethrower). Everything else — material impacts, melee, reload, part snap, overheat, KO horn, drive hum — is still synthesised. Adding a sample is one entry in `ArenaAudio.SAMPLES` plus the file, and the synth voice stays as the fall-back |
| **Spectator / tournament bracket** | Not implemented. Broadcast View presents a match; it does not run an event — no bracket, no queue, no remote spectating (that needs the online layer above) |

---

### Why replays record poses, not inputs

A replay stores **where each robot actually was**, thirty times a second, plus
the inputs that were given. It does not re-simulate the match from the inputs.

That is deliberate. Re-simulating requires the physics to produce bit-identical
results from identical inputs, and this build — `@dimforge/rapier3d-compat` —
makes no such promise: Rapier only claims cross-platform determinism in its
`enhanced-determinism` build, which is not published for the compat package.
The arena also steps Rapier with a **variable** dt. Recording poses means a
replay shows what happened rather than an approximation that drifts, and it is
why the same decision rules out deterministic lockstep for online play.

The match **seed** and the inputs are stored anyway, so a future deterministic
re-simulation has everything it needs.

One thing that bit us and is worth remembering: the recorder originally
accumulated `dt`, which the sim clamps to 50 ms a frame. On a slow machine that
timeline fell behind the wall clock — a 12-second match recorded as 2.4 seconds
and played back five times too fast. It records real elapsed time now.

---

## 12. Deployment

| | |
|---|---|
| **URL** | <https://constructa-battles.vercel.app> |
| **Vercel** | team `Consstructa`, project `constructa-battles` |
| **Branch** | `updated_ui` (the arena was merged in at `5d0cce1`) |
| **Build** | Remote build on Vercel. `vercel.json` sets `VITE_BASE=/` |

Three things that will bite whoever deploys this next:

1. **`vercel.json`'s `build.env` is ignored by a *local* build.** `vercel build`
   produces base `/Imaginarium/`, every asset 404s into the SPA fallback and the
   page is blank. Deploy with a **remote** build (`vercel deploy`, no
   `--prebuilt`).
2. **Don't set `VITE_BASE` as a Vercel env var.** It gets stored as *sensitive*,
   `vercel pull` returns the literal string `[SENSITIVE]`, and assets come out at
   `/[SENSITIVE]/assets/…`.
3. **`.vercelignore` is required.** Vercel uploads the working directory and does
   not reliably apply `.gitignore` for the sibling projects that share it — the
   landing app alone is ~600 MB of `node_modules`, and the deploy dies with
   *"File size limit exceeded (100 MB)"*.

This deploy has **no Git integration**: it does not redeploy on push. It stays
frozen until someone connects the repo in the Vercel dashboard or redeploys by
hand.

---

## 13. Troubleshooting

**Enter the Arena is greyed out** → read the pre-flight list in the Battle panel;
every blocking issue is named ([§8](#8-pre-flight-check)).

**LMB does nothing** → you have no ⚔ weapon mounted, so there is no primary. RMB
melee always works. Click the viewport if focus was lost.

**W drives sideways** → set **Robot front** in Properties to the side that should
lead.

**My robot dies too fast / too slowly** → every damage number is in
`src/combat/weaponRegistry.js`; pacing is `HP_SCALE` in `src/combat/CombatStats.js`.

**Parts never break off** → they are sized from the *unscaled* structure budget, so
focus fire on one component. A part with `breakable: false` never detaches.

**Camera stuck after leaving the arena** → `ArenaCameraManager.stop()` restores the
editor camera, and the HUD Exit button always calls it.

**No hits, no sound** → feedback is `CombatEffectsManager`, fed by
`DamageManager.onApplied`, `WeaponManager.onFire` and `ExplosionSystem.onDetonate`.
Audio unlocks on the first click.

**My robot keeps tipping over** → its mass is too high up. Watch the amber CoM dot
while you build: move heavy parts (steel plates, motors) low and wide. The upright
assist scales with how top-heavy you are, so a tower gets almost no help.

**My robot went over and will not get up** → press **R**. If nothing happens, check
the HUD: `NO POWER`/`NO CPU` means a critical part is gone and it cannot right
itself, and the prompt says "recharging" while the ~3 s cooldown runs.

**A robot stopped responding but is not destroyed** → that is `downed`: its battery
or controller was destroyed. It keeps its HP and can still be shoved, but it is out
of the fight. Finish it off to win — a disable alone does not end the match.

**Tipping made the arena feel wrong** → set `TIPPING_ENABLED = false` in
`CombatManager.js` to restore the previous pitch/roll lock exactly.

**Blank page after a deploy** → base-path bug; see [§12](#12-deployment).

---

## 14. Where the code lives

| Area | Path |
|---|---|
| Combat logic (physics-independent) | `src/combat/` — `DamageManager`, `CombatStats`, `weaponRegistry`, `StabilitySystem`, `HeatSystem`, `StatusEffectSystem`, `ProjectileManager`, `ExplosionSystem`, `arenaReadiness`, `robotFront`, `stockOpponent` |
| Fairness rules (the single legality gate) | `src/combat/fairnessRules.js` — rulesets, `measureBuild`, `checkCaps`, `assessFairness`, `assessFairnessJSON`. `buildBudget.js` is a thin back-compat layer over it |
| Match orchestration | `src/managers/CombatManager.js`, `src/managers/WeaponManager.js` |
| Arena layer | `src/managers/arena/` — AI, cameras, effects, `RobotDamageView`, `ArenaEnvironment`. `CameraShake` holds the player's shake scale; `ArenaCameraManager` holds the broadcast director; `ArenaCameraModes` has the low-angle `action` shot |
| Mounting weapons in the editor | `src/managers/SurfaceMountManager.js` |
| State | `src/stores/combatStore.js`, `src/stores/gameStore.js` |
| UI | `src/components/BattlePanel.jsx`, `src/components/combat/CombatHUD.jsx` |

---

**Last updated:** 2026-12-02 (sampled weapon audio, online transport) ·
Deployed to `constructa-battles` on 2026-12-02 (deployment `6bm24jbxn`).

> That deploy was built from an **uncommitted working tree**, so there is no
> commit SHA to cite for what is live — Vercel builds remotely from the uploaded
> directory, not from git, and this project has no git integration. Commit
> before the next deploy so this line can name a SHA again.

## Arena size

The arena is made to fit the two robots, before every match. All the numbers are in `PLAN` in
`src/combat/arenaPlan.js`; nothing is set by the player.

- **Pits:** as wide as the larger robot measured corner to corner, plus a little, so it can fall in any way round.
- **Floor:** a cross between the pits that grows with the longer robot.
- **Out:** a robot is out when its middle drops below `plan.fallY`. Hanging over the edge is not out.
- **Limit:** 46 units on the longest side, weapons included. Bigger is refused with a message.
- **Easy** difficulty keeps the pits covered.

`?physics=debug` draws the pits and fall line (red), start places (cyan) and outlines (green).
