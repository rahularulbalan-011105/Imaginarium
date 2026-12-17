// ─────────────────────────────────────────────────────────────────────────────
// Play with a friend: make or join a room, see both robots, get ready.
//
// Everything shown is the server's word; nothing here decides readiness, legality
// or who may start. A player is a chosen first name and a robot: no chat, no
// addresses, no accounts.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from 'react'
import { useOnlineStore } from '../../stores/onlineStore.js'
import { onlineBattle, lastRoom } from '../../managers/net/onlineBattle.js'
import { onlineArena } from '../../managers/net/onlineArena.js'
import { CODE_LENGTH, PHASE } from '../../net/protocol.js'
import { weaponById, WEAPON_THUMB_DIR } from '../../combat/weaponCatalogue.js'
import { weaponForType } from '../../combat/weaponRegistry.js'
import { useSceneStore } from '../../stores/sceneStore.js'
import Hangar from './Hangar.jsx'
import { plainName } from './PlayModeCards.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import { MODES, DEFAULT_MODE } from '../../combat/battleModes.js'
import { roomScore, totalRecord } from '../../managers/net/battleRecord.js'
import './playMode.css'

const NAME_KEY = 'constructa.playerName'
const loadName = () => { try { return localStorage.getItem(NAME_KEY) || '' } catch { return '' } }
// "Turn front" drawn as one of the plate's text links.
const LINK = { padding: '4px 0', borderRadius: 0, border: 0, background: 'none', color: '#c3cad3', fontWeight: 400 }

/** One player's name, state and robot, as plain text over the stage. */
function Seat({ p, you, onInvite, invited, children }) {
  const r = p?.robot
  const state = !p ? '' : !p.connected ? 'Reconnecting' : p.ready ? 'Ready' : 'Getting ready'
  return (
    <section className={`pm-plate ${you ? 'pm-you' : 'pm-foe'}`} aria-label={you ? 'You' : 'Your friend'} data-testid={`seat-${you ? 'me' : 'them'}`}>
      <small>{you ? 'You' : 'Friend'}</small>
      <h2>{p?.name || 'Your friend'}</h2>
      {p && <p className="pm-state" data-ready={p.connected && p.ready}>{state}</p>}
      {r && <p>{plainName(r.name)}: {r.health} health, {r.mass} kg, {r.parts} {r.parts === 1 ? 'part' : 'parts'}</p>}
      {p && !r && !you && <p>Choosing a robot…</p>}
      {!p && <p>Waiting for your friend to join…</p>}
      {!p && <div className="pm-tools"><button onClick={onInvite}>{invited ? 'Link copied' : 'Invite a friend'}</button></div>}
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

/** Who is ahead in this room, and your count over all friend battles. */
function Standing({ score, total, them }) {
  const played = score.wins + score.losses + score.draws
  const lead = score.wins - score.losses
  return (
    <div className="pm-standing">
      <span>{!played ? 'First to win leads' : lead > 0 ? 'You lead' : lead < 0 ? `${them?.name || 'Your friend'} leads` : 'All square'}{score.draws > 0 && `, ${score.draws} ${score.draws === 1 ? 'draw' : 'draws'}`}</span>
      <span data-testid="total-record" title="Every friend battle played in this browser">All-time: {total.wins} won, {total.losses} lost{total.draws > 0 && `, ${total.draws} drawn`}</span>
    </div>
  )
}

export default function FriendRoom({ playerId, onClose, onControls, onEdit }) {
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
  const picks = {}
  for (const p of room?.players || []) if (p.mode) (picks[p.mode] ||= []).push(p.playerId === onlineBattle.you ? 'You' : p.name)
  const pickMode = (m) => run(() => onlineBattle.setMode(m))()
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
    return (
      <div className="pm" data-testid="friend-room">
        <Hangar robotId={playerId} revision={revision} mode="friend" duel rival={false} />
        <div className="pm-ui">
          <section className="pm-plate pm-you"><small>Versus friend</small><h2>Play with a friend</h2><p>One of you makes a room and shares the code. The other joins with it.</p></section>
          <div className="pm-setup pm-form">
            <label>Your name
              <input value={name} onChange={e => remember(e.target.value)} maxLength={16} placeholder="Pick a first name" data-testid="player-name" />
            </label>
            <button className="pm-go" onClick={create} disabled={busy} data-testid="create-room">Create a room</button>
            <p>Or join your friend’s room</p>
            <form onSubmit={e => { e.preventDefault(); if (code.length === CODE_LENGTH) join() }}>
              <input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="Room code" maxLength={CODE_LENGTH} data-testid="join-code" aria-label="Room code" className="pm-code" />
              <button type="submit" className="pm-plain" disabled={busy || code.length < CODE_LENGTH} data-testid="join-room">Join</button>
            </form>
            {error && <p role="alert" className="pm-note" data-bad="true" data-testid="room-error">{error}</p>}
            {status === 'connecting' && <p>Connecting…</p>}
            <button className="pm-link" onClick={onClose}>Back</button>
          </div>
        </div>
      </div>
    )
  }

  const mine = me?.mode === DEFAULT_MODE
  const cant = busy || busyPhase || !playerId || (!agreed && !me?.ready)
  return (
    <div className="pm" data-testid="friend-room">
      <Hangar robotId={playerId} revision={revision} mode="friend" duel rival={false} front={front} other={theirs?.robot || null} otherKey={theirs ? `${them.playerId}:${theirs.rev}` : ''} />
      <div className="pm-ui">
        <div className="pm-top">
          <Seat p={me} you>
            <div className="pm-tools">
              {!busyPhase && !me?.ready && <FrontPicker rootId={playerId} style={LINK} />}
              <button onClick={onControls}>Controls</button>
              <button onClick={onEdit} data-testid="change-robot">Change robot</button>
              <button onClick={leave} data-testid="leave-room">Leave room</button>
            </div>
          </Seat>
          <Seat p={them} onInvite={invite} invited={copied === 'link'} />
        </div>
        <Scoreboard score={score} />

        <div className="pm-bottom">
          <div className="pm-mine">
            <Weapons robot={me?.robot} />
            <div className="pm-room">
              <span>Room code</span>
              <b data-testid="room-code">{room.code}</b>
              <div className="pm-tools">
                <button onClick={() => copy('code', room.code)} data-testid="copy-code">{copied === 'code' ? 'Copied' : 'Copy code'}</button>
                <button onClick={invite} data-testid="copy-invite">{copied === 'link' ? 'Copied' : 'Copy invite link'}</button>
              </div>
              <em data-on={status === 'online'}>{status === 'online' ? 'Connected' : 'Reconnecting…'}</em>
            </div>
            <Standing score={score} total={totalRecord()} them={them} />
          </div>

          <div className="pm-setup">
            <p data-testid="mode-agreement" role="status" className="pm-note" data-ok={!!agreed}>
              {agreed ? `Both players agreed: ${MODES[agreed].name}` : !them ? 'Pick the battle. Your friend picks it too.' : me?.mode && them.mode ? 'Choose the same battle to continue.' : me?.mode ? `Waiting for ${them.name} to pick.` : 'Pick the battle.'}
            </p>
            <div className="pm-levels" role="radiogroup" aria-label="Choose your Battle" data-testid="mode-cards">
              <button role="radio" aria-checked={mine} className="pm-level" data-on={mine} disabled={busyPhase || busy} data-testid={`mode-${DEFAULT_MODE}`} title={MODES[DEFAULT_MODE].short} onClick={() => pickMode(DEFAULT_MODE)}>{MODES[DEFAULT_MODE].name}</button>
            </div>
            <p>{MODES[DEFAULT_MODE].short}{picks[DEFAULT_MODE]?.length > 0 && ` ${picks[DEFAULT_MODE].join(' and ')} picked this.`}</p>
            {(rejected || error) && <p role="alert" className="pm-note" data-bad="true" data-testid={rejected ? 'robot-rejected' : 'room-error'}>{rejected || error}</p>}
            <p data-testid="room-hint">{notice ? notice : busyPhase ? 'Building the arena…' : !them ? 'Send your friend the code or the link.' : !them.connected ? 'Your friend is reconnecting.' : me?.ready ? `Waiting for ${them.name}.` : them.ready ? `${them.name} is ready.` : ''}</p>
            <div className="pm-acts">
              <button className={me?.ready ? 'pm-plain' : 'pm-go'} onClick={ready} disabled={cant} data-testid="ready-up" title={agreed ? '' : 'Both players must pick the same battle first'}>{me?.ready ? 'Not ready' : 'I’m ready'}</button>
            </div>
          </div>

          <Weapons robot={them?.robot} right />
        </div>
      </div>
    </div>
  )
}
