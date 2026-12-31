// ─────────────────────────────────────────────────────────────────────────────
// Play with a friend, on the same stage as the bot battle: your card on the
// orange side, the room code (then your friend's card) on the teal side, and one
// big button: Invite a friend → I'm ready.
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
import Hangar from './Hangar.jsx'
import { plainName, Card, RobotStepper, ReadyNote, useRobotTitle } from './PlayModeCards.jsx'
import StarterRobots from './StarterRobots.jsx'
import { recall, keep } from './useBattleRobots.js'
import ArenaPicker from './ArenaPicker.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import { DEFAULT_MODE, arenaForMode } from '../../combat/battleModes.js'
import { roomScore } from '../../managers/net/battleRecord.js'
import './playMode.css'

const NAME_KEY = 'constructa.playerName'
const loadName = () => { try { return localStorage.getItem(NAME_KEY) || '' } catch { return '' } }
const wins = (n) => (n === 1 ? 'win' : 'wins')

export default function FriendRoom({ playerId, me: assessed, robots: myRobots = [], choose = () => {}, ready: check = null, revision, changing = false, setChanging = () => {}, onClose }) {
  const room = useOnlineStore(s => s.room)
  const status = useOnlineStore(s => s.status)
  const error = useOnlineStore(s => s.error)
  const rejected = useOnlineStore(s => s.rejected)
  const notice = useOnlineStore(s => s.notice)
  const robots = useOnlineStore(s => s.robots)
  useOnlineStore(s => s.result)   // redraw the wins when a battle ends
  const [name, setName] = useState(loadName)
  const [code, setCode] = useState(() => onlineBattle.constructor.codeFromUrl?.() || '')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const title = useRobotTitle(playerId, assessed?.name)
  const front = useFront(playerId)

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
  const copy = (what, text) => {
    try { navigator.clipboard?.writeText(text)?.catch?.(() => {}) } catch { /* no clipboard */ }
    setCopied(what); setTimeout(() => setCopied(''), 1600)
  }
  // Invite a friend = make the room and copy its link, in one press.
  const create = run(async () => { await onlineBattle.createRoom(name); if (useOnlineStore.getState().room?.code) copy('link', onlineBattle.inviteLink()) })
  const join = run(() => onlineBattle.joinRoom(code, name))
  const leave = () => { onlineArena.leave(); onClose?.() }

  const me = room?.players?.find(p => p.playerId === onlineBattle.you)
  const them = room?.players?.find(p => p.playerId !== onlineBattle.you)
  const busyPhase = [PHASE.loading, PHASE.countdown, PHASE.active, PHASE.paused].includes(room?.phase)
  const agreed = room?.agreed || null
  const pickMode = (m) => { keep('arena.mode', m); return run(() => onlineBattle.setMode(m))() }
  // Start on the arena picked last time: the server needs both players to agree on one before Ready.
  const autoPicked = useRef('')
  useEffect(() => {
    if (!inRoom || !me || busy || busyPhase) return
    if (me.mode) { autoPicked.current = ''; return }
    if (autoPicked.current === room.code) return   // one try per room, so a refusal can't loop
    autoPicked.current = room.code
    const last = recall('arena.mode', DEFAULT_MODE)
    pickMode(arenaForMode(last) ? last : DEFAULT_MODE)
  }, [inRoom, me?.mode, !!me, busy, busyPhase])   // eslint-disable-line react-hooks/exhaustive-deps
  // An invite link and a saved name: straight into the room, no extra click.
  const autoJoined = useRef(false)
  useEffect(() => {
    if (inRoom || autoJoined.current || !playerId || !name.trim() || code.length !== CODE_LENGTH || !onlineBattle.constructor.codeFromUrl?.()) return
    autoJoined.current = true
    join()
  }, [inRoom, playerId])   // eslint-disable-line react-hooks/exhaustive-deps

  // Send your robot as soon as you are in the room (and again when you pick another),
  // so your friend sees it on their teal pedestal before anyone is ready.
  // I'm ready sends it once more, as it is at that moment.
  const meIn = !!me, meReady = !!me?.ready
  useEffect(() => {
    if (!meIn || meReady || busyPhase || !playerId) return
    const t = setTimeout(() => { onlineBattle.submitRobot(playerId).catch?.(() => {}) }, 500)
    return () => clearTimeout(t)
  }, [meIn, playerId, revision, meReady, busyPhase])   // eslint-disable-line react-hooks/exhaustive-deps

  const score = roomScore(room?.code, them?.playerId)
  const toggleReady = run(async () => {
    if (me?.ready) { await onlineBattle.setReady(false); return }
    await onlineBattle.renew()
    const sent = await onlineBattle.submitRobot(playerId)     // always the robot as it is now
    if (sent?.ok) await onlineBattle.setReady(true)
  })

  const theirs = them && robots[them.playerId]
  const locked = busyPhase || !!me?.ready
  const named = !!name.trim()

  // ── your card ──
  const you = !playerId || (changing && !locked)
    ? <StarterRobots className="pm-card pm-card-you pm-starters-card" onCancel={changing ? () => setChanging(false) : null} />
    : (
      <Card side="you" label="You" testid="seat-me">
        <input className="pm-name-input" value={name} onChange={e => remember(e.target.value)} maxLength={16} placeholder="Your name"
          aria-label="Your name" data-testid="player-name" disabled={inRoom} />
        <p className="pm-wins"><b>{score.wins}</b> {wins(score.wins)}</p>
        <h3 data-testid="lobby-robot-name">{title}</h3>
        {!locked && <RobotStepper robots={myRobots} value={playerId} onChoose={choose} onChange={() => setChanging(true)} />}
        {me && <p className="pm-state" data-ready={me.connected && me.ready}>{me.ready ? 'Ready' : 'Not ready yet'}</p>}
        {!locked && <FrontPicker rootId={playerId} className="pm-link" />}
        {!locked && <ReadyNote ready={check} />}
        {inRoom && !busyPhase && <button className="pm-link pm-link-quiet" onClick={leave} data-testid="leave-room">Leave room</button>}
      </Card>
    )

  // ── the other side: the room code and a place to type one, or your friend ──
  const other = them
    ? (
      <Card side="foe" label="Your friend" testid="seat-them">
        <h2>{them.name}</h2>
        <p className="pm-wins"><b>{score.losses}</b> {wins(score.losses)}</p>
        <h3>{theirs?.robot ? plainName(theirs.robot.name) : them.robot ? plainName(them.robot.name) : 'Choosing a robot…'}</h3>
        <p className="pm-state" data-ready={them.connected && them.ready}>{!them.connected ? 'Reconnecting…' : them.ready ? 'Ready' : 'Not ready yet'}</p>
      </Card>
    )
    : (
      <section className="pm-waiting" aria-label="Your friend" data-testid="seat-them">
        <span>Room code</span>
        {inRoom
          ? <b data-testid="room-code">{room.code}</b>
          : <b className="pm-code-blank" aria-hidden="true">— — —</b>}
        <p>Your friend&rsquo;s robot will stand here</p>
        {inRoom
          ? (
            <div className="pm-waiting-acts">
              <button className="pm-link" onClick={() => copy('code', room.code)} data-testid="copy-code">{copied === 'code' ? 'Copied' : 'Copy code'}</button>
              <em data-on={status === 'online'}>{status === 'online' ? 'Waiting for your friend' : 'Reconnecting…'}</em>
            </div>
          )
          : (
            <form className="pm-joinrow" onSubmit={e => { e.preventDefault(); if (code.length === CODE_LENGTH) join() }}>
              <input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="Got a code?" maxLength={CODE_LENGTH}
                data-testid="join-code" aria-label="Room code from your friend" className="pm-code" />
              <button type="submit" className="pm-join-btn" disabled={busy || !playerId || !named || code.length < CODE_LENGTH} data-testid="join-room">Join</button>
            </form>
          )}
      </section>
    )

  // ── the one big button ──
  let main
  if (!inRoom) {
    main = <button className="pm-go" onClick={create} disabled={busy || !playerId || !named} data-testid="create-room" data-main
      title={!playerId ? 'Pick a robot first' : !named ? 'Type your name first' : ''}>Invite a friend</button>
  } else if (!them) {
    main = <button className="pm-go" onClick={() => copy('link', onlineBattle.inviteLink())} data-testid="copy-invite" data-main>{copied === 'link' ? 'Invite link copied' : 'Invite a friend'}</button>
  } else {
    const cant = busy || busyPhase || !playerId || (!agreed && !me?.ready)
    main = <button className={me?.ready ? 'pm-go pm-go-quiet' : 'pm-go'} onClick={toggleReady} disabled={cant} data-testid="ready-up" data-main
      title={agreed ? '' : 'Pick the same arena as your friend'}>{me?.ready ? 'Not ready' : 'I’m ready'}</button>
  }

  const hint = notice ? notice
    : busyPhase ? 'Building the arena…'
    : !inRoom ? (!named ? 'Type your name, then invite a friend.' : copied === 'link' ? 'Invite link copied. Send it to your friend.' : '')
    : !them ? (copied === 'link' ? 'Invite link copied. Send it to your friend.' : 'Send your friend the code or the invite link.')
    : !them.connected ? 'Your friend is reconnecting.'
    : me?.ready ? `Waiting for ${them.name}.` : them.ready ? `${them.name} is ready.` : ''

  return (
    <div className="pm" data-testid="friend-room">
      <Hangar robotId={playerId} revision={revision} mode="friend" duel rival={false} front={playerId && !locked ? front : null}
        other={theirs?.robot || null} otherKey={theirs ? `${them.playerId}:${theirs.rev}` : ''} />
      <div className="pm-ui">
        <div className="pm-top">{you}{other}</div>
        <div className="pm-vs" aria-hidden="true"><span>VS</span></div>
        <div className="pm-bottom">
          {inRoom && !busyPhase && <ArenaPicker value={me?.mode} onChange={pickMode} disabled={busy || !!me?.ready} />}
          {inRoom && !busyPhase && them?.mode && me?.mode && them.mode !== me.mode && <p className="pm-note" data-testid="arena-differs">{them.name} picked {arenaForMode(them.mode)?.name || 'another arena'}. Pick the same one to start.</p>}
          {(rejected || error) && <p role="alert" className="pm-note" data-bad="true" data-testid={rejected ? 'robot-rejected' : 'room-error'}>{rejected || error}</p>}
          {status === 'connecting' && !inRoom && <p className="pm-note">Connecting…</p>}
          <p className="pm-hint" data-testid="room-hint">{hint}</p>
          {main}
        </div>
      </div>
    </div>
  )
}
