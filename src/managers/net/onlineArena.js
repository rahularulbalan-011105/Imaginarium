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

class OnlineArena {
  constructor() {
    this._started = false
    this._match = null        // the match this screen is showing
    this._seen = 0            // last event already shown
    this._sock = null
  }

  /** Listen on the current socket. Safe to call again. */
  bind() {
    const s = onlineBattle.socket
    if (!s || this._sock === s) return
    this._sock = s
    const mine = (fn) => (p) => { if (p?.match === this._match) fn(p) }
    s.on(S2C.loadout, (l) => this.enter(l))
    s.on(S2C.countdown, mine((c) => { useOnlineStore.getState().set({ waiting: null }); combatManager.netCountdown(c.ms) }))
    s.on(S2C.paused, mine((p) => useOnlineStore.getState().set({ waiting: { until: Date.now() + p.ms } })))
    s.on(S2C.cancelled, () => { if (this._started) this._quietStop() })
    onlineBattle.onSnapshot = mine((snap) => combatManager.applyNetSnapshot(snap))
    onlineBattle.onEvent = mine((evt) => this._feedback(evt))
    onlineBattle.onFinished = mine((res) => { useOnlineStore.getState().set({ waiting: null }); if (this._started) combatManager.finishNet(res) })
  }

  /** Build the arena with both real robots in it, then say so. */
  async enter(loadout) {
    const me = onlineBattle.you, pair = loadout?.robots || []
    const mine = pair.find(r => r.playerId === me), theirs = pair.find(r => r.playerId !== me)
    if (!mine || !theirs) return
    // Back after a dropped connection, and this screen still has the fight up.
    if (this._started && this._match === loadout.match) { onlineBattle.startInput(); onlineBattle.loaded(loadout.match, loadout.arena?.id); return }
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
        arena: loadout.arena, mode: loadout.mode,
        fightAt: 0,
        sent: () => onlineBattle.sent,
        onReady: () => {
          const other = combatManager._robots.find(r => r.id !== myRoot)
          if (other) map[theirs.playerId] = other.id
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
    else if (evt.kind === EVENT.bump) combatManager.netBump(evt)
  }

  /** Out of the room altogether. */
  leave() {
    if (this._started) this._quietStop()
    onlineBattle.leave()
  }

  get active() { return this._started }
}

export const onlineArena = new OnlineArena()
