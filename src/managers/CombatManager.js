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
import { weaponForType, isWeaponType } from '../combat/weaponRegistry.js'
import { armorProfile, sideOfHit, SIDES } from '../combat/armorSides.js'
import { computeMassProperties, comHeightFraction, stanceRatio } from '../combat/massProperties.js'
import { floorSlabs, catchSlab, isRingOut, overPit, PIT_SIZE, PIT_INNER } from '../combat/arenaLayout.js'
import { judgeScore, makeTelemetry } from '../combat/judge.js'
import { combatRandom, newSeed } from '../combat/rng.js'
import { BattleAnalytics, engineeringTips } from '../combat/BattleAnalytics.js'
import { ReplayRecorder, ReplayPlayer } from '../combat/replay.js'
import { storageManager } from './StorageManager.js'
import { trackEvent } from '../utils/utmTracking.js'
import { arenaCameraManager } from './arena/ArenaCameraManager.js'
import { arenaEnvironment } from './arena/ArenaEnvironment.js'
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
const MAX_SPEED  = 16      // su/s top speed
const ACCEL_GAIN = 0.62    // fraction of velocity error corrected per frame (responsive, weighty)
const TURN_RATE  = 5.0     // rad/s target yaw rate at full turn (fallback; per-robot stat overrides)
const TURN_GAIN  = 0.9     // steering responsiveness — how hard we drive toward the target yaw rate
// Forward/reverse speed. Kept IDENTICAL for balanced testing (retreat as fast as advance).
// Both multiply the same maxSpeed; tune REVERSE_SCALE down later for real "backpedal" feel.
const REVERSE_SCALE = 1.0
const ARENA_HALF = 26      // half-width of the square arena (walls at ±26)
const SPAWN_X    = 12      // robots spawn at ±SPAWN_X

const IMPACT_MIN = 6       // min closing speed (su/s) to deal ram damage
const IMPACT_K   = 1.1     // damage per (su/s) of closing speed above the floor
const HIT_CD     = 0.4     // seconds between ram-damage events per pair
// Reference reduced mass for ram damage: a pair of ~8 kg robots (the medium /
// heavy boundary in CombatStats), which is what the old speed-only formula was
// tuned against. The ratio is clamped so a pair of featherweights still bump
// for something and a pair of heavyweights cannot one-shot.
// ── Match rules ──────────────────────────────────────────────────────────────
const MATCH_SECONDS = 180    // 3:00 — a round, after which the judges decide
const KO_SECONDS    = 10     // immobile or powerless this long = knocked out
const KO_MOVE       = 1.2    // su/s below which a robot counts as not moving
const CENTRE_R      = 10     // su — "holding the middle" for control points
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
const TIP_ANGLE      = 1.05   // rad (~60°) past which the robot is "going over"
// ms between parts-status pushes to the HUD (4 Hz). A component's condition
// changes on a human timescale; the diagram does not need frame accuracy.
const PARTS_HZ_MS   = 250
const OVER_ANGLE     = 1.92   // rad (~110°) — on its side or roof; assist stops
// Self-flip: a hard torque impulse about the robot's own forward axis, gated by
// a cooldown and by still having power. It is a chance to recover, not a reset.
const FLIP_COOLDOWN  = 3.2    // s between attempts
const FLIP_IMPULSE   = 42     // × inertia, about the roll axis
const FLIP_HOP       = 26     // upward impulse × mass, to unstick it from the floor

class CombatManager {
  constructor() {
    this._robots = []          // [{ id, name, team, bodyId, movers[], radius, mass }]
    this._actors = {}          // id -> runtime actor (armor/core/heat/stability/state)
    this._orig   = {}          // id -> saved transform (restore on stop)
    this._hidden = null        // meshes hidden during the match
    this._arena  = null        // visual arena group
    this._wallIds = []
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
    this._ai = new ArenaAIController()
    this._config = null        // { ids, difficulty, stock } — what startArena was asked for (rematch)
    this._stockIds = null      // transient stock-opponent part ids (removed on stop)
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
    this._config = { ids: [...ids], difficulty: opts.difficulty || 'normal', stock, opponentData: fileOpp, practice: this._practice }
    trackEvent('arena_started', { robots: ids.length + (stock ? 1 : 0), difficulty: this._config.difficulty, stock })
    useCombatStore.getState().sync({ practice: opts.practice || null, arenaActive: true, status: 'loading', message: '', winnerTeam: null, difficulty: this._config.difficulty, result: null, paused: false, elapsed: 0, notices: [] })
    const token = this._startToken = (this._startToken || 0) + 1
    Promise.resolve()
      .then(() => physicsManager.init())
      .then(async () => {
        if (this._practice) {
          const so = await spawnStockOpponent(dummySpec(this._practice))
          this._stockIds = so.ids; ids = [ids[0], so.rootId]
        }
        else if (stock) { const so = await spawnStockOpponent('brawler'); this._stockIds = so.ids; ids = [ids[0], so.rootId] }
        else if (fileOpp) { const so = await spawnOpponentFromProject(fileOpp); this._stockIds = so.ids; ids = [ids[0], so.rootId] }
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
    // Carry `practice` too, or repairing the dummy drops you out of the test
    // arena and into nothing — a single robot is not a valid normal match.
    this.startArena(cfg.ids, { difficulty: cfg.difficulty, stock: cfg.stock, opponentData: cfg.opponentData, practice: cfg.practice })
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
    if (next) { this._pauseAt = performance.now(); arenaAudio.stopMove() }
    else { this._pausedFor += performance.now() - this._pauseAt; this._last = performance.now() }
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
    this._buildArena()

    this._robots = []
    this._actors = {}
    const n = ids.length
    // Measure every robot as built (unscaled editor pose), then size the AI
    // opponent(s) to the player's robot — the player is never scaled. One
    // uniform factor per AI, applied once at capture; stop() restores it, so a
    // restart re-measures the original and never compounds.
    const measured = ids.map(id => this._measureRobot(id))
    const pSize = measured[0]?.box.getSize(new THREE.Vector3())
    const scales = ids.map((id, i) => (i === 0 || !measured[i] || !pSize) ? 1 : aiScaleFor(pSize, measured[i].box.getSize(new THREE.Vector3())))
    // Spawn far enough apart for the (scaled) footprints, inside the walls.
    const radius = (i) => { const m = measured[i]; if (!m) return 1.5; const sz = m.box.getSize(new THREE.Vector3()).multiplyScalar(scales[i]); return Math.max(sz.x, sz.z) / 2 }
    const rMax = Math.max(...ids.map((_, i) => radius(i)))
    const spawnR = Math.min(Math.max(SPAWN_X, (n === 2 ? (radius(0) + radius(1)) / 2 : rMax) + 3), Math.max(2, ARENA_HALF - rMax - 1))
    ids.forEach((id, i) => {
      const startX = n === 2 ? (i === 0 ? -spawnR : spawnR)
                             : Math.cos((i / n) * Math.PI * 2) * spawnR
      const startZ = n === 2 ? 0 : Math.sin((i / n) * Math.PI * 2) * spawnR
      const robot = this._captureRobot(id, startX, startZ, scales[i], measured[i])
      if (!robot) return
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
        if (result.destroyed) { this._effects.onDestroyed(id); this._checkWin() }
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
      playerRobot: this._robots[0],
    })
    this._effects.configure({
      scene: sceneManager.scene, camera: sceneManager.camera,
      canvas: sceneManager.renderer?.domElement, shake: arenaCameraManager.shake,
      getRobot: (id) => this._robots.find(r => r.id === id),
      getActor: (id) => this._actors[id], playerId: this._playerId, robots: this._robots,
      onDetach: (robotId, mesh, part) => this._onPartDetached(robotId, mesh, part),
      onWrecked: (robotId, part) => this._onPartWrecked(robotId, part),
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
      status: 'fighting', actors, message: '',
      playerId: this._playerId, enemyId: this._enemyId, cameraMode: arenaCameraManager.mode,
    })

    this._attachReplay()          // if this start was a replay, take the wheel

    this._last = performance.now()
    this._startAt = this._last
    this._pausedFor = 0
    this._paused = false
    this._over = false
    this._active = true
  }


  // A part was physically torn off a robot (RobotDamageView → its own rigid body).
  // It stops riding the chassis, and a lost weapon can no longer fire.
  /** Seconds of fighting so far — the timestamp every report entry carries. */
  _matchSeconds() { return Math.max(0, (performance.now() - this._startAt - this._pausedFor) / 1000) }

  _onPartDetached(robotId, mesh, part = null) {
    this._analytics?.onPartDetached(robotId, part, this._matchSeconds())
    const r = this._robots.find(x => x.id === robotId)
    if (!r) return
    const i = r.movers.findIndex(mv => mv.mesh === mesh)
    if (i >= 0) r.movers.splice(i, 1)
    // The robot no longer carries that part's mass (bounded: the chassis stays).
    if (part?.mass > 0 && r.mass > 0) {
      const m = Math.max((r.mass0 || r.mass) * 0.4, r.mass - part.mass)
      if (physicsManager.setBodyMass(r.bodyId, m)) { r.inertiaY *= m / r.mass; r.mass = m }
    }
    this._aimMeshes = this._aimMeshes?.filter(x => x !== mesh) ?? null
    const wasWeapon = weaponManager.dropWeapon(robotId, mesh)
    if (this._stats[robotId]) this._stats[robotId].partsLost++
    const partObj = useSceneStore.getState().objects.find(o => o.id === mesh?.userData?.id)
    const who = robotId === this._playerId ? 'You' : (this._actors[robotId]?.name || 'Enemy')
    const what = partObj?.name ? partObj.name.replace(/_\d+$/, '').replace(/^Weapon_/, '').replace(/_/g, ' ') : 'a part'
    useCombatStore.getState().notify(`${who} lost ${wasWeapon ? 'the ' : ''}${what}${wasWeapon ? ' — weapon offline' : ''}`)
    // The same event, in broadcast language. A ticker line has to read in a
    // glance from across a room, so it names the thing and shouts.
    useCombatStore.getState().callout(`${what.toUpperCase()} TORN OFF`, 'break')
  }

  // A weapon / drive unit was shot to pieces but still hangs on: it no longer
  // works (partHealth 0). One short notice — only for parts that matter.
  _onPartWrecked(robotId, part) {
    this._analytics?.onPartWrecked(robotId, part, this._matchSeconds())
    if (!part || (part.role !== 'weapon' && part.role !== 'drive')) return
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
    const weapons = []   // every weapon PART on this assembly → { def, mesh }
    for (const mid of assemblyMembers(rootId)) {
      if (objectManager.attachedObjects.has(mid)) continue  // wheel → follows its motor (Three child)
      const m = objectManager.getMesh(mid)
      if (!m) continue
      m.updateMatrixWorld(true)
      expandByRobust(box, m, toFrame)   // visible meshes, stray-vertex-trimmed (GLB outliers / editor helpers ignored)
      memberMeshes.push(m)
      const t = byId.get(mid)?.type
      if (isWeaponType(t)) { const def = weaponForType(t); if (def) weapons.push({ def, mesh: m }) }
    }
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
      id: rootId, bodyId, movers, stats, armor, massProps, comFrac, stance,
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
    if (!this._active) { if (this._over) this._stepAftermath(); return }
    const now = performance.now()
    if (this._paused) { this._last = now; return }
    let dt = (now - this._last) / 1000
    this._last = now
    if (dt <= 0) return
    if (dt > 0.05) dt = 0.05
    // A replay drives the arena from its recording — no inputs, no physics, no
    // rules; what happened is already decided.
    if (this._player) { this._stepReplay(dt); return }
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

    // 1. Compute this frame's input per robot: the player robot from WASD + mouse,
    // the enemy from the AI controller, any extras idle. Then drive.
    const fireInputs = {}
    this._robots.forEach((r) => {
      const a = this._actors[r.id]
      if (a.state === 'destroyed') { fireInputs[r.id] = { primary: false, secondary: false }; return }
      const body = physicsManager.getBody(r.bodyId)
      if (!body) return
      let input
      if (r.id === this._playerId) input = this._readPlayerInput()
      else if (r.id === this._enemyId) {
        input = this._aiOut = this._ai.update(dt, r, a, this._playerRobot(), now, weaponManager.weaponsFor(r.id), this._aiIntel)
        // A practice dummy is the AI with its hands tied: 'stationary' never
        // moves or shoots, 'moving' drives but holds fire, 'fires back' is the
        // normal opponent. One switch, no second AI to keep in step.
        const b = this._practice?.behaviour
        if (b === 'stationary') input = { fwd: 0, turn: 0, primary: false, secondary: false, aim: input.aim }
        else if (b === 'moving') input = { ...input, primary: false, secondary: false }
      }
      else input = { fwd: 0, turn: 0 }
      // Power or brain gone: the wreck still has mass and can be shoved, but it
      // does nothing of its own — no drive, no guns, no righting itself.
      if (a.powerDown) input = { fwd: 0, turn: 0, primary: false, secondary: false, flip: false }
      this._drive(body, r, input)
      // Keep it on its wheels (or let it go over), then honour a flip request.
      const tilt = this._upright(r, body, dt)
      r.tilt = tilt
      const over = tilt > TIP_ANGLE
      if (over && !r.overAt) { r.overAt = now; this._analytics?.onTipOver(r.id, this._matchSeconds()) }
      else if (!over) r.overAt = 0
      if (input.flip) this._selfFlip(r, now)
      fireInputs[r.id] = { primary: !!input.primary, secondary: !!input.secondary }
      this._firing[r.id] = !!input.primary || !!input.secondary
      ;(this._lastInput ||= {})[r.id] = input
    })

    // 2. Step the world ONCE, then resolve ram damage from contact events.
    physicsManager.step(dt)
    physicsManager.drainContactEvents((idA, idB, started) => {
      if (started) this._resolveImpact(idA, idB, now)
    })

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
    projectileManager.step(dt)
    explosionSystem.step(dt)
    weaponManager.stepVFX(dt)

    // 2d. Match rules: judge telemetry, ring-outs, knockout counts, and the clock.
    this._scoreFrame(dt, now)
    this._checkRingOut()
    this._checkKnockout(dt)
    // Practice has no round: you stop when you have learned something.
    if (!this._practice && remaining <= 0) { this._endByJudges(elapsed); return }

    // 2e. Record the frame. Poses are the truth in a replay (this build of
    // Rapier promises no cross-machine determinism), inputs ride along.
    this._recorder?.tick((now - this._startAt - this._pausedFor) / 1000, () => this._robots.map((r) => {
      const b = physicsManager.getBody(r.bodyId)
      if (!b) return null
      const t = b.translation(), q = b.rotation()
      return { id: r.id, p: t, r: q, in: this._lastInput?.[r.id] || null }
    }).filter(Boolean))

    // 3. Read bodies back → update chassis lean/sway/suspension, then place meshes.
    for (const r of this._robots) {
      const body = physicsManager.getBody(r.bodyId)
      if (body) { this._updateLean(r, body, dt); this._applyMesh(r, body) }
    }

    // 4. Arena camera (chase the player), combat VFX/damage-numbers, movement audio.
    arenaCameraManager.update(dt)
    arenaEnvironment.update(sceneManager.camera)
    this._effects.step(dt)
    if (arenaCameraManager.mode !== this._lastCamMode) {
      this._lastCamMode = arenaCameraManager.mode
      useCombatStore.getState().sync({ cameraMode: arenaCameraManager.mode })
    }
    const pb = physicsManager.getBody(this._playerId)
    if (pb) { const v = pb.linvel(); arenaAudio.move(Math.min(1, Math.hypot(v.x, v.z) / 14)) }
    this._updateAim()

    this._checkWin()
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
    if (dt > 0.05) dt = 0.05
    if (!this._aftermath) {
      this._aftermath = true
      projectileManager.clear()                                  // rockets still in flight can't change the result
      for (const r of this._robots) {
        const w = weaponManager.weaponsFor(r.id)
        for (const inst of [...(w?.all || []), w?.secondary]) if (inst?.flameMesh) inst.flameMesh.visible = false
      }
      arenaAudio.stopMove()
    }
    physicsManager.step(dt)
    physicsManager.drainContactEvents(() => {})
    for (const r of this._robots) {
      const body = physicsManager.getBody(r.bodyId)
      if (body) { this._updateLean(r, body, dt); this._applyMesh(r, body) }
    }
    weaponManager.stepVFX(dt)
    explosionSystem.step(dt)
    arenaCameraManager.update(dt)
    arenaEnvironment.update(sceneManager.camera)
    this._effects.step(dt)
  }

  _drive(body, r, input) {
    const rot = body.rotation()
    this._q.set(rot.x, rot.y, rot.z, rot.w)
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this._q)   // local +Z
    const v = body.linvel()
    const mass = r.mass || body.mass() || 1
    // Stagger (stability), overheat (heat) and slows (status) throttle control.
    const actor = this._actors[r.id]
    const auth = stabilitySystem.authority(actor)
    const moveMult = auth.move * heatSystem.moveMult(actor) * statusEffectSystem.moveMult(actor)
    // Drivetrain from the robot's real drive units (component model): damaged /
    // lost units cut speed and turning, and a dead side drags the robot toward
    // it. A design with no drive components keeps the plain movement model.
    const ds = this._effects.driveState(r.id)
    const driveMul = ds.units ? (ds.left + ds.right) / 2 : 1
    const pull = ds.units ? ds.right - ds.left : 0          // + → the left side is weaker → veers left
    const maxSpeed = (r.stats?.maxSpeed ?? MAX_SPEED) * moveMult * driveMul
    const accel    = r.stats?.accelGain ?? ACCEL_GAIN
    const baseTurn = (r.stats?.turnRate ?? TURN_RATE) * auth.turn
    const turn     = baseTurn * driveMul
    // One working side still pushes, brakes and steers; authority fades only as
    // the drivetrain drops below half, reaching zero when nothing drives.
    const authority = Math.min(1, 2 * driveMul)

    // Linear: impulse toward desired forward velocity (leaves Y to gravity, keeps
    // knockback because we only correct a fraction of the error each frame).
    // Forward and reverse use the SAME speed (REVERSE_SCALE = 1.0) for balanced testing.
    const dirSpeed = maxSpeed * (input.fwd < 0 ? REVERSE_SCALE : 1)
    const desX = fwd.x * input.fwd * dirSpeed
    const desZ = fwd.z * input.fwd * dirSpeed
    // Drive authority = what the drivetrain can still do: lost wheels can neither
    // push nor brake, so a robot with no working drive just coasts under physics
    // (a blast or a ram still shoves it). Intact robots: driveMul = 1, unchanged.
    physicsManager.applyImpulse(r.bodyId, {
      x: (desX - v.x) * mass * accel * authority,
      y: 0,
      z: (desZ - v.z) * mass * accel * authority,
    })

    // Angular: torque impulse toward a target yaw rate, scaled by the body's
    // yaw inertia so every robot size reaches its turn rate (A = left / anti-
    // clockwise seen from above, D = right / clockwise).
    const w = body.angvel().y
    const targetW = -input.turn * turn + input.fwd * pull * baseTurn * 0.45
    const inertia = r.inertiaY || mass
    physicsManager.applyTorqueImpulse(r.bodyId, { x: 0, y: (targetW - w) * inertia * TURN_GAIN * authority, z: 0 })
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
  _upright(r, body, dt) {
    const rot = body.rotation()
    this._q.set(rot.x, rot.y, rot.z, rot.w)
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this._q)
    const tilt = Math.acos(Math.max(-1, Math.min(1, up.y)))
    if (!TIPPING_ENABLED) return tilt

    if (tilt > OVER_ANGLE) return tilt                 // over: physics owns it now

    // Top-heavy robots get less help; a wide stance earns some back.
    const assist = Math.max(UPRIGHT_MIN, (1 - r.comFrac) * Math.min(1, 0.55 + 0.45 * r.stance))

    // Torque axis that rotates `up` back onto world up, in world space.
    const axis = new THREE.Vector3().crossVectors(up, UP)
    const w = body.angvel()
    const I = r.massProps?.inertia
    // Use the smaller of the two tipping moments — the axis it most wants to
    // fall about — so assist is sized to the motion it is actually resisting.
    const Itip = I ? Math.min(I.x, I.z) : (r.inertiaY || r.mass || 1)

    const k = UPRIGHT_K * assist * Itip
    const c = UPRIGHT_C * assist * Itip
    physicsManager.applyTorqueImpulse(r.bodyId, {
      x: (axis.x * k - w.x * c) * dt,
      y: 0,                                            // never fight the driver's steering
      z: (axis.z * k - w.z * c) * dt,
    })
    return tilt
  }

  /**
   * A robot that is over tries to right itself: a roll impulse about its own
   * forward axis plus a small hop to break floor contact. Gated by a cooldown,
   * and refused outright when the robot has no power (battery/controller gone)
   * or nothing left to drive with — a dead robot stays dead.
   */
  _selfFlip(r, now) {
    const actor = this._actors[r.id]
    if (!actor || actor.state === 'destroyed') return false
    if (now < (r.flipReadyAt || 0)) return false
    if (actor.powerDown) return false                  // no battery / controller
    const ds = this._effects.driveState(r.id)
    if (ds.units && ds.mean <= 0.05) return false      // nothing left to push with

    const body = physicsManager.getBody(r.bodyId)
    if (!body) return false
    r.flipReadyAt = now + FLIP_COOLDOWN * 1000

    const rot = body.rotation()
    this._q.set(rot.x, rot.y, rot.z, rot.w)
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this._q)
    const up  = new THREE.Vector3(0, 1, 0).applyQuaternion(this._q)
    // Roll the way that brings its up-vector back toward the sky fastest.
    const sign = new THREE.Vector3().crossVectors(up, UP).dot(fwd) >= 0 ? 1 : -1
    const I = r.massProps?.inertia
    const Iroll = I ? Math.min(I.x, I.z) : (r.inertiaY || 1)
    const mass = r.mass || body.mass() || 1

    physicsManager.applyTorqueImpulse(r.bodyId, {
      x: fwd.x * sign * FLIP_IMPULSE * Iroll,
      y: 0,
      z: fwd.z * sign * FLIP_IMPULSE * Iroll,
    })
    physicsManager.applyImpulse(r.bodyId, { x: 0, y: FLIP_HOP * mass, z: 0 })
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

    // Impact force, not just speed. A ram's damage is the momentum actually
    // exchanged: reduced mass × closing speed. Reduced mass (m1·m2/(m1+m2)) is
    // what a collision really trades — it is dominated by the LIGHTER body, so a
    // heavyweight slamming a featherweight does not deal infinite damage, but a
    // heavy-on-heavy hit lands far harder than two lights touching.
    //
    // Normalised by MU_REF so a mid-weight pair at a typical closing speed deals
    // about what it dealt before this change: mass now decides who wins an
    // exchange without the existing feel being thrown away.
    const ma = this._robots.find(r => r.id === idA)?.mass || 1
    const mb = this._robots.find(r => r.id === idB)?.mass || 1
    const mu = (ma * mb) / Math.max(1e-3, ma + mb)
    const muK = Math.max(MU_MIN, Math.min(MU_MAX, mu / MU_REF))
    const dmg = Math.round(IMPACT_K * (closing - IMPACT_MIN) * muK)
    if (dmg <= 0) return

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
      hitPoint: atDef, hitDir: into,
    })
    damageManager.apply({
      targetId: aggressor, sourceId: defender, damageType: 'collision',
      amounts: { armor: Math.round(dmg * 0.3), stability: Math.round(dmg * 0.3), heat: Math.round(dmg * 0.35) },
      hitPoint: atAgg, hitDir: into ? { x: -into.x, y: 0, z: -into.z } : null,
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
      if (Math.hypot(p.x, p.z) < CENTRE_R) tel.centreTime += dt
      if (speed > KO_MOVE) tel.mobileTime += dt
      if (!a.staggered && !a.overheated && !a.powerDown) tel.stableTime += dt
      if (overPit(p.x, p.z)) tel.pitRisk += dt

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
      if (!a || a.state === 'destroyed' || a.ringedOut) continue
      const body = physicsManager.getBody(r.bodyId)
      if (!body || !isRingOut(body.translation())) continue
      a.ringedOut = true
      a.state = 'destroyed'            // out of the match, same as a KO for the win check
      useCombatStore.getState().patchActor(r.id, { state: a.state })
      useCombatStore.getState().notify(`${a.name} went into the pit`)
      useCombatStore.getState().callout(`${a.name.toUpperCase()} IN THE PIT!`, 'ko')
      this._effects.onDestroyed?.(r.id)
      this._finish('RING-OUT', this._robots.find(o => o.id !== r.id)?.id ?? null)
      return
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
      const left = helpless ? Math.max(0, KO_SECONDS - a.koFor) : null
      if (left !== a.koLeft) {
        a.koLeft = left
        useCombatStore.getState().patchActor(r.id, { koLeft: left == null ? null : Math.ceil(left) })
      }
      if (a.koFor >= KO_SECONDS) {
        a.state = 'destroyed'
        useCombatStore.getState().patchActor(r.id, { state: a.state })
        this._effects.onDestroyed?.(r.id)
        this._finish('KNOCKOUT', this._robots.find(o => o.id !== r.id)?.id ?? null)
        return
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
  _checkWin() {
    const alive = this._robots.filter(r => this._actors[r.id]?.state !== 'destroyed')
    if (alive.length <= 1 && this._robots.length >= 2) {
      this._finish('KNOCKOUT', alive[0]?.id ?? null)
    }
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
    this._effects.onMatchEnd()
    useCombatStore.getState().callout(
      winner ? `${(this._actors[winner.id]?.name || 'WINNER').toUpperCase()} WINS BY ${method || 'KNOCKOUT'}` : 'DRAW',
      'ko')
    arenaCameraManager.setDirector(false)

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
    this._active = false   // combat frozen; UI shows the result
    this._over = true      // …but the aftermath (physics + effects) keeps playing
  }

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
    const maxPitch = Math.min(0.08, 0.15 / halfL), maxRoll = Math.min(0.10, 0.15 / halfW)
    const targetPitch = THREE.MathUtils.clamp(-fwdAccel * 0.010, -maxPitch, maxPitch)
    const targetRoll  = THREE.MathUtils.clamp(w * 0.045 + latAccel * 0.005, -maxRoll, maxRoll)
    r._bobT = (r._bobT || 0) + dt * (7 + speed * 0.5)
    const targetBob = Math.sin(r._bobT) * 0.05 * Math.min(1, speed / 10)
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
  }

  // ── Input ───────────────────────────────────────────────────────────────────
  // The player drives with WASD (movement only — mouse never rotates the robot)
  // and attacks with the mouse: LMB = primary weapon, RMB = secondary. Camera-mode
  // hotkeys (F1–F4) + free-orbit look are owned by ArenaCameraManager.
  _bindKeys() {
    const ctrl = useGameStore.getState().controls
    this._activeKeys = new Set()
    ;['up', 'down', 'left', 'right'].forEach(act => this._activeKeys.add(ctrl.p1[act]))
    this._keys.clear()
    this._mouse.primary = this._mouse.secondary = false
    this._onKeyDown = (e) => {
      if (e.key === 'Escape') { if (this._active && !e.repeat) { e.preventDefault(); this.togglePause() } return }
      // B — Broadcast View. Skipped if the player has bound `b` to driving:
      // their own keybinding always wins over a convenience hotkey.
      if ((e.key === 'b' || e.key === 'B') && !e.repeat && !this._activeKeys.has('b')) {
        e.preventDefault(); this.toggleBroadcast(); return
      }
      if (this._paused) return
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (this._activeKeys.has(k)) { this._keys.add(k); e.preventDefault() }
    }
    this._onKeyUp = (e) => {
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
      this._keys.delete(k)
    }
    // Mouse attacks. Ignore clicks that land on HUD buttons (e.g. Exit).
    this._onMouseDown = (e) => {
      if (this._paused || e.target?.closest?.('button, select, input, a, [data-hud-ui]')) return
      if (e.button === 0) this._mouse.primary = true
      else if (e.button === 2) this._mouse.secondary = true
    }
    // Focus loss (alt-tab, tab switch, devtools) → nothing stays held down.
    this._onBlur = () => this._releaseInput()
    this._onVis = () => { if (document.hidden) this._releaseInput() }
    this._onMouseUp = (e) => {
      if (e.button === 0) this._mouse.primary = false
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
  }

  _readPlayerInput() {
    const c = useGameStore.getState().controls.p1
    const has = (k) => this._keys.has(k)
    return {
      fwd:  (has(c.up) ? 1 : 0) - (has(c.down) ? 1 : 0),
      turn: (has(c.right) ? 1 : 0) - (has(c.left) ? 1 : 0),
      primary: this._mouse.primary,
      secondary: this._mouse.secondary,
      // Self-right. Held rather than tapped: the cooldown in _selfFlip is what
      // rations it, so leaning on the key just retries at the allowed rate
      // instead of demanding frame-perfect presses while upside down.
      flip: has(c.flip || 'r'),
    }
  }

  // ── Arena: physics boundary (here) + the venue visuals (ArenaEnvironment) ──
  // The collision footprint is unchanged: a ±ARENA_HALF floor and four static
  // wall boxes. Everything visual — floor finish, enclosure, towers, stands,
  // hall, lights — is ArenaEnvironment, built on exactly that footprint and
  // never part of physics.
  _buildArena() {
    this._clearArena()
    const wallH = 3, wallT = 0.6
    const walls = [
      { x: 0, z: -ARENA_HALF, sx: ARENA_HALF * 2, sz: wallT },
      { x: 0, z:  ARENA_HALF, sx: ARENA_HALF * 2, sz: wallT },
      { x: -ARENA_HALF, z: 0, sx: wallT, sz: ARENA_HALF * 2 },
      { x:  ARENA_HALF, z: 0, sx: wallT, sz: ARENA_HALF * 2 },
    ]
    this._wallIds = []
    walls.forEach((w, i) => {
      const wid = `arena_wall_${i}`
      physicsManager.createStaticObstacle(wid, { x: w.x, y: wallH / 2, z: w.z }, { x: w.sx / 2, y: wallH / 2, z: w.sz / 2 })
      this._wallIds.push(wid)
    })

    // The fighting floor. The app's shared 200x200 ground has no holes in it and
    // is used by every other mode, so it is switched OFF for the match and the
    // arena lays its own floor: three butted slabs leaving the four corners open
    // (arenaLayout.js), plus a catch floor far below so a robot that goes down a
    // pit lands instead of falling forever.
    physicsManager.setGroundEnabled(false)
    this._groundWasOn = true
    for (const slab of [...floorSlabs(ARENA_HALF), catchSlab(ARENA_HALF)]) {
      physicsManager.createStaticObstacle(slab.id, slab.center, slab.half)
      this._wallIds.push(slab.id)
    }

    arenaEnvironment.build({
      scene: sceneManager.scene, renderer: sceneManager.renderer, camera: sceneManager.camera, grid: sceneManager.grid, axes: sceneManager.axes,
      half: ARENA_HALF, wallH, wallT, pitSize: PIT_SIZE, pitInner: PIT_INNER,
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
    // Restore the shared camera + tear down arena camera/effects/audio.
    arenaCameraManager.stop()
    this._effects.clear()
    arenaAudio.clear()
    weaponManager.clear()
    projectileManager.clear()
    explosionSystem.clear()
    for (const r of this._robots) physicsManager.removeBody(r.bodyId)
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
    this._stats = {}
    damageManager.reset()
    // The stock opponent only ever existed for this match.
    if (this._stockIds) { removeStockOpponent(this._stockIds); this._stockIds = null }
    useCombatStore.getState().reset()
  }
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
