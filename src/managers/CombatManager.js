import * as THREE from 'three'
import { physicsManager } from './physics/PhysicsManager.js'
import { objectManager } from './ObjectManager.js'
import { sceneManager } from './SceneManager.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useGameStore } from '../stores/gameStore.js'
import { useCombatStore, makeActor } from '../stores/combatStore.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { computeRobotStats } from '../combat/CombatStats.js'
import { damageManager } from '../combat/DamageManager.js'
import { stabilitySystem } from '../combat/StabilitySystem.js'
import { heatSystem } from '../combat/HeatSystem.js'
import { statusEffectSystem } from '../combat/StatusEffectSystem.js'
import { weaponManager } from './WeaponManager.js'
import { projectileManager } from '../combat/ProjectileManager.js'
import { explosionSystem } from '../combat/ExplosionSystem.js'
import { getWeapon, weaponForType, isWeaponType } from '../combat/weaponRegistry.js'
import { armorMaterialOf, armorProfile, sideOfHit, SIDES } from '../combat/armorSides.js'
import { computeMassProperties, comHeightFraction, stanceRatio } from '../combat/massProperties.js'
import { floorSlabs, catchSlab, solidFloor, isRingOut } from '../combat/arenaLayout.js'
import { envelopeOf, planArena, planOverPit, steerClear } from '../combat/arenaPlan.js'
import { MODES, modeOf, verdict, DEFAULT_MODE } from '../combat/battleModes.js'
import { weaponStage, BALANCE, koSecondsFor } from '../combat/battleBalance.js'
import { structureLinks, weaponGroupOf, remainingBox } from '../combat/structure.js'
import { judgeScore, makeTelemetry } from '../combat/judge.js'
import { combatRandom, newSeed } from '../combat/rng.js'
import { BattleAnalytics, engineeringTips } from '../combat/BattleAnalytics.js'
import { ReplayRecorder, ReplayPlayer } from '../combat/replay.js'
import { storageManager } from './StorageManager.js'
import { trackEvent } from '../utils/utmTracking.js'
import { arenaCameraManager } from './arena/ArenaCameraManager.js'
import { arenaEnvironment } from './arena/ArenaEnvironment.js'
import { arenaTheme } from './arena/arenaTheme.js'
import { CombatEffectsManager } from './arena/CombatEffectsManager.js'
import { ArenaAIController } from './arena/ArenaAIController.js'
import { arenaAudio } from './arena/ArenaAudio.js'
import { smoothDampScalar } from './arena/smoothing.js'
import { spawnStockOpponent, spawnOpponentFromProject, removeStockOpponent, dummySpec } from '../combat/stockOpponent.js'
import { expandByRobust } from '../utils/robustBounds.js'
import { robotHeading } from '../combat/robotFront.js'
import { useUiStore } from '../stores/uiStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { driveManager } from './DriveManager.js'
import { simulationManager } from './SimulationManager.js'
import { loadWeaponModel } from '../utils/modelLoader.js'
import { aiScaleFor } from '../combat/robotScale.js'

// ─────────────────────────────────────────────────────────────────────────────
// CombatManager — Stage 1 of the physics-based Arena mode.
//
// Each combatant robot is ONE Rapier DYNAMIC body (a box approximating the whole
// assembly). Movement is velocity-driven via impulses (never teleport), so robots
// physically push and knock each other, and heavy robots shove light ones. Ram
// impacts deal damage through the armor→core layers (combatStore). This is the
// seam every later stage (weapons, damage pipeline, stability, heat, AI, teams,
// objectives, netcode) plugs into — it does NOT touch DriveManager or Sumo.
//
// Runs from App.onAnimationTick when combatStore.arenaActive is true.
// ─────────────────────────────────────────────────────────────────────────────

const UP = new THREE.Vector3(0, 1, 0)

// Tuning (scene units; 1 su = 5 cm). Tweak freely — all combat feel lives here.
import { contactWeapons, weaponFrames } from './ContactWeaponManager.js'
import { actionsForKey, battleKeys, modeFor, normKey } from '../combat/battleControls.js'
import { CONTACT_WEAPONS } from '../combat/contactWeapons.js'
import { ContactSense, isBlade, touchPoint } from '../combat/contactFx.js'
import { GRAVITY as ARENA_GRAVITY, GROUPS, SUBSTEP, TICK, TIP_ANGLE, Meetings, beginRecover, lowestY, drive, markNear, ramDamage, stepRecover, traction, upright } from '../combat/robotDynamics.js'
import { predict, yawOf } from '../net/predict.js'
import { physicsDebug } from './physics/CombatPhysicsDebug.js'
import { FallWatch, airborneReport } from '../combat/airborne.js'
import { CinematicDirector } from './arena/CinematicDirector.js'
import { CINEMATIC, pickDecisive, rankOf } from '../combat/cinematics.js'
import { getCurrentQuality } from '../utils/devicePerformance.js'

// The opening: both robots shown, then 3-2-1. A rematch goes straight to 3-2-1.
const INTRO_MS = 2200
const COUNT_MS = 3000
// The most a slow frame catches up at once, s. Past it the match runs slow rather
// than spending ever longer frames on ever more steps.
const MAX_CATCHUP = 0.1
const AI_SKILL = { easy: 0.3, normal: 0.6, hard: 0.95 }
// The editor draws 1 unit = 1 cm and its physics world uses that gravity
// (981 units/s²). The arena was tuned at 1 unit = 5 cm, so a match sets the
// gravity it was tuned for (robotDynamics.GRAVITY) and hands the world back after.
const MAX_SPEED  = 16      // su/s top speed
const ACCEL_GAIN = 0.62    // fraction of velocity error corrected per frame (responsive, weighty)
const TURN_RATE  = 5.0     // rad/s target yaw rate at full turn (fallback; per-robot stat overrides)
const TURN_GAIN  = 0.9     // steering responsiveness — how hard we drive toward the target yaw rate
// Forward/reverse speed. Kept IDENTICAL for balanced testing (retreat as fast as advance).
// Both multiply the same maxSpeed; tune REVERSE_SCALE down later for real "backpedal" feel.
const REVERSE_SCALE = 1.0

const IMPACT_MIN = 6       // min closing speed (su/s) to deal ram damage
const IMPACT_K   = 1.1     // damage per (su/s) of closing speed above the floor
const HIT_CD     = 0.4     // seconds between ram-damage events per pair
// Reference reduced mass for ram damage: a pair of ~8 kg robots (the medium /
// heavy boundary in CombatStats), which is what the old speed-only formula was
// tuned against. The ratio is clamped so a pair of featherweights still bump
// for something and a pair of heavyweights cannot one-shot.
// ── Match rules ──────────────────────────────────────────────────────────────
// How a match ended, as the result screen says it.
const METHOD_WORDS = { pit: 'PIT ELIMINATION', knockout: 'KNOCKOUT', time: 'TIME LIMIT', stalemate: 'STALEMATE', judges: "JUDGE'S DECISION" }
const MATCH_SECONDS = BALANCE.matchSeconds   // 3:00 — combat/battleBalance.js
const KO_MOVE       = 1.2    // su/s below which a robot counts as not moving
const CLOSING_MIN   = 2      // su/s of approach that counts as pressing the attack
const MU_REF     = 4
const MU_MIN     = 0.35
const MU_MAX     = 2.5

// ── Tipping and self-righting ────────────────────────────────────────────────
// The body's pitch and roll are free (PhysicsManager.createCombatBody), so a
// robot CAN go over. What keeps an ordinary one on its wheels is an upright
// assist torque: a spring toward level whose strength falls away the more
// top-heavy the build is. A low, wide slab is effectively glued down; a tower
// gets almost no help and tips when it corners hard or takes a solid ram.
//
// Set TIPPING_ENABLED = false to restore the old pitch/roll lock exactly.
const TIPPING_ENABLED = true
const UPRIGHT_K      = 26     // restoring stiffness toward level (per rad)
const UPRIGHT_C      = 7.5    // damping on the tipping rates (per rad/s)
const UPRIGHT_MIN    = 0.06   // assist left to the most top-heavy build (fraction)
// ms between parts-status pushes to the HUD (4 Hz). A component's condition
// changes on a human timescale; the diagram does not need frame accuracy.
const PARTS_HZ_MS   = 250
// Self-flip: a hard torque impulse about the robot's own forward axis, gated by
// a cooldown and by still having power. It is a chance to recover, not a reset.

class CombatManager {
  constructor() {
    this._robots = []          // [{ id, name, team, bodyId, movers[], radius, mass }]
    this._actors = {}          // id -> runtime actor (armor/core/heat/stability/state)
    this._orig   = {}          // id -> saved transform (restore on stop)
    this._hidden = null        // meshes hidden during the match
    this._arena  = null        // visual arena group
    this._wallIds = []
    this._met = new Meetings()
    this._falls = new FallWatch()
    this._owed = 0             // time not yet spent in game steps, s
    this._hitClock = {}        // pairKey -> next allowed damage time
    this._keys = new Set()
    this._active = false
    this._last = 0
    this._q = new THREE.Quaternion()
    // Player-vs-AI: the local player owns exactly one robot; the rest are AI.
    this._playerId = null
    this._enemyId = null
    this._mouse = { primary: false, secondary: false }
    this._effects = new CombatEffectsManager()
    this._director = new CinematicDirector()   // instant replays (arena/CinematicDirector.js)
    this._cineWant = null                       // a critical hit waiting for its aftermath to be recorded
    this._finalWant = null                      // the match-winning replay, likewise
    this._ai = new ArenaAIController()
    this._config = null        // { ids, difficulty, stock } — what startArena was asked for (rematch)
    this._stockIds = null      // transient stock-opponent part ids (removed on stop)
    this._net = null           // online mode: { sendInput, map } — see setNetMode
    this._netMap = null
    this._netBuf = []
    this._paused = false
    this._startAt = 0
    this._pausedFor = 0
    this._stats = {}           // id -> { hits, dealt, taken, partsLost }
    this._tel = {}             // id -> judge telemetry (combat/judge.js)
    this._firing = {}          // id -> is this robot pulling a trigger this frame
    this._groundWasOn = false  // did we switch the shared floor off for this match
    // HUD aim state, mutated per frame (the crosshair reads it imperatively —
    // no React state per frame). Screen px of the player's real firing ray.
    this.aim = {
      visible: false, x: 0, y: 0,            // crosshair = the mouse (screen px)
      onTarget: false,                       // the mouse ray is on an enemy robot
      impactVisible: false, ix: 0, iy: 0,    // where the head weapon's REAL barrel ray lands
      willHit: false,                        // …and that ray meets an enemy in range
      outOfArc: false,                       // aim point beyond the weapon's swivel limits
      inRange: false, dist: 0, range: 0, ready: false, reloading: false, weapon: null, blocked: false,
    }
    this.aimPoint = null       // world aim point under the mouse (THREE.Vector3)
    this.aimTargetId = null    // robot id under the mouse, if any
    this._pointer = { x: 0, y: 0, has: false }
    this._raycaster = new THREE.Raycaster()
  }

  get isActive() { return this._active }
  get paused() { return this._paused }
  get config() { return this._config }

  // ── Start a local arena match. Weapons come from the robots themselves (a
  // `weapon_*` part attached to the assembly) — no in-battle picker. ───────────
  // opts.difficulty: 'easy' | 'normal' | 'hard' (AI tier). opts.stock: when the
  // list holds only the player's robot, fight a built-in stock AI opponent.
  startArena(robotIds, opts = {}) {
    let ids = (robotIds || []).filter(Boolean)
    // opts.opponentData: a robot/project JSON (parsed) to fight as the AI —
    // spawned for this match only, like the stock bot (transient parts).
    const fileOpp = opts.opponentData && ids.length === 1 ? opts.opponentData : null
    const stock = !fileOpp && !!opts.stock && ids.length === 1
    // Practice spawns its own dummy, so one robot is a complete setup — the
    // same way a stock opponent or an imported file is.
    const practice = !fileOpp && !!opts.practice && ids.length === 1
    if (ids.length < 2 && !stock && !fileOpp && !practice) { console.warn('[Combat] need at least 2 robots'); return }
    if (this._active || this._over || useCombatStore.getState().arenaActive) this.stop()   // no re-entry orphans
    // ONE owner of the robot meshes: a running Simulation re-parents every part
    // into its drive group (or gives each part its own free-fall body) and moves
    // them every frame — left running, it and the arena would both drive the same
    // meshes and the robot comes apart. End it through its own exit path first
    // (restores the design pose, removes its bodies / group), then build.
    this._endSimulation()
    // Practice mode: same arena, same physics, different rules. `practice`
    // carries the dummy's setup and the sandbox toggles.
    this._practice = opts.practice || null
    // The battle mode: whether there are pits, and which ways of winning count.
    // Training has no pits to fall in. Online, the server's agreed mode wins.
    const mode = this._net?.mode || opts.mode || (this._practice ? 'KNOCKOUT_ONLY' : DEFAULT_MODE)
    this._mode = modeOf(mode)
    this._config = { ids: [...ids], difficulty: opts.difficulty || 'normal', stock, opponentData: fileOpp, practice: this._practice, opponentWeapon: opts.opponentWeapon || null, mode: this._mode.id }
    trackEvent('arena_started', { robots: ids.length + (stock ? 1 : 0), difficulty: this._config.difficulty, stock })
    useCombatStore.getState().sync({ practice: opts.practice || null, mode: this._mode.id, arenaActive: true, status: 'loading', message: '', winnerTeam: null, difficulty: this._config.difficulty, result: null, paused: false, elapsed: 0, notices: [] })
    const token = this._startToken = (this._startToken || 0) + 1
    Promise.resolve()
      .then(() => physicsManager.init())
      .then(() => { try { this._gravityWas = physicsManager.world.gravity; physicsManager.world.gravity = { x: 0, y: -ARENA_GRAVITY, z: 0 } } catch { /* read-only build */ } })
      .then(async () => {
        if (this._practice) {
          const so = await spawnStockOpponent(dummySpec(this._practice))
          this._stockIds = so.ids; ids = [ids[0], so.rootId]
        }
        else if (stock) { const so = await spawnStockOpponent(opts.opponentWeapon || 'brawler'); this._stockIds = so.ids; ids = [ids[0], so.rootId] }
        else if (fileOpp) { const so = await spawnOpponentFromProject(fileOpp); this._stockIds = so.ids; this._oppIds = so.idMap; ids = [ids[0], so.rootId] }
        // Weapons need their REAL model before muzzles / swivel axes are measured.
        await this._weaponsReady(ids)
      })
      .then(() => {
        if (token !== this._startToken || !useCombatStore.getState().arenaActive) return   // cancelled meanwhile
        this._build(ids)
      })
      .catch((e) => { console.error('[Combat] arena start failed:', e); this.stop() })
  }

  // Resolve once every weapon part on these robots shows its real GLB (or its
  // model is missing for good) — bounded by frames, never a guessed delay.
  async _weaponsReady(ids) {
    const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
    const parts = ids.flatMap(id => assemblyMembers(id)).filter(id => isWeaponType(byId.get(id)?.type))
    await Promise.all([...new Set(parts.map(id => byId.get(id).type))].map(t => loadWeaponModel(t).catch(() => null)))
    const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()))
    for (let i = 0; i < 120; i++) {
      if (parts.every(id => { const m = objectManager.getMesh(id); return !m || m.userData.modelReady })) return
      await nextFrame()
    }
  }

  _endSimulation() {
    if (simulationManager.isRunning?.()) {
      simulationManager.stop()
      useElectronicsStore.getState().stopSimulation?.()
    }
    if (useUiStore.getState().simActive) {
      // Exit now (synchronously) — the App's simActive effect runs after React
      // re-renders, too late for the build that follows. exit() is idempotent,
      // so the effect's own call later is a no-op.
      driveManager.exit((id, updates) => useSceneStore.getState().updateObject(id, updates))
      useUiStore.getState().setSimActive(false)
    }
  }

  // Same robots, same difficulty, fresh everything (damage, loose parts, marks,
  // timers, input). The user's design is restored by stop() first.
  restart() {
    const cfg = this._config
    if (!cfg) return
    this.stop()
    this._quickIntro = true
    // Carry `practice` too, or repairing the dummy drops you out of the test
    // arena and into nothing — a single robot is not a valid normal match.
    this.startArena(cfg.ids, { difficulty: cfg.difficulty, stock: cfg.stock, opponentData: cfg.opponentData, practice: cfg.practice, opponentWeapon: cfg.opponentWeapon, mode: cfg.mode })
  }

  // Esc / HUD pause. Freezes the simulation (no input, AI, weapons, physics),
  // releases held keys so nothing is "stuck" when play resumes.
  togglePause(force) {
    if (!this._active) return
    const next = typeof force === 'boolean' ? force : !this._paused
    if (next === this._paused) return
    this._paused = next
    this._releaseInput()
    if (next) this._setCursorHidden(false)
    if (next) { this._pauseAt = performance.now(); arenaAudio.stopMove(); arenaAudio.releaseAll() }
    else { const held = performance.now() - this._pauseAt; if (this._introEnd) { this._introEnd += held; this._syncIntro() } this._pausedFor += held; this._last = performance.now() }
    useCombatStore.getState().sync({ paused: next })
  }

  /**
   * Broadcast View — the clean TV overlay for streaming and spectators.
   *
   * It is two things at once: the HUD drops the player's own furniture (cards,
   * crosshair, control legend) for nameplates and a ticker, and the camera
   * starts directing itself, because on a stream nobody is driving it. Turning
   * it off puts both back exactly as they were.
   */
  toggleBroadcast(force = null) {
    const next = typeof force === 'boolean' ? force : !this._broadcast
    if (next === this._broadcast) return next
    this._broadcast = next
    arenaCameraManager.setDirector(next)
    useCombatStore.getState().setBroadcast(next)
    useCombatStore.getState().sync({ cameraMode: arenaCameraManager.mode })
    return next
  }

  get broadcasting() { return !!this._broadcast }

  _build(ids) {
    // Drop focus from the launch button so Space/Enter fire weapons instead of
    // re-activating the focused button.
    if (typeof document !== 'undefined' && document.activeElement?.blur) document.activeElement.blur()
    // Capture from the CANONICAL assembly: bonds are the authority for where a
    // bonded part sits (the editor loop re-applies them every frame). A build
    // can run between frames — right after a gizmo drag, or after a simulation
    // exit baked its last pose — so apply them here first, then snapshot.
    objectManager.propagateAllBonds(useRigidStore.getState().getBonds())
    this._saveOrig(ids.flatMap(id => assemblyMembers(id)))
    // The editor's selection/gizmo would sit on a fighting part.
    useSceneStore.getState().clearSelection()
    sceneManager.detachTransform()

    this._robots = []
    this._actors = {}
    const n = ids.length
    // Measure every robot as built (unscaled editor pose), then size the AI
    // opponent(s) to the player's robot — the player is never scaled. One
    // uniform factor per AI, applied once at capture; stop() restores it, so a
    // restart re-measures the original and never compounds.
    const measured = ids.map(id => this._measureRobot(id))
    const pSize = measured[0]?.box.getSize(new THREE.Vector3())
    const scales = ids.map((id, i) => (i === 0 || this._net || !measured[i] || !pSize) ? 1 : aiScaleFor(pSize, measured[i].box.getSize(new THREE.Vector3())))
    // The arena these robots need (combat/arenaPlan.js). Online, the server's.
    const bodies = ids.map((id, i) => this._outline(id, measured[i], scales[i]))
    const plan = this._net?.arena || planArena(bodies, { pits: this._mode.pits })
    if (!plan.ok) { this.stop(); useCombatStore.getState().notify(plan.reason); useGameStore.getState().sync({ battleError: plan.reason }); return }
    useGameStore.getState().sync({ battleError: null })
    this.plan = plan
    this._buildArena()
    ids.forEach((id, i) => {
      const { x: startX, z: startZ } = plan.spawns[i] || plan.spawns[0]
      const robot = this._captureRobot(id, startX, startZ, scales[i], measured[i])
      if (!robot) return
      robot.env = bodies[i]
      this._robots.push(robot)
      const name = useSceneStore.getState().objects.find(o => o.id === id)?.name || 'Robot'
      const s = robot.stats
      // Only publish plating when the robot actually has some — a bare robot
      // shows no side strip rather than five empty bars.
      const plated = robot.armor && SIDES.some(k => robot.armor.sides[k].plates > 0)
      this._actors[id] = {
        ...makeActor({
          id, name, team: i, armorMax: s.armorMax, coreMax: s.coreMax, heatMax: s.heatMax, stabilityMax: s.stabilityMax,
          armorSides: plated ? robot.armor.sides : null,
        }),
        class: s.class,
      }
    })

    if (this._robots.length < 2) { this.stop(); return }
    const ai = this._robots[1]
    if (ai && ai.scale !== 1) console.log(`[Combat] AI "${useSceneStore.getState().objects.find(o => o.id === ai.id)?.name}" scaled ×${ai.scale.toFixed(2)} to match the player's robot`)

    // ── Player vs AI: robot[0] is the LOCAL PLAYER, robot[1] is the AI enemy.
    // (Any extra robots idle until multi-AI; the seam already supports N.)
    this._playerId = this._robots[0].id
    this._enemyId  = this._robots[1].id
    for (const id in this._actors) { this._actors[id]._prevArmor = this._actors[id].armor; this._actors[id]._prevCore = this._actors[id].core }
    this._prevOverheat = {}
    this._lastCamMode = 'default'

    // Route all damage through the single funnel + fan combat FEEDBACK off it.
    damageManager.configure({
      getActor: (id) => this._actors[id],
      // Directional armour. The combat body is yaw-locked with local +Z on the
      // robot's declared front (see _captureRobot), so the body's own rotation
      // IS the robot frame — no separate bookkeeping, and it stays correct as
      // the robot turns.
      resolveDefense: (evt) => this._resolveDefense(evt),
      // ONLINE: only the server hurts anyone.
      allowFriendlyFire: () => !this._net,
      onApplied: (id, result, evt) => {
        const a = this._actors[id]
        if (!a) return
        this._analytics?.onDamage(id, result, evt, this._matchSeconds())
        if (result.side) { a.lastHitSide = result.side; a.lastHitAt = performance.now() }
        useCombatStore.getState().patchActor(id, {
          armor: a.armor, core: a.core, heat: a.heat, stability: a.stability, state: a.state,
          lastHitSide: a.lastHitSide, lastHitAt: a.lastHitAt,
        })
        // Effects: impact VFX, damage numbers, hit flash, shake.
        const body = physicsManager.getBody(id)
        const pos = new THREE.Vector3()
        if (body) { const t = body.translation(); pos.set(t.x, t.y + 1, t.z) }
        const armorBreak = (a._prevArmor > 0 && a.armor <= 0)
        // Match stats (result screen) — HP that actually came off (overkill
        // past zero doesn't count).
        const dealt = Math.max(0, (a._prevArmor ?? a.armor) - a.armor) + Math.max(0, (a._prevCore ?? a.core) - a.core)
        a._prevArmor = a.armor
        a._prevCore = a.core
        this._effects.onHit(id, pos, result, evt, { armorBreak, isPlayerTarget: id === this._playerId })
        const st = this._stats[id] || (this._stats[id] = { hits: 0, dealt: 0, taken: 0, partsLost: 0 })
        st.taken += dealt
        if (this._tel[id]) this._tel[id].taken += dealt
        if (evt?.sourceId && evt.sourceId !== id && this._stats[evt.sourceId]) {
          this._stats[evt.sourceId].hits++; this._stats[evt.sourceId].dealt += dealt
          const tl = this._tel[evt.sourceId]
          if (tl) { tl.hits++; tl.dealt += dealt }
        }
        // Hit marker when the PLAYER lands damage on someone else.
        if (evt?.sourceId === this._playerId && id !== this._playerId) {
          useCombatStore.getState().sync({ hitMarkerAt: performance.now() })
        }
        // A critical hit is the one damage event worth announcing. Throttled,
        // because a sustained weapon can crit several times a second and a
        // ticker full of CRITICAL HIT tells a viewer nothing.
        if (evt?.crit && dealt > 0 && performance.now() - (this._critAt || 0) > 2500) {
          this._critAt = performance.now()
          useCombatStore.getState().callout('CRITICAL HIT!', 'hit')
        }
        if (result.destroyed) { this._director.note({ type: 'ko', targetId: id }); this._effects.onDestroyed(id); this._checkWin() }
      },
    })

    // Weapons + projectiles + explosions. Primary = built weapon, secondary =
    // second weapon or the built-in melee; onFire drives recoil audio/shake.
    projectileManager.init(sceneManager.scene)
    explosionSystem.configure({
      scene: sceneManager.scene, camera: sceneManager.camera, getRobots: () => this._robots,
      onDetonate: (pos) => this._effects.onExplosion(pos, this._nearPlayer(pos)),
    })
    // Sandbox toggles. Set before configure so the first frame already obeys.
    weaponManager.infiniteAmmo = !!this._practice?.infiniteAmmo
    weaponManager.configure({
      getRobot: (id) => this._robots.find(r => r.id === id),
      getActor: (id) => this._actors[id],
      onFire: (id, def, mesh) => {
        this._analytics?.onFire(id)
        this._effects.onFire(id, def, id === this._playerId, mesh)
      },
      onReload: (id) => this._effects.onReload(id === this._playerId),
      // The robot component model (RobotDamageView via the effects seam) is the
      // one authority for which part a shot meets and how well a part works.
      resolveShot: (id, entry, dir) => this._effects.resolveShot(id, entry, dir),
      exitPoint: (id, entry, dir) => this._effects.exitPoint(id, entry, dir),
      partHealth: (id, mesh) => this._effects.partHealthForMesh(id, mesh),
      shieldFor: (id, partId) => this._effects.shieldFor(id, partId),
    })
    for (const r of this._robots) {
      weaponManager.equip(r.id, r.weapons)   // every mounted weapon part
      for (const mv of r.movers) mv.aim = weaponManager.instForMesh(mv.mesh)   // its swivel (aimQ) rides on the mounted pose
    }
    contactWeapons.configure({
      getRobots: () => this._robots,
      getActor: (id) => this._actors[id],
      resolveShot: (id, p, dir) => this._effects.resolveShot(id, p, dir),
      partHealth: (id, mesh) => this._effects.partHealthForMesh(id, mesh),
      shieldFor: (id, partId) => this._effects.shieldFor(id, partId),
      wearPart: (id, mesh, amount) => this._effects.wearPart(id, mesh, amount),
      integrity: (id, mesh) => this._effects.integrityForMesh(id, mesh),
      onUse: (id) => { this._firing[id] = true },
    })
    this._robots.forEach((r, i) => contactWeapons.equip(r, i, !this._net))
    this._slot = 0
    this._heldActions = new Map()
    this._contactAt = 0
    this._aiWeaponAt = 0
    // Mouse-aim raycast set: the arena + every OTHER robot (never your own).
    // (the venue's floor + walls only — never the stands / hall decoration)
    this._aimMeshes = [...arenaEnvironment.aimTargets, ...this._robots.filter(r => r.id !== this._playerId).flatMap(r => r.movers.map(mv => mv.mesh))].filter(Boolean)
    this._meshOwner = new Map()
    for (const r of this._robots) for (const mv of r.movers) this._meshOwner.set(mv.mesh, r.id)
    this._ai.configure({ level: this._config?.difficulty || 'normal' })
    this._aiOut = null
    // What the AI may know — only what a player could see or read off the HUD:
    // the other robot's visible components + their condition, its drive state,
    // rockets in flight, and its OWN weapons (barrel rays, condition, a shot's
    // path — the same trace the player's impact pip shows).
    this._aiIntel = {
      visibleParts: (id) => this._effects.visibleParts(id),
      driveState: (id) => this._effects.driveState(id),
      incoming: (id) => projectileManager.incoming(id),
      condition: (id, inst) => weaponManager.condition(id, inst),
      usable: (id, inst) => weaponManager.usable(id, inst),
      aimRay: (robot, inst) => weaponManager.aimRay(robot, inst),
      traceShot: (id, origin, dir, range) => weaponManager.traceShot(id, origin, dir, range),
    }
    this._stats = {}
    for (const id in this._actors) this._stats[id] = { hits: 0, dealt: 0, taken: 0, partsLost: 0 }
    // Judge telemetry runs alongside the result stats: the same events feed
    // both, but the scorecard also needs time-based measures (centre, mobility,
    // pressure) that only make sense accumulated per frame.
    this._tel = {}
    for (const id in this._actors) this._tel[id] = makeTelemetry()
    this._firing = {}
    // One seed per match: everything in the simulation that draws a random
    // number (weapon spread) comes off it, so a recorded match can be
    // reasoned about and, in time, re-simulated.
    this._seed = this._config?.seed || newSeed()
    combatRandom.reset(this._seed)
    // Battle report telemetry rides the SAME events combat already emits.
    this._analytics = new BattleAnalytics(this._robots.map(r => r.id))
    this._recorder = new ReplayRecorder({
      seed: this._seed,
      robots: this._robots.map(r => ({ id: r.id, name: this._actors[r.id]?.name })),
      meta: {
        difficulty: this._config?.difficulty, playerId: this._playerId, enemyId: this._enemyId,
        // How to stage this match again. A stock opponent is spawned fresh
        // and gets a NEW id every time, so replaying by recorded id can
        // never work — playback re-runs the same start and maps robots by
        // order instead.
        start: { ids: [...(this._config?.ids || [])], stock: !!this._config?.stock, opponentData: this._config?.opponentData || null },
      },
    })

    this._hideNonCombatants()
    this._bindKeys()

    // Arena camera (third-person chase) + combat effects — snapshots & restores the
    // shared editor camera itself, so nothing outside arena mode is touched.
    arenaCameraManager.activate({
      camera: sceneManager.camera, orbitControls: sceneManager.orbitControls,
      playerRobot: this._robots[0], view: plan.view,
      robotIds: this._robots.map(r => r.bodyId ?? r.id),   // the camera keeps the opponent in view
    })
    this._effects.configure({
      scene: sceneManager.scene, camera: sceneManager.camera,
      canvas: sceneManager.renderer?.domElement, renderer: sceneManager.renderer, shake: arenaCameraManager.shake,
      getRobot: (id) => this._robots.find(r => r.id === id),
      getActor: (id) => this._actors[id], playerId: this._playerId, robots: this._robots,
      onDetach: (robotId, mesh, part, piece) => this._onPartDetached(robotId, mesh, part, piece),
      onWrecked: (robotId, part) => this._onPartWrecked(robotId, part),
      remote: !!this._net,          // online, the server decides what breaks
      // Broadcast View's camera director. Cheap no-op when it is off.
      cue: (weight) => arenaCameraManager.cue(weight),
    })
    arenaAudio.resume()
    // Audio is a player preference like shake is.
    const fx = useGameStore.getState().fx
    arenaAudio.setEnabled(fx?.audio !== false)
    // Broadcast View is per-match, so a new match always starts on the normal
    // player HUD; the key and the lobby button turn it on.
    this._broadcast = false
    arenaCameraManager.setDirector(false)
    this._partsAt = 0
    this._prevHeatWarn = {}
    this._prevReload = {}

    arenaEnvironment.setMatch(this._actors[this._playerId]?.name, this._actors[this._enemyId]?.name)
    // Publish initial actor state + player/enemy ids to the HUD.
    const actors = {}
    for (const id in this._actors) actors[id] = makeActorSnapshot(this._actors[id])
    useCombatStore.getState().sync({
      status: 'fighting', actors, message: '', weaponSlot: 0,
      playerId: this._playerId, enemyId: this._enemyId, cameraMode: arenaCameraManager.mode,
    })

    this._beginSense()
    this._attachReplay()          // if this start was a replay, take the wheel
    this._beginCinematics()

    this._last = performance.now()
    this._startAt = this._last
    this._pausedFor = 0
    this._paused = false
    this._over = false
    this._active = true
    this._beginIntro()
  }


  // ── Opening ───────────────────────────────────────────────────────────────
  // Nobody can act until the count finishes; the match clock starts with it.
  // Your robot's front, marked on the floor until the fight has begun.
  _noseMark(on) {
    if (this._nose) { this._nose.removeFromParent(); this._nose.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose() }); this._nose = null }
    const r = on && this._playerRobot()
    if (!r) return
    const L = Math.max(2.2, Math.min(6, (r.size?.x || 2) * 0.7)), g = new THREE.Group()
    const tri = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-L / 2, 0), new THREE.Vector2(L / 2, 0), new THREE.Vector2(0, L)])).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }))
    g.add(tri)
    g.renderOrder = 3
    g.userData.ahead = (r.size?.z || 2) / 2 + 0.6
    sceneManager.scene.add(g)
    this._nose = g
  }

  _placeNose(now) {
    const g = this._nose
    if (!g) return
    const fa = useCombatStore.getState().fightAt
    if (fa && now - fa > 3500) { this._noseMark(false); return }
    const b = physicsManager.getBody(this._playerId)
    if (!b) return
    const p = b.translation(), q = b.rotation(), f = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w))
    f.y = 0; if (f.lengthSq() < 1e-4) return; f.normalize()
    g.position.set(p.x + f.x * g.userData.ahead, 0.06, p.z + f.z * g.userData.ahead)
    g.rotation.y = Math.atan2(f.x, f.z)
    g.children[0].material.opacity = 0.55 + 0.4 * Math.abs(Math.sin(now / 260))
  }

  _beginIntro() {
    const quick = this._quickIntro
    this._quickIntro = false
    if (this._net) {
      for (const r of this._robots) r.body.setBodyType(physicsManager.R.RigidBodyType.KinematicPositionBased, true)
      this._introEnd = 0; this._recorder = null; this._analytics = null
      this._partsAt = 0
      useCombatStore.getState().sync(this._net.fightAt ? { status: 'intro', countdownAt: this._net.fightAt - COUNT_MS } : { status: 'waiting' })
      this._net.onReady?.()
      return
    }
    if (this._player || this._practice || globalThis.__ARENA_NO_INTRO) { this._introEnd = 0; return }
    this._introEnd = performance.now() + COUNT_MS + (quick ? 0 : INTRO_MS)
    this._noseMark(true)
    if (!quick && !useGameStore.getState().fx?.reducedMotion) arenaCameraManager.cinematic({ x: 0, y: 2, z: 0, radius: Math.min(this.plan.half * 0.92, this.plan.spawns[0].x * -1 + Math.max(...this.plan.robots.map(r => r.l)) + 4), height: 9 * Math.max(0.8, this.plan.view) })
    this._syncIntro()
  }

  _syncIntro() { useCombatStore.getState().sync({ status: 'intro', countdownAt: this._introEnd - COUNT_MS }) }

  skipIntro() {
    if (!this._introEnd || this._paused) return
    const count = performance.now() + COUNT_MS
    if (this._introEnd > count) { this._introEnd = count; arenaCameraManager.cinematic(null); this._syncIntro() }
  }

  _stepIntro(now, dt) {
    if (now > this._introEnd - COUNT_MS) arenaCameraManager.cinematic(null)
    const n = Math.ceil((this._introEnd - now) / 1000)
    if (n !== this._introN && n <= 3 && n >= 1) { this._introN = n; arenaAudio.play('count_beep', { minGap: 0.5 }) }
    this._advance(dt, now, (at) => {
      this._stepWorld(at, false)
      for (const r of this._robots) { const body = physicsManager.getBody(r.bodyId); if (body) this._upright(r, body, TICK, at) }
    })
    for (const r of this._robots) this._draw(r)
    arenaCameraManager.update(dt)
    arenaEnvironment.update(sceneManager.camera)
    this._effects.step(dt)
    if (now < this._introEnd) return
    this._introEnd = 0
    this._introN = 0
    this._startAt = now
    this._pausedFor = 0
    arenaAudio.play('count_go')
    arenaAudio.play('ko_horn')
    useCombatStore.getState().sync({ status: 'fighting', fightAt: now })
  }

  // A part was physically torn off a robot (RobotDamageView → its own rigid body).
  // It stops riding the chassis, and a lost weapon can no longer fire.
  /** Seconds of fighting so far — the timestamp every report entry carries. */
  _matchSeconds() { return Math.max(0, (performance.now() - this._startAt - this._pausedFor) / 1000) }

  _onPartDetached(robotId, mesh, part = null, piece = null) {
    this._analytics?.onPartDetached(robotId, part, this._matchSeconds())
    const r = this._robots.find(x => x.id === robotId)
    if (!r) return
    // Its solid shape follows on the next step (never in the middle of one).
    if (r.solidIds?.has(part?.id)) { r.solidIds.delete(part.id); r.reshape = true }
    const i = r.movers.findIndex(mv => mv.mesh === mesh)
    if (i >= 0) r.movers.splice(i, 1)
    // The robot no longer carries that part's mass (bounded: the chassis stays).
    if (part?.mass > 0 && r.mass > 0) {
      const m = Math.max((r.mass0 || r.mass) * 0.4, r.mass - part.mass)
      if (physicsManager.setBodyMass(r.bodyId, m)) { r.inertiaY *= m / r.mass; r.mass = m }
    }
    this._aimMeshes = this._aimMeshes?.filter(x => x !== mesh) ?? null
    const lostContact = contactWeapons.dropMesh(robotId, mesh)
    const wasWeapon = weaponManager.dropWeapon(robotId, mesh) || lostContact
    if (this._stats[robotId]) this._stats[robotId].partsLost++
    // One message for a piece, however many parts came away with it.
    const k = robotId + ':' + (piece ? piece[0].id : part?.id ?? mesh?.uuid)
    const say = (this._lossSaid ||= new Map()).get(k) || { robotId, weapon: false, wheel: false, armour: false, name: null, n: 0 }
    say.weapon ||= wasWeapon
    say.wheel ||= part?.role === 'drive'
    say.armour ||= part?.role === 'armor' || part?.role === 'armour'
    say.name ||= useSceneStore.getState().objects.find(o => o.id === mesh?.userData?.id)?.name
    say.n++
    this._lossSaid.set(k, say)
    if (say.n >= (piece?.length || 1)) { this._lossSaid.delete(k); this._sayLoss(say) }
  }

  // One short line when a weapon gets worse (never repeated while it stays there).
  _weaponNotices(robotId, list) {
    const seen = (this._wpnStage ||= {})
    for (const w of list) {
      const k = robotId + ':' + w.slot, word = w.detached ? 'Detached' : !w.ok ? 'Disabled' : weaponStage(w.health ?? 1).name
      const rank = { Ready: 0, Damaged: 1, Critical: 2, Disabled: 3, Detached: 4 }[word]
      if (rank <= (seen[k] ?? 0)) continue
      seen[k] = rank
      if (word === 'Detached') continue            // already said by the part breaking off
      if (word === 'Disabled') this._onWeaponBroken(robotId, w)
      const who = robotId === this._playerId ? 'Your' : `${this._actors[robotId]?.name || 'Enemy'}'s`
      useCombatStore.getState().notify(word === 'Damaged' ? `${who} weapon damaged!` : word === 'Critical' ? `${who} weapon: critical damage!` : `${who} weapon disabled!`)
    }
    return list
  }

  _sayLoss({ robotId, weapon, wheel, armour, name }) {
    const mine = robotId === this._playerId
    const who = mine ? 'Your' : `${this._actors[robotId]?.name || 'Enemy'}'s`
    const what = (name || 'part').replace(/_\d+$/, '').replace(/^Weapon_/, '').replace(/_/g, ' ')
    const line = weapon ? `${who} weapon detached — weapon disabled` : wheel ? `${who} wheel lost` : armour ? `${who} armour broken off` : `${who} ${what} broke off`
    useCombatStore.getState().notify(line)
    useCombatStore.getState().callout(weapon ? 'WEAPON DETACHED!' : wheel ? 'WHEEL LOST!' : `${what.toUpperCase()} TORN OFF`, 'break')
  }

  // Parts left: the robot's solid shape becomes what is left of it.
  _reshape(r) {
    r.reshape = false
    const body = physicsManager.getBody(r.bodyId), R = physicsManager.R
    const box = remainingBox(r.boxes || [], id => r.solidIds.has(id))
    if (!body || !R || !box) return
    const h = { x: Math.max(0.3, Math.min(r.half.x, box.h.x)), y: Math.max(0.3, Math.min(r.half.y, box.h.y)), z: Math.max(0.3, Math.min(r.half.z, box.h.z)) }
    physicsManager.fitCombatBody(r, h, r.boxes.filter(b => r.solidIds.has(b.id)), box.c)
  }

  // A weapon / drive unit was shot to pieces but still hangs on: it no longer
  // works (partHealth 0). One short notice — only for parts that matter.
  _onPartWrecked(robotId, part) {
    this._analytics?.onPartWrecked(robotId, part, this._matchSeconds())
    // A weapon's own pieces are summed up by _weaponNotices (one line per weapon).
    if (!part || part.role !== 'drive') return
    const who = robotId === this._playerId ? 'Your' : `${this._actors[robotId]?.name || 'Enemy'}'s`
    const obj = useSceneStore.getState().objects.find(o => o.id === part.id)
    const what = obj?.name ? obj.name.replace(/_\d+$/, '').replace(/^Weapon_/, '').replace(/_/g, ' ') : part.role === 'weapon' ? 'weapon' : 'drive unit'
    useCombatStore.getState().notify(`${who} ${what} ${part.role === 'weapon' ? 'destroyed — offline' : 'wrecked — mobility down'}`)
    useCombatStore.getState().callout(`${what.toUpperCase()} DESTROYED!`, 'break')
  }

  // True if a world point is close to the player (for near-explosion shake).
  _nearPlayer(pos) {
    const b = physicsManager.getBody(this._playerId)
    if (!b) return false
    const t = b.translation()
    return Math.hypot(t.x - pos.x, t.z - pos.z) < 16
  }

  _playerRobot() { return this._robots.find(r => r.id === this._playerId) }

  // ── Online (authoritative) mode ───────────────────────────────────────────
  // In net mode this arena is a VIEWER of a match being simulated on the
  // server, plus a predictor for the local robot. Local physics still runs so
  // contacts, effects and the camera behave normally, but it decides nothing:
  // no ram damage, no AI, and vitals come from snapshots.
  //
  // `netMap` maps server player ids → local assembly rootIds, because the two
  // machines name the same robots differently.
  setNetMode(net) {
    this._net = net || null
    this._netMap = net?.map || null
    this._netBuf = []
    this._netOffset = this._netJitter = null
    this._netAt = 0
  }

  /** How old the newest word from the server is, in ms (null = not online). */
  get netAge() { return this._net && this._netAt ? performance.now() - this._netAt : null }

  get online() { return !!this._net }
  get netNames() { return this._net?.names || null }

  // A robot's whole outline, weapons and their swing included.
  _outline(id, m, scale = 1) {
    if (!m) return { w: 4, l: 4, h: 2 }
    const size = m.box.getSize(new THREE.Vector3()), mid = m.box.getCenter(new THREE.Vector3()).applyQuaternion(m.qEditor)
    const world = new THREE.Matrix4().compose(mid, m.qEditor, new THREE.Vector3(1, 1, 1))
    return envelopeOf({ half: { x: size.x / 2, y: size.y / 2, z: size.z / 2 }, weapons: weaponFrames(id, world), scale })
  }

  /** What the server needs to know about this robot's solid shape. */
  describeBody(rootId) {
    const m = this._measureRobot(rootId)
    if (!m) return null
    const size = m.box.getSize(new THREE.Vector3()), mid = m.box.getCenter(new THREE.Vector3()).applyQuaternion(m.qEditor)
    const world = new THREE.Matrix4().compose(mid, m.qEditor, new THREE.Vector3(1, 1, 1))
    const mp = computeMassProperties(rootId, m.invQ, mid, 1)
    return {
      half: { x: size.x / 2, y: size.y / 2, z: size.z / 2 },
      comY: mp ? mp.com.y / Math.max(0.1, size.y / 2) : 0,
      weapons: weaponFrames(rootId, world),
      parts: partBoxes(m, mid),
    }
  }

  /** One authoritative snapshot. Vitals are the server's word. */
  applyNetSnapshot(snap) {
    if (!this._net || !snap?.robots || !(this._active || this._over)) return
    const now = performance.now(), buf = this._netBuf
    if (buf.length && snap.t <= buf[buf.length - 1].t) return          // stale or repeated
    // Server time → our time. The quickest arrival is the truest; let it drift so
    // a clock that runs fast, or a route that changes, is followed.
    const lag = now - snap.t
    this._netOffset = this._netOffset == null ? lag : Math.min(lag, this._netOffset + 0.4)
    const late = lag - this._netOffset
    this._netJitter = Math.max(late, (this._netJitter ?? 30) * 0.985)
    this._netAt = now
    buf.push({ t: snap.t, robots: Object.fromEntries(snap.robots.map(r => [this._netMap?.[r.id], r])) })
    if (buf.length > 60) buf.shift()
    if (!this._active) return            // after the bell only where things are matters: they are still falling
    const store = useCombatStore.getState(), remaining = Math.ceil((snap.remaining ?? 0) / 1000)
    if (snap.phase === 'active' && store.status === 'intro') { store.sync({ status: 'fighting', fightAt: now }); arenaAudio.play('count_go'); arenaAudio.play('ko_horn') }
    if (remaining !== store.remaining) { store.sync({ remaining }); arenaEnvironment.setClock(remaining) }
    for (const rs of snap.robots) {
      const id = this._netMap?.[rs.id], a = this._actors[id]
      if (!a) continue
      Object.assign(a, { armor: rs.armor, core: rs.core, armorMax: rs.max?.[0] ?? a.armorMax, coreMax: rs.max?.[1] ?? a.coreMax, heat: rs.heat, stability: rs.stability, staggered: !!rs.staggered, overheated: !!rs.overheated, powerDown: !!rs.powerDown })
      if (rs.state === 'destroyed' && a.state !== 'destroyed') { a.state = 'destroyed'; this._director.note({ type: 'ko', targetId: id }); this._effects.onDestroyed(id) }
      contactWeapons.rigs(id).forEach((rig, i) => {
        const w = rs.w?.[i]
        if (!w) return
        rig.unit.grip = w.g ? (rig.unit.grip || { id: null }) : null
        rig.netHealth = w.x ? 0 : (w.h ?? null)
        if (w.x && rig.alive) for (const m of rig.moving) m.gone = true
        for (const [k, [state, , , speed, t]] of Object.entries(w.c)) if (rig.channels[k]) Object.assign(rig.channels[k], { state, speed, t })
      })
      if (rs.lost || rs.wrecked || rs.ph) {
        const here = (x) => (id === this._playerId ? x : this._oppIds?.get(x) ?? x)
        this._effects.syncRemote(id, (rs.lost || []).map(here), (rs.wrecked || []).map(here), rs.ph ? Object.fromEntries(Object.entries(rs.ph).map(([k, v]) => [here(k), v])) : null)
      }
      const gun = rs.ammo?.find(g => g[0] !== 'melee'), def = gun && getWeapon(gun[0])
      useCombatStore.getState().patchActor(id, {
        armor: a.armor, core: a.core, armorMax: a.armorMax, coreMax: a.coreMax, heat: a.heat, stability: a.stability, staggered: a.staggered, overheated: a.overheated, powerDown: a.powerDown, state: a.state,
        tipped: !!rs.tipped, flipReady: !rs.recoverIn, recoverIn: rs.recoverIn, koLeft: rs.ko ?? null,
        ...(contactWeapons.has(id) ? { contact: this._weaponNotices(id, contactWeapons.status(id)) } : {}),
        ...(def ? { weaponName: def.name, ammo: gun[1], magSize: def.magSize, reloading: !!gun[2] } : {}),
      })
    }
    if (now - this._partsAt > PARTS_HZ_MS) {
      this._partsAt = now
      for (const r of this._robots) { const parts = this._effects.partsStatus(r.id); if (parts) useCombatStore.getState().patchActor(r.id, { parts }) }
    }
  }

  /** The bell is coming (at the start, or after a break in the connection). */
  netCountdown(ms) {
    this._netBuf = []
    if (this._net) this._net.fightAt = performance.now() + ms
    if (this._active) useCombatStore.getState().sync({ status: 'intro', countdownAt: performance.now() + ms - COUNT_MS })
  }

  /** A hit the server decided: show it. Health arrives with the snapshots. */
  netHit(evt) {
    const id = this._netMap?.[evt.target], src = this._netMap?.[evt.source], a = this._actors[id]
    if (!this._active || !a) return
    const body = this._robots.find(r => r.id === id)?.body
    // Prefer the hit in the struck robot's own frame (server `lp`/`ld`), placed on
    // this screen's pose of that robot: both players then see the dent, crack and
    // scratch in the same spot on the robot. Fall back to the world point.
    let at = evt.at, dir = evt.dir
    if (evt.lp && body) {
      const c = body.translation(), q = body.rotation(), Q = new THREE.Quaternion(q.x, q.y, q.z, q.w)
      at = new THREE.Vector3(evt.lp.x, evt.lp.y, evt.lp.z).applyQuaternion(Q).add(new THREE.Vector3(c.x, c.y, c.z))
      if (evt.ld) dir = new THREE.Vector3(evt.ld.x, evt.ld.y, evt.ld.z).applyQuaternion(Q)
    }
    const p = at || body?.translation()
    this._effects.onHit(id, new THREE.Vector3(p.x, p.y, p.z), { armorDealt: evt.armor, coreDealt: evt.core }, {
      damageType: evt.dtype === 'kinetic' ? null : evt.dtype, sourceId: src, weaponKey: evt.weapon, crit: evt.crit, hitPoint: at, hitDir: dir, impact: (evt.armor || 0) + (evt.core || 0), seedPoint: evt.at, fxPoint: evt.cp || null,
    }, { armorBreak: false, isPlayerTarget: id === this._playerId })
    if (src === this._playerId && id !== src) useCombatStore.getState().sync({ hitMarkerAt: performance.now() })
  }

  /** The server saw a robot hit a wall hard. */
  netBump(evt) {
    const id = this._netMap?.[evt.target]
    if (this._active && id && evt.at) this._effects.onWallHit(id, evt.at, evt.speed)
  }

  /** A gun went off, or a rocket landed. */
  netShot(evt) {
    const id = this._netMap?.[evt.owner], def = getWeapon(evt.key), r = this._robots.find(x => x.id === id)
    if (!this._active || !r) return
    if (evt.kind === 'blast') { const at = new THREE.Vector3(evt.at.x, evt.at.y, evt.at.z); this._effects.onExplosion(at, this._nearPlayer(at)); return }
    if (!def || evt.state !== 'fired') return
    const from = new THREE.Vector3(evt.from.x, evt.from.y, evt.from.z)
    this._effects.onFire(id, def, id === this._playerId, weaponManager.weaponsFor(id)?.all?.find(i => i.def.key === evt.key)?.weaponMesh ?? null)
    const far = from.clone().addScaledVector(new THREE.Vector3(evt.dir.x, evt.dir.y, evt.dir.z), Math.min(def.range, 30))
    for (const e of def.strategy === 'shell' || def.strategy === 'rocket' ? [far] : def.key === 'melee' ? [] : evt.ends || []) weaponManager._tracer(from, new THREE.Vector3(e.x, e.y, e.z))
  }

  /** The server called it. */
  finishNet(res) {
    const method = { knockout: 'KNOCKOUT', pit: 'PIT ELIMINATION', 'ring-out': 'PIT ELIMINATION', time: 'TIME LIMIT', stalemate: 'STALEMATE', decision: "JUDGE'S DECISION", left: 'OPPONENT LEFT', forfeit: 'FORFEIT' }[res?.method] || 'FORFEIT'
    this._recorder = null; this._analytics = null
    for (const x of res?.robots || []) { const id = this._netMap?.[x.id]; if (id && this._stats[id]) Object.assign(this._stats[id], { hits: x.hits, dealt: x.dealt, taken: x.taken, partsLost: x.partsLost }) }
    if (useCombatStore.getState().status === 'intro') useCombatStore.getState().sync({ status: 'fighting' })
    this._startAt = performance.now() - (res?.elapsed || 0); this._pausedFor = 0
    const cards = this._robots.map(r => res?.scores?.[Object.keys(this._netMap).find(k => this._netMap[k] === r.id)])
    this._finish(method, res?.winner ? this._netMap?.[res.winner] ?? null : null, cards[0] && cards[1] ? { a: cards[0], b: cards[1] } : null)
  }

  // Online, this screen simulates nothing. Both robots are drawn from the
  // server's word, a tenth of a second behind, so both players see one fight.
  _stepNet(dt, now) {
    // The online countdown beeps too (the server sets when the bell rings).
    const st = useCombatStore.getState()
    if (st.status === 'intro' && st.countdownAt) {
      const n = Math.ceil((st.countdownAt + COUNT_MS - now) / 1000)
      if (n !== this._introN && n <= 3 && n >= 1) { this._introN = n; arenaAudio.play('count_beep', { minGap: 0.5 }) }
    } else this._introN = 0
    const still = this._paused || !this._active || useCombatStore.getState().status !== 'fighting'
    const input = still ? { fwd: 0, turn: 0 } : this._readPlayerInput()
    if (this._active) this._net.sendInput?.({ ...input, aim: this._aiming ? this.aimPoint : null })
    // Drawn a little in the past: far enough back to always have two snapshots
    // to draw between, and no further than this connection needs.
    const buf = this._netBuf, delay = Math.max(50, Math.min(220, 45 + (this._netJitter ?? 30)))
    const t = now - (this._netOffset ?? 0) - delay
    while (buf.length > 2 && buf[1].t <= t) buf.shift()
    const A = buf[0], B = buf[1] || A
    if (A) {
      // Past the newest one, carry on the same way for a moment, then hold.
      const k = B.t > A.t ? Math.max(0, Math.min(1 + 100 / (B.t - A.t), (t - A.t) / (B.t - A.t))) : 1
      const mix = (x, y) => x + (y - x) * k, sane = Math.min(1, k)
      for (const r of this._robots) {
        const a = A.robots[r.id], b = B.robots[r.id]
        if (!a || !b) continue
        const p = { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z) }
        const q = new THREE.Quaternion(...a.q).slerp(new THREE.Quaternion(...b.q), sane)
        if (t > B.t) this._fallOn(r, b, p, q, (t - B.t) / 1000)
        if (r.id === this._playerId && this._active) this._ahead(r, p, q, dt, now)
        // Kinematic here, so it carries a true speed for the camera and the sound.
        r.body.setNextKinematicTranslation(p)
        r.body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        contactWeapons.rigs(r.id).forEach((rig, i) => {
          for (const k2 of Object.keys(rig.channels)) {
            const u = a.w?.[i]?.c[k2], v = b.w?.[i]?.c[k2]
            if (!u || !v) continue
            if (rig.channels[k2].c.type === 'spin') { rig.channels[k2].angle = (rig.channels[k2].angle + v[3] * dt) % (Math.PI * 2); continue }
            const at = (x, y) => x + (y - x) * sane
            rig.unit.angles[k2] = at(u[1], v[1]); rig.unit.angles[`${k2}2`] = at(u[2], v[2])
          }
        })
        this._poseMeshes(r, p, q)
        // Weapons scraping the floor, as the server saw them at this moment. One
        // snapshot is used once, so when they stop coming the sparks stop too.
        const s = k < 0.5 ? a : b
        if (s.sc && s !== r.scraped) {
          r.scraped = s
          for (const [key, x, y, z, dx, dz, kk] of s.sc) {
            const at = new THREE.Vector3(x, y, z).applyQuaternion(q)
            this._effects.onScrape(r.id, key, { x: p.x + at.x, y: 0, z: p.z + at.z }, { x: dx, z: dz }, kk)
          }
        }
      }
      let spin = 0
      for (const r of this._robots) for (const rig of contactWeapons.rigs(r.id)) if (rig.channels.spin) spin = Math.max(spin, rig.channels.spin.speed / rig.channels.spin.c.max)
      arenaAudio.whirr?.(this._active ? spin : 0)
    }
    physicsManager.step(dt)                // loose parts fall; nothing else moves here
    physicsManager.drainContactEvents(() => {})
    this._senseFloor(dt, 1 / 60)
    arenaCameraManager.update(dt)
    arenaEnvironment.update(sceneManager.camera)
    weaponManager.stepVFX(dt)
    this._effects.step(dt)
    if (arenaCameraManager.mode !== this._lastCamMode) {
      this._lastCamMode = arenaCameraManager.mode
      useCombatStore.getState().sync({ cameraMode: arenaCameraManager.mode })
    }
    this._updateAim()
    this._director.record(dt)
    this._checkFinalReplay()
  }

  // No news from the server: a robot that was in the air keeps falling, as it is
  // doing there, instead of hanging where the last snapshot left it.
  _fallOn(r, s, p, q, late) {
    const at = { translation: () => p, rotation: () => q }
    p.y = s.y
    const low = lowestY(at, r)
    if (low < 0.4) return
    p.y = s.y + (s.vy || 0) * late - 0.5 * ARENA_GRAVITY * late * late
    const pit = this.plan.pits && planOverPit(this.plan, p.x, p.z)
    if (!pit) p.y = Math.max(p.y, s.y - low)                 // onto the floor, never through it
    else p.y = Math.max(p.y, this.plan.catchY)
  }

  // Our own robot, drawn where our keys are about to put it (net/predict.js).
  _ahead(r, p, q, dt, now) {
    const newest = this._netBuf[this._netBuf.length - 1], s = newest?.robots[r.id], foe = this._robots.find(o => o !== r)
    if (!s || !this._net.sent || useCombatStore.getState().status !== 'fighting') { r.drawn = null; return }
    const f = foe && newest.robots[foe.id], reach = Math.max(0, ...contactWeapons.rigs(r.id).map(g => g.reach - r.size.z / 2))
    const room = f ? Math.hypot(f.x - s.x, f.z - s.z) - r.size.z / 2 - Math.max(foe.size.x, foe.size.z) / 2 - reach : 99
    const to = predict(s, this._net.sent(), now, { maxSpeed: r.stats.maxSpeed, turnRate: r.stats.turnRate }, room)
    let d = r.drawn
    if (!d || Math.hypot(d.x - to.x, d.z - to.z) > 5) d = r.drawn = { x: p.x, z: p.z, yaw: yawOf([q.x, q.y, q.z, q.w]) }
    // Roll on at the guessed speed, easing onto the guess so it never snaps.
    const e = 1 - Math.exp(-dt * 14)
    d.x += to.vx * dt; d.z += to.vz * dt
    d.x += (to.x - d.x) * e; d.z += (to.z - d.z) * e
    d.yaw += Math.atan2(Math.sin(to.yaw - d.yaw), Math.cos(to.yaw - d.yaw)) * e
    p.x = d.x; p.z = d.z
    q.premultiply(this._q.setFromAxisAngle(UP, d.yaw - yawOf([q.x, q.y, q.z, q.w])).clone())
  }

  // The assembly as the arena sees it, measured in the robot's own frame: +Z =
  // its declared front (robotFront.js), from the root part's live pose, so the
  // body's drive axis is the robot's nose whatever way it was built or turned
  // in the editor — and the spawn yaw is the only rotation the arena adds.
  // Returns { rootMesh, heading, qEditor, invQ, box, memberMeshes, weapons }.
  _measureRobot(rootId) {
    const rootMesh = objectManager.getMesh(rootId)
    if (!rootMesh) return null
    const heading = robotHeading(rootId)
    const qEditor = heading?.q ?? new THREE.Quaternion()
    const invQ = qEditor.clone().invert()
    const toFrame = new THREE.Matrix4().makeRotationFromQuaternion(invQ)

    // Oriented box of the whole assembly (in the robot frame) → half-extents +
    // centre. Also collect every weapon PART (its mesh is the muzzle origin).
    const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
    const box = new THREE.Box3()
    const memberMeshes = []
    // The chassis alone. A contact weapon is solid too, but in its own true shape
    // (combat/weaponPhysics.js): boxing it in with the chassis would hold its
    // blade at arm's length.
    const solid = new THREE.Box3(), one = new THREE.Box3()
    const weapons = []   // every weapon PART on this assembly → { def, mesh }
    for (const mid of assemblyMembers(rootId)) {
      if (objectManager.attachedObjects.has(mid)) continue  // wheel → follows its motor (Three child)
      const m = objectManager.getMesh(mid)
      if (!m) continue
      m.updateMatrixWorld(true)
      one.makeEmpty()
      expandByRobust(one, m, toFrame)   // visible meshes, stray-vertex-trimmed (GLB outliers / editor helpers ignored)
      if (!one.isEmpty()) {
        const o = byId.get(mid)
        box.union(one)
        if (!(o?.type === 'csg' && (o.weaponAssembly || o.weaponId))) solid.union(one)
      }
      memberMeshes.push(m)
      const t = byId.get(mid)?.type
      if (isWeaponType(t)) { const def = weaponForType(t); if (def) weapons.push({ def, mesh: m }) }
    }
    if (!solid.isEmpty()) { const low = Math.min(solid.min.y, box.min.y); box.copy(solid); box.min.y = low }
    // Every weapon part is handed to WeaponManager, which groups them per button.
    if (memberMeshes.length === 0) { memberMeshes.push(rootMesh); expandByRobust(box, rootMesh, toFrame) }
    if (box.isEmpty()) box.expandByObject(rootMesh).applyMatrix4(toFrame)   // nothing visible: raw fallback
    return { rootMesh, heading, qEditor, invQ, box, memberMeshes, weapons }
  }

  // Capture an assembly as a rigid mover-set + a Rapier dynamic box body.
  // `scale` (AI size normalisation) is one uniform factor about the assembly's
  // centre: every part's offset and mesh scale grow together (proportions,
  // orientation and mass/class stay as designed) and the physics box is built
  // from the scaled size, so collisions match what's drawn.
  _captureRobot(rootId, startX, startZ, scale = 1, measured = null) {
    const m0 = measured || this._measureRobot(rootId)
    if (!m0) return null
    const { heading, qEditor, invQ, box, memberMeshes, weapons } = m0
    const s = scale > 0 ? scale : 1

    const size   = box.getSize(new THREE.Vector3()).multiplyScalar(s)
    const center = box.getCenter(new THREE.Vector3())            // robot frame (unscaled pose)
    const centerWorld = center.clone().applyQuaternion(qEditor)
    const half   = { x: Math.max(0.3, size.x / 2), y: Math.max(0.3, size.y / 2), z: Math.max(0.3, size.z / 2) }

    // Movers: each part's offset + orientation relative to the box centre, in the
    // robot frame (at rest). _applyMesh then places them as body × (off, quat0).
    const movers = memberMeshes.map(m => ({
      mesh: m,
      off:  m.getWorldPosition(new THREE.Vector3()).sub(centerWorld).applyQuaternion(invQ).multiplyScalar(s),
      quat0: invQ.clone().multiply(m.getWorldQuaternion(new THREE.Quaternion())),
      scale0: m.scale.clone().multiplyScalar(s),
      aim: null,
    }))

    // Class + stat block from real mass (drives HP, mobility, physics mass).
    const stats = computeRobotStats(rootId)
    // Directional armour, read ONCE from the design as it stands at the bell.
    // Plates that break off during the match still change what a shot meets
    // (RobotDamageView owns that); this is the robot's starting protection.
    const armor = armorProfile(rootId)

    // Spawn facing the arena centre; rest the box bottom on the ground (y=half.y).
    const yaw = Math.atan2(-startX, -startZ)
    this._q.setFromAxisAngle(UP, yaw)
    // Body id === rootId so contact events / raycasts (which return the physics
    // body id) resolve directly to the actor keyed by rootId. Combat is a separate
    // mode from drive, so there's no id collision.
    const bodyId = rootId
    // Real composite mass properties from the parts: where the weight sits and
    // how hard it is to turn about each axis. Falls back to the uniform box when
    // the parts can't be measured (models still loading).
    const massProps = computeMassProperties(rootId, invQ, centerWorld, s)
    const body = physicsManager.createCombatBody(
      bodyId,
      { x: startX, y: half.y + 0.05, z: startZ },
      { x: this._q.x, y: this._q.y, z: this._q.z, w: this._q.w },
      half,
      stats.mass,
      massProps,
      TIPPING_ENABLED ? false : true,
    )
    if (!body) return null

    // How willingly this robot goes over: mass high up tips, a wide stance
    // resists. Both are read from the real build, so a low slab and a tower of
    // the same weight behave as differently as they look.
    const comFrac = massProps ? comHeightFraction(massProps.com, half.y) : 0.5
    const stance  = stanceRatio(half)
    const robot = {
      id: rootId, bodyId, body, half, movers, stats, armor, massProps, comFrac, stance,
      flipReadyAt: 0, overAt: 0,
      front: heading?.front ?? '+z',
      // Yaw moment of inertia of the body's box (m·(w²+l²)/12): steering must
      // be scaled by THIS, not by mass — a 6×12 su robot is ~15× harder to spin
      // than its mass alone suggests, and floor friction + angular damping ate
      // mass-scaled turns entirely.
      inertiaY: body.mass() * ((2 * half.x) ** 2 + (2 * half.z) ** 2) / 12,
      weapons: weapons.map(w => ({ key: w.def.key, mesh: w.mesh })),
      radius: Math.max(size.x, size.z) / 2, mass: body.mass(), mass0: body.mass(), scale: s,
      size: { x: size.x, y: size.y, z: size.z },
    }
    // What holds what, from the robot as built (combat/structure.js). The boxes
    // are in the body's frame, so the solid shape can shrink as parts leave.
    const byId = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
    robot.boxes = partBoxes(m0, centerWorld).map(b => ({ ...b, c: { x: b.c.x * s, y: b.c.y * s, z: b.c.z * s }, h: { x: b.h.x * s, y: b.h.y * s, z: b.h.z * s } }))
    robot.links = structureLinks({ parts: robot.boxes, bonds: Object.values(useRigidStore.getState().getBonds()), attachments: useElectronicsStore.getState().attachments, groupOf: weaponGroupOf(byId) })
    robot.solidIds = new Set(robot.boxes.filter(b => !weaponGroupOf(byId)(b.id)).map(b => b.id))
    // Solid where you can see it is, not a box round all of it.
    physicsManager.fitCombatBody(robot, half, robot.boxes.filter(b => robot.solidIds.has(b.id)))
    this._applyMesh(robot, body)
    return robot
  }

  // ── Replay playback ─────────────────────────────────────────────────────────
  // The arena, driven from a recording instead of from players. Robots are POSED
  // from the frames rather than simulated, which is why a replay shows what
  // actually happened rather than a re-run that drifts.

  /**
   * Play a recorded match. Starts the arena exactly as a live match does (so the
   * venue, cameras and HUD are the real ones), then takes the wheel.
   */
  playReplay(bundle) {
    if (!bundle?.frames?.length) return false
    const start = bundle.meta?.start
    if (!start?.ids?.length) return false
    this._pendingReplay = bundle
    // Stage the match exactly as it was started — including re-spawning a stock
    // opponent — then _build() attaches the recording to the robots it made.
    this.startArena(start.ids, {
      difficulty: bundle.meta?.difficulty,
      stock: start.stock,
      opponentData: start.opponentData || undefined,
    })
    return true
  }

  /** Called from _build once the robots exist: bind the recording to them. */
  _attachReplay() {
    const bundle = this._pendingReplay
    this._pendingReplay = null
    if (!bundle) return
    this._player = new ReplayPlayer(bundle)
    // Recorded ids belong to a match that is over (and a stock bot is rebuilt
    // with a new id), so map by ORDER: robot 0 to robot 0, robot 1 to robot 1.
    this._player.idMap = {}
    ;(bundle.robots || []).forEach((rec, i) => {
      const live = this._robots[i]
      if (live) this._player.idMap[rec.id] = live.id
    })
    this._replayName = (bundle.robots || []).map(r => r.name).join(' vs ')
    this._recorder = null          // never record a replay of a replay
    this._syncReplay()
  }

  get isReplay() { return !!this._player }

  replayControl({ playing, speed, seek } = {}) {
    const p = this._player
    if (!p) return
    if (typeof playing === 'boolean') { p.playing = playing; if (playing && p.t >= p.duration) p.seek(0) }
    if (Number.isFinite(speed)) p.speed = Math.max(0.1, Math.min(4, speed))
    if (Number.isFinite(seek)) { p.seek(seek); p.playing = p.playing && p.t < p.duration }
    this._syncReplay()
  }

  /** Which robot the camera follows — the spectator's control. */
  followRobot(robotId) {
    const r = this._robots.find(x => x.id === robotId)
    if (!r) return false
    this._playerId = robotId
    arenaCameraManager.follow?.(robotId, r)
    useCombatStore.getState().sync({ playerId: robotId })
    return true
  }

  _syncReplay() {
    const p = this._player
    if (!p) return
    useCombatStore.getState().sync({
      replay: { playing: p.playing, t: p.t, duration: p.duration, speed: p.speed, name: this._replayName || 'Replay' },
    })
  }

  /** One frame of playback: advance, pose every robot, run the camera. */
  _stepReplay(dt) {
    const p = this._player
    p.advance(dt)
    const poses = p.sample()
    if (poses) {
      const byLive = {}
      for (const recId in poses) byLive[p.idMap?.[recId] || recId] = poses[recId]
      for (const r of this._robots) {
        const s = byLive[r.id]
        if (s) this._poseMeshes(r, s.p, s.q)
      }
    }
    arenaCameraManager.update(dt)
    arenaEnvironment.update(sceneManager.camera)
    this._effects.step(dt)
    this._syncReplay()
    sceneManager.requestRender()
  }

  // ── Per-frame simulation ────────────────────────────────────────────────────
  step() {
    if (this._director.playing) { this._stepCinematic(); return }
    if (!this._active) { if (this._over) this._stepAftermath(); return }
    const now = performance.now()
    if (this._paused && !this._net) { this._last = now; return }
    let dt = (now - this._last) / 1000
    this._last = now
    if (dt <= 0) return
    // The tab was hidden (or the page hung): that time was not fought, so it does
    // not come off the clock either.
    if (dt > 1 && !this._net && !this._player && !this._introEnd) this._pausedFor += (dt - MAX_CATCHUP) * 1000
    // Online and replays are drawn, not simulated; their frames keep the old cap.
    dt = Math.min(dt, this._net || this._player ? 0.05 : MAX_CATCHUP)
    // A replay drives the arena from its recording — no inputs, no physics, no
    // rules; what happened is already decided.
    if (this._player) { this._stepReplay(dt); return }
    this._placeNose(now)
    if (this._net) { this._stepNet(dt, now); return }
    if (this._introEnd) { this._stepIntro(now, dt); return }
    const elapsed = Math.floor((now - this._startAt - this._pausedFor) / 1000)
    const remaining = Math.max(0, MATCH_SECONDS - elapsed)
    if (elapsed !== useCombatStore.getState().elapsed) {
      useCombatStore.getState().sync({
        elapsed, remaining,
        // Live readout for the test arena, sampled once a second like the clock
        // rather than per frame.
        practice: this._practice ? { ...this._practice, ...this.practiceStats() } : null,
      })
      arenaEnvironment.setClock(remaining)   // the house clock counts DOWN
    }

    // Everything that decides the fight runs in fixed steps, as on the battle
    // server; the frame only draws the result.
    this._advance(dt, now, (at) => this._tick(at, elapsed, remaining))
    if (!this._active) return              // that step ended the match

    // 3. Draw the robots between the last two steps.
    for (const r of this._robots) this._draw(r)

    // 4. Arena camera (chase the player), combat VFX/damage-numbers, movement audio.
    weaponManager.stepVFX(dt)
    arenaCameraManager.update(dt)
    arenaEnvironment.update(sceneManager.camera)
    this._effects.step(dt)
    // 5. Remember this frame for instant replays; start one a big hit earned.
    this._director.record(dt)
    if (this._cineWant && this._director.now >= this._cineWant.at) { const w = this._cineWant; this._cineWant = null; this._startCritical(w.evt) }
    if (arenaCameraManager.mode !== this._lastCamMode) {
      this._lastCamMode = arenaCameraManager.mode
      useCombatStore.getState().sync({ cameraMode: arenaCameraManager.mode })
    }
    const pb = physicsManager.getBody(this._playerId)
    if (pb) { const v = pb.linvel(); arenaAudio.move(Math.min(1, Math.hypot(v.x, v.z) / 14)) }
    this._updateAim()

    this._checkWin()
  }

  /**
   * Spend a frame's time in whole game steps of TICK, oldest first; what is left
   * over waits for the next frame. A slow frame catches up (to MAX_CATCHUP), a
   * fast one may step nothing, and the fight is the same at any frame rate.
   */
  _advance(dt, now, tick) {
    this._owed = Math.min((this._owed || 0) + dt, MAX_CATCHUP)
    while (this._owed >= TICK - 1e-6) {
      this._owed = Math.max(0, this._owed - TICK)
      physicsManager.rememberPoses()
      contactWeapons.remember()
      tick(now - this._owed * 1000)
      if (!this._active && !this._over) return      // the arena was closed from inside
    }
    physicsManager.viewAlpha = this._owed / TICK
  }

  // A robot as combat/airborne.js reads it: its weapons as simulated units.
  _asUnit(r) { r.units = contactWeapons.rigs(r.id).map(rig => rig.unit); return r }

  /** Developer view: every robot's state in the air, and anything that was ever caught hanging. */
  airborne() { return { now: this._robots.map(r => airborneReport(physicsManager.world, this._asUnit(r), performance.now())), found: this._falls.found } }

  /** Place a robot's meshes where it should be drawn now. */
  _draw(r) { const v = physicsManager.viewOf(r.bodyId); if (v) this._applyMesh(r, v) }

  /** One fixed step of the fight. `now` = the moment it stands for, ms. */
  _tick(now, elapsed, remaining) {
    if (!this._active) return
    const dt = TICK
    // 1. Compute this step's input per robot: the player robot from WASD + mouse,
    // the enemy from the AI controller, any extras idle. Then drive.
    const fireInputs = {}
    // Who is up against whom (robotDynamics.wheelRoll leaves those alone).
    markNear(this._robots.map(r => [r, physicsManager.getBody(r.bodyId)?.translation() || { x: 1e9, z: 1e9 }]))
    this._robots.forEach((r) => {
      const a = this._actors[r.id]
      if (a.state === 'destroyed') { fireInputs[r.id] = { primary: false, secondary: false }; return }
      const body = physicsManager.getBody(r.bodyId)
      if (!body) return
      let input
      if (r.id === this._playerId) {
        input = this._readPlayerInput()
      }
      else if (r.id === this._enemyId) {
        input = this._aiOut = this._ai.update(dt, r, a, this._playerRobot(), now, weaponManager.weaponsFor(r.id), this._aiIntel)
        // A practice dummy is the AI with its hands tied: 'stationary' never
        // moves or shoots, 'moving' drives but holds fire, 'fires back' is the
        // normal opponent. One switch, no second AI to keep in step.
        const b = this._practice?.behaviour
        const at = body.translation(), q = body.rotation()
        input = steerClear(this.plan, at, Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)), body.linvel(), input, r.env)
        if (b === 'stationary') input = { fwd: 0, turn: 0, primary: false, secondary: false, aim: input.aim }
        else if (b === 'moving') input = { ...input, primary: false, secondary: false }
      }
      else input = { fwd: 0, turn: 0 }
      // Power or brain gone: the wreck still has mass and can be shoved, but it
      // does nothing of its own — no drive, no guns, no righting itself.
      if (r.recover) { stepRecover(body, r, now); contactWeapons.snap(r.id); input = { fwd: 0, turn: 0 } }
      if (a.powerDown) input = { fwd: 0, turn: 0, primary: false, secondary: false, flip: false }
      this._drive(body, r, input, dt, now)
      // Keep it on its wheels (or let it go over), then honour a flip request.
      const tilt = this._upright(r, body, dt, now)
      r.tilt = tilt
      const over = tilt > TIP_ANGLE
      if (over && !r.overAt) { r.overAt = now; this._analytics?.onTipOver(r.id, this._matchSeconds()) }
      else if (!over) r.overAt = 0
      if (input.flip) this._recover(r, now)
      fireInputs[r.id] = { primary: !!input.primary, secondary: !!input.secondary }
      this._firing[r.id] = !!input.primary || !!input.secondary
      ;(this._lastInput ||= {})[r.id] = input
    })

    // 2. Step the world ONCE, then resolve ram damage from contact events.
    this._stepWorld(now, true)

    // 2b. Tick per-robot combat systems: stability drain/stagger, heat cooling,
    // status effects — then mirror the live meters/flags to the HUD.
    for (const r of this._robots) {
      const a = this._actors[r.id]
      if (!a) continue
      const wasOverheated = this._prevOverheat[r.id]
      stabilitySystem.tick(a, r.stats, dt, now)
      heatSystem.tick(a, dt)
      statusEffectSystem.tick(a, now, dt, (id, amt) =>
        damageManager.apply({ targetId: id, damageType: 'burn', amounts: { core: amt } }))
      if (!wasOverheated && a.overheated) {
        this._effects.onOverheat()
        this._analytics?.onOverheat(r.id, this._matchSeconds())
        useCombatStore.getState().callout(`${a.name.toUpperCase()}: OVERHEAT!`, 'warn')
      }
      this._prevOverheat[r.id] = a.overheated
      this._checkCritical(r, a, now)
      // Heat climbing toward the cut-out: warn BEFORE the weapon dies, because
      // after it dies the information is useless.
      const hot = !a.overheated && a.heat > a.heatMax * 0.8
      if (hot && !this._prevHeatWarn[r.id] && r.id === this._playerId) this._effects.onOverheatWarn()
      this._prevHeatWarn[r.id] = hot
      useCombatStore.getState().patchActor(r.id, {
        heat: a.heat, stability: a.stability, staggered: a.staggered, overheated: a.overheated,
        powerDown: a.powerDown, brainDead: a.brainDead, critical: a.critical, state: a.state,
        // Over on its side/roof, and whether another self-right attempt is ready.
        tipped: (r.tilt ?? 0) > TIP_ANGLE,
        flipReady: now >= (r.flipReadyAt || 0),
      })
    }

    // 2b''. Parts-status diagram. Component state changes on the scale of
    // seconds, not frames, so this is pushed a few times a second — a per-frame
    // React update of two part lists would cost more than the whole physics
    // step.
    if (now - this._partsAt > PARTS_HZ_MS) {
      this._partsAt = now
      for (const r of this._robots) {
        const parts = this._effects.partsStatus(r.id)
        if (parts) useCombatStore.getState().patchActor(r.id, { parts })
      }
    }

    // 2b'. AI weapons. Normal/Hard aim like the player does with the mouse: the
    // controller outputs an aim POINT (its own lagged, imperfect estimate of you
    // + lead) and the guns swivel toward it within their real arc and traverse
    // speed. Easy: ELEVATION only — its guns keep their mounted heading
    // (accuracy comes from how it steers) but pitch toward the player's centre.
    if (this._aiOut?.aim) weaponManager.setAimTarget(this._enemyId, this._aiOut.aim)
    else this._aiElevation()

    // 2c. Weapons: fire (raycast damage / spawn rockets), advance rockets +
    // explosions, and tracer/flame VFX. fireInputs was computed in step 1.
    weaponManager.step(dt, now, fireInputs)
    // Contact weapons: the AI asks for actions, then every weapon moves and bites.
    {
      const foe = this._robots.find(r => r.id === this._enemyId), me = this._playerRobot()
      const b = this._practice?.behaviour
      if (foe && me && now >= this._aiWeaponAt && (!this._practice || b === 'fighting') && (foe.tilt ?? 0) < TIP_ANGLE) {
        this._aiWeaponAt = now + (this._config?.difficulty === 'hard' ? 90 : this._config?.difficulty === 'easy' ? 420 : 200)
        contactWeapons.ai(foe, me, this._matchSeconds(), AI_SKILL[this._config?.difficulty] ?? 0.6)
      }
    }
    if (now - this._contactAt > 100) {
      this._contactAt = now
      for (const r of this._robots) if (contactWeapons.has(r.id)) useCombatStore.getState().patchActor(r.id, { contact: this._weaponNotices(r.id, contactWeapons.status(r.id)) })
    }
    projectileManager.step(dt)
    explosionSystem.step(dt)

    // 2d. Match rules: judge telemetry, ring-outs, knockout counts, and the clock.
    this._scoreFrame(dt, now)
    this._checkRingOut()
    this._checkKnockout(dt)
    // Practice has no round: you stop when you have learned something.
    if (!this._practice && remaining <= 0) { this._decide(true, elapsed); return }
    this._decide()

    // 2e. Record the frame. Poses are the truth in a replay (this build of
    // Rapier promises no cross-machine determinism), inputs ride along.
    this._recorder?.tick((now - this._startAt - this._pausedFor) / 1000, () => this._robots.map((r) => {
      const b = physicsManager.getBody(r.bodyId)
      if (!b) return null
      const t = b.translation(), q = b.rotation()
      return { id: r.id, p: t, r: q, in: this._lastInput?.[r.id] || null }
    }).filter(Boolean))

    // 3. Chassis lean/sway/suspension.
    for (const r of this._robots) { const body = physicsManager.getBody(r.bodyId); if (body) this._updateLean(r, body, dt) }
  }

  // Mouse aim, every frame:
  //  1. the crosshair is the mouse; a ray from THIS frame's camera through it
  //     finds the intended aim point — the first arena surface or OTHER robot
  //     part it meets (your own robot is never a target), else the floor plane,
  //     else a far point along the ray;
  //  2. that point is handed to WeaponManager, which swivels each weapon toward
  //     it within its arc/speed (the shot still leaves the real muzzle along the
  //     real barrel);
  //  3. the head weapon's ACTUAL barrel ray is resolved by the same physics
  //     raycast a shot uses and projected for the HUD's impact pip — so the HUD
  //     shows both where you aim and where the gun will really hit.
  _updateAim() {
    const aim = this.aim
    const r = this._playerRobot(), a = this._actors[this._playerId]
    const cam = sceneManager.camera, canvas = sceneManager.renderer?.domElement
    if (!r || !a || !cam || !canvas || a.state === 'destroyed') { aim.visible = false; aim.impactVisible = false; this._setCursorHidden(false); return }
    const rect = canvas.getBoundingClientRect()
    // The chase camera moved this frame; ray-cast / project with THIS frame's view.
    cam.updateMatrixWorld(true)
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert()

    // 1. Pointer → camera ray → aim point. Mouse aiming starts the first time the
    // pointer enters the 3D view in this match — until then nothing swivels
    // (the weapons sit exactly as mounted) and the crosshair shows where the
    // barrel points, as before. While the pointer is outside the 3D view (HUD,
    // side panel) the last aim is kept.
    const ptr = this._pointer
    const inside = ptr.has && ptr.x >= rect.left && ptr.x <= rect.right && ptr.y >= rect.top && ptr.y <= rect.bottom
    if (inside) this._aiming = true
    if (this._aiming && inside) {
      const ndc = new THREE.Vector2(((ptr.x - rect.left) / rect.width) * 2 - 1, -((ptr.y - rect.top) / rect.height) * 2 + 1)
      this._raycaster.setFromCamera(ndc, cam)
      const ray = this._raycaster.ray
      let point = null, targetId = null
      const hits = this._aimMeshes ? this._raycaster.intersectObjects(this._aimMeshes, true) : []
      for (const h of hits) {
        if (!h.object.visible || h.object.userData?.isCombatDecal) continue
        point = h.point.clone()
        for (let n = h.object; n; n = n.parent) { const id = this._meshOwner?.get(n); if (id) { targetId = id; break } }
        break
      }
      if (!point && ray.direction.y < -1e-3) point = ray.origin.clone().addScaledVector(ray.direction, -ray.origin.y / ray.direction.y)   // floor plane
      if (!point) point = ray.origin.clone().addScaledVector(ray.direction, 120)                                                         // open sky
      this.aimPoint = point
      this.aimTargetId = targetId && targetId !== this._playerId && this._actors[targetId]?.state !== 'destroyed' ? targetId : null
      aim.x = ptr.x; aim.y = ptr.y
    }
    weaponManager.setAimTarget(this._playerId, this._aiming ? this.aimPoint : null)
    this._setCursorHidden(!this._paused && inside)

    // 2. Where the head weapon will REALLY hit (its live barrel ray).
    const slots = weaponManager.weaponsFor(this._playerId)
    const inst = slots?.primary || slots?.secondary
    const bray = inst ? weaponManager.aimRay(r, inst) : null
    if (!bray) { aim.visible = false; aim.impactVisible = false; aim.weapon = null; return }
    // Same trace a shot makes (robot box → real component; boxes it only clips
    // are passed through), so the pip is where the round would really land.
    const tr = weaponManager.traceShot(this._playerId, bray.muzzle, bray.forward, Math.max(bray.range, 60))
    const hit = tr.dist < Math.max(bray.range, 60) - 1e-3 || tr.targetId ? tr : null
    const dist = hit ? tr.dist : Infinity
    const hitActor = tr.targetId && tr.targetId !== this._playerId ? tr.targetId : null
    const ip = tr.point.clone()
    ip.project(cam)
    const ipVisible = ip.z < 1 && Math.abs(ip.x) < 1.2 && Math.abs(ip.y) < 1.2
    aim.ix = rect.left + (ip.x + 1) / 2 * rect.width
    aim.iy = rect.top + (1 - ip.y) / 2 * rect.height
    aim.willHit = !!hitActor && dist <= bray.range
    aim.outOfArc = this._aiming && !!inst.outOfArc
    aim.blocked = !!hit && !hitActor
    aim.range = bray.range
    aim.reloading = !!inst.reloading
    aim.ready = !inst.reloading && inst.cooldown <= 0 && inst.ammo > 0 && !a.overheated
    aim.weapon = inst.def.key
    if (this._aiming) {
      // Crosshair = the mouse; pip = the gun's real impact.
      const aimDist = bray.muzzle.distanceTo(this.aimPoint)
      aim.visible = true
      aim.impactVisible = ipVisible
      aim.onTarget = !!this.aimTargetId
      aim.inRange = aimDist <= bray.range
      aim.dist = aimDist
    } else {
      // Not aiming yet: the crosshair sits on the barrel's impact point.
      aim.visible = ipVisible
      aim.impactVisible = false
      aim.x = aim.ix; aim.y = aim.iy
      aim.onTarget = !!hitActor
      aim.inRange = !!hitActor && dist <= bray.range
      aim.dist = Number.isFinite(dist) ? dist : bray.range
    }
  }

  // Over the 3D view the OS cursor is replaced by the crosshair.
  _setCursorHidden(hide) {
    const c = sceneManager.renderer?.domElement
    if (!c) return
    const want = hide ? 'none' : ''
    if (c.style.cursor !== want) c.style.cursor = want
  }

  _aiElevation() {
    const e = this._robots.find(r => r.id === this._enemyId), p = physicsManager.getBody(this._playerId)
    if (!e || !p) return
    const inst = weaponManager.weaponsFor(e.id)?.primary
    const ray = inst ? weaponManager.aimRay(e, inst) : null
    if (!ray) return
    const t = p.translation()
    const h = new THREE.Vector3(ray.forward.x, 0, ray.forward.z)
    if (h.lengthSq() < 1e-6) return
    h.normalize()
    const dist = Math.hypot(t.x - ray.muzzle.x, t.z - ray.muzzle.z)
    weaponManager.setAimTarget(e.id, ray.muzzle.clone().addScaledVector(h, dist).setY(t.y))
  }

  // The match is decided (combat is frozen: no input, weapons, damage or AI), but
  // the world keeps moving so the destruction plays out: robots coast to a stop,
  // loose parts fall and settle, smoke/sparks/camera keep running.
  _stepAftermath() {
    const now = performance.now()
    let dt = (now - this._last) / 1000
    this._last = now
    if (dt <= 0) return
    dt = Math.min(dt, this._net ? 0.05 : MAX_CATCHUP)
    if (!this._aftermath) {
      this._aftermath = true
      projectileManager.clear()                                  // rockets still in flight can't change the result
      for (const r of this._robots) {
        const w = weaponManager.weaponsFor(r.id)
        for (const inst of [...(w?.all || []), w?.secondary]) if (inst?.flameMesh) inst.flameMesh.visible = false
      }
      arenaAudio.stopMove()
    }
    if (this._net) this._stepNet(dt, now)
    else this._advance(dt, now, (at) => {
      this._stepWorld(at, false)
      for (const r of this._robots) { const body = physicsManager.getBody(r.bodyId); if (body) this._updateLean(r, body, TICK) }
    })
    if (this._net) return
    for (const r of this._robots) this._draw(r)
    weaponManager.stepVFX(dt)
    explosionSystem.step(dt)
    arenaCameraManager.update(dt)
    arenaEnvironment.update(sceneManager.camera)
    this._effects.step(dt)
    this._director.record(dt)
    this._checkFinalReplay()
  }

  _drive(body, r, input, dt, now) {
    // Stagger (stability), overheat (heat) and slows (status) throttle control.
    const actor = this._actors[r.id]
    const auth = stabilitySystem.authority(actor)
    const moveMult = auth.move * heatSystem.moveMult(actor) * statusEffectSystem.moveMult(actor)
    // Drivetrain from the robot's real drive units (component model): damaged /
    // lost units cut speed and turning, and a dead side drags the robot toward
    // it. A design with no drive components keeps the plain movement model.
    const ds = this._effects.driveState(r.id)
    const grip = traction(body, r, now)
    if (grip === 0) return
    const driveMul = ds.units ? (ds.left + ds.right) / 2 : 1
    const pull = ds.units ? ds.right - ds.left : 0          // + → the left side is weaker → veers left
    const maxSpeed = (r.stats?.maxSpeed ?? MAX_SPEED) * moveMult * driveMul
    const baseTurn = (r.stats?.turnRate ?? TURN_RATE) * auth.turn
    // One working side still pushes, brakes and steers; authority fades only as
    // the drivetrain drops below half, reaching zero when nothing drives.
    const authority = Math.min(1, 2 * driveMul) * grip
    drive(body, r, { fwd: input.fwd * (input.fwd < 0 ? REVERSE_SCALE : 1), turn: input.turn }, {
      maxSpeed, accel: (r.stats?.accelGain ?? ACCEL_GAIN) * authority,
      turn: baseTurn * driveMul, turnGain: TURN_GAIN * authority, pull: pull * baseTurn * 0.45,
      dt, hold: authority,
    })
  }

  // Reads contacts for the dust and the floor sparks (combat/contactFx.js). It only
  // looks: no force, no damage.
  _beginSense() {
    this._sense = null
    this._senseIn = 0
    const world = physicsManager.world, col = (id) => physicsManager.getBody(id)?.collider(0)
    if (!world) return
    const ids = this._wallIds.filter(id => physicsManager.getBody(id)?.numColliders())
    const isWall = (id) => id.startsWith('arena_wall_'), top = (id) => physicsManager.getBody(id).translation().y
    this._sense = new ContactSense({ world, gravity: ARENA_GRAVITY, floors: ids.filter(id => !isWall(id) && top(id) > -3).map(col), walls: ids.filter(isWall).map(col) })
    const objs = new Map(useSceneStore.getState().objects.map(o => [o.id, o]))
    for (const r of this._robots) {
      r.blades = (r.boxes || []).filter(b => isBlade(objs.get(b.id))).map(b => ({ key: `b${b.id}`, id: b.id, c: b.c, h: b.h, material: armorMaterialOf(objs.get(b.id)) }))
      r.weaponMaterial = contactWeapons.rigs(r.id).map(rig => Object.fromEntries(rig.parts.map(p => [p.role, armorMaterialOf(objs.get(p.id)) || 'iron'])))
    }
  }

  // Thirty times a second: which metal is dragging on the floor. Online the robots'
  // own come from the server; only loose pieces are this screen's.
  _senseFloor(dt, substep) {
    if (!this._sense || (this._senseIn -= dt) > 0) return
    this._senseIn = 1 / 30
    this._sense.substep = substep
    if (!this._net) for (const r of this._robots) {
      const body = physicsManager.getBody(r.bodyId)
      if (!body || body.translation().y < -1) continue
      const blades = r.blades?.length ? r.blades.filter(b => this._effects.attached(r.id, b.id)) : []
      const units = contactWeapons.rigs(r.id).map(rig => rig.unit)
      for (const s of this._sense.scrapes({ id: r.id, body, mass: r.mass || 1 }, units, (slot, role) => r.weaponMaterial[slot]?.[role] || 'iron', blades)) this._effects.onScrape(r.id, s.key, s.point, s.dir, s.k)
    }
    for (const L of this._effects.loosePieces()) {
      const body = physicsManager.getBody(L.bodyId), s = body && this._sense.looseScrape(body, L.mass, L.material)
      if (s) this._effects.onScrape('loose', L.key, s.point, s.dir, s.k, L.radius)
    }
  }

  // One game step of physics, in substeps short enough that a fast arm cannot pass
  // through anything. `live` false = nothing can hurt anyone yet, or any more.
  _stepWorld(now, live) {
    for (const r of this._robots) if (r.reshape) this._reshape(r)     // between steps, never inside one
    contactWeapons.beginFrame()
    for (let i = Math.round(TICK / SUBSTEP); i > 0; i--) {
      contactWeapons.pre(SUBSTEP)
      physicsManager.step(SUBSTEP)
      physicsManager.drainContactEvents((a, b, started, h1, h2) => { if (this._met.meet(physicsManager.world, a, b, h1, h2, started) && live) this._resolveImpact(a, b, now) })
      contactWeapons.post(now, live)
      if (this._sense) for (const hit of this._sense.wallHits(this._robots.map(r => ({ id: r.id, body: physicsManager.getBody(r.bodyId) })), now)) if (live) this._effects.onWallHit(hit.id, hit.point, hit.speed)
    }
    for (const r of this._robots) {
      const bad = this._falls.step(physicsManager.world, this._asUnit(r), TICK, now)
      if (bad && import.meta.env?.DEV) console.warn('[arena] robot was not falling', bad)
    }
    this._senseFloor(TICK, SUBSTEP)
    physicsDebug.update(sceneManager.scene, this.plan, this._robots)
  }

  /**
   * Keep an ordinary robot on its wheels, and let a badly balanced one fall over.
   *
   * A spring-damper torque toward level, scaled by `assist`: 1 for a robot whose
   * mass is on the floor, falling to UPRIGHT_MIN for one carrying it at roof
   * height, and further reduced for a narrow stance. Past OVER_ANGLE the assist
   * is cut entirely — once it is on its roof it stays there until it flips
   * itself or someone knocks it back.
   *
   * Returns the tilt angle (rad from upright) so the caller can track being over.
   */
  _upright(r, body, dt, now = performance.now()) {
    const I = r.massProps?.inertia
    // The smaller of the two tipping moments: the axis it most wants to fall about.
    r.tipInertia = I ? Math.min(I.x, I.z) : r.inertiaY || r.mass
    return upright(body, r, dt, now, { k: UPRIGHT_K, c: UPRIGHT_C, min: UPRIGHT_MIN })
  }

  /**
   * Assisted recovery (R): an overturned robot is set back on its wheels where
   * it lies. Own robot only, 5 s apart, and it gives nothing back — damage, lost
   * parts, heat and cooldowns all stay as they are. The AI obeys the same rules.
   */
  _recover(r, now) {
    const actor = this._actors[r.id], body = physicsManager.getBody(r.bodyId)
    if (!actor || !body || this._net || actor.state === 'destroyed' || actor.powerDown) return false
    const others = this._robots.filter(o => o !== r).map(o => ({ ...o.body.translation(), radius: o.radius }))
    if (!beginRecover(body, r, now, others, { half: this.plan.half, pitInner: this.plan.pits ? this.plan.pitInner : null })) return false
    this._effects.onFlip?.(r.id, r.id === this._playerId)
    this._analytics?.onFlip(r.id, this._matchSeconds())
    return true
  }

  /**
   * Critical systems: has this robot lost its power or its brain?
   *
   * Either one takes it out of the fight — it keeps its hit points and its
   * wreck stays in the arena to be shoved around, but it cannot drive, steer,
   * fire or right itself. That is a `downed` robot, not a destroyed one, and
   * _checkWin already treats anything not 'destroyed' as still standing, so a
   * disable alone does not end the match: finish it off.
   *
   * A robot with no battery and no board (a legacy design, or one built from
   * plain shapes) can never be disabled this way — `hasBattery` /
   * `hasController` are false and this does nothing at all.
   */
  _checkCritical(r, actor, now) {
    const cs = this._effects.criticalState(r.id)
    if (!cs) return
    actor.critical = cs
    const downPower = cs.hasBattery && cs.lostPower
    const downBrain = cs.hasController && cs.lostController
    const down = downPower || downBrain
    if (down === !!actor.powerDown && downBrain === !!actor.brainDead) return   // no change

    const wasDown = !!actor.powerDown
    actor.powerDown = down
    actor.brainDead = downBrain
    if (down && !wasDown) {
      if (actor.state === 'active') actor.state = 'downed'
      // One permanent `disabled` effect — StatusEffectSystem already zeroes
      // movement for it, so the drive path needs no special case.
      actor.effects = [...(actor.effects || []), { type: 'disabled', magnitude: 1, expiresAt: Infinity }]
      const what = downPower && downBrain ? 'power and controller' : downPower ? 'power' : 'controller'
      useCombatStore.getState().notify(`${actor.name}: ${what} destroyed — disabled`)
      useCombatStore.getState().callout(`${actor.name.toUpperCase()} DISABLED — ${String(what).toUpperCase()} GONE`, 'ko')
      this._effects.onDisabled?.(r.id, r.id === this._playerId)
      this._analytics?.onDisabled(r.id, what, this._matchSeconds())
    } else if (!down && wasDown) {
      // Can only happen if a critical part is somehow restored; keep it honest.
      actor.effects = (actor.effects || []).filter(e => e.type !== 'disabled')
      if (actor.state === 'downed') actor.state = 'active'
    }
  }

  // Turn a ram contact into DamageEvents and route them through the funnel.
  _resolveImpact(idA, idB, now) {
    const a = this._actors[idA], b = this._actors[idB]
    if (!a || !b) return                       // one side is a wall/ground
    if (a.state === 'destroyed' || b.state === 'destroyed') return
    const key = idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`
    if (now < (this._hitClock[key] || 0)) return

    const va = physicsManager.getLinvel(idA), vb = physicsManager.getLinvel(idB)
    if (!va || !vb) return
    const closing = Math.hypot(va.x - vb.x, va.z - vb.z)   // relative speed on XZ
    if (closing < IMPACT_MIN) return
    this._hitClock[key] = now + HIT_CD * 1000

    const ma = this._robots.find(r => r.id === idA)?.mass || 1
    const mb = this._robots.find(r => r.id === idB)?.mass || 1
    const dmg = ramDamage(closing, ma, mb)
    if (dmg <= 0) return
    // Where they really touch, for the dust. Which side was hit stays the rule's own.
    const bodyA = physicsManager.getBody(idA), bodyB = physicsManager.getBody(idB)
    const fxPoint = physicsManager.world && bodyA && bodyB ? touchPoint(physicsManager.world, bodyA, bodyB) : null

    // Faster mover is the aggressor: defender takes full, aggressor takes chip damage.
    // Damage enters as armor-type (funnel spills overflow into core) + some stability.
    const sa = Math.hypot(va.x, va.z), sb = Math.hypot(vb.x, vb.z)
    const defender = sa >= sb ? idB : idA
    const aggressor = defender === idB ? idA : idB
    // Contact direction + the point on each robot facing the other (for the host's
    // localized impact presentation; does not affect the damage).
    const pd = physicsManager.getBody(defender)?.translation(), pg = physicsManager.getBody(aggressor)?.translation()
    let into = null, atDef = null, atAgg = null
    if (pd && pg) {
      const dx = pd.x - pg.x, dz = pd.z - pg.z, len = Math.hypot(dx, dz) || 1
      into = { x: dx / len, y: 0, z: dz / len }
      const rd = this._robots.find(r => r.id === defender)?.radius || 1.5, rg = this._robots.find(r => r.id === aggressor)?.radius || 1.5
      atDef = { x: pd.x - into.x * rd, y: pd.y, z: pd.z - into.z * rd }
      atAgg = { x: pg.x + into.x * rg, y: pg.y, z: pg.z + into.z * rg }
    }
    damageManager.apply({
      targetId: defender, sourceId: aggressor, damageType: 'collision',
      amounts: { armor: dmg, stability: Math.round(dmg * 0.6), heat: Math.round(dmg * 0.5) },
      hitPoint: atDef, hitDir: into, fxPoint,
    })
    damageManager.apply({
      targetId: aggressor, sourceId: defender, damageType: 'collision',
      amounts: { armor: Math.round(dmg * 0.3), stability: Math.round(dmg * 0.3), heat: Math.round(dmg * 0.35) },
      hitPoint: atAgg, hitDir: into ? { x: -into.x, y: 0, z: -into.z } : null, fxPoint,
    })
  }

  /**
   * Which side of the target this hit landed on, and what its plating is worth.
   * Returns null when the robot has no plating at all (bare metal, multiplier 1)
   * or the hit carries no direction — the funnel then behaves exactly as before.
   */
  _resolveDefense(evt) {
    const robot = this._robots.find(r => r.id === evt.targetId)
    if (!robot?.armor) return null
    const body = physicsManager.getBody(robot.bodyId)
    if (!body) return null
    const rot = body.rotation()
    this._armorQ ??= new THREE.Quaternion()
    this._armorQ.set(rot.x, rot.y, rot.z, rot.w)
    const t = body.translation()
    const side = sideOfHit(this._armorQ, evt.hitDir, evt.hitPoint, t)
    if (!side) return null
    const rec = robot.armor.sides[side]
    return { side, resist: rec ? rec.resist : 1 }
  }

  /**
   * One frame of judge telemetry per robot. Everything here is seconds spent
   * doing something, so the scorecard at the end is literally a record of how
   * the match was fought rather than a guess made at the bell.
   */
  _scoreFrame(dt, now) {
    for (const r of this._robots) {
      const a = this._actors[r.id]
      const tel = this._tel[r.id]
      if (!a || !tel || a.state === 'destroyed') continue
      const body = physicsManager.getBody(r.bodyId)
      if (!body) continue
      const p = body.translation()
      const v = body.linvel()
      const speed = Math.hypot(v.x, v.z)

      // Control: hold the middle, keep moving, stay on your wheels — and do not
      // sit over a pit, which is a risk you are taking, not control you have.
      if (Math.hypot(p.x, p.z) < this.plan.centreR) tel.centreTime += dt
      if (speed > KO_MOVE) tel.mobileTime += dt
      if (!a.staggered && !a.overheated && !a.powerDown) tel.stableTime += dt
      if (planOverPit(this.plan, p.x, p.z)) tel.pitRisk += dt

      // Aggression: closing on the opponent, and time spent actually firing.
      const foe = this._robots.find(o => o.id !== r.id)
      const fb = foe && physicsManager.getBody(foe.bodyId)
      if (fb) {
        const fp = fb.translation()
        const dx = fp.x - p.x, dz = fp.z - p.z
        const d = Math.hypot(dx, dz) || 1
        if ((v.x * dx + v.z * dz) / d > CLOSING_MIN) tel.aggressionTime += dt
      }
      if (this._firing?.[r.id]) tel.weaponTime += dt
    }
  }

  /** Down a corner pit, or out of the arena → ring-out, match over. */
  _checkRingOut() {
    for (const r of this._robots) {
      const a = this._actors[r.id]
      // A knocked-out wreck can still be pushed in. Only the robot's own body
      // counts: a wheel or weapon that came off and fell in is just debris.
      if (!a || a.ringedOut || !this._mode.pitWin) continue
      const body = physicsManager.getBody(r.bodyId)
      if (!body || !isRingOut(body.translation(), this.plan)) continue
      a.ringedOut = true
      this._director.markPit(r.id)
      if (a.state !== 'destroyed') { a.state = 'destroyed'; this._effects.onDestroyed?.(r.id) }
      useCombatStore.getState().patchActor(r.id, { state: a.state })
      useCombatStore.getState().notify(`${a.name} went into the pit`)
      useCombatStore.getState().callout(`${a.name.toUpperCase()} IN THE PIT!`, 'ko')
    }
  }

  /**
   * A robot that cannot fight back is counted out: ten seconds with no power,
   * or ten seconds of lying there not moving. The count resets the moment it
   * gets going again, and the HUD shows it ticking so nobody is surprised.
   */
  _checkKnockout(dt) {
    for (const r of this._robots) {
      const a = this._actors[r.id]
      if (!a || a.state === 'destroyed') continue
      const body = physicsManager.getBody(r.bodyId)
      if (!body) continue
      const v = body.linvel()
      const helpless = a.powerDown || (Math.hypot(v.x, v.z) < KO_MOVE && (r.tilt ?? 0) > TIP_ANGLE)
      a.koFor = helpless ? (a.koFor || 0) + dt : 0
      const limit = koSecondsFor(a.powerDown), left = helpless ? Math.max(0, limit - a.koFor) : null
      if (left !== a.koLeft) {
        a.koLeft = left
        useCombatStore.getState().patchActor(r.id, { koLeft: left == null ? null : Math.ceil(left) })
      }
      if (a.koFor >= limit) {
        a.state = 'destroyed'
        this._director.note({ type: 'ko', targetId: r.id })
        useCombatStore.getState().patchActor(r.id, { state: a.state, koLeft: null })
        this._effects.onDestroyed?.(r.id)
      }
    }
  }

  /** Time up with both robots alive: the judges decide on the telemetry. */
  _endByJudges(elapsed) {
    const [ra, rb] = this._robots
    if (!ra || !rb) return
    const card = judgeScore(this._tel[ra.id], this._tel[rb.id], elapsed || MATCH_SECONDS)
    const winnerId = card.winner === 'a' ? ra.id : card.winner === 'b' ? rb.id : null
    this._finish("JUDGE'S DECISION", winnerId, card)
  }

  /**
   * Quick rebuild: leave the arena and land in the editor with the robot
   * selected and Properties open — ideally on the part that broke first, so the
   * thing the report just complained about is the thing under the cursor.
   *
   * Captures what it needs BEFORE stop(), because stop() clears the match.
   */
  editRobot() {
    const rootId = this._playerId
    // The part that failed first, if the report found one: that is what the
    // player came here to change.
    const result = useCombatStore.getState().result
    const worst = result?.report?.[rootId]?.telemetry?.worstParts?.find(p => p.broke)
    const focusId = worst?.id || rootId

    this.stop()                       // restores the editor camera + scene
    // After teardown: select the part and open the panel that edits it.
    setTimeout(() => {
      const scene = useSceneStore.getState()
      const exists = scene.objects.some(o => o.id === focusId)
      scene.selectObject?.(exists ? focusId : rootId)
      useUiStore.getState().setActivePanel('properties')
      sceneManager.requestRender()
    }, 0)
    return true
  }

  // ── Test arena ──────────────────────────────────────────────────────────────

  get isPractice() { return !!this._practice }

  /**
   * Put the dummy back together and refill the player. The whole point of a
   * test arena is to try the same thing twice, so this must not require
   * restarting the match (and losing what you were part-way through learning).
   */
  repairDummy() {
    if (!this._practice) return false
    // A full restart is the only path that rebuilds detached parts and their
    // physics bodies without leaking either — RobotDamageView owns that state
    // and rebuilds it from the design on bind().
    this.restart()
    return true
  }

  /** Live readout for the practice HUD: damage per second and the hardest hit. */
  practiceStats() {
    if (!this._practice || !this._analytics) return null
    const me = this._analytics.of(this._playerId)
    const t = Math.max(1, this._matchSeconds())
    return {
      dps: Math.round((me.dealt / t) * 10) / 10,
      dealt: Math.round(me.dealt),
      peakTaken: Math.round(this._analytics.of(this._playerId).peakImpact),
      hits: me.hits, shots: me.shots,
      accuracy: me.shots > 0 ? Math.round((me.hits / me.shots) * 100) : null,
    }
  }

  /** The referee ends it by hand. `winnerId` null = they called it a draw. */
  declareWinner(winnerId = null) {
    if (!this._active) return false
    this._finish('REFEREE DECISION', winnerId)
    return true
  }

  /** A robot's core reached zero — the original win condition. */
  _checkWin() { if (this._active && useCombatStore.getState().status === 'fighting') this._decide() }

  /**
   * Is it over? The mode decides (combat/battleModes.js) — the battle server
   * asks exactly the same question.
   */
  _decide(timeUp = false, elapsed = 0) {
    if (!this._active || this._net || this._robots.length < 2 || useCombatStore.getState().status === 'over') return
    const v = verdict(this._mode, this._robots.map((r) => {
      const a = this._actors[r.id] || {}
      return { id: r.id, out: !!a.ringedOut, ko: a.state === 'destroyed' && !a.ringedOut, unable: a.state === 'destroyed' || !!a.powerDown }
    }), { timeUp })
    if (!v.over) return
    if (v.method === 'judges') { this._endByJudges(elapsed); return }
    this._finish(METHOD_WORDS[v.method], v.winner)
  }

  /**
   * THE one way a match ends, whatever ended it. Every route — core destroyed,
   * pit, knockout count, the clock, the referee — lands here, so the result
   * screen always carries a method and a scorecard and no path can quietly
   * produce a different shape of result.
   *
   * `card` is the judges' breakdown when they decided it; otherwise one is
   * computed anyway, so the score is always there to look at.
   */
  _finish(method, winnerId = null, card = null) {
    if (!this._active) return
    const elapsed = Math.floor((performance.now() - this._startAt - this._pausedFor) / 1000)
    const winner = winnerId ? this._robots.find(r => r.id === winnerId) : null
    const outcome = !winner ? 'draw' : winner.id === this._playerId ? 'victory' : 'defeat'
    arenaAudio.play(outcome === 'draw' ? 'ko_horn' : outcome, { minGap: 1 })

    const stats = {}
    for (const id in this._stats) {
      stats[id] = {
        ...this._stats[id],
        dealt: Math.round(this._stats[id].dealt),
        taken: Math.round(this._stats[id].taken),
        name: this._actors[id]?.name,
      }
    }
    const [ra, rb] = this._robots
    const scorecard = card || (ra && rb ? judgeScore(this._tel[ra.id], this._tel[rb.id], elapsed || 1) : null)
    const scores = scorecard && ra && rb ? { [ra.id]: scorecard.a, [rb.id]: scorecard.b } : null

    // The battle report: what happened to each robot, and what to change.
    let report = null
    if (this._analytics) {
      const tel = this._analytics.finish(elapsed)
      report = {}
      for (const r of this._robots) {
        const won = !!winner && winner.id === r.id
        report[r.id] = {
          telemetry: tel[r.id],
          tips: engineeringTips(tel[r.id], r.stats, r.armor, { seconds: elapsed, won }),
        }
      }
      this._analytics = null
    }

    useCombatStore.getState().sync({
      status: 'over',
      winnerTeam: winner ? this._actors[winner.id]?.team : null,
      message: '',
      remaining: Math.max(0, MATCH_SECONDS - elapsed),
      result: {
        outcome, method,
        winnerId: winner?.id ?? null,
        winnerName: winner ? this._actors[winner.id]?.name : null,
        elapsed, stats, scores, report,
        playerId: this._playerId, enemyId: this._enemyId,
      },
    })
    trackEvent('arena_over', { outcome, elapsed, method })
    // Every ending gets the horn and one last ticker line, whichever way it
    // was won — a judge's decision is still the end of the match.
    arenaAudio.releaseAll()   // a flame held at the final tick must not roar over the horn
    this._effects.onMatchEnd()
    useCombatStore.getState().callout(
      winner ? `${(this._actors[winner.id]?.name || 'WINNER').toUpperCase()} WINS BY ${method || 'KNOCKOUT'}` : 'DRAW',
      'ko')
    arenaCameraManager.setDirector(false)
    contactWeapons.quietAll()
    // The winning moment gets its replay first (if there was one to show),
    // then the winner is revealed and the result sheet comes up.
    if (!this._scheduleFinalReplay(method, winner)) this._revealWinner(winner)

    // Keep the replay. Every match is recorded, so nobody has to remember to
    // press record before the one fight worth watching again.
    if (this._recorder) {
      const bundle = this._recorder.finish({ outcome, method, winnerName: winner ? this._actors[winner.id]?.name : null, elapsed })
      this._recorder = null
      this.lastReplay = bundle
      storageManager.saveReplay(bundle)
        .then(() => useCombatStore.getState().sync({ lastReplayId: bundle.id }))
        .catch((e) => console.warn('[Combat] replay not saved:', e?.message || e))
    }
    this._releaseInput()
    this.aim.visible = false; this.aim.impactVisible = false
    this._setCursorHidden(false)
    this._heldActions?.clear()
    this._active = false   // combat frozen; UI shows the result
    this._over = true      // …but the aftermath (physics + effects) keeps playing
  }

  // ── Instant replays ─────────────────────────────────────────────────────────
  // CinematicDirector records the last ten seconds and plays moments back from
  // that recording. These hooks decide WHEN: a big hit in a local match, and
  // the moment that won any match. Nothing here changes what happened.

  _beginCinematics() {
    const fx = useGameStore.getState().fx || {}
    const q = getCurrentQuality()?.effects || 'medium'
    const reduced = fx.effects === 'reduced'
    // Graphics profile + "Fewer effects" set how much glitter a hit draws —
    // never the damage, the physics or the result.
    this._effects.setDetail({ quality: reduced ? 'low' : q, scale: reduced ? 0.5 : q === 'low' ? 0.6 : q === 'high' ? 1.25 : 1, lights: !reduced && q !== 'low', deform: reduced || q === 'low' ? 'low' : q === 'high' ? 'high' : 'balanced' })
    this._effects.setClock(() => (this._director.buffer ? this._director.now : null))
    // Weapons draw as their own model only: no motion trail or sweep overlay
    // (the old MotionTrails ribbon read as a white disc on every spinner).
    const meshes = []
    for (const r of this._robots) {
      for (const rig of contactWeapons.rigs(r.id)) for (const p of rig.moving) if (p.mesh) meshes.push(p.mesh)
      for (const mv of r.movers) meshes.push(mv.mesh)
      meshes.push(...this._effects.trackedMeshes(r.id))
    }
    this._cineWant = this._finalWant = null
    if (this._player) { this._director.clear(); return }       // watching a saved replay: nothing to record
    this._director.begin({
      robots: this._robots.map(r => ({ id: r.id, root: r.movers[0]?.mesh, radius: r.radius || 2, height: (r.half?.y || 1) * 2 })),
      meshes, effects: this._effects, camera: arenaCameraManager, plan: this.plan,
      reducedMotion: !!fx.reducedMotion,
      onEvent: (e) => this._onCineEvent(e),
      onState: (st) => useCombatStore.getState().sync({ cinematic: st }),
    })
    this._effects.onImpact((e) => this._onCineEvent(this._director.note(e)))
  }

  /** Every graded moment: a title if it earned one, a replay if it earned one. */
  _onCineEvent(e) {
    if (!e) return
    if (e.type === 'land') this._effects.onLanding(e.targetId, e.point, e.speed)
    if (e.type === 'pit') arenaAudio.play('pit_fall', { minGap: 0.5 })
    const store = useCombatStore.getState()
    if (e.title && (e.rank ?? 0) >= CINEMATIC.replayMinRank && performance.now() - (store.impactTitle?.at || 0) > 1500) {
      store.sync({ impactTitle: { text: e.title, at: performance.now() } })
    }
    // A local match only: online, nobody can be made to stop and watch while
    // the other player keeps fighting. The moment is still in the recording,
    // and the winning one is replayed for both when the match is over.
    const fx = useGameStore.getState().fx
    if (this._net || !this._active || fx?.cinematics === false || this._cineWant || store.status !== 'fighting') return
    if (!this._director.canReplay(e)) return
    this._cineWant = { evt: e, at: e.t + CINEMATIC.critical.after * 0.8 }   // let the reaction be recorded first
  }

  _startCritical(evt) {
    if (!this._active || this._net || this._paused || useCombatStore.getState().status !== 'fighting') return
    this._cineAt = performance.now()
    this._releaseInput()
    arenaAudio.stopMove(); arenaAudio.releaseAll()
    // The match is held still underneath: no input, no AI, no physics, no clock.
    this._director.playCritical(evt, () => {
      this._pausedFor += performance.now() - this._cineAt
      this._last = performance.now()
      this._releaseInput()
    })
  }

  _stepCinematic() {
    const now = performance.now()
    let dt = (now - this._last) / 1000
    this._last = now
    if (dt <= 0) return
    if (dt > 0.05) dt = 0.05
    this._director.step(dt)
    arenaCameraManager.update(dt)
    arenaEnvironment.update(sceneManager.camera)
    sceneManager.requestRender()
  }

  /** A weapon was just destroyed (not merely unpowered): its failure, and the moment. */
  _onWeaponBroken(robotId, w) {
    const a = this._actors[robotId]
    if (!a || a.state === 'destroyed' || a.powerDown || (w.health ?? 0) > 0.001) return
    const rig = contactWeapons.rigs(robotId).find(r => r.slot === w.slot)
    const mesh = rig?.moving.find(p => p.mesh && p.mesh.visible)?.mesh || rig?.moving[0]?.mesh
    this._effects.onWeaponBroken(robotId, mesh)
    const P = mesh?.getWorldPosition(new THREE.Vector3())
    const last = this._director.lastHitOn(robotId)
    this._onCineEvent(this._director.note({
      type: 'hit', targetId: robotId, attackerId: last?.attackerId ?? null, family: last?.family ?? null,
      rank: rankOf('destructive'), level: 'destructive', title: 'WEAPON BROKEN!', weaponBroke: true,
      point: P ? { x: P.x, y: P.y, z: P.z } : last?.point, normal: { x: 0, y: 1, z: 0 }, dir: last?.dir,
    }))
  }

  /**
   * After the bell: if the match was won by a blow or a fall, wait a moment so
   * the aftermath is recorded too, then replay it. Returns false when there is
   * nothing to replay (time, judges, a forfeit, replays turned off).
   */
  _scheduleFinalReplay(method, winner) {
    const key = /PIT|RING/.test(method || '') ? 'pit' : /KNOCKOUT/.test(method || '') ? 'knockout' : null
    const loser = winner ? this._robots.find(r => r.id !== winner.id) : null
    if (!key || !winner || !loser || this._player || useGameStore.getState().fx?.cinematics === false || !this._director.buffer) return false
    if (this._director.playing) this._director.skip()       // a critical replay gives way to the final one
    this._cineWant = null
    this._finalWant = { at: this._director.now + (key === 'pit' ? 1.6 : 2.2), key, winner, loser, title: key === 'pit' ? 'PIT ELIMINATION!' : 'KNOCKOUT!' }
    useCombatStore.getState().sync({ cinematic: { kind: 'pending' } })
    return true
  }

  _checkFinalReplay() {
    const W = this._finalWant
    if (!W || this._director.now < W.at) return
    this._finalWant = null
    const B = this._director.buffer
    const d = B && pickDecisive(B.events, { winnerId: W.winner.id, loserId: W.loser.id, method: W.key, start: B.start, end: B.end })
    const ok = d && this._director.playFinal(d, { winnerId: W.winner.id, loserId: W.loser.id, title: W.title }, () => this._revealWinner(W.winner))
    this.lastFinal = d ? { kind: d.kind, focusT: d.focusT, cause: d.cause?.type ?? null, attackerId: d.cause?.attackerId ?? null, played: !!ok } : { kind: W.key, played: false }
    if (!ok) { useCombatStore.getState().sync({ cinematic: null }); this._revealWinner(W.winner) }
  }

  /** The winner, as it is now (dents, missing parts and all), then the result. */
  _revealWinner(winner) {
    useCombatStore.getState().sync({ cinematic: null })
    if (!winner || useGameStore.getState().fx?.reducedMotion || !this.plan) return
    const b = (physicsManager.getBody(winner.bodyId) || winner.body)?.translation?.()
    if (b) arenaCameraManager.cinematic({ x: b.x * 0.8, y: 1.5, z: b.z * 0.8, radius: 9 + Math.max(...this.plan.robots.map(r => r.l)), height: 4 + Math.max(...this.plan.robots.map(r => r.l)) * 0.5 })
  }

  /** Skip whatever replay is showing (or about to). The result never changes. */
  skipCinematic() {
    if (this._director.playing) { this._director.skip(); return }
    if (this._finalWant) { const w = this._finalWant; this._finalWant = null; this._revealWinner(w.winner) }
  }

  /** Developer view of the replay system (hidden from players). */
  cinematicStats() {
    return { director: this._director.stats(), effects: this._effects.stats(), lastImpact: this._effects.lastImpact, lastFinal: this.lastFinal ?? null }
  }

  /**
   * Developer preview: draw an impact of a family and severity on the enemy,
   * with no damage, no impulse and no event — to judge how it looks.
   */
  previewImpact({ family = 'spinner-v', rank = 3 } = {}) {
    const r = this._robots.find(x => x.id === this._enemyId) || this._robots[1]
    const b = r && (physicsManager.getBody(r.bodyId) || r.body)?.translation?.()
    if (!b) return false
    this._effects.replayImpact({ type: 'hit', family, rank, frac: 0.1, point: { x: b.x, y: b.y + 0.5, z: b.z }, normal: { x: 0, y: 0.3, z: -1 }, dir: { x: 0, y: 0, z: 1 } })
    return true
  }

  /**
   * Dev only: preview battle damage on a robot under the arena lights, with no
   * gameplay effect. kind: 'scratch' | 'dent' | 'crack' | 'pit' | 'soot' |
   * 'particles'; severity 0..1; side: where on the robot ('front' | 'back' |
   * 'left' | 'right' | 'top'), in the robot's own frame; who: 'enemy' | 'player'.
   * Start a practice match with the material to see (startArena(..., {practice:{material}})).
   */
  previewDamage({ kind = 'crack', severity = 0.5, side = 'front', who = 'enemy', offset = [0, 0] } = {}) {
    const r = who === 'player' ? this._robots.find(x => x.id === this._playerId) : (this._robots.find(x => x.id === this._enemyId) || this._robots[1])
    const body = r && (physicsManager.getBody(r.bodyId) || r.body)
    if (!body) return null
    const tr = body.translation(), ro = body.rotation()
    const q = new THREE.Quaternion(ro.x, ro.y, ro.z, ro.w)
    const SIDES = { front: [0, 0, 1], back: [0, 0, -1], left: [1, 0, 0], right: [-1, 0, 0], top: [0, 1, 0] }
    const out = new THREE.Vector3(...(SIDES[side] || SIDES.front)).applyQuaternion(q)
    const across = new THREE.Vector3(0, 1, 0).cross(out); if (across.lengthSq() < 1e-4) across.set(1, 0, 0).applyQuaternion(q); across.normalize()
    const up = new THREE.Vector3().crossVectors(out, across).normalize()
    const centre = new THREE.Vector3(tr.x, tr.y, tr.z).addScaledVector(across, offset[0]).addScaledVector(up, offset[1])
    const view = this._effects?._damage
    const loc = view?.locate(r.id, centre.clone().addScaledVector(out, (r.radius || 3) * 2), out.clone().negate())
    if (!loc?.surface) return null
    if (kind === 'particles') {
      this._effects.replayImpact({ type: 'hit', family: 'spinner-v', rank: Math.round(1 + severity * 3), frac: 0.02 + severity * 0.2, point: loc.point, normal: loc.normal, dir: out.clone().negate() })
      return { part: loc.part.name }
    }
    const travel = across.clone().addScaledVector(out, -0.3).normalize()
    const f = view.deform.preview(loc.part, kind, loc.point, loc.normal, kind === 'scratch' ? travel : out.clone().negate(), severity, view.now())
    view.deform.update(view.now())
    return f ? { part: loc.part.name, material: loc.part.material, point: loc.point.toArray() } : null
  }

  /** Dev only: hide (true) / show (false) every dent and surface mark — compare damaged with undamaged. */
  compareDamage(hidden = true) { this._effects?._damage?.deform.setHidden(hidden); return !!hidden }

  // Compute a subtle VISUAL-ONLY chassis lean from motion: acceleration lean
  // (nose dips accelerating, rocks back braking), turn/lateral weight-shift (bank
  // into turns), and a gentle suspension bob while moving. Never touches physics
  // (the body stays yaw-locked upright) or weapon aim — purely how the robot reads.
  _updateLean(r, body, dt) {
    const rot = body.rotation()
    this._q.set(rot.x, rot.y, rot.z, rot.w)
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this._q)
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this._q)
    const v = body.linvel()
    const w = body.angvel().y
    if (!r._prevVel) r._prevVel = new THREE.Vector3(v.x, v.y, v.z)
    const ax = (v.x - r._prevVel.x) / dt, az = (v.z - r._prevVel.z) / dt
    r._prevVel.set(v.x, v.y, v.z)
    const fwdAccel = ax * fwd.x + az * fwd.z          // + accelerating, − braking
    const latAccel = ax * right.x + az * right.z      // sideways shove
    const speed = Math.hypot(v.x, v.z)
    // Angle limits shrink for big robots so the nose / sides never dip more than
    // ~0.15 su (the lean pivots on the body centre; 0.08 rad on a 12 su-long
    // robot would sink its nose ~0.5 su into the floor).
    const halfL = Math.max(0.5, (r.size?.z ?? 2) / 2), halfW = Math.max(0.5, (r.size?.x ?? 2) / 2)
    // A robot with a contact weapon is drawn exactly where it is solid.
    const still = contactWeapons.has(r.id)
    const maxPitch = still ? 0 : Math.min(0.08, 0.15 / halfL), maxRoll = still ? 0 : Math.min(0.10, 0.15 / halfW)
    const targetPitch = THREE.MathUtils.clamp(-fwdAccel * 0.010, -maxPitch, maxPitch)
    const targetRoll  = THREE.MathUtils.clamp(w * 0.045 + latAccel * 0.005, -maxRoll, maxRoll)
    r._bobT = (r._bobT || 0) + dt * (7 + speed * 0.5)
    const targetBob = (still ? 0 : 1) * Math.sin(r._bobT) * 0.05 * Math.min(1, speed / 10)
    if (!r._lean) { r._lean = { pitch: 0, roll: 0, bob: 0 }; r._leanState = { pitch: { v: 0 }, roll: { v: 0 }, bob: { v: 0 } } }
    r._lean.pitch = smoothDampScalar(r._lean.pitch, targetPitch, r._leanState.pitch, 0.12, dt)
    r._lean.roll  = smoothDampScalar(r._lean.roll,  targetRoll,  r._leanState.roll,  0.12, dt)
    r._lean.bob   = smoothDampScalar(r._lean.bob,   targetBob,   r._leanState.bob,   0.05, dt)
  }

  // Rigidly place every captured part from the body's pose (+ subtle visual lean/bob).
  _applyMesh(r, body) {
    this._poseMeshes(r, body.translation(), body.rotation())
  }

  /**
   * Place a robot's parts from a position + rotation. Split out of _applyMesh so
   * replay playback can pose the same robot from a recorded frame, with no
   * physics body behind it, and get identical results.
   */
  _poseMeshes(r, P, rot) {
    this._q.set(rot.x, rot.y, rot.z, rot.w)
    const lean = r._lean
    let q = this._q, bob = 0
    if (lean && (lean.pitch || lean.roll || lean.bob)) {
      const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(lean.pitch, 0, lean.roll, 'XYZ'))
      q = this._q.clone().multiply(tilt)
      bob = lean.bob
    }
    for (const mv of r.movers) {
      const p = mv.off.clone().applyQuaternion(q)
      mv.mesh.position.set(P.x + p.x, P.y + bob + p.y, P.z + p.z)
      mv.mesh.quaternion.copy(q).multiply(mv.quat0)
      if (mv.aim) mv.mesh.quaternion.multiply(mv.aim.aimQ)   // mouse-aim swivel on the mount
      // Scale every frame too: an editor store sync (e.g. the selection clear at
      // match start) re-applies design transforms to all meshes.
      if (mv.scale0) mv.mesh.scale.copy(mv.scale0)
    }
    contactWeapons.pose(r)
  }

  // ── Input ───────────────────────────────────────────────────────────────────
  // The player drives with WASD (movement only — mouse never rotates the robot)
  // and attacks with the mouse: LMB = primary weapon, RMB = secondary. Camera-mode
  // hotkeys (F1–F4) + free-orbit look are owned by ArenaCameraManager.
  _bindKeys() {
    const base = battleKeys(useGameStore.getState().controls)
    this._activeKeys = new Set(Object.values(base).map(normKey))
    this._keys.clear()
    this._mouse.primary = this._mouse.secondary = false
    this._onKeyDown = (e) => {
      // During a replay, Esc / Space / Enter skip it and nothing else is read.
      if (this._director.playing || this._finalWant) {
        if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') { e.preventDefault(); this.skipCinematic() }
        return
      }
      if (e.key === 'Escape') { if (this._active && !e.repeat) { e.preventDefault(); this.togglePause() } return }
      // B — Broadcast View. Skipped if the player has bound `b` to driving:
      // their own keybinding always wins over a convenience hotkey.
      if ((e.key === 'b' || e.key === 'B') && !e.repeat && !this._activeKeys.has('b')) {
        e.preventDefault(); this.toggleBroadcast(); return
      }
      if (this._paused) return
      if (e.target?.closest?.('input, textarea, select, [contenteditable]')) return
      if (this._introEnd) { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); this.skipIntro() } return }
      if (this._weaponKey(e)) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (this._activeKeys.has(k)) { this._keys.add(k); e.preventDefault() }
    }
    this._onKeyUp = (e) => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      this._keys.delete(k)
      this._releaseAction(k)
    }
    // Mouse attacks. Ignore clicks that land on HUD buttons (e.g. Exit).
    this._onMouseDown = (e) => {
      if (this._paused || e.target?.closest?.('button, select, input, a, [data-hud-ui]')) return
      if (this._introEnd) { this.skipIntro(); return }
      if (e.button === 0 && !this._playerRobot()?.weapons.length && contactWeapons.has(this._playerId)) { this._pressAction('mouse', battleKeys(useGameStore.getState().controls).A); return }
      if (e.button === 0) this._mouse.primary = true
      else if (e.button === 2) this._mouse.secondary = true
    }
    // Focus loss (alt-tab, tab switch, devtools) → nothing stays held down.
    this._onBlur = () => this._releaseInput()
    this._onVis = () => { if (document.hidden) this._releaseInput() }
    this._onMouseUp = (e) => {
      if (e.button === 0) { this._mouse.primary = false; this._releaseAction('mouse') }
      else if (e.button === 2) this._mouse.secondary = false
    }
    this._onContext = (e) => e.preventDefault()   // RMB is the secondary attack, not a menu
    // Mouse aim: the crosshair IS the pointer (visible-cursor model — the mouse
    // never steers the robot or the chase camera; F3 orbit reads movementX/Y).
    this._pointer.has = false
    this._aiming = false
    this._onPointerMove = (e) => { this._pointer.x = e.clientX; this._pointer.y = e.clientY; this._pointer.has = true }
    window.addEventListener('pointermove', this._onPointerMove)
    window.addEventListener('keydown', this._onKeyDown)
    window.addEventListener('keyup', this._onKeyUp)
    window.addEventListener('mousedown', this._onMouseDown)
    window.addEventListener('mouseup', this._onMouseUp)
    window.addEventListener('contextmenu', this._onContext)
    window.addEventListener('blur', this._onBlur)
    document.addEventListener('visibilitychange', this._onVis)
  }

  _releaseInput() {
    this._keys.clear()
    this._mouse.primary = this._mouse.secondary = false
    for (const k of [...(this._heldActions?.keys() || [])]) this._releaseAction(k)
  }

  // ── Weapon controls ───────────────────────────────────────────────────────
  /** The player's weapons in slot order: contact weapons, then the guns. */
  mountedSlots() {
    const out = contactWeapons.rigs(this._playerId).map(r => ({ slot: r.slot, weaponId: r.weaponId, name: r.name }))
    const guns = this._playerRobot()?.weapons || []
    if (guns.length) out.push({ slot: out.length, weaponId: null, name: guns.length > 1 ? 'Guns' : 'Gun', gun: true })
    return out
  }

  selectSlot(i) {
    const m = this.mountedSlots()
    if (!m[i]) return false
    this._slot = i
    useCombatStore.getState().sync({ weaponSlot: i })
    return true
  }

  /** One entry point for a button on screen. */
  weaponAction(slot, actionId, phase = 'press') {
    if (!this._active || this._paused || this._introEnd) return false
    const w = this.mountedSlots()[slot]
    if (!w) return false
    if (w.gun) { this._mouse.primary = phase === 'press'; return true }
    const action = CONTACT_WEAPONS[w.weaponId].actions.find(a => a.id === actionId)
    if (action && this._net) {
      this._net.sendAction?.({ slot, action: actionId, phase, mode: modeFor(useGameStore.getState().controls, w.weaponId, action) })
      return true
    }
    return !!action && contactWeapons.do(this._playerId, slot, actionId, phase, modeFor(useGameStore.getState().controls, w.weaponId, action))
  }

  _pressAction(holder, key) {
    const hits = actionsForKey(useGameStore.getState().controls, key, this.mountedSlots().filter(m => !m.gun), this._slot)
    for (const { weapon, action } of hits) this.weaponAction(weapon.slot, action.id, 'press')
    if (hits.length) this._heldActions.set(holder, hits)
    return hits.length > 0
  }

  _releaseAction(holder) {
    const hits = this._heldActions?.get(holder)
    if (!hits) return
    this._heldActions.delete(holder)
    for (const { weapon, action } of hits) this.weaponAction(weapon.slot, action.id, 'release')
  }

  // A key press that belongs to the weapons / camera. true = dealt with.
  _weaponKey(e) {
    const k = normKey(e.key)
    if (e.ctrlKey || e.metaKey || e.altKey) return false
    const keys = battleKeys(useGameStore.getState().controls)
    if (/^[1-4]$/.test(k)) { if (!e.repeat) this.selectSlot(+k - 1); e.preventDefault(); return true }
    if (k === normKey(keys.camera)) { if (!e.repeat) arenaCameraManager.cycle(); e.preventDefault(); return true }
    if (e.repeat && this._heldActions.has(k)) { e.preventDefault(); return true }
    if (this._pressAction(k, k)) { e.preventDefault(); return true }
    return false
  }

  _readPlayerInput() {
    const c = battleKeys(useGameStore.getState().controls)
    // The main attack key also fires guns, when guns are the selected weapon.
    const gunKey = this.mountedSlots()[this._slot]?.gun
    const has = (k) => this._keys.has(k)
    return {
      fwd:  (has(c.up) ? 1 : 0) - (has(c.down) ? 1 : 0),
      turn: (has(c.right) ? 1 : 0) - (has(c.left) ? 1 : 0),
      primary: this._mouse.primary || (gunKey && has(c.A)),
      secondary: this._mouse.secondary,
      // Self-right. Held rather than tapped: the cooldown in _selfFlip is what
      // rations it, so leaning on the key just retries at the allowed rate
      // instead of demanding frame-perfect presses while upside down.
      flip: has(normKey(c.recover)),
    }
  }

  // ── Arena: physics boundary (here) + the venue visuals (ArenaEnvironment) ──
  // The collision footprint is the match's plan: a ±half floor and four static
  // wall boxes. Everything visual — floor finish, enclosure, towers, stands,
  // hall, lights — is ArenaEnvironment, built on exactly that footprint and
  // never part of physics.
  _buildArena() {
    this._clearArena()
    const { half: H, wallH, wallT, pitSize, pitInner, pits } = this.plan
    sceneManager.setArenaShadows({ half: H, height: Math.max(3, ...this.plan.robots.map(r => r.h)) })
    const walls = [
      { x: 0, z: -H, sx: H * 2, sz: wallT },
      { x: 0, z:  H, sx: H * 2, sz: wallT },
      { x: -H, z: 0, sx: wallT, sz: H * 2 },
      { x:  H, z: 0, sx: wallT, sz: H * 2 },
    ]
    this._wallIds = []
    walls.forEach((w, i) => {
      const wid = `arena_wall_${i}`
      physicsManager.createStaticObstacle(wid, { x: w.x, y: wallH / 2, z: w.z }, { x: w.sx / 2, y: wallH / 2, z: w.sz / 2 }, GROUPS.wall)
      this._wallIds.push(wid)
    })

    // The fighting floor. The app's shared 200x200 ground has no holes in it and
    // is used by every other mode, so it is switched OFF for the match and the
    // arena lays its own floor: three butted slabs leaving the four corners open
    // (arenaLayout.js), plus a catch floor far below so a robot that goes down a
    // pit lands instead of falling forever.
    physicsManager.setGroundEnabled(false)
    this._groundWasOn = true
    // No pits: one solid floor, corners and all — no holes, nothing hidden.
    for (const slab of pits ? [...floorSlabs(H, pitInner), catchSlab(H, this.plan.catchY)] : [solidFloor(H)]) {
      physicsManager.createStaticObstacle(slab.id, slab.center, slab.half, GROUPS.floor)
      this._wallIds.push(slab.id)
    }

    arenaEnvironment.build({
      scene: sceneManager.scene, renderer: sceneManager.renderer, camera: sceneManager.camera, grid: sceneManager.grid, axes: sceneManager.axes,
      half: H, wallH, wallT, pitSize, pitInner, pits, pitDepth: Math.max(16, -this.plan.catchY * 0.8), spawns: this.plan.spawns, robots: this.plan.robots,
      theme: arenaTheme(),   // looks only — the physics above is identical for every theme
    })
    this._arena = arenaEnvironment.group
  }

  _clearReplay() { this._player = null; this._replayName = null; useCombatStore.getState().sync({ replay: null }) }

  _clearArena() {
    for (const wid of this._wallIds) physicsManager.removeBody(wid)
    this._wallIds = []
    // Hand the shared floor back exactly as it was — every other mode needs it.
    if (this._groundWasOn) { physicsManager.setGroundEnabled(true); this._groundWasOn = false }
    arenaEnvironment.dispose()          // frees geometry/materials/textures, restores background/fog/grid
    this._arena = null
  }

  _hideNonCombatants() {
    const keep = new Set()
    for (const r of this._robots) for (const mv of r.movers) keep.add(mv.mesh)
    const isKept = (m) => { let n = m; while (n) { if (keep.has(n)) return true; n = n.parent } return false }
    this._hidden = []
    for (const m of objectManager.getAllMeshes()) {
      if (m.userData.isArena || isKept(m)) continue
      if (m.visible) { this._hidden.push(m); m.visible = false }
    }
  }

  _saveOrig(ids) {
    this._orig = {}
    for (const id of ids) {
      // A part riding a motor shaft (wheel) is a Three child of the rotor and is
      // never moved by the arena (it follows its motor) — and its store position
      // is WORLD while its mesh transform is ROTOR-LOCAL, so it must not be
      // "restored" from the store either.
      if (objectManager.attachedObjects.has(id)) continue
      const o = useSceneStore.getState().objects.find(x => x.id === id)
      const mesh = objectManager.getMesh(id)
      if (!o) continue
      if (mesh && mesh.parent === sceneManager.scene) {
        // Mesh pose = the canonical (bond-propagated) pose; the store can lag it
        // by a frame (e.g. a simulation exit baked its last pose there).
        this._orig[id] = { position: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z }, rotation: { x: mesh.rotation.x, y: mesh.rotation.y, z: mesh.rotation.z }, scale: { x: mesh.scale.x, y: mesh.scale.y, z: mesh.scale.z } }
      } else this._orig[id] = { position: { ...o.position }, rotation: { ...o.rotation }, scale: o.scale ? { ...o.scale } : null }
    }
  }

  // ── Teardown ────────────────────────────────────────────────────────────────
  stop() {
    this._active = false
    this._wpnStage = {}
    // Give the editor its own gravity back.
    if (this._gravityWas) { try { physicsManager.world.gravity = this._gravityWas } catch { /* read-only build */ } this._gravityWas = null }
    this._noseMark(false)
    sceneManager.setArenaShadows(null)
    this._over = false
    this._aftermath = false
    this._clearReplay()
    this._recorder = null
    window.removeEventListener('keydown', this._onKeyDown)
    window.removeEventListener('keyup', this._onKeyUp)
    window.removeEventListener('mousedown', this._onMouseDown)
    window.removeEventListener('mouseup', this._onMouseUp)
    window.removeEventListener('contextmenu', this._onContext)
    window.removeEventListener('blur', this._onBlur)
    document.removeEventListener('visibilitychange', this._onVis)
    window.removeEventListener('pointermove', this._onPointerMove)
    this._onPointerMove = null
    this._setCursorHidden(false)
    this._aimMeshes = null; this._meshOwner = null
    this.aimPoint = null; this.aimTargetId = null
    this._releaseInput()
    this._paused = false
    // Broadcast View never outlives the match it was turned on for.
    this._broadcast = false
    this.aim.visible = false; this.aim.impactVisible = false
    // An instant replay puts its meshes back before the editor's are restored.
    this._director.clear()
    this._cineWant = this._finalWant = null
    arenaCameraManager.cinematic(null)
    // Restore the shared camera + tear down arena camera/effects/audio.
    arenaCameraManager.stop()
    this._effects.clear()
    this._sense = null
    arenaAudio.clear()
    this._introEnd = 0
    contactWeapons.clear()
    physicsDebug.clear()
    weaponManager.clear()
    projectileManager.clear()
    explosionSystem.clear()
    for (const r of this._robots) physicsManager.removeBody(r.bodyId)
    physicsManager.setGravity(-9.80665)        // back to the editor's (cm) gravity
    this._clearArena()
    if (this._hidden) { this._hidden.forEach(m => { m.visible = true }); this._hidden = null }
    // Restore original transforms.
    for (const [id, t] of Object.entries(this._orig)) {
      const mesh = objectManager.getMesh(id)
      if (mesh) {
        mesh.position.set(t.position.x, t.position.y, t.position.z); mesh.rotation.set(t.rotation.x, t.rotation.y, t.rotation.z)
        if (t.scale) mesh.scale.set(t.scale.x, t.scale.y, t.scale.z)
      }
      // The arena only ever moves MESHES; the store (the saved design) is never
      // written by a battle — restoring the mesh pose is the whole job.
    }
    this._orig = {}
    this._robots = []
    this._actors = {}
    this._hitClock = {}
    this._met.clear()
    this._falls.clear()
    this._owed = 0
    physicsManager.clearViews()
    this._stats = {}
    damageManager.reset()
    // The stock opponent only ever existed for this match.
    if (this._stockIds) { removeStockOpponent(this._stockIds); this._stockIds = null }
    useCombatStore.getState().reset()
    this._oppIds = null
    const net = this._net
    if (net) { this.setNetMode(null); net.onStop?.() }
  }
}

// Each part as a box in the robot's frame, and what it is bolted to.
function partBoxes(m, mid) {
  const inv = new THREE.Matrix4().makeRotationFromQuaternion(m.invQ).multiply(new THREE.Matrix4().makeTranslation(-mid.x, -mid.y, -mid.z))
  const bonds = useRigidStore.getState().getBonds(), out = []
  for (const mesh of m.memberMeshes) {
    const id = mesh.userData.id, b = new THREE.Box3()
    expandByRobust(b, mesh, inv)
    if (!id || b.isEmpty()) continue
    const c = b.getCenter(new THREE.Vector3()), h = b.getSize(new THREE.Vector3()).multiplyScalar(0.5)
    out.push({ id, c: { x: c.x, y: c.y, z: c.z }, h: { x: h.x, y: h.y, z: h.z }, parent: bonds.find(x => x.childId === id)?.parentId ?? null, wheel: mesh.userData.rotorGroup?.children?.length > 0 })
  }
  return out
}

// HUD-facing snapshot of a runtime actor (drops private _ fields).
function makeActorSnapshot(a) {
  return {
    id: a.id, name: a.name, team: a.team, class: a.class,
    armor: a.armor, armorMax: a.armorMax,
    core: a.core, coreMax: a.coreMax,
    heat: a.heat, heatMax: a.heatMax,
    stability: a.stability, stabilityMax: a.stabilityMax,
    staggered: !!a.staggered, overheated: !!a.overheated,
    state: a.state, effects: [],
  }
}

export const combatManager = new CombatManager()

if (import.meta.env?.DEV && typeof window !== 'undefined') { window.__combat = combatManager; window.__damage = damageManager; window.__arenaCam = arenaCameraManager; window.__gameStore = useGameStore }
