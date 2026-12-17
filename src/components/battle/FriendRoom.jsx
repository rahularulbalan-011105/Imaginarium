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
import RobotPreview from './RobotPreview.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import { Screen, Floor, Side, Chip } from './BattleScreen.jsx'
import { DEFAULT_MODE } from '../../combat/battleModes.js'
import { B, head, btnStyle, goStyle } from './battleTheme.js'
import { roomScore, totalRecord } from '../../managers/net/battleRecord.js'

const NAME_KEY = 'constructa.playerName'
const loadName = () => { try { return localStorage.getItem(NAME_KEY) || '' } catch { return '' } }
const field = { width: '100%', background: B.raised, color: B.text, border: `1px solid ${B.line}`, borderRadius: 6, padding: '12px 14px', fontSize: 15 }

function Seat({ p, you, robotId, robot, onInvite, invited }) {
  const r = p?.robot, front = useFront(you ? robotId : null)
  const who = you ? 'me' : 'them'
  const state = !p ? '' : !p.connected ? 'Reconnecting' : p.ready ? 'Ready' : 'Getting ready'
  return (
    <Side right={!you} data-testid={`seat-${who}`} name={p?.name || 'Your friend'}
      note={p && (you ? `You, ${state.toLowerCase()}` : state)}
      bottom={r && <>
        <Chip>{r.name.replace(/_\d+$/, '')}, {r.mass} kg, {r.parts} parts</Chip>
        {r.weapons.map((w, i) => {
          const c = weaponById(w)
          return <Chip key={i} img={c && `${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${c.model.thumb}.webp`}>{c?.name || weaponForType(w)?.name || 'Weapon'}</Chip>
        })}
        {!r.weapons.length && <Chip>No weapon, it has to ram</Chip>}
      </>}>
      {p && (you || robot)
        ? <RobotPreview key={you ? robotId : `${p.playerId}:${robot.rev}`} robotId={you ? robotId : null} robot={you ? null : robot.robot} color={you ? B.orange : B.teal} front={front} facing={you ? 1.05 : -1.05} />
        : (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 12 }}>
            <span style={{ color: B.inkDim, fontSize: 16, fontWeight: 600 }}>{p ? 'Choosing a robot' : 'Waiting for your friend to join'}</span>
            {!p && <button onClick={onInvite} style={btnStyle()}>{invited ? 'Link copied' : 'Invite a friend'}</button>}
          </div>
        )}
    </Side>
  )
}

/** Between the two: the score in this room, and your count over all friend battles. */
function Scoreboard({ score, total, them }) {
  const played = score.wins + score.losses + score.draws
  const lead = score.wins - score.losses
  return (
    <div data-testid="scoreboard" style={{ background: B.bg, color: B.text, borderRadius: 8, padding: '14px 18px', textAlign: 'center', minWidth: 150 }}>
      <div data-testid="room-score" style={{ ...head(48), fontVariantNumeric: 'tabular-nums' }}>
        <span style={{ color: B.orange }}>{score.wins}</span><span style={{ color: B.dim, padding: '0 8px' }}>:</span><span style={{ color: B.teal }}>{score.losses}</span>
      </div>
      {played > 0 && <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>{lead > 0 ? 'You lead' : lead < 0 ? `${them?.name || 'Your friend'} leads` : 'All square'}{score.draws > 0 ? `, ${score.draws} drawn` : ''}</div>}
      <div data-testid="total-record" title="Every friend battle played in this browser" style={{ fontSize: 12, color: B.dim, marginTop: 6 }}>
        All time: {total.wins} won, {total.losses} lost{total.draws > 0 ? `, ${total.draws} drawn` : ''}
      </div>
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
  // There is one battle type, so it is picked for you; the server still wants
  // both players to have picked it.
  useEffect(() => {
    if (inRoom && me && !me.mode && !busyPhase) onlineBattle.setMode(DEFAULT_MODE)
  }, [inRoom, me?.mode, busyPhase])   // eslint-disable-line react-hooks/exhaustive-deps
  const score = roomScore(room?.code, them?.playerId)
  const invite = () => copy('link', onlineBattle.inviteLink())

  const ready = run(async () => {
    if (me?.ready) { await onlineBattle.setReady(false); return }
    await onlineBattle.renew()
    const sent = await onlineBattle.submitRobot(playerId)     // always the robot as it is now
    if (sent?.ok) await onlineBattle.setReady(true)
  })

  if (!inRoom) {
    return (
      <Screen testid="friend-room" title="Play a friend" back={onClose} backLabel="Back">
        <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 380px', minHeight: 300, position: 'relative', background: B.floor }}>
            {playerId && <RobotPreview key={playerId} robotId={playerId} />}
          </div>
          <div style={{ flex: '0 1 440px', margin: '0 auto', display: 'grid', alignContent: 'center', gap: 14, padding: 36 }}>
            <label style={{ fontSize: 14, color: B.dim, display: 'grid', gap: 6 }}>Your name
              <input value={name} onChange={e => remember(e.target.value)} maxLength={16} placeholder="First name" data-testid="player-name" style={field} />
            </label>
            <button onClick={create} disabled={busy} data-testid="create-room" style={goStyle(!busy)}>Create a room</button>
            <div style={{ fontSize: 14, color: B.dim, marginTop: 16 }}>Or join with a code</div>
            <form onSubmit={e => { e.preventDefault(); if (code.length === CODE_LENGTH) join() }} style={{ display: 'flex', gap: 8 }}>
              <input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="Room code" maxLength={CODE_LENGTH} data-testid="join-code" aria-label="Room code" style={{ ...field, letterSpacing: '0.2em', fontWeight: 700 }} />
              <button type="submit" disabled={busy || code.length < CODE_LENGTH} data-testid="join-room" style={{ ...btnStyle(), opacity: code.length < CODE_LENGTH ? 0.5 : 1 }}>Join</button>
            </form>
            {error && <div role="alert" data-testid="room-error" style={{ fontSize: 14, color: '#FECACA' }}>{error}</div>}
            {status === 'connecting' && <div style={{ fontSize: 14, color: B.dim }}>Connecting</div>}
          </div>
        </div>
      </Screen>
    )
  }

  const off = busy || busyPhase || !playerId || (!agreed && !me?.ready)
  const hint = notice ? notice : busyPhase ? 'Building the arena' : !them ? 'Send your friend the code or the link.' : !them.connected ? 'Your friend is reconnecting.' : me?.ready ? `Waiting for ${them.name}.` : them.ready ? `${them.name} is ready.` : 'Win by knockout or pit.'
  return (
    <Screen testid="friend-room" back={onEdit} backLabel="Back to editor" title={<>Room <span data-testid="room-code" style={{ color: B.orange, letterSpacing: '.08em' }}>{room.code}</span></>}
      right={<>
        <button style={btnStyle()} onClick={() => copy('code', room.code)} data-testid="copy-code">{copied === 'code' ? 'Copied' : 'Copy code'}</button>
        <button style={btnStyle()} onClick={invite} data-testid="copy-invite">{copied === 'link' ? 'Copied' : 'Copy invite link'}</button>
        <span style={{ fontSize: 13, color: status === 'online' ? B.teal : '#FDE68A' }}>{status === 'online' ? 'Connected' : 'Reconnecting'}</span>
      </>}
      footer={<>
        <span data-testid="room-hint" role="status" style={{ fontSize: 14, color: B.dim }}>{hint}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          {!busyPhase && !me?.ready && <FrontPicker rootId={playerId} />}
          <button style={btnStyle()} onClick={onControls}>Controls</button>
          <button style={btnStyle()} onClick={onEdit} data-testid="change-robot">Change robot</button>
          <button style={btnStyle()} onClick={leave} data-testid="leave-room">Leave room</button>
          <button onClick={ready} disabled={off} data-testid="ready-up" style={me?.ready ? { ...btnStyle(), ...head(24), padding: '14px 40px' } : goStyle(!off)}>{me?.ready ? 'Not ready' : 'I’m ready'}</button>
        </div>
      </>}>
      <Floor middle={<Scoreboard score={score} total={totalRecord()} them={them} />}>
        <Seat p={me} you robotId={playerId} />
        <Seat p={them} robot={them && robots[them.playerId]} onInvite={invite} invited={copied === 'link'} />
      </Floor>
      {(rejected || error) && (
        <div role="alert" data-testid={rejected ? 'robot-rejected' : 'room-error'} style={{ background: '#3A1418', color: '#FECACA', padding: '10px 20px', fontSize: 14 }}>{rejected || error}</div>
      )}
    </Screen>
  )
}
