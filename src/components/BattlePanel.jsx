import { useState, useEffect, useMemo, useRef } from 'react'
import { useGameStore } from '../stores/gameStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { battleManager } from '../managers/BattleManager.js'
import { combatManager } from '../managers/CombatManager.js'
import { robotOptions, assemblyMembers } from '../utils/robotAssembly.js'
import { useCombatStore } from '../stores/combatStore.js'
import { assessMatch } from '../combat/arenaReadiness.js'
import { RULESETS, RULESET_KEYS, capacityMeters } from '../combat/fairnessRules.js'
import { SIDES as ARMOUR_SIDES } from '../combat/armorSides.js'
import { storageManager } from '../managers/StorageManager.js'
import { isReplayBundle, replayFileName } from '../combat/replay.js'
import { DUMMY_BEHAVIOURS, DUMMY_CLASSES, DUMMY_MATERIALS } from '../combat/stockOpponent.js'
import { readJSONFile } from '../utils/export.js'
import { trackEvent } from '../utils/utmTracking.js'
import FrontPicker from './battle/FrontPicker.jsx'
import { FRONTS as ROBOT_FRONTS, FRONT_LABEL } from '../combat/robotFront.js'
import { frontIndicator } from '../managers/FrontIndicator.js'
import { arenaCameraManager } from '../managers/arena/ArenaCameraManager.js'
import { arenaAudio } from '../managers/arena/ArenaAudio.js'
import { checkConnectivity } from '../managers/iceConfig.js'
import { useUiStore } from '../stores/uiStore.js'
import { rateRobot, ratingHeadline, RATING_ORDER, RATING_LABEL, RATING_ICON } from '../combat/robotRating.js'
import { battleReadiness, FIX_TARGET } from '../combat/battleReady.js'
import { BASE_LABELS, battleKeys, keyLabel } from '../combat/battleControls.js'
import { onlineBattle } from '../managers/net/onlineBattle.js'
const OnlineBattleClass = onlineBattle.constructor

// Can two people on different networks actually reach each other? Shown in the
// lobby BEFORE anyone shares a code, because the alternative is two players
// coordinating a match and then watching a spinner with no explanation.
function NetCheck() {
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState(null)

  const run = async () => {
    setBusy(true); setRes(null)
    try { setRes(await checkConnectivity()) } catch (e) { setRes({ ok: false, verdict: String(e?.message || e), types: [], errors: [] }) }
    setBusy(false)
  }

  const tone = !res ? '' : res.relay ? 'text-green-400' : res.srflx ? 'text-yellow-400' : 'text-red-400'
  return (
    <div className="mt-1 border-t border-gray-700/40 pt-2">
      <button onClick={run} disabled={busy}
        className="w-full py-1.5 rounded text-[11px] font-semibold bg-gray-800 hover:bg-gray-700 border border-gray-600/50 text-gray-300 disabled:opacity-50">
        {busy ? 'Testing connection…' : '🌐 Can I play someone far away?'}
      </button>
      {res && (
        <div className="mt-1.5 text-[10px] leading-relaxed">
          <div className={tone}>{res.verdict}</div>
          <div className="text-gray-500 mt-1">
            Candidates: {res.types.length ? res.types.join(', ') : 'none'}
            {res.ice?.provider ? ` · relay via ${res.ice.provider}` : ''}
          </div>
          {!res.relay && res.ice?.reason && <div className="text-gray-500 mt-0.5">{res.ice.reason}</div>}
          {!!res.errors?.length && <div className="text-red-400/80 mt-0.5">{res.errors.slice(0, 2).join(' · ')}</div>}
        </div>
      )}
    </div>
  )
}

// Once connected, say what kind of connection it is. 'none' is a warning, not
// an error: the match works, but only because this pair of networks allowed it.
function RelayBadge() {
  // Scalar selectors: an object-returning selector is a fresh reference every
  // store tick and would re-render this on every network packet.
  const relayState = useGameStore(s => s.relayState)
  const relayProvider = useGameStore(s => s.relayProvider)
  const relayReason = useGameStore(s => s.relayReason)
  if (relayState === 'unknown') return null
  if (relayState === 'checking') return <div className="text-[10px] text-gray-500">Checking relay availability…</div>
  if (relayState === 'ready') {
    return <div className="text-[10px] text-green-500/90">🌐 Relay ready{relayProvider ? ` (${relayProvider})` : ''} — works from any network.</div>
  }
  return (
    <div className="text-[10px] text-yellow-500/90">
      ⚠ Direct connection only — no TURN relay.
      <span className="text-gray-500"> {relayReason}</span>
    </div>
  )
}

function HPBar({ side, name, hp, lives, color, you }) {
  return (
    <div className="pointer-events-none" style={{ width: 260 }}>
      <div className="flex items-center gap-2" style={{ flexDirection: side === 'left' ? 'row' : 'row-reverse' }}>
        <span className="text-xs font-bold text-white drop-shadow">{name}{you ? ' (you)' : ''}</span>
        <span className="text-[11px]">{'❤'.repeat(lives)}<span className="opacity-30">{'❤'.repeat(Math.max(0, 3 - lives))}</span></span>
      </div>
      <div className="h-3 mt-1 rounded-full bg-black/50 border border-white/30 overflow-hidden">
        <div className="h-full transition-all duration-150"
          style={{ width: `${hp}%`, background: color, marginLeft: side === 'right' ? 'auto' : 0 }} />
      </div>
    </div>
  )
}

export default function BattlePanel() {
  const objects = useSceneStore(s => s.objects)
  // re-subscribe so the assembly list refreshes when bonds/attachments change
  useRigidStore(s => s.bonds)
  useElectronicsStore(s => s.attachments)
  const g = useGameStore()
  const { battleActive, mode, p1Id, p2Id, setP1, setP2, status, round, lives, hp, message,
          role, connState, roomCode, netError, myRobotId, oppName, oppReady } = g
  const [joinCode, setJoinCode] = useState('')
  const [showSumo, setShowSumo] = useState(false)

  // One entry per assembled robot (chassis + bonded parts + wheels), not per part.
  // Arena-only parts (the stock opponent) never show up as picks.
  const candidates = robotOptions().filter(o => !objects.find(x => x.id === o.id)?.transient)
  const exit = () => battleManager.stop()

  // ── Robo-Sumo active: just controls + HUD ──
  if (battleActive) {
    return (
      <>
        <div className="flex flex-col gap-2 p-3">
          <div className="text-[10px] text-red-400 uppercase tracking-wider font-semibold">⚔ Battle — Round {round}</div>
          {/* Change the nose live — no need to exit the match */}
          {mode === 'online'
            ? <LiveFront title="Your nose" slot="p1" accent="#22c55e" />
            : <>
                <LiveFront title="P1 nose" slot="p1" accent="#22c55e" />
                <LiveFront title="P2 nose" slot="p2" accent="#ef4444" />
              </>}
          <button onClick={exit} className="w-full py-2 rounded-lg text-xs font-semibold bg-gray-700 hover:bg-gray-600 text-gray-100">■ Exit Battle</button>
        </div>
        <div className="fixed inset-0 z-40 pointer-events-none">
          <div className="absolute top-3 left-4"><HPBar side="left"  name={mode === 'online' ? 'Host' : 'P1'} hp={hp.p1} lives={lives.p1} color="#22c55e" you={mode === 'online' && role === 'host'} /></div>
          <div className="absolute top-3 right-4"><HPBar side="right" name={mode === 'online' ? 'Challenger' : 'P2'} hp={hp.p2} lives={lives.p2} color="#ef4444" you={mode === 'online' && role === 'guest'} /></div>
          {message && status !== 'loading' && (
            <div className="absolute top-20 left-1/2 -translate-x-1/2 text-center">
              <div className={`px-5 py-2 rounded-xl font-extrabold tracking-wide shadow-2xl ${status === 'matchover' ? 'text-2xl text-indigo-300 bg-black/70' : 'text-lg text-white bg-black/55'}`}>{message}</div>
            </div>
          )}
          {status === 'loading' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/70 backdrop-blur-sm">
              <div className="w-12 h-12 border-4 border-red-500/30 border-t-red-500 rounded-full animate-spin" />
              <div className="mt-4 text-lg font-bold text-white">Loading opponent…</div>
              <div className="mt-1 text-xs text-gray-400">Building {oppName || 'the challenger'}'s robot</div>
            </div>
          )}
          {status === 'matchover' && (
            <div className="absolute bottom-10 left-1/2 -translate-x-1/2 pointer-events-auto">
              <button onClick={exit} className="px-5 py-2.5 rounded-lg text-sm font-bold bg-indigo-600 hover:bg-indigo-500 text-white shadow-xl">✓ Done</button>
            </div>
          )}
        </div>
      </>
    )
  }

  const setMyRobot = (id) => { useGameStore.getState().setMyRobot(id); if (battleManager && connState === 'connected') battleManager.sendHello() }

  return (
    <div className="flex flex-col gap-3 p-3">
      <ArenaSetup
        candidates={candidates}
      />

    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// BattleBot Arena setup — pick (or import) your robot, see whether it is battle
// ready, pick the opponent + AI difficulty, enter. During a match: a compact
// status with Pause / Restart / Exit (the HUD carries the rest).
// ─────────────────────────────────────────────────────────────────────────────
const DIFFICULTIES = [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']]
const LEVEL_UI = {
  ready:   { chip: 'bg-emerald-700/70 border-emerald-500 text-emerald-100', text: 'Battle ready' },
  warn:    { chip: 'bg-amber-700/60 border-amber-500 text-amber-100',       text: 'Ready — with warnings' },
  invalid: { chip: 'bg-red-800/70 border-red-500 text-red-100',             text: 'Not ready' },
}

// ─────────────────────────────────────────────────────────────────────────────
// Battle home (spec §26) — the DEFAULT face of the Battle section.
//
// What a child wants here is: is my robot ready, what is it like, and let me
// play. Everything technical — rulesets, capacity meters, points, weight
// classes, front-axis, opponent JSON, the pre-flight list — still exists and
// still gates the match; it has moved into "Advanced setup" below rather than
// being removed, because it is what keeps a match fair.
// ─────────────────────────────────────────────────────────────────────────────

// Plain numeric stat row (no bar). The value is the robot's own rating.
function RatingBar({ k, r }) {
  return (
    <div className="flex items-center gap-2" title={r.why} data-testid={`rating-${k}`}>
      <span className="w-4 text-center text-[11px]" aria-hidden="true">{RATING_ICON[k]}</span>
      <span className="flex-1 text-[11px]" style={{ color: 'rgb(var(--g-300))' }}>{RATING_LABEL[k]}</span>
      <span className="text-[12px] font-semibold tabular-nums" style={{ color: 'rgb(var(--g-100))' }}
        aria-label={`${RATING_LABEL[k]} ${r.value}`}>{r.value}</span>
    </div>
  )
}

// One shortcut row: label left, key chip right.
function KeyRow({ label, value }) {
  return (
    <div className="flex items-center justify-between gap-2 min-w-0">
      <span className="text-[11px] truncate" style={{ color: 'rgb(var(--g-300))' }}>{label}</span>
      <kbd className="shrink-0 min-w-[2.25rem] text-center px-2 py-1 rounded-md border text-[11px] font-semibold"
        style={{ borderColor: 'rgb(var(--g-700))', background: 'rgb(var(--g-800) / 0.6)', color: 'rgb(var(--g-100))' }}>{value}</kbd>
    </div>
  )
}

// Read-only key reference, two columns; follows the player's saved key bindings.
function ControlsCard() {
  const controls = useGameStore(s => s.controls)
  const k = battleKeys(controls)
  const left = [
    [BASE_LABELS.up, keyLabel(k.up)], [BASE_LABELS.down, keyLabel(k.down)],
    [BASE_LABELS.left, keyLabel(k.left)], [BASE_LABELS.right, keyLabel(k.right)],
    [BASE_LABELS.A, keyLabel(k.A)], null, ['Pick a weapon', '1 – 4'],
  ]
  const right = [
    [BASE_LABELS.B, keyLabel(k.B)], [BASE_LABELS.C, keyLabel(k.C)],
    [BASE_LABELS.recover, keyLabel(k.recover)], [BASE_LABELS.camera, keyLabel(k.camera)],
    ['Which way is forward', '1 – 4'], null, ['Menu', 'Esc'],
  ]
  const col = (rows) => (
    <div className="flex flex-col gap-1.5 min-w-0">
      {rows.map((r, i) => r ? <KeyRow key={i} label={r[0]} value={r[1]} /> : <div key={i} className="h-3 hidden sm:block" aria-hidden="true" />)}
    </div>
  )
  return (
    <div className="rounded-xl border p-3 flex flex-col gap-2.5" data-testid="controls-card"
      style={{ borderColor: 'rgb(var(--g-700))', background: 'rgb(var(--g-800) / 0.4)' }}>
      <div className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'rgb(var(--g-100))' }}>
        <span aria-hidden="true">🎮</span> Controls
      </div>
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-x-4 gap-y-1.5">
        {col(left)}{col(right)}
      </div>
    </div>
  )
}

function BigAction({ icon, title, sub, onClick, disabled, primary, testid, note }) {
  return (
    <button onClick={onClick} disabled={disabled} data-testid={testid}
      className={`w-full text-left rounded-xl px-3 py-2.5 border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
        primary
          ? 'text-white border-transparent shadow-sm'
          : 'bg-gray-800/60 border-gray-600/50 hover:border-gray-500 text-slate-900'}`}
      style={primary ? { background: 'linear-gradient(90deg, rgb(var(--a-500)), rgb(var(--a-600)))' } : undefined}>
      <span className="flex items-center gap-2.5">
        <span className="text-lg leading-none" aria-hidden="true">{icon}</span>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-bold leading-tight">{title}</span>
          <span className={`block text-[10px] leading-snug ${primary ? 'text-white/80' : ''}`}
            style={primary ? undefined : { color: 'rgb(var(--g-400))' }}>{sub}</span>
          {note && <span className="block text-[10px] mt-0.5 leading-snug" style={{ color: 'rgb(var(--g-500))' }}>{note}</span>}
        </span>
      </span>
    </button>
  )
}

function BattleHome({ candidates, playerId, setPlayerId, assessed, onPractice, onControls, canStart }) {
  const setPanel = useUiStore(s => s.setActivePanel)
  const [friend, setFriend] = useState(false)
  // Someone who followed an invite link lands straight in the room.
  useEffect(() => { if (OnlineBattleClass.codeFromUrl?.()) setFriend(true) }, [])
  const ready = useMemo(() => battleReadiness(assessed), [assessed])
  const ratings = useMemo(
    () => (assessed?.stats ? rateRobot(assessed, assessed.armor) : null),
    [assessed])
  const headline = ratings ? ratingHeadline(ratings) : null
  const fix = FIX_TARGET[ready.fix]

  // After every hook, never before: a conditional return above them is skipped
  // on the renders that take it and React tears the panel down with "rendered
  // fewer hooks than expected".
  useEffect(() => { if (friend) { useGameStore.getState().sync({ lobbyOpen: true }); setFriend(false) } }, [friend])

  return (
    <div className="flex flex-col gap-3" data-testid="battle-home">
      <div>
        <div className="text-base font-bold" style={{ color: 'rgb(var(--g-100))' }}>Robot Battle</div>
        <div className="text-[11px]" style={{ color: 'rgb(var(--g-400))' }}>Build it. Battle it.</div>
      </div>
      <BigAction icon="⚔" title="Enter Battle Lobby" testid="open-lobby" primary onClick={() => useGameStore.getState().sync({ lobbyOpen: true })} sub="See your robot, pick an opponent, set your keys" />

      {/* ── Your robot ──────────────────────────────────────────────────────── */}
      <div className="rounded-xl border p-3 flex flex-col gap-2"
        style={{ borderColor: 'rgb(var(--g-700))', background: 'rgb(var(--g-800) / 0.4)' }}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-bold truncate" style={{ color: 'rgb(var(--g-100))' }}>
              {assessed?.name || 'No robot yet'}
            </div>
            {headline && <div className="text-[10px]" style={{ color: 'rgb(var(--g-400))' }}>{headline}</div>}
          </div>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 flex items-center gap-1"
            data-testid="ready-badge"
            style={ready.blocking
              ? { background: '#450a0a', color: '#fca5a5' }
              : ready.fix === 'none' ? { background: '#052e16', color: '#86efac' } : { background: '#422006', color: '#fcd34d' }}>
            <span aria-hidden="true">{ready.blocking ? '✖' : ready.fix === 'none' ? '✓' : '!'}</span>
            {ready.blocking ? 'Not ready' : ready.fix === 'none' ? 'Ready' : 'Could be better'}
          </span>
        </div>

        {/* More than one robot in the scene: let them choose, simply. */}
        {candidates.length > 1 && (
          <select value={playerId || ''} onChange={e => setPlayerId(e.target.value)}
            data-testid="home-robot-select"
            className="w-full bg-gray-800 border border-gray-600/50 rounded px-2 py-1 text-[11px] text-slate-800">
            {candidates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}

        {ratings && (
          <div className="flex flex-col gap-1 mt-0.5">
            {RATING_ORDER.map(k => <RatingBar key={k} k={k} r={ratings[k]} />)}
          </div>
        )}

        {/* ONE thing to do next, not a list of warnings (§26). */}
        <div className="rounded-lg px-2 py-1.5 text-[11px] leading-snug" data-testid="ready-message"
          style={{ background: 'rgb(var(--g-900) / 0.6)', color: ready.fix === 'none' ? '#86efac' : 'rgb(var(--g-300))' }}>
          <div className="font-semibold">{ready.headline}</div>
          {ready.detail && <div className="mt-0.5" style={{ color: 'rgb(var(--g-400))' }}>{ready.detail}</div>}
        </div>

        <div className="flex gap-1.5">
          <button onClick={() => setPanel('library')} data-testid="edit-robot"
            className="flex-1 py-1.5 rounded-lg text-[11px] font-semibold bg-gray-800 border border-gray-600/50 hover:border-gray-500">
            🔧 Edit Robot
          </button>
          {fix && ready.fix !== 'build' && (
            <button onClick={() => setPanel(fix.panel)} data-testid="fix-it"
              className="flex-1 py-1.5 rounded-lg text-[11px] font-semibold border"
              style={{ borderColor: 'rgb(var(--a-500))', color: 'rgb(var(--a-400))' }}>
              {fix.label}
            </button>
          )}
        </div>
      </div>

      <ControlsCard />

      {/* ── Play ────────────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-1.5">
        {/* Two modes, same arena. The only difference is who the other robot
            belongs to: a training bot, or your friend's own design. */}
        <BigAction icon="🤖" title="Battle the Bot" testid="play-practice"
          onClick={onPractice} disabled={!canStart}
          sub="Fight a training bot in the arena" />
      </div>

      <button onClick={onControls} data-testid="configure-controls"
        className="self-start text-[11px] underline" style={{ color: 'rgb(var(--g-400))' }}>
        ⌨ Configure Controls
      </button>
    </div>
  )
}

function ArenaSetup({ candidates }) {
  // Everything technical starts collapsed: the home screen is what a child
  // meets first. Opening this reveals the competition machinery unchanged.
  const [advOpen, setAdvOpen] = useState(false)
  const arenaActive = useCombatStore(s => s.arenaActive)
  const arenaStatus = useCombatStore(s => s.status)
  const paused = useCombatStore(s => s.paused)
  const remaining = useCombatStore(s => s.remaining)
  const enemyId = useCombatStore(s => s.enemyId)
  const [refOpen, setRefOpen] = useState(false)
  // Test arena settings. Kept here (not in a store) because they only matter
  // at the moment you press Start — the match carries its own copy after that.
  const [practice, setPractice] = useState({ behaviour: 'stationary', cls: 'medium', material: 'aluminium', infiniteAmmo: true })
  const [testOpen, setTestOpen] = useState(false)
  const lastReplayId = useCombatStore(s => s.lastReplayId)
  const livePractice = useCombatStore(s => s.practice)
  const broadcast = useCombatStore(s => s.broadcast)
  // Replay list state. These MUST sit with the other hooks, above the
  // `if (arenaActive) return` below: hooks declared after a conditional
  // return are skipped on the renders that take it, and React tears the
  // panel down with "rendered fewer hooks than expected".
  const [replays, setReplays] = useState([])
  const [replayErr, setReplayErr] = useState(null)
  const refreshReplays = () => storageManager.listReplays(12).then(setReplays).catch(() => setReplays([]))
  useEffect(() => { if (!arenaActive) refreshReplays() }, [arenaActive, lastReplayId])   // eslint-disable-line react-hooks/exhaustive-deps
  const elapsed = useCombatStore(s => s.elapsed)
  const [playerId, setPlayerId] = useState(null)
  const [opponentId, setOpponentId] = useState('stock')
  const [difficulty, setDifficulty] = useState(() => { try { return localStorage.getItem('arena.difficulty') || 'normal' } catch { return 'normal' } })
  const [importing, setImporting] = useState(false)
  const importRef = useRef(null)
  // An opponent loaded from a robot JSON file (kept in memory, spawned per match).
  const [fileOpp, setFileOpp] = useState(null)   // { name, parts, data }
  const oppImportRef = useRef(null)

  // Keep the picks valid as the scene changes; default to the biggest robot.
  useEffect(() => {
    if (!candidates.length) { if (playerId) setPlayerId(null); return }
    if (!playerId || !candidates.find(c => c.id === playerId)) {
      const biggest = [...candidates].sort((a, b) => assemblyMembers(b.id).length - assemblyMembers(a.id).length)[0]
      setPlayerId(biggest.id)
    }
    if (opponentId !== 'stock' && opponentId !== 'file' && !candidates.find(c => c.id === opponentId)) setOpponentId('stock')
  }, [candidates, playerId, opponentId])

  const ruleset = useCombatStore(s => s.ruleset)
  const setRuleset = useCombatStore(s => s.setRuleset)
  // An imported opponent is judged against the same ruleset, from its JSON —
  // it never enters the scene, so assessRobot cannot see it.
  const match = useMemo(
    () => assessMatch(playerId, opponentId, opponentId === 'file' ? fileOpp?.data : null),
    [playerId, opponentId, candidates, ruleset, fileOpp]) // eslint-disable-line react-hooks/exhaustive-deps
  const updateObject = useSceneStore(s => s.updateObject)
  // Show the FRONT arrow on the picked robot while this panel is open.
  useEffect(() => { frontIndicator.pin(arenaActive ? null : playerId); return () => frontIndicator.pin(null) }, [playerId, arenaActive])
  useEffect(() => { frontIndicator.update() }, [candidates])
  const canStart = match.level !== 'invalid' && !arenaActive

  const pickDifficulty = (d) => { setDifficulty(d); try { localStorage.setItem('arena.difficulty', d) } catch { /* private mode */ } }
  const start = () => {
    if (!canStart) return
    if (opponentId === 'file' && fileOpp) { combatManager.startArena([playerId], { difficulty, opponentData: fileOpp.data }); return }
    const ids = opponentId === 'stock' ? [playerId] : [playerId, opponentId]
    combatManager.startArena(ids, { difficulty, stock: opponentId === 'stock' })
  }
  // Import a robot JSON (the same project files Robot Builder exports). The
  // Header's loader applies it to every store exactly like File → Import JSON.
  const onImportFile = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImporting(true)
    try {
      const data = await readJSONFile(file)
      if (!data || !Array.isArray(data.objects)) throw new Error('not a robot/project file')
      window.dispatchEvent(new CustomEvent('constructa:load-project', { detail: data }))
      setPlayerId(null)   // → re-defaults to the imported robot
      trackEvent('arena_import', { parts: data.objects.length })
    } catch (err) {
      alert(`Couldn't import that file: ${err?.message || 'invalid JSON'}. Export a robot from Robot Builder (File → Export JSON) and try again.`)
    } finally { setImporting(false) }
  }

  // Load an OPPONENT from a robot JSON: your project is left as it is; the
  // file's robot is added for each match only (like the stock bot).
  const onImportOpponent = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const data = await readJSONFile(file)
      if (!data || !Array.isArray(data.objects) || !data.objects.length) throw new Error('not a robot/project file')
      const roots = data.objects.filter(o => !Object.values(data.rigid?.bonds || {}).some(b => b.childId === o.id) && !(data.electronics?.attachments || {})[o.id])
      const name = (roots.find(o => Object.values(data.rigid?.bonds || {}).some(b => b.parentId === o.id)) || roots[0] || data.objects[0])?.name || data.name || file.name
      setFileOpp({ name, parts: data.objects.length, data })
      setOpponentId('file')
      trackEvent('arena_import_opponent', { parts: data.objects.length })
    } catch (err) {
      alert(`Couldn't load that opponent: ${err?.message || 'invalid JSON'}. Use a robot exported from Robot Builder (File → Export JSON).`)
    }
  }

  if (arenaActive) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-indigo-700/40 bg-indigo-950/30 p-2.5">
        <div className="text-[10px] text-indigo-300 uppercase tracking-wider font-semibold">
          {livePractice ? '🎯 Test Arena' : '🤖 BattleBot Arena'} — {arenaStatus === 'loading' ? 'deploying…' : arenaStatus === 'over' ? 'match over' : paused ? 'paused' : 'live'}
        </div>
        <div className="text-[11px] text-gray-300">
          {arenaStatus === 'fighting' && (livePractice
            ? <>Practice · dummy: <b>{livePractice.behaviour}</b> · {livePractice.cls} · {livePractice.material}</>
            : <>Time left <b className="font-mono">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</b> · AI {useCombatStore.getState().difficulty}</>)}
          {arenaStatus === 'over' && 'Rematch or exit from the result screen.'}
        </div>
        <div className="flex gap-1">
          {arenaStatus === 'fighting' && (
            <button onClick={() => combatManager.togglePause()} className="flex-1 py-1.5 rounded text-[11px] font-semibold bg-gray-700 hover:bg-gray-600 text-gray-100">{paused ? '▶ Resume' : '❚❚ Pause'}</button>
          )}
          <button onClick={() => combatManager.restart()} className="flex-1 py-1.5 rounded text-[11px] font-semibold bg-gray-700 hover:bg-gray-600 text-gray-100">↻ Restart</button>
          <button onClick={() => combatManager.stop()} className="flex-1 py-1.5 rounded text-[11px] font-semibold bg-red-700 hover:bg-red-600 text-white">■ Exit</button>
        </div>

        {/* Broadcast View — for running the match on a stream or a hall screen.
            Same toggle as the B key and the HUD button; put here because the
            person operating the match is usually looking at this panel. */}
        <button data-testid="panel-broadcast" onClick={() => combatManager.toggleBroadcast()}
          className={`py-1.5 rounded text-[11px] font-semibold border ${
            broadcast ? 'bg-sky-700 border-sky-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-300 hover:text-white'}`}>
          📺 Broadcast View {broadcast ? 'on' : 'off'} <span className="opacity-60">(B)</span>
        </button>

        {/* ── Referee / host ─────────────────────────────────────────────────
            For running a match in front of people: end it by hand when a robot
            is clearly done, or when something goes wrong that the rules cannot
            see. Deliberately behind a confirm step — a mis-click here decides
            somebody's match. */}
        {arenaStatus === 'fighting' && !livePractice && (
          <div className="mt-1 pt-2 border-t border-indigo-700/40" data-testid="referee-bar">
            {!refOpen ? (
              <button onClick={() => setRefOpen(true)}
                className="w-full py-1.5 rounded text-[11px] font-semibold bg-amber-800/50 hover:bg-amber-700/60 text-amber-100 border border-amber-600/50">
                ⚖ Referee — end match
              </button>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="text-[10px] text-amber-200/90 leading-snug">
                  End it now and record the result as a <b>referee decision</b>.
                </div>
                <div className="flex gap-1">
                  <button data-testid="ref-player" onClick={() => { combatManager.declareWinner(playerId); setRefOpen(false) }}
                    className="flex-1 py-1.5 rounded text-[10px] font-semibold bg-emerald-800/70 hover:bg-emerald-700 text-emerald-50">
                    {match?.player?.name || 'Player'} wins
                  </button>
                  <button data-testid="ref-enemy" onClick={() => { combatManager.declareWinner(enemyId); setRefOpen(false) }}
                    className="flex-1 py-1.5 rounded text-[10px] font-semibold bg-red-800/70 hover:bg-red-700 text-red-50">
                    Opponent wins
                  </button>
                </div>
                <div className="flex gap-1">
                  <button data-testid="ref-draw" onClick={() => { combatManager.declareWinner(null); setRefOpen(false) }}
                    className="flex-1 py-1.5 rounded text-[10px] font-semibold bg-gray-700 hover:bg-gray-600 text-gray-100">
                    Declare a draw
                  </button>
                  <button onClick={() => setRefOpen(false)}
                    className="flex-1 py-1.5 rounded text-[10px] font-semibold bg-gray-800 hover:bg-gray-700 text-gray-300">
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  // ── Saved replays ─────────────────────────────────────────────────────────
  // Every match is recorded automatically, so this is a list of fights that
  // already happened rather than something you have to remember to switch on.

  const watch = async (id) => {
    setReplayErr(null)
    try {
      const bundle = await storageManager.getReplay(id)
      if (!isReplayBundle(bundle)) { setReplayErr('That replay could not be read.'); return }
      // Playback re-stages the match the way it was started (meta.start), so a
      // stock opponent is spawned fresh rather than looked up by an id that no
      // longer exists. Your own robot does still have to be in this scene.
      const mine = bundle.meta?.start?.ids?.[0]
      if (!mine || !candidates.some(c => c.id === mine)) {
        setReplayErr('That robot is not in this scene — open the project it was built in.')
        return
      }
      if (!combatManager.playReplay(bundle)) setReplayErr('That replay is missing its match setup and cannot be staged.')
    } catch (e) { setReplayErr(e?.message || 'Could not open that replay.') }
  }

  const exportReplay = async (id) => {
    const bundle = await storageManager.getReplay(id)
    if (!bundle) return
    const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = replayFileName(bundle); a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  const pr = match.player
  const level = LEVEL_UI[match.level]
  const rs = RULESETS[ruleset] || RULESETS.standard
  const meters = capacityMeters(pr?.fairness)
  // The pre-flight checklist. Each line is a yes/no a competitor can act on,
  // in the order they would check them, and the last one is the gate itself.
  const preflight = [
    { ok: !!playerId, text: playerId ? `Robot selected — ${pr?.name}` : 'Pick your robot' },
    { ok: (pr?.parts ?? 0) > 1, text: (pr?.parts ?? 0) > 1 ? `${pr.parts} parts bonded into one robot` : 'Bond parts onto a chassis — a single part is not a robot' },
    { ok: !!pr?.primary, text: pr?.primary ? `Weapon mounted — ${pr.primary.name}` : 'No weapon mounted (melee only)', soft: true },
    { ok: !!pr?.drive?.wheels, text: pr?.drive?.wheels ? `Drivetrain — ${pr.drive.wheels} wheels` : 'No wheels or motors', soft: true },
    { ok: pr?.fairness?.legal !== false, text: pr?.fairness?.legal === false ? `Fails ${rs.label} rules` : `Legal under ${rs.label} rules` },
    { ok: !!opponentId, text: opponentId ? 'Opponent chosen' : 'Choose an opponent' },
  ]

  return (
    <div className="flex flex-col gap-2.5">
      {/* The child-facing face of the section. Everything below it is the
          competition machinery, which still runs and still gates the match —
          it is just no longer the first thing a 10-year-old meets (§24). */}
      <BattleHome
        candidates={candidates}
        playerId={playerId}
        setPlayerId={setPlayerId}
        assessed={pr}
        canStart={canStart}
        onPractice={start}
        onControls={() => setAdvOpen(true)}
      />

      <button onClick={() => setAdvOpen(v => !v)} data-testid="advanced-toggle"
        className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg border transition-colors"
        style={{ borderColor: 'rgb(var(--g-700))', background: 'rgb(var(--g-800) / 0.3)' }}
        aria-expanded={advOpen}>
        <span className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'rgb(var(--g-400))' }}>
          ⚙ Advanced setup — rules, opponent, replays
        </span>
        <span className="text-[10px]" style={{ color: 'rgb(var(--g-500))' }}>{advOpen ? '▾' : '▸'}</span>
      </button>

      {!advOpen ? null : (
      <>
      <div className="text-[10px] text-indigo-300 uppercase tracking-wider font-semibold">🤖 BattleBot Arena</div>

      {/* ── Ruleset ───────────────────────────────────────────────────────────
          The competition the match is run under. Changing it re-judges both
          robots immediately, so a cap is never a surprise at the start line. */}
      <div className="rounded-lg border border-gray-700/50 bg-gray-800/40 p-2" data-testid="ruleset-picker">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10px] uppercase tracking-wider text-gray-400">Ruleset</span>
          <span className="text-[9px]" style={{ color: pr?.fairness?.legal === false ? '#f87171' : '#86efac' }}>
            {playerId ? (pr?.fairness?.legal === false ? '✖ illegal build' : '✓ compliant') : ''}
          </span>
        </div>
        <select value={ruleset} onChange={e => setRuleset(e.target.value)} data-testid="ruleset-select"
          className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1.5 focus:outline-none">
          {RULESET_KEYS.map(k => <option key={k} value={k}>{RULESETS[k].label}</option>)}
        </select>
        <div className="text-[9px] mt-1 leading-snug" style={{ color: 'rgb(var(--g-500))' }}>{rs.hint}</div>
        {/* Live capacity against this ruleset — the same meters the builder card
            shows, so the lobby and the editor never disagree. */}
        {meters.length > 0 && (
          <div className="grid grid-cols-2 gap-x-2 gap-y-1 mt-1.5" data-testid="capacity-meters">
            {meters.map(m => (
              <div key={m.key} className="flex items-center gap-1.5" title={`${m.label}: ${m.text}`}>
                <span className="text-[9px] w-10 shrink-0" style={{ color: 'rgb(var(--g-500))' }}>{m.label}</span>
                <span className="flex-1 h-[3px] rounded-sm overflow-hidden" style={{ background: 'rgb(var(--g-800))' }}>
                  <span className="block h-full rounded-sm" style={{
                    width: `${Math.round(m.frac * 100)}%`,
                    background: m.over ? '#ef4444' : m.frac > 0.85 ? '#f59e0b' : '#38bdf8',
                  }} />
                </span>
                <span className="text-[9px] font-semibold tabular-nums shrink-0" style={{ color: m.over ? '#f87171' : 'rgb(var(--g-300))' }}>{m.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Your robot */}
      <div className="flex items-end gap-1">
        <div className="flex-1"><PlayerPick label="Your robot" value={playerId} onChange={setPlayerId} candidates={candidates} accent="#22c55e" /></div>
        <button onClick={() => importRef.current?.click()} disabled={importing} title="Load a robot JSON exported from Robot Builder"
          className="px-2 py-1.5 rounded text-[10px] font-semibold bg-gray-700 hover:bg-gray-600 text-gray-100 disabled:opacity-50 whitespace-nowrap">
          {importing ? '…' : '⬆ Import JSON'}
        </button>
        <input ref={importRef} type="file" accept=".json,application/json" className="hidden" onChange={onImportFile} data-testid="arena-import" />
      </div>

      {/* Readiness */}
      {playerId ? (
        <div className="rounded-lg border border-gray-700/50 bg-gray-800/50 p-2 flex flex-col gap-1.5" data-testid="arena-readiness" data-level={match.level}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-gray-100 truncate">{pr.name}</span>
            <span className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${level.chip}`}>{level.text}</span>
          </div>
          <div className="grid grid-cols-3 gap-1 text-[10px]">
            <Stat label="parts" value={pr.parts} />
            <Stat label="weapons" value={pr.weapons.length} />
            <Stat label="class" value={pr.stats ? `${pr.stats.class} · ${pr.stats.mass.toFixed(1)} kg` : '—'} />
          </div>
          {/* Fairness + build read-out: the same numbers the editor's stats card
              shows, so nothing is a surprise at the start line. */}
          {pr.budget && (
            <div className="grid grid-cols-3 gap-1 text-[10px]">
              <Stat label="weight" value={`${pr.budget.mass.toFixed(1)}/${pr.budget.cap.massKg} kg`} />
              <Stat label="points" value={`${pr.budget.points}/${pr.budget.cap.points}`} />
              <Stat label="armour" value={pr.armor
                ? (ARMOUR_SIDES.filter(sd => pr.armor.sides[sd].plates > 0).length
                  ? `${ARMOUR_SIDES.filter(sd => pr.armor.sides[sd].plates > 0).length}/5 sides`
                  : 'bare')
                : '—'} />
            </div>
          )}
          <div className="flex items-center gap-1" title="Which side of the robot is its nose (drives forward, faces the enemy). The cyan arrow in the viewport shows it.">
            <span className="text-[9px] uppercase tracking-wider text-gray-500 w-10" title={pr.frontAuto ? 'Not set — inferred from the mounted weapons (click one to fix it)' : 'Set on the robot'}>front{pr.frontAuto ? '*' : ''}</span>
            {ROBOT_FRONTS.map(f => (
              <button key={f} data-testid={`arena-front-${f}`} onClick={() => { updateObject(playerId, { front: f }); frontIndicator.update() }}
                className={`flex-1 py-0.5 rounded text-[10px] font-semibold border ${pr.front === f ? 'bg-cyan-700/60 border-cyan-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900'}`}>{FRONT_LABEL[f]}</button>
            ))}
          </div>
          <div className="text-[10px] text-gray-300">
            <span className="text-gray-500">LMB</span> {pr.primary ? pr.primary.name : <span className="text-amber-300">none</span>}
            <span className="text-gray-600"> · </span>
            <span className="text-gray-500">RMB</span> {pr.secondary?.name || 'Melee Strike'}
            {pr.weapons.length > 2 && <span className="text-gray-500"> · +{pr.weapons.length - 2} more mounted</span>}
          </div>
          {[...pr.issues, ...match.issues].map((i, k) => (
            <div key={k} className={`text-[10px] leading-snug ${i.level === 'invalid' ? 'text-red-300' : 'text-amber-300'}`}>{i.level === 'invalid' ? '✖' : '⚠'} {i.msg}</div>
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-gray-700/60 p-2.5 text-[10px] text-gray-400 leading-snug">
          No robot in the scene yet. Build one (a chassis with parts bonded on, plus a ⚔ weapon from <b>Electronics → Weapons</b>) or <b>Import JSON</b> from Robot Builder.
        </div>
      )}

      {/* Opponent + difficulty */}
      <div>
        <div className="text-[10px] uppercase tracking-wider mb-1" style={{ color: '#ef4444' }}>Opponent</div>
        <select value={opponentId ?? 'stock'} onChange={e => setOpponentId(e.target.value)} data-testid="arena-opponent"
          className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1.5 focus:outline-none" style={{ borderColor: '#ef4444' }}>
          <option value="stock">Stock bot — Scrapper (AI, auto cannon)</option>
          {fileOpp && <option value="file">{fileOpp.name} — from file (AI, {fileOpp.parts} parts)</option>}
          {candidates.filter(c => c.id !== playerId).map(o => <option key={o.id} value={o.id}>{o.name} (AI)</option>)}
        </select>
        <button onClick={() => oppImportRef.current?.click()} data-testid="arena-import-opponent-btn" title="Fight a robot from a JSON file (Robot Builder export) — your own project is not replaced"
          className="mt-1 w-full py-1 rounded text-[10px] font-semibold bg-gray-700 hover:bg-gray-600 text-gray-100">⬆ Import opponent JSON</button>
        <input ref={oppImportRef} type="file" accept=".json,application/json" className="hidden" onChange={onImportOpponent} data-testid="arena-import-opponent" />
        {match.opponent && match.opponent.issues.filter(i => i.level === 'invalid').map((i, k) => (
          <div key={k} className="text-[10px] text-red-300 mt-1">✖ Opponent: {i.msg}</div>
        ))}
      </div>
      <div className="flex gap-1">
        {DIFFICULTIES.map(([d, label]) => (
          <button key={d} onClick={() => pickDifficulty(d)} data-testid={`arena-diff-${d}`}
            className={`flex-1 py-1.5 rounded text-[11px] font-semibold border transition-colors ${
              difficulty === d ? 'bg-indigo-700/60 border-indigo-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900'}`}>
            {label}
          </button>
        ))}
      </div>

      {/* ── The card ─────────────────────────────────────────────────────────
          Player against opponent, side by side, so the match-up is readable
          before it is fought: who, what class, what they are carrying, and
          whether each one passes the rules. */}
      <div className="grid grid-cols-[1fr_auto_1fr] gap-1.5 items-stretch" data-testid="lobby-card">
        <LobbyCard
          title="You" accent="#22c55e"
          name={pr?.name} cls={pr?.stats?.class} mass={pr?.stats?.mass}
          weapons={pr?.weapons?.map(w => w.name)} parts={pr?.parts}
          legal={playerId ? pr?.fairness?.legal !== false : null}
        />
        <div className="flex items-center justify-center text-[11px] font-black" style={{ color: 'rgb(var(--g-600))' }}>VS</div>
        <LobbyCard
          title="Opponent" accent="#ef4444" right
          name={opponentId === 'stock' ? 'Scrapper' : opponentId === 'file' ? fileOpp?.name : candidates.find(c => c.id === opponentId)?.name}
          cls={opponentId === 'stock' ? 'scaled to you' : match.opponent?.stats?.class}
          mass={match.opponent?.stats?.mass}
          weapons={opponentId === 'stock' ? ['Auto Cannon'] : match.opponent?.weapons?.map(w => w.name)}
          parts={opponentId === 'file' ? fileOpp?.parts : match.opponent?.parts}
          legal={opponentId === 'stock' ? true : opponentId === 'file' ? !match.issues.some(i => /^Opponent:/.test(i.msg)) : match.opponent?.fairness?.legal !== false}
          difficulty={`AI ${difficulty}`}
        />
      </div>

      {/* ── Pre-flight ───────────────────────────────────────────────────────
          Everything that has to be true before the match can start, as a list
          rather than buried in a tooltip. A soft row is advice; a hard row that
          fails is what keeps the button disabled. */}
      <div className="rounded-lg border border-gray-700/50 bg-gray-800/40 p-2" data-testid="preflight">
        <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1">Pre-flight</div>
        <div className="flex flex-col gap-0.5">
          {preflight.map((r, i) => (
            <div key={i} className="flex items-start gap-1.5 text-[10px] leading-snug">
              <span style={{ color: r.ok ? '#86efac' : r.soft ? '#fbbf24' : '#f87171', width: 9, flexShrink: 0 }}>
                {r.ok ? '✓' : r.soft ? '!' : '✖'}
              </span>
              <span style={{ color: r.ok ? 'rgb(var(--g-300))' : r.soft ? '#fcd34d' : '#fca5a5' }}>{r.text}</span>
            </div>
          ))}
        </div>
      </div>

      <button onClick={start} disabled={!canStart} data-tour="arena-start" data-testid="arena-start"
        className="w-full py-2.5 rounded-lg text-sm font-bold disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ background: 'linear-gradient(90deg,#6366f1,#4338ca)', color: 'white' }}>
        ⚔ Enter the Arena
      </button>
      <div className="text-[10px] leading-snug px-1" style={{ color: 'rgb(var(--g-500))' }}>
        Drive with <b>WASD</b> (rebind below) · <b>LMB</b> fires the mounted weapon · <b>RMB</b> melee · <b>Esc</b> pauses · <b>F1–F4</b> camera views.
        Damage is per-part and physical: a weapon only comes off once its mount is shot through. Your saved design is never changed by a fight.
      </div>
      {/* ── Test arena ──────────────────────────────────────────────────────
          A place to find out whether a weapon works before losing a match
          with it. Same arena, same physics; only the rules differ. */}
      <div className="mt-1" data-testid="test-arena">
        {!testOpen ? (
          <button onClick={() => setTestOpen(true)}
            className="w-full py-2 rounded-lg text-[11px] font-semibold bg-sky-900/50 hover:bg-sky-800/60 text-sky-100 border border-sky-700/50">
            🎯 Test Arena — practice against a dummy
          </button>
        ) : (
          <div className="rounded-lg border border-sky-700/40 bg-sky-950/30 p-2.5 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase tracking-wider text-sky-300 font-semibold">Test Arena</span>
              <button onClick={() => setTestOpen(false)} className="text-[10px] text-gray-400 hover:text-gray-200">close</button>
            </div>

            <Picker label="Dummy" value={practice.behaviour} onChange={(v) => setPractice(p => ({ ...p, behaviour: v }))}
              options={Object.values(DUMMY_BEHAVIOURS).map(b => [b.key, b.label, b.hint])} />
            <Picker label="Class" value={practice.cls} onChange={(v) => setPractice(p => ({ ...p, cls: v }))}
              options={Object.values(DUMMY_CLASSES).map(c => [c.key, c.label, `A ${c.label.toLowerCase()} target`])} />
            <Picker label="Armour" value={practice.material} onChange={(v) => setPractice(p => ({ ...p, material: v }))}
              options={DUMMY_MATERIALS.map(m => [m, m[0].toUpperCase() + m.slice(1), `Dummy plated in ${m}`])} />

            <label className="flex items-center gap-2 text-[10px] text-gray-300 cursor-pointer select-none">
              <input type="checkbox" checked={practice.infiniteAmmo}
                onChange={(e) => setPractice(p => ({ ...p, infiniteAmmo: e.target.checked }))} />
              Infinite ammo · no match timer
            </label>

            <button
              data-testid="start-practice"
              disabled={!playerId}
              onClick={() => combatManager.startArena([playerId], { difficulty: 'easy', practice })}
              className="w-full py-2 rounded-lg text-[11px] font-bold disabled:opacity-40 bg-sky-700 hover:bg-sky-600 text-white">
              🎯 Enter Test Arena
            </button>
            <div className="text-[9px] text-gray-500 leading-snug">
              No clock and no judges — leave when you have learned something. The dummy's
              armour material changes both what it weighs and what it stops.
            </div>
          </div>
        )}
      </div>

      {/* ── Replays ─────────────────────────────────────────────────────────
          Every match is recorded automatically, so this is a list of fights
          that already happened rather than a thing to remember to switch on. */}
      {replays.length > 0 && (
        <div className="mt-1" data-testid="replay-list">
          <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">Replays</div>
          <div className="flex flex-col gap-1">
            {replays.slice(0, 6).map(rp => (
              <div key={rp.id} className="flex items-center gap-1 rounded bg-gray-800/60 px-2 py-1">
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] text-gray-200 truncate">
                    {(rp.robots || []).map(r => r.name).join(' vs ') || 'Match'}
                  </span>
                  <span className="block text-[9px] text-gray-500 truncate">
                    {rp.result?.method || 'match'} · {Math.floor((rp.duration || 0) / 60)}:{String(Math.floor((rp.duration || 0) % 60)).padStart(2, '0')}
                    {rp.result?.winnerName ? ` · ${rp.result.winnerName} won` : ''}
                  </span>
                </span>
                <button onClick={() => watch(rp.id)} title="Watch this match again"
                  className="px-2 py-1 rounded text-[10px] font-semibold bg-indigo-700 hover:bg-indigo-600 text-white">▶ Watch</button>
                <button onClick={() => exportReplay(rp.id)} title="Save this replay as a file"
                  className="px-2 py-1 rounded text-[10px] font-semibold bg-gray-700 hover:bg-gray-600 text-gray-200">⬇</button>
                <button onClick={() => storageManager.deleteReplay(rp.id).then(refreshReplays)} title="Delete this replay"
                  className="px-2 py-1 rounded text-[10px] font-semibold bg-gray-700 hover:bg-red-700 text-gray-300">✕</button>
              </div>
            ))}
          </div>
          {replayErr && <div className="mt-1 text-[10px] text-amber-300 leading-snug">{replayErr}</div>}
        </div>
      )}

      <ControlsEditor slot="p1" title="Your keys" accent="#22c55e" robotId={playerId} />
      <FeelSettings />
      </>
      )}
    </div>
  )
}

// A labelled row of mutually exclusive choices — the shape the Test Arena
// settings all share.
function Picker({ label, value, onChange, options }) {
  return (
    <div className="flex items-center gap-1">
      <span className="text-[10px] text-gray-400 w-12 shrink-0">{label}</span>
      {options.map(([key, text, hint]) => (
        <button key={key} data-testid={`pick-${key}`} onClick={() => onChange(key)} title={hint}
          className={`flex-1 py-1 rounded text-[10px] font-semibold border transition-colors ${
            value === key ? 'bg-sky-700/70 border-sky-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400'}`}>
          {text}
        </button>
      ))}
    </div>
  )
}

// One side of the match-up card. Deliberately not a 3D preview: a thumbnail of
// a robot at this size tells you nothing a name and a loadout do not, and it
// would cost a render target per frame in the editor.
function LobbyCard({ title, accent, name, cls, mass, weapons, parts, legal, right, difficulty }) {
  const list = (weapons || []).filter(Boolean)
  return (
    <div className="rounded-lg border bg-gray-900/50 p-2 flex flex-col gap-1 min-w-0"
      style={{ borderColor: `${accent}66`, borderTopWidth: 2, borderTopColor: accent, textAlign: right ? 'right' : 'left' }}>
      <div className="flex items-center gap-1" style={{ flexDirection: right ? 'row-reverse' : 'row' }}>
        <span className="text-[8px] font-bold uppercase tracking-wider px-1 py-0.5 rounded" style={{ background: accent, color: '#fff' }}>{title}</span>
        {legal != null && (
          <span className="text-[8px] font-bold px-1 py-0.5 rounded" title={legal ? 'Passes the active ruleset' : 'Fails the active ruleset — see Pre-flight'}
            style={{ background: legal ? '#064e3b' : '#7f1d1d', color: legal ? '#6ee7b7' : '#fecaca' }}>
            {legal ? '✓ LEGAL' : '✖ ILLEGAL'}
          </span>
        )}
      </div>
      <div className="text-[11px] font-bold text-gray-100 truncate">{name || '—'}</div>
      <div className="text-[9px]" style={{ color: 'rgb(var(--g-500))' }}>
        {cls || '—'}{Number.isFinite(mass) ? ` · ${mass.toFixed(1)} kg` : ''}{Number.isFinite(parts) ? ` · ${parts} parts` : ''}
      </div>
      <div className="text-[9px] leading-snug" style={{ color: list.length ? 'rgb(var(--g-300))' : '#fbbf24' }}>
        {list.length ? `⚔ ${list.slice(0, 2).join(', ')}${list.length > 2 ? ` +${list.length - 2}` : ''}` : '⚔ melee only'}
      </div>
      {difficulty && <div className="text-[9px]" style={{ color: 'rgb(var(--g-500))' }}>🤖 {difficulty}</div>}
    </div>
  )
}

// Camera shake and combat audio. Shake in particular is the one effect players
// genuinely split on, so it is a setting rather than a constant we picked.
function FeelSettings() {
  const fx = useGameStore(s => s.fx)
  const setFx = useGameStore(s => s.setFx)
  return (
    <div className="border border-gray-700/50 rounded p-2 flex flex-col gap-1.5" data-testid="feel-settings">
      <div className="text-[10px] uppercase tracking-wider" style={{ color: 'rgb(var(--g-400))' }}>Feel</div>
      <label className="flex items-center gap-2 text-[10px] text-gray-400">
        <span className="w-14 shrink-0">Shake</span>
        <input type="range" min={0} max={1.5} step={0.1} value={fx.shake} data-testid="shake-slider"
          onChange={e => { setFx({ shake: Number(e.target.value) }); arenaCameraManager.refreshShake() }}
          className="flex-1" style={{ accentColor: 'rgb(var(--a-500))' }} />
        <span className="w-8 text-right tabular-nums text-gray-300">{fx.shake === 0 ? 'off' : `${Math.round(fx.shake * 100)}%`}</span>
      </label>
      <label className="flex items-center gap-2 text-[10px] text-gray-400 cursor-pointer select-none">
        <input type="checkbox" checked={fx.audio !== false}
          onChange={e => { setFx({ audio: e.target.checked }); arenaAudio.setEnabled(e.target.checked) }} />
        Combat sound
      </label>
    </div>
  )
}

function Stat({ label, value }) {
  return (
    <div className="rounded bg-gray-900/60 px-1.5 py-1">
      <div className="text-[8px] uppercase tracking-wider text-gray-500">{label}</div>
      <div className="text-gray-100 font-semibold truncate">{value}</div>
    </div>
  )
}

const keyName = (k) => ({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ' ': 'Space', Shift: '⇧', Control: 'Ctrl', Enter: '⏎' }[k] ?? (k || '').toUpperCase())

function KeyBind({ label, value, onBind }) {
  const [listening, setListening] = useState(false)
  useEffect(() => {
    if (!listening) return
    const h = (e) => {
      e.preventDefault(); e.stopPropagation()
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      onBind(k); setListening(false)
    }
    window.addEventListener('keydown', h, { once: true, capture: true })
    return () => window.removeEventListener('keydown', h, { capture: true })
  }, [listening]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <button onClick={() => setListening(true)}
      className={`flex items-center justify-between px-2 py-1 rounded border text-[10px] ${listening ? 'border-indigo-400 bg-indigo-900/30 text-indigo-200' : 'border-gray-600/50 bg-gray-800 text-gray-300 hover:border-gray-400'}`}>
      <span className="text-gray-500">{label}</span>
      <span className="font-mono font-bold">{listening ? 'press…' : keyName(value)}</span>
    </button>
  )
}

const FRONTS = [['+z', '↑'], ['+x', '→'], ['-z', '↓'], ['-x', '←']]

// Change which face is the nose during a live match (calls into BattleManager so
// the robot re-faces immediately and the change is sent to the opponent).
function LiveFront({ title, slot, accent }) {
  const front = useGameStore(s => s.controls[slot].front)
  return (
    <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded border border-gray-700/50 bg-gray-800/60">
      <span className="text-[10px]" style={{ color: accent }}>{title}</span>
      <div className="flex gap-0.5">
        {FRONTS.map(([f, arrow]) => (
          <button key={f} onClick={() => battleManager.changeFront(slot, f)}
            title="Which face drives forward"
            className={`w-6 h-6 rounded text-xs border ${front === f ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900'}`}>{arrow}</button>
        ))}
      </div>
    </div>
  )
}

// `robotId`: the arena reads the front off the robot itself; only Robo-Sumo keeps
// it with the keys.
function ControlsEditor({ slot, title, accent, robotId }) {
  const c = useGameStore(s => s.controls[slot])
  const setControl = useGameStore(s => s.setControl)
  return (
    <div className="border border-gray-700/50 rounded p-2">
      <div className="text-[10px] uppercase tracking-wider mb-1.5" style={{ color: accent }}>{title}</div>
      <div className="grid grid-cols-2 gap-1 mb-2">
        <KeyBind label="Forward" value={c.up}    onBind={k => setControl(slot, 'up', k)} />
        <KeyBind label="Back"    value={c.down}  onBind={k => setControl(slot, 'down', k)} />
        <KeyBind label="Left"    value={c.left}  onBind={k => setControl(slot, 'left', k)} />
        <KeyBind label="Right"   value={c.right} onBind={k => setControl(slot, 'right', k)} />
      </div>
      {robotId ? <FrontPicker rootId={robotId} style={{ padding: '5px 10px', fontSize: 12 }} /> : robotId === undefined && <div className="flex items-center gap-1.5">
        <span className="text-[9px] text-gray-500">Front side</span>
        <div className="flex gap-0.5">
          {FRONTS.map(([f, arrow]) => (
            <button key={f} onClick={() => setControl(slot, 'front', f)}
              title="If pressing Forward moves sideways, change this"
              className={`w-6 h-6 rounded text-xs border ${c.front === f ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900'}`}>{arrow}</button>
          ))}
        </div>
      </div>}
    </div>
  )
}

function ControlsLegend({ online }) {
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-gray-700/50 pt-2">
      <div className="text-[10px] text-gray-400 font-semibold">Controls — click a box, press any key to rebind</div>
      {online
        ? <ControlsEditor slot="p1" title="Your keys" accent="#22c55e" />
        : <>
            <ControlsEditor slot="p1" title="Player 1" accent="#22c55e" />
            <ControlsEditor slot="p2" title="Player 2" accent="#ef4444" />
          </>}
      <div className="text-[9px] text-gray-600">
        Set <b className="text-gray-400">Front side</b> if Forward drives sideways — it tells the game which face of your robot is the nose.
      </div>
    </div>
  )
}

function PlayerPick({ label, value, onChange, candidates, accent }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider mb-1" style={{ color: accent }}>{label}</div>
      <select value={value ?? ''} onChange={e => onChange(e.target.value || null)}
        className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1.5 focus:outline-none"
        style={{ borderColor: value ? accent : undefined }}>
        <option value="">— select robot —</option>
        {candidates.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </div>
  )
}

