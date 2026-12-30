// ─────────────────────────────────────────────────────────────────────────────
// Online arena — stages an authoritative match in the SAME arena as Practice.
//
// The only difference a player should notice is who the other robot belongs to:
// identical arena, camera, HUD, weapons and controls, but the opponent is the
// friend's robot, built from the description the server relayed, and moved by
// the server rather than by the AI.
//
// It reuses the arena's existing "fight an imported opponent" path to
// materialise the other robot, so there is no second spawn route to keep in
// step with it.
// ─────────────────────────────────────────────────────────────────────────────

import { combatManager } from '../CombatManager.js'
import { onlineBattle } from './onlineBattle.js'
import { payloadToProject } from '../../net/robotPayload.js'
import { S2C, EVENT } from '../../net/protocol.js'
import { useOnlineStore } from '../../stores/onlineStore.js'
import { weaponById, WEAPON_PRESET_DIR } from '../../combat/weaponCatalogue.js'
import { partRole } from '../../combat/contactWeapons.js'
import { useGameStore } from '../../stores/gameStore.js'
import { useSceneStore } from '../../stores/sceneStore.js'

// Development only: one line per step from loadout to the bell, so a match that
// never starts shows where it stopped. Nothing about the connection is logged.
const trace = (step, info) => { if (import.meta.env?.DEV) console.info(`[online] ${step}`, info || '') }

class OnlineArena {
  constructor() {
    this._started = false
    this._match = null        // the match this screen is showing
    this._seen = 0            // last event already shown
    this._sock = null
    this._built = false       // this screen has the arena up and told the server
    this._failed = null       // why this screen could not build the arena
  }

  /** Listen on the current socket. Safe to call again. */
  bind() {
    const s = onlineBattle.socket
    if (!s || this._sock === s) return
    this._sock = s
    const mine = (fn) => (p) => { if (p?.match === this._match) fn(p) }
    s.on(S2C.loadout, (l) => this.enter(l))
    s.on(S2C.countdown, mine((c) => { trace('countdown', { match: c.match, ms: c.ms }); useOnlineStore.getState().set({ waiting: null }); combatManager.netCountdown(c.ms) }))
    s.on(S2C.paused, mine((p) => { combatManager.netLost(); useOnlineStore.getState().set({ waiting: { until: Date.now() + p.ms } }) }))
    s.on(S2C.cancelled, (p) => {
      trace('cancelled', { message: p?.message })
      if (this._started) this._quietStop()
      // The server tells everyone "your friend left"; on the screen that failed, say why.
      if (this._failed) { useOnlineStore.getState().set({ error: this._failed }); this._failed = null }
    })
    onlineBattle.onSnapshot = mine((snap) => combatManager.applyNetSnapshot(snap))
    onlineBattle.onEvent = mine((evt) => this._feedback(evt))
    onlineBattle.onLost = () => { if (this._started) combatManager.netLost() }
    onlineBattle.onFinished = mine((res) => { trace('finished', { match: res.match, why: res.reason }); useOnlineStore.getState().set({ waiting: null }); if (this._started) combatManager.finishNet(res) })
  }

  /** Build the arena with both real robots in it, then say so. */
  async enter(loadout) {
    const me = onlineBattle.you, pair = loadout?.robots || []
    const mine = pair.find(r => r.playerId === me), theirs = pair.find(r => r.playerId !== me)
    trace('loadout', { match: loadout?.match, mode: loadout?.mode, arena: loadout?.arena?.id, robots: pair.length, rejoin: !!loadout?.rejoin })
    if (!mine || !theirs) { trace('loadout without both robots', { match: loadout?.match }); return }
    // Back after a dropped connection, and this screen still has the fight up.
    if (this._started && this._match === loadout.match) {
      if (!this._built) return                          // still building: onReady will say so
      onlineBattle.startInput()
      onlineBattle.loaded(loadout.match, loadout.arena?.id)
      return
    }
    if (this._started) this._quietStop()
    const myRoot = mine.robot.rootId
    if (!useSceneStore.getState().objects.some(o => o.id === myRoot)) {
      useOnlineStore.getState().set({ error: 'The robot you sent is no longer in your project. Open it again, then send it.' })
      onlineBattle.forfeit()
      return
    }
    this._started = true
    this._match = loadout.match
    this._seen = 0
    this._built = false
    this._failed = null
    // The server's player ids → the robots as this machine names them.
    const map = { [me]: myRoot }
    useOnlineStore.getState().set({ result: null, notice: null, waiting: null, names: { [me]: mine.name, [theirs.playerId]: theirs.name } })
    useGameStore.getState().sync({ lobbyOpen: true })
    try {
      await this._weaponShapes(theirs.robot)
      if (this._match !== loadout.match) return
      combatManager.setNetMode({
        map,
        names: { mine: mine.name, theirs: theirs.name },
        sendInput: (i) => onlineBattle.setInput({ fwd: i.fwd || 0, turn: i.turn || 0, primary: !!i.primary, secondary: !!i.secondary, recover: !!i.flip, aim: i.aim ? { x: i.aim.x, y: i.aim.y, z: i.aim.z } : null }),
        sendAction: (a) => onlineBattle.sendAction(a),
        setAway: (away) => onlineBattle.setAway(away),
        // The loadout lists robots in seat order, and seat i starts on arena.spawns[i].
        arena: loadout.arena, seat: Math.max(0, pair.indexOf(mine)), mode: loadout.mode,
        fightAt: 0,
        sent: () => onlineBattle.sent,
        onReady: () => {
          const other = combatManager._robots.find(r => r.id !== myRoot)
          if (other) map[theirs.playerId] = other.id
          this._built = true
          trace('arena built', { match: loadout.match, arena: combatManager.plan?.id, seat: pair.indexOf(mine), robots: combatManager._robots.length })
          onlineBattle.startInput()
          onlineBattle.loaded(loadout.match, combatManager.plan?.id)
        },
        onStop: () => this._left(),
      })
      combatManager.startArena([myRoot], { difficulty: 'normal', opponentData: payloadToProject(theirs.robot) })
    } catch (e) {
      console.error('[onlineArena]', e)
      useOnlineStore.getState().set({ error: 'The arena could not be loaded. Try again.' })
      this._quietStop()
    }
  }

  // A weapon part travels as "the flipper's plate"; its shape comes from the
  // same file both players already have.
  async _weaponShapes(robot) {
    const byId = new Map(robot.parts.map(p => [p.id, p]))
    const files = new Map()
    for (const p of robot.parts) {
      const id = p.weaponId || byId.get(p.weaponAssembly)?.weaponId, w = weaponById(id)
      if (p.type !== 'csg' || !w) continue
      if (!files.has(id)) files.set(id, fetch(`${import.meta.env.BASE_URL}${WEAPON_PRESET_DIR}/${w.model.file}.json`).then(r => r.json()).catch(() => null))
      const src = (await files.get(id))?.objects.find(o => partRole(o) === partRole(p))
      if (src) { p.geometryJSON = src.geometryJSON; p.material = src.material }
    }
  }

  /** The player left the arena. They keep their seat in the room. */
  _left() {
    const live = this._started && !useOnlineStore.getState().result
    // Stopped before the arena was up: this screen could not build it. The
    // server calls the match off for both (no result); keep the real reason.
    if (live && !this._built) {
      this._failed = useGameStore.getState().battleError || 'Your screen could not build the arena. Try again.'
      trace('arena failed', { match: this._match, why: this._failed })
    }
    this._started = false
    this._match = null
    onlineBattle.stopInput()
    if (live) onlineBattle.forfeit()
    else onlineBattle.toLobby()
  }

  /** Put the arena away without telling anyone (a rematch, or a match that never began). */
  _quietStop() {
    this._started = false
    this._match = null
    onlineBattle.stopInput()
    combatManager.setNetMode(null)
    try { combatManager.stop() } catch { /* already stopped */ }
  }

  /** Reliable server events → the feedback the player already knows. Once each. */
  _feedback(evt) {
    if (!this._started || evt.seq <= this._seen) return
    this._seen = evt.seq
    if (evt.kind === EVENT.damage) combatManager.netHit(evt)
    else if (evt.kind === EVENT.weapon || evt.kind === 'blast') combatManager.netShot(evt)
  }

  /** Out of the room altogether. */
  leave() {
    if (this._started) this._quietStop()
    onlineBattle.leave()
  }

  get active() { return this._started }
}

export const onlineArena = new OnlineArena()
