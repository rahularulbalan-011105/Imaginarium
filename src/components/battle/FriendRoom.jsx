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
import ModeCards from './ModeCards.jsx'
import { MODES } from '../../combat/battleModes.js'
import { B, btnStyle } from './battleTheme.js'

const NAME_KEY = 'constructa.playerName'
const loadName = () => { try { return localStorage.getItem(NAME_KEY) || '' } catch { return '' } }
const field = { width: '100%', background: B.raised, color: `${B.text}`, border: `1px solid ${B.line}`, borderRadius: 10, padding: '12px 14px', fontSize: 15 }

function Seat({ p, you, color, robotId, robot }) {
  const r = p?.robot, front = useFront(you ? robotId : null)
  return (
    <section aria-label={you ? 'You' : 'Your friend'} data-testid={you ? 'seat-me' : 'seat-them'} style={{ flex: '1 1 300px', minWidth: 0, borderRadius: 14, background: B.panel, borderTop: `4px solid ${color}`, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '12px 16px' }}>
        <b style={{ fontSize: 18, color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p?.name || 'Your friend'} {you && <span style={{ color: B.dim, fontSize: 13, fontWeight: 500 }}>You</span>}</b>
        {p && <span style={{ fontSize: 13, fontWeight: 700, color: !p.connected ? '#FDE68A' : p.ready ? B.teal : B.dim }}>{!p.connected ? 'Reconnecting' : p.ready ? '✓ Ready' : 'Getting ready'}</span>}
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 220, background: `radial-gradient(ellipse at 50% 80%, ${color}22, transparent 70%)` }}>
        {p && (you || robot)
          ? <RobotPreview key={you ? robotId : `${p.playerId}:${robot.rev}`} robotId={you ? robotId : null} robot={you ? null : robot.robot} color={color} front={front} />
          : <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: B.dim, fontSize: 15, textAlign: 'center', padding: 20 }}>{p ? 'Choosing a robot…' : 'Waiting for your friend to join…'}</div>}
      </div>
      {r && (
        <div style={{ padding: '10px 16px 14px' }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>{r.name.replace(/_\d+$/, '')}</div>
          <div style={{ fontSize: 13, color: B.dim, marginTop: 2 }}>{r.health} health, {r.mass} kg, {r.parts} parts</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {r.weapons.map((w, i) => {
              const c = weaponById(w)
              return (
                <span key={i} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', background: B.raised, borderRadius: 8, padding: '4px 10px 4px 4px', fontSize: 13 }}>
                  {c && <img src={`${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${c.model.thumb}.webp`} alt="" width={34} height={26} style={{ objectFit: 'contain', background: '#F4F7F5', borderRadius: 5 }} />}
                  <span style={{ paddingLeft: c ? 0 : 6 }}>{c?.name || weaponForType(w)?.name || 'Weapon'}</span>
                </span>
              )
            })}
            {!r.weapons.length && <span style={{ fontSize: 13, color: B.dim }}>No weapon: it will have to ram</span>}
          </div>
        </div>
      )}
    </section>
  )
}

export default function FriendRoom({ playerId, onClose, onControls, onEdit }) {
  const room = useOnlineStore(s => s.room)
  const status = useOnlineStore(s => s.status)
  const error = useOnlineStore(s => s.error)
  const rejected = useOnlineStore(s => s.rejected)
  const notice = useOnlineStore(s => s.notice)
  const robots = useOnlineStore(s => s.robots)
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

  const ready = run(async () => {
    if (me?.ready) { await onlineBattle.setReady(false); return }
    await onlineBattle.renew()
    const sent = await onlineBattle.submitRobot(playerId)     // always the robot as it is now
    if (sent?.ok) await onlineBattle.setReady(true)
  })

  if (!inRoom) {
    return (
      <div data-testid="friend-room" style={{ width: 'min(440px, 100%)', margin: 'auto', display: 'grid', gap: 14, padding: 20 }}>
        <h2 style={{ fontSize: 24, fontWeight: 800, color: B.text }}>Play with a friend</h2>
        <label style={{ fontSize: 14, color: B.dim, display: 'grid', gap: 6 }}>Your name
          <input value={name} onChange={e => remember(e.target.value)} maxLength={16} placeholder="Pick a first name" data-testid="player-name" style={field} />
        </label>
        <button onClick={create} disabled={busy} data-testid="create-room" style={{ ...btnStyle('primary'), fontSize: 17, padding: 15, opacity: busy ? 0.6 : 1 }}>Create a room</button>
        <div style={{ fontSize: 14, color: B.dim, marginTop: 4 }}>Or join your friend’s room</div>
        <form onSubmit={e => { e.preventDefault(); if (code.length === CODE_LENGTH) join() }} style={{ display: 'flex', gap: 8 }}>
          <input value={code} onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="Room code" maxLength={CODE_LENGTH} data-testid="join-code" aria-label="Room code" style={{ ...field, letterSpacing: '0.2em', fontWeight: 700 }} />
          <button type="submit" disabled={busy || code.length < CODE_LENGTH} data-testid="join-room" style={{ ...btnStyle(), opacity: code.length < CODE_LENGTH ? 0.5 : 1 }}>Join</button>
        </form>
        {error && <div role="alert" data-testid="room-error" style={{ fontSize: 14, color: '#FECACA' }}>{error}</div>}
        {status === 'connecting' && <div style={{ fontSize: 14, color: B.dim }}>Connecting…</div>}
        <button onClick={onClose} style={{ ...btnStyle(), justifySelf: 'start', marginTop: 8 }}>Back</button>
      </div>
    )
  }

  return (
    <div data-testid="friend-room" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 16, padding: '0 28px 24px', minHeight: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 14, color: B.dim }}>Room code</span>
        <b data-testid="room-code" style={{ fontSize: 30, letterSpacing: '0.14em', color: B.orangeLt, fontVariantNumeric: 'tabular-nums' }}>{room.code}</b>
        <button style={{ ...btnStyle(), padding: '8px 14px' }} onClick={() => copy('code', room.code)} data-testid="copy-code">{copied === 'code' ? '✓ Copied' : 'Copy code'}</button>
        <button style={{ ...btnStyle(), padding: '8px 14px' }} onClick={() => copy('link', onlineBattle.inviteLink())} data-testid="copy-invite">{copied === 'link' ? '✓ Copied' : 'Copy invite link'}</button>
        <span style={{ marginLeft: 'auto', fontSize: 13, color: status === 'online' ? B.teal : '#FDE68A' }}>{status === 'online' ? '● Connected' : '○ Reconnecting…'}</span>
      </div>

      <div style={{ flex: 1, display: 'flex', gap: 16, flexWrap: 'wrap', minHeight: 300 }}>
        <Seat p={me} you color={B.orange} robotId={playerId} />
        <Seat p={them} color={B.teal} robot={them && robots[them.playerId]} />
      </div>

      <section aria-label="Choose your Battle" style={{ background: B.panel, borderRadius: 14, padding: '12px 16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
          <b style={{ fontSize: 16 }}>Choose your Battle</b>
          <span data-testid="mode-agreement" role="status" style={{ fontSize: 14, fontWeight: 700, color: agreed ? B.teal : '#FDE68A' }}>
            {agreed ? `✓ Both players agreed — ${MODES[agreed].name}` : !them ? 'Pick a mode. Your friend picks one too.' : me?.mode && them.mode ? '⚠ Choose the same Battle mode to continue.' : me?.mode ? `Waiting for ${them.name} to pick.` : 'Pick a Battle mode.'}
          </span>
        </div>
        <ModeCards value={me?.mode || null} onChange={pickMode} picks={picks} disabled={busyPhase || busy} />
      </section>

      {(rejected || error || notice) && (
        <div role="alert" data-testid={rejected ? 'robot-rejected' : 'room-error'} style={{ background: rejected || error ? '#3A1418' : B.raised, color: rejected || error ? '#FECACA' : B.text, borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{rejected || error || notice}</div>
      )}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <button onClick={ready} disabled={busy || busyPhase || !playerId || (!agreed && !me?.ready)} data-testid="ready-up" title={agreed ? '' : 'Both players must pick the same Battle mode first'}
          style={{ ...btnStyle(me?.ready ? 'plain' : 'primary'), fontSize: 18, padding: '15px 34px', opacity: busy || busyPhase || !playerId || (!agreed && !me?.ready) ? 0.5 : 1 }}>{me?.ready ? 'Not ready' : 'I’m ready'}</button>
        <span data-testid="room-hint" style={{ fontSize: 14, color: B.dim }}>
          {busyPhase ? 'Building the arena…' : !them ? 'Send your friend the code or the link.' : !them.connected ? 'Your friend is reconnecting.' : me?.ready ? `Waiting for ${them.name}.` : them.ready ? `${them.name} is ready.` : ''}
        </span>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {!busyPhase && !me?.ready && <FrontPicker rootId={playerId} />}
          <button style={btnStyle()} onClick={onControls}>Controls</button>
          <button style={btnStyle()} onClick={onEdit} data-testid="change-robot">Change robot</button>
          <button style={btnStyle()} onClick={leave} data-testid="leave-room">Leave room</button>
        </span>
      </div>
    </div>
  )
}
