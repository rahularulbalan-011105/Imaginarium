import { create } from 'zustand'

// Per-player control config (remappable keys + which side is "forward").
// `front`: +z (default) | +x | -z | -x — fixes "W drives sideways" when the
// robot's modelled front isn't its +Z face.
const DEFAULT_CONTROLS = {
  p1: { up: 'w', down: 's', left: 'a', right: 'd', front: '+z', fire: ' ', flip: 'r' },
  p2: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', front: '+z', fire: 'Enter', flip: 'Shift' },
}
const CTRL_KEY = 'subo.controls'
function loadControls() {
  try {
    const s = JSON.parse(localStorage.getItem(CTRL_KEY))
    if (s?.p1 && s?.p2) {
      s.p1.fire = s.p1.fire || ' '        // backfill fire for pre-arena saved configs
      s.p2.fire = s.p2.fire || 'Enter'
      s.p1.flip = s.p1.flip || 'r'        // self-right, added with tipping
      s.p2.flip = s.p2.flip || 'Shift'
      return s
    }
  } catch (_) {}
  return DEFAULT_CONTROLS
}
function saveControls(c) { try { localStorage.setItem(CTRL_KEY, JSON.stringify(c)) } catch (_) {} }

// Combat feel settings. Camera shake is the one effect people genuinely differ
// on — some players find it the best part, some find it nauseating — so it is a
// multiplier they own rather than a constant we chose. 0 turns it off entirely
// and nothing else about the fight changes.
const FX_KEY = 'arena.fx'
// cinematics: instant replays of big hits (Practice) and the final blow.
// effects: 'standard' | 'reduced' — how much spark and flash a hit draws.
// Someone who asked their system for reduced motion starts with replays off.
const prefersStill = () => { try { return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches } catch (_) { return false } }
const DEFAULT_FX = { shake: prefersStill() ? 0 : 1, audio: true, reducedMotion: prefersStill(), hints: true, cinematics: !prefersStill(), effects: 'standard' }
function loadFx() {
  try {
    const s = JSON.parse(localStorage.getItem(FX_KEY))
    if (s && Number.isFinite(s.shake)) return { ...DEFAULT_FX, ...s, shake: Math.max(0, Math.min(1.5, s.shake)), audio: s.audio !== false }
  } catch (_) { /* private mode */ }
  return { ...DEFAULT_FX }
}
function saveFx(f) { try { localStorage.setItem(FX_KEY, JSON.stringify(f)) } catch (_) {} }

// Robo-Sumo battle state. BattleManager owns the simulation and pushes live
// values here (hp/status) for the HUD; the UI sets up players and start/stop.
export const useGameStore = create((set) => ({
  lobbyOpen: false,       // the full-screen Robot Battle lobby
  backToBattle: null,     // left the lobby to change the robot: 'bot' | 'friend' = the screen to go back to
  battleActive: false,
  mode: 'local',          // 'local' | 'online'
  p1Id: null,             // local mode: the two robots
  p2Id: null,

  // ── Online (WebRTC via PeerJS) ──
  role: null,             // 'host' | 'guest'
  connState: 'idle',      // idle | waiting | connecting | connected | closed | error
  roomCode: '',
  netError: '',
  // Whether this match can fall back to a TURN relay. 'none' does NOT mean
  // broken — it means only players on permissive networks will connect.
  relayState: 'unknown',  // unknown | checking | ready | none
  relayProvider: '',
  relayReason: '',
  myRobotId: null,        // this client's robot
  oppName: '',            // opponent's robot name
  oppReady: false,        // opponent has selected a robot

  status: 'setup',        // setup | countdown | fighting | roundover | matchover
  round: 1,
  lives: { p1: 3, p2: 3 },
  hp:    { p1: 100, p2: 100 },
  message: '',
  winner: null,           // 'p1' | 'p2' | null

  controls: loadControls(),
  fx: loadFx(),
  setFx: (partial) => set(s => {
    const fx = { ...s.fx, ...partial }
    if (Number.isFinite(fx.shake)) fx.shake = Math.max(0, Math.min(1.5, fx.shake))
    saveFx(fx)
    return { fx }
  }),
  setControl: (player, action, value) => set(s => {
    const c = { ...s.controls, [player]: { ...s.controls[player], [action]: value } }
    saveControls(c)
    return { controls: c }
  }),
  // Battle keys: base controls, one weapon's own key for an action, and whether
  // an action is pressed, held or toggled.
  setBattleKey: (id, key) => set(s => {
    const c = { ...s.controls, battle: { ...s.controls.battle, [id]: key } }
    saveControls(c); return { controls: c }
  }),
  setWeaponKey: (weaponId, actionId, key) => set(s => {
    const mine = { ...s.controls.weaponKeys?.[weaponId] }
    if (key === undefined) delete mine[actionId]; else mine[actionId] = key
    const c = { ...s.controls, weaponKeys: { ...s.controls.weaponKeys, [weaponId]: mine } }
    saveControls(c); return { controls: c }
  }),
  setWeaponMode: (weaponId, actionId, mode) => set(s => {
    const c = { ...s.controls, weaponModes: { ...s.controls.weaponModes, [weaponId]: { ...s.controls.weaponModes?.[weaponId], [actionId]: mode } } }
    saveControls(c); return { controls: c }
  }),
  resetBattleKeys: () => set(s => {
    const { battle, weaponKeys, weaponModes, ...rest } = s.controls
    const c = { ...rest, p1: { ...DEFAULT_CONTROLS.p1, front: s.controls.p1.front } }
    saveControls(c); return { controls: c }
  }),
  resetControls: () => { saveControls(DEFAULT_CONTROLS); return set({ controls: DEFAULT_CONTROLS }) },

  setMode: (mode) => set({ mode }),
  setP1: (id) => set({ p1Id: id }),
  setP2: (id) => set({ p2Id: id }),
  setMyRobot: (id) => set({ myRobotId: id }),
  setBattleActive: (v) => set({ battleActive: v }),

  // BattleManager / NetworkManager → HUD
  sync: (partial) => set(partial),

  resetMatch: () => set({
    status: 'setup', round: 1, winner: null, message: '',
    lives: { p1: 3, p2: 3 }, hp: { p1: 100, p2: 100 },
  }),
}))
