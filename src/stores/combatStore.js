import { create } from 'zustand'
import { DEFAULT_RULESET, RULESETS, setActiveRuleset } from '../combat/fairnessRules.js'

// The competitive ruleset in force. fairnessRules holds the caps; this pushes
// the choice back so pure build code (CombatStats, the Builder card) can read it
// without importing a React store. The game has no picker: it is the default.
const RULESET_KEY = 'arena.ruleset'

// ─────────────────────────────────────────────────────────────────────────────
// combatStore — runtime state for the physics-based Arena (co-op combat) mode.
//
// This is the HUD-facing contract, mirrored from CombatManager each frame (the
// same pattern BattleManager uses with gameStore). CombatManager owns the
// authoritative per-frame simulation; it pushes changed values here for the UI.
//
// Keyed by robot id = assembly rootId (robotAssembly.js), generalised to N
// combatants/teams from the start (unlike gameStore's hard-coded p1/p2).
//
// Stage 1 scope: armor + core HP layers, heat, stability, team, FSM state.
// Weapons/objectives/effects arrive in later stages — the actor shape already
// reserves fields for them so the HUD contract stays stable.
// ─────────────────────────────────────────────────────────────────────────────

// A fresh combat actor (per-robot state). Layers: armor absorbs first, then core.
export function makeActor({ id, name, team = 0, armorMax = 100, coreMax = 100, heatMax = 100, stabilityMax = 100, armorSides = null }) {
  return {
    id, name, team,
    armor: armorMax, armorMax,
    core:  coreMax,  coreMax,
    heat: 0, heatMax,
    // Directional armour (combat/armorSides.js): per side { material, resist,
    // plates, mass }. The HUD draws it so a player can see which flank is thin
    // and which one just took the hit. null = this robot has no plating.
    armorSides,
    lastHitSide: null,            // side of the most recent hit (HUD flash)
    lastHitAt: 0,
    // Critical systems (RobotDamageView.criticalState). `powerDown` means the
    // robot lost its battery or its controller: still in the arena, still
    // shoveable, but it cannot drive, fire or right itself.
    critical: null,               // { power, controller, drive, hasBattery, hasController, … }
    powerDown: false,
    brainDead: false,
    tipped: false,               // on its side or roof
    ringedOut: false,            // went down a pit
    koLeft: null,                // seconds left on a knockout count (null = not counting)
    flipReady: true,             // self-right cooldown elapsed
    stability: 0, stabilityMax,   // rises with hits; over max → staggered
    staggered: false,             // stumble state (reduced move/turn), recovers over time
    overheated: false,            // heat maxed → speed penalty until it cools below 50%
    state: 'active',              // active | downed | destroyed (primary lifecycle)
    effects: [],                  // [{ type, expiresAt, magnitude }] — burn/slow/…
  }
}

let noticeSeq = 0
let tickerSeq = 0
const INITIAL_RULESET = setActiveRuleset(DEFAULT_RULESET)

export const useCombatStore = create((set) => ({
  arenaActive: false,
  status: 'idle',      // idle | loading | fighting | over
  message: '',
  winnerTeam: null,
  actors: {},          // rootId -> actor
  // Player-vs-AI HUD context (which actor is the local player vs the enemy),
  // plus transient combat-feedback signals the HUD reads.
  playerId: null,
  enemyId: null,
  hitMarkerAt: 0,      // ms timestamp of the player's last landed hit (crosshair marker)
  cameraMode: 'default',
  // Match lifecycle (pushed by CombatManager; the HUD only reads).
  paused: false,
  elapsed: 0,          // whole seconds of fighting (updated once a second, not per frame)
  remaining: 180,      // seconds left on the 3:00 match clock
  // Replay: the id of the match just recorded, and the live playback state
  // when the arena is replaying rather than fighting.
  lastReplayId: null,
  replay: null,        // { playing, t, duration, speed, name } while playing back
  cinematic: null,     // { kind: 'critical'|'final', title, progress, speed } while an instant replay plays
  impactTitle: null,   // { text, at } — the last big-moment title ("CRITICAL HIT!"), shown briefly
  // Test arena: the dummy's setup plus the live DPS / accuracy readout.
  practice: null,
  difficulty: 'normal',
  weaponSlot: 0,       // which of the player's weapons Space / Q / E drive
  countdownAt: 0,      // when 3-2-1 starts (status 'intro')
  fightAt: 0,
  // Competitive rules the lobby enforces (combat/fairnessRules.js).
  ruleset: INITIAL_RULESET,
  // Broadcast View: the clean TV overlay for streaming and spectators. Off by
  // default, toggled with B — a player's own HUD is the normal case.
  broadcast: false,
  // Esports event ticker: short, loud callouts ("WHEEL DESTROYED!"). Separate
  // from `notices`, which are the player's own quiet warnings.
  ticker: [],
  // { outcome, method: 'KNOCKOUT'|'RING-OUT'|"JUDGE'S DECISION"|'REFEREE DECISION',
  //   winnerName, elapsed, stats: { [id]: {hits,dealt,taken,partsLost} },
  //   scores: { [id]: {damage,aggression,control,total} } }
  result: null,
  notices: [],         // [{ id, text, at }] — short combat callouts (component lost, …), capped
  hits: {},            // robot id → { text, damage, at }: the latest hit it took

  setArena: (v) => set({ arenaActive: v }),

  // Bulk-replace all actors (match start).
  setActors: (actors) => set({ actors }),

  // Merge a partial patch into one actor (per-frame HP/heat/etc updates).
  patchActor: (id, partial) => set((s) => {
    const cur = s.actors[id]
    if (!cur) return {}
    return { actors: { ...s.actors, [id]: { ...cur, ...partial } } }
  }),

  // Generic HUD push (status/message/winner), mirroring gameStore.sync.
  sync: (partial) => set(partial),

  // `n`: a plain line, or { title, detail, kind, mine } for a damage card.
  notify: (n) => set((s) => ({ notices: [...s.notices.slice(-5), { ...(typeof n === 'string' ? { title: n, mine: true, kind: 'part' } : n), id: ++noticeSeq, at: performance.now() }] })),

  // A broadcast-worthy moment. `tone`: 'hit' | 'break' | 'warn' | 'ko'.
  callout: (text, tone = 'hit') => set((s) => ({
    ticker: [...s.ticker.slice(-5), { id: ++tickerSeq, text, tone, at: performance.now() }],
  })),

  setRuleset: (key) => set(() => {
    const k = setActiveRuleset(key)
    try { localStorage.setItem(RULESET_KEY, k) } catch (_) { /* private mode */ }
    return { ruleset: k }
  }),

  setBroadcast: (v) => set((s) => ({ broadcast: typeof v === 'boolean' ? v : !s.broadcast })),

  reset: () => set({
    arenaActive: false, status: 'idle', message: '', winnerTeam: null, actors: {},
    playerId: null, enemyId: null, hitMarkerAt: 0, cameraMode: 'default',
    paused: false, elapsed: 0, remaining: 180, result: null, notices: [], replay: null, practice: null, cinematic: null, impactTitle: null,
    // Broadcast View is a per-match presentation choice, not a saved setting:
    // leaving the arena always puts the normal player HUD back.
    broadcast: false, ticker: [],
  }),
}))
