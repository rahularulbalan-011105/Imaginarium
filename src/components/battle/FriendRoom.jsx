// ─────────────────────────────────────────────────────────────────────────────
// Play with a friend: make or join a room, see both robots, get ready.
//
// Everything shown is the server's word; nothing here decides readiness, legality
// or who may start. A player is a chosen first name and a robot: no chat, no
// addresses, no accounts.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useRef, useState } from 'react'
import { useOnlineStore } from '../../stores/onlineStore.js'
import { onlineBattle, lastRoom } from '../../managers/net/onlineBattle.js'
import { onlineArena } from '../../managers/net/onlineArena.js'
import { CODE_LENGTH, PHASE } from '../../net/protocol.js'
import { weaponById, WEAPON_THUMB_DIR } from '../../combat/weaponCatalogue.js'
import { weaponForType } from '../../combat/weaponRegistry.js'
import { useSceneStore } from '../../stores/sceneStore.js'
import Hangar from './Hangar.jsx'
import { plainName, RobotPlate } from './PlayModeCards.jsx'
import ReadyRobots from './ReadyRobots.jsx'
import ArenaPicker from './ArenaPicker.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import { DEFAULT_MODE, arenaForMode } from '../../combat/battleModes.js'
import { roomScore } from '../../managers/net/battleRecord.js'
import './playMode.css'

const NAME_KEY = 'constructa.playerName'
const savedMode = () => { try { const m = localStorage.getItem('arena.mode'); return arenaForMode(m) ? m : DEFAULT_MODE } catch { return DEFAULT_MODE } }
const loadName = () => { try { return localStorage.getItem(NAME_KEY) || '' } catch { return '' } }

/** One player's name, state and robot, as plain text over the stage. */
function Seat({ p, you, local, children }) {
  const r = p?.robot
  const state = !p ? '' : !p.connected ? 'Reconnecting' : p.ready ? 'Ready' : 'Getting ready'
  // before your robot is sent, show its numbers as measured here
  const rows = r
    ? [['Robot', plainName(r.name)], ['Health', r.health], ['Weight', `${r.mass} kg`], ['Parts', r.parts]]
    : you && local
  return (
    <section className={`pm-plate ${you ? 'pm-you' : 'pm-foe'}`} aria-label={you ? 'You' : 'Your friend'} data-testid={`seat-${you ? 'me' : 'them'}`}>
      <small>{you ? 'You' : 'Friend'}</small>
      <h2>{p?.name || 'Your friend'}</h2>
      {p && <p className="pm-state" data-ready={p.connected && p.ready}>{state}</p>}
      {rows && <dl>{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {p && !r && !you && <p>Choosing a robot…</p>}
      {!p && <p>Waiting for your friend to join…</p>}
      {children}
    </section>
  )
}

/** A player's weapons, with their pictures. */
function Weapons({ robot, right }) {
  if (!robot) return <div aria-hidden="true" />
  return (
    <div className="pm-chips" data-right={!!right}>
      {robot.weapons.map((w, i) => {
        const c = weaponById(w)
        return (
          <span key={i}>
            {c && <img src={`${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${c.model.thumb}.webp`} alt="" width={44} height={33} />}
            {c?.name || weaponForType(w)?.name || 'Weapon'}
          </span>
        )
      })}
      {!robot.weapons.length && <span>No weapon: it will have to ram</span>}
    </div>
  )
}

/** Between the robots: the VS badge and this room's score. */
function Scoreboard({ score }) {
  return (
    <div className="pm-score" data-testid="scoreboard">
      <div className="pm-vs" aria-hidden="true"><span>VS</span></div>
      <b data-testid="room-score"><i>{score.wins}</i> : <u>{score.losses}</u></b>
    </div>
  )
}

const SPLIT = ['.pm-split-stats', '.pm-side']   // the hangar fits the robot between these

export default function FriendRoom({ playerId, name: robotName, rating, mass, onClose, onBuild, note, changeButton, changer }) {
  const room = useOnlineStore(s => s.room)
  const status = useOnlineStore(s => s.status)
  const error = useOnlineStore(s => s.error)
  const rejected = useOnlineStore(s => s.rejected)
  const notice = useOnlineStore(s => s.notice)
  const robots = useOnlineStore(s => s.robots)
  useOnlineStore(s => s.result)   // redraw the score when a battle ends
  const [name, setName] = useState(loadName)
  const [code, setCode] = useState(() => onlineBattle.constructor.codeFromUrl?.() || '')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const [way, setWay] = useState('create')   // the choice pointed at before a room exists

  const inRoom = !!room?.code
  // Back in after a reload: the seat may still be held.
  useEffect(() => { if (!inRoom && lastRoom()) onlineBattle.connect().then(() => onlineArena.bind()) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!inRoom) return
    onlineBattle.askRobots()
    // The invitation has done its job.
    try { const u = new URL(window.location.href); if (u.searchParams.has('room')) { u.searchParams.delete('room'); window.history.replaceState(null, '', u) } } catch { /* fine */ }
  }, [inRoom])

  const run = (fn) => async () => { setBusy(true); useOnlineStore.getState().set({ error: null, notice: null }); try { await onlineBattle.connect(); onlineArena.bind(); await fn() } finally { setBusy(false) } }
  const remember = (n) => { setName(n); try { localStorage.setItem(NAME_KEY, n) } catch { /* private mode */ } }
  const create = run(() => onlineBattle.createRoom(name))
  const join = run(() => onlineBattle.joinRoom(code, name))
  const leave = () => { onlineArena.leave(); onClose?.() }
  const copy = (what, text) => { navigator.clipboard?.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1600) }

  const me = room?.players?.find(p => p.playerId === onlineBattle.you)
  const them = room?.players?.find(p => p.playerId !== onlineBattle.you)
  const busyPhase = [PHASE.loading, PHASE.countdown, PHASE.active, PHASE.paused].includes(room?.phase)
  const agreed = room?.agreed || null
  const pickMode = (m) => run(() => onlineBattle.setMode(m))()
  const chooseMode = (m) => { try { localStorage.setItem('arena.mode', m) } catch { /* private mode */ } pickMode(m) }
  // Start on your friend's arena, else the one you used last: the server needs both players to agree on one before Ready.
  const autoPicked = useRef('')
  useEffect(() => {
    if (!inRoom || !me || busy || busyPhase) return
    if (me.mode) { autoPicked.current = ''; return }
    if (autoPicked.current === room.code) return   // one try per room, so a refusal can't loop
    autoPicked.current = room.code
    pickMode(them?.mode || savedMode())
  }, [inRoom, me?.mode, !!me, busy, busyPhase])   // eslint-disable-line react-hooks/exhaustive-deps
  const score = roomScore(room?.code, them?.playerId)
  const invite = () => copy('link', onlineBattle.inviteLink())

  const ready = run(async () => {
    if (me?.ready) { await onlineBattle.setReady(false); return }
    await onlineBattle.renew()
    const sent = await onlineBattle.submitRobot(playerId)     // always the robot as it is now
    if (sent?.ok) await onlineBattle.setReady(true)
  })

  const revision = useSceneStore(st => st.objects.length)
  const front = useFront(playerId)
  const theirs = them && robots[them.playerId]

  if (!inRoom) {
    const joinOn = way === 'join' || code.length > 0
    return (
      <div className="pm" data-testid="friend-room">
        <Hangar robotId={playerId} revision={revision} mode="friend" rival={false} between={SPLIT} />
        <div className="pm-ui pm-split">
          <RobotPlate className="pm-split-stats" robotId={playerId} name={robotName} rating={rating} mass={mass} onBuild={onBuild}>
            {playerId && <div className="pm-tools">{changeButton}</div>}
            {changer}
            {note}
          </RobotPlate>
          <div className="pm-side">

          <div className="pm-join">
            <label className="pm-name">
              <span>Your name</span>
              <input value={name} onChange={e => remember(e.target.value)} maxLength={16} placeholder="Pick a first name" data-testid="player-name" />
            </label>
            <nav className="pm-modes" aria-label="Make or join a room">
              <button className="pm-mode" data-on={!joinOn} onMouseEnter={() => setWay('create')} onFocus={() => setWay('create')}
                onClick={create} disabled={busy || !playerId} data-testid="create-room">
                <b>Create room</b>
                <span>{playerId ? 'Get a code to send your friend.' : 'Pick a robot first'}</span>
              </button>
              <form className="pm-mode" data-on={joinOn} onMouseEnter={() => setWay('join')} onFocus={() => setWay('join')}
                onSubmit={e => { e.preventDefault(); if (code.length === CODE_LENGTH) join() }}>
                <b>Join room</b>
                {!playerId && <span>Pick a robot first</span>}
                <span className="pm-joinrow">
                  <input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="Room code" maxLength={CODE_LENGTH} data-testid="join-code" aria-label="Room code" className="pm-code" />
                  <button type="submit" className="pm-go" disabled={busy || !playerId || code.length < CODE_LENGTH} data-testid="join-room">Join</button>
                </span>
              </form>
            </nav>
            {error && <p role="alert" className="pm-note" data-bad="true" data-testid="room-error">{error}</p>}
            {status === 'connecting' && <p className="pm-note">Connecting…</p>}
          </div>
          </div>
        </div>
      </div>
    )
  }

  const cant = busy || busyPhase || !playerId || (!agreed && !me?.ready)
  return (
    <div className="pm" data-testid="friend-room">
      <Hangar robotId={playerId} revision={revision} mode="friend" duel rival={false} front={front} other={theirs?.robot || null} otherKey={theirs ? `${them.playerId}:${theirs.rev}` : ''} />
      <div className="pm-ui">
        <div className="pm-top">
          <Seat p={me} you local={rating && [
            ['Speed', `${Math.round(rating.numbers.topSpeed)} cm/s`],
            ['Damage', rating.numbers.damagePerSecond >= 0.5 ? `${Math.round(rating.numbers.damagePerSecond)} per second` : 'No weapon'],
            ['Weight', `${(mass || 0).toFixed(1)} kg`],
          ]}>
            <div className="pm-tools">
              {!busyPhase && !me?.ready && playerId && <><FrontPicker rootId={playerId} className="pm-turn" />{changeButton}</>}
              <button onClick={leave} data-testid="leave-room">Leave room</button>
            </div>
            {!busyPhase && !me?.ready && changer}
            {!playerId && <><p>No robot yet. Pick a ready-made one to fight right away.</p><ReadyRobots onBuild={onBuild} /></>}
          </Seat>
          <Seat p={them}>
            <div className="pm-room pm-room-card">
              <span>Room code</span>
              <em data-on={status === 'online'}>{status === 'online' ? 'Connected' : 'Reconnecting…'}</em>
              <b data-testid="room-code">{room.code}</b>
              <div className="pm-tools">
                <button onClick={() => copy('code', room.code)} data-testid="copy-code">{copied === 'code' ? 'Copied' : 'Copy code'}</button>
                {!them && <button onClick={invite} data-testid="copy-invite">{copied === 'link' ? 'Link copied' : 'Invite'}</button>}
              </div>
            </div>
          </Seat>
        </div>
        <Scoreboard score={score} />

        <div className="pm-bottom">
          <div className="pm-mine">
            {!busyPhase && !me?.ready && note}
            <Weapons robot={me?.robot} />
          </div>

          <div className="pm-setup">
            {(rejected || error) && <p role="alert" className="pm-note" data-bad="true" data-testid={rejected ? 'robot-rejected' : 'room-error'}>{rejected || error}</p>}
            <p data-testid="room-hint">{notice ? notice : busyPhase ? 'Building the arena…' : !them ? '' : !them.connected ? 'Your friend is reconnecting.' : me?.ready ? `Waiting for ${them.name}.` : them.ready ? `${them.name} is ready.` : ''}</p>
            {!busyPhase && <ArenaPicker value={me?.mode} onChange={chooseMode} disabled={busy} />}
            {!busyPhase && them?.mode && me?.mode && them.mode !== me.mode && <p data-testid="arena-differs">{them.name} picked {arenaForMode(them.mode)?.name || 'another arena'}. Pick the same one to start.</p>}
            <div className="pm-acts">
              <button className={me?.ready ? 'pm-plain' : 'pm-go'} onClick={ready} disabled={cant} data-testid="ready-up" title={agreed ? '' : 'Waiting for your friend'}>{me?.ready ? 'Not ready' : 'I’m ready'}</button>
            </div>
          </div>

          <Weapons robot={them?.robot} right />
        </div>
      </div>
    </div>
  )
}
