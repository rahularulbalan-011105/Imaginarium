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
import { roomScore, totalRecord } from '../../managers/net/battleRecord.js'

const NAME_KEY = 'constructa.playerName'
const loadName = () => { try { return localStorage.getItem(NAME_KEY) || '' } catch { return '' } }
const field = { width: '100%', background: B.raised, color: `${B.text}`, border: `1px solid ${B.line}`, borderRadius: 10, padding: '12px 14px', fontSize: 15 }

const CUT = 'polygon(0 0, calc(100% - 18px) 0, 100% 18px, 100% 100%, 18px 100%, 0 calc(100% - 18px))'
const slant = { fontStyle: 'italic', fontWeight: 900, textTransform: 'uppercase' }
const num = { fontStyle: 'italic', fontWeight: 900, fontVariantNumeric: 'tabular-nums', lineHeight: 1 }

function Count({ label, value, color, testid }) {
  return (
    <div style={{ flex: 1, display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: 8, padding: '7px 0', background: B.raised, transform: 'skewX(-12deg)' }}>
      <b data-testid={testid} style={{ ...num, fontSize: 24, color }}>{value}</b>
      <span style={{ fontSize: 11, fontWeight: 900, letterSpacing: '.18em', textTransform: 'uppercase', color: B.dim }}>{label}</span>
    </div>
  )
}

function Seat({ p, you, color, robotId, robot, score, onInvite, invited }) {
  const r = p?.robot, front = useFront(you ? robotId : null)
  const who = you ? 'me' : 'them'
  const state = !p ? '' : !p.connected ? 'Reconnecting' : p.ready ? '✓ Ready' : 'Getting ready'
  return (
    <section aria-label={you ? 'You' : 'Your friend'} data-testid={`seat-${who}`} style={{ flex: '1 1 300px', minWidth: 0, position: 'relative', display: 'flex', flexDirection: 'column', overflow: 'hidden', clipPath: CUT, background: `linear-gradient(${you ? 135 : 225}deg, ${color}2e 0%, ${B.panel} 46%, #12161B 100%)`, boxShadow: `inset 0 3px 0 ${color}` }}>
      <div aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', backgroundImage: `repeating-linear-gradient(115deg, transparent 0 14px, ${color}0c 14px 16px)` }} />
      <div style={{ position: 'relative', display: 'flex', flexDirection: you ? 'row' : 'row-reverse', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '12px 18px 4px' }}>
        <b style={{ ...slant, fontSize: 22, color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p?.name || 'Your friend'} {you && <span style={{ color: B.dim, fontSize: 12, fontStyle: 'normal', fontWeight: 700 }}>You</span>}</b>
        {p && <span style={{ flex: 'none', fontSize: 12, fontWeight: 800, padding: '4px 12px', borderRadius: 999, color: !p.connected ? '#FDE68A' : p.ready ? '#06231F' : B.dim, background: p.connected && p.ready ? B.teal : '#0B0D10aa' }}>{state}</span>}
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 140, background: `radial-gradient(ellipse at 50% 80%, ${color}26, transparent 70%)` }}>
        {p && (you || robot)
          ? <RobotPreview key={you ? robotId : `${p.playerId}:${robot.rev}`} robotId={you ? robotId : null} robot={you ? null : robot.robot} color={color} front={front} />
          : (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 12 }}>
              {!p && <div aria-hidden="true" style={{ width: 62, height: 62, borderRadius: '50%', display: 'grid', placeItems: 'center', border: `2px dashed ${color}`, color, fontSize: 30, fontWeight: 300 }}>?</div>}
              <span style={{ color: B.dim, fontSize: 15 }}>{p ? 'Choosing a robot…' : 'Waiting for your friend to join…'}</span>
              {!p && <button onClick={onInvite} style={{ ...btnStyle(), padding: '8px 16px', borderColor: color, color }}>{invited ? '✓ Link copied' : 'Invite a friend'}</button>}
            </div>
          )}
      </div>
      {p && (
        <div style={{ position: 'relative', display: 'flex', gap: 6, padding: '0 20px' }}>
          <Count label="Wins" value={score.wins} color={B.teal} testid={`wins-${who}`} />
          <Count label="Losses" value={score.losses} color="#F87171" testid={`losses-${who}`} />
        </div>
      )}
      <div style={{ position: 'relative', minHeight: 62, padding: '8px 18px 12px' }}>
        {r && (
          <>
            <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', justifyContent: you ? 'flex-start' : 'flex-end' }}>
              <b style={{ fontSize: 14 }}>{r.name.replace(/_\d+$/, '')}</b>
              <span style={{ fontSize: 12.5, color: B.dim }}>{r.health} health · {r.mass} kg · {r.parts} parts</span>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6, justifyContent: you ? 'flex-start' : 'flex-end' }}>
              {r.weapons.map((w, i) => {
                const c = weaponById(w)
                return (
                  <span key={i} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', background: B.raised, borderRadius: 8, padding: '3px 10px 3px 3px', fontSize: 12.5 }}>
                    {c && <img src={`${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${c.model.thumb}.webp`} alt="" width={30} height={22} style={{ objectFit: 'contain', background: '#F4F7F5', borderRadius: 5 }} />}
                    <span style={{ paddingLeft: c ? 0 : 7 }}>{c?.name || weaponForType(w)?.name || 'Weapon'}</span>
                  </span>
                )
              })}
              {!r.weapons.length && <span style={{ fontSize: 12.5, color: B.dim }}>No weapon: it will have to ram</span>}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

/** The middle column: who is ahead in this room, and your count over all friend battles. */
function Scoreboard({ score, total, them }) {
  const played = score.wins + score.losses + score.draws
  const lead = score.wins - score.losses
  return (
    <div data-testid="scoreboard" style={{ flex: '0 0 164px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, textAlign: 'center' }}>
      <div aria-hidden="true" style={{ width: 66, height: 66, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'conic-gradient(from 210deg, #8A6B1E, #F6E3A1, #B88A2B, #F6E3A1, #8A6B1E)', boxShadow: `0 0 30px ${B.orange}55` }}>
        <div style={{ width: 54, height: 54, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'radial-gradient(circle at 35% 30%, #2B323B, #0B0D10)', ...num, fontFamily: 'Georgia, serif', fontSize: 23, color: '#FBE9B0' }}>VS</div>
      </div>
      <div>
        <div style={{ fontSize: 11, fontWeight: 900, letterSpacing: '.22em', textTransform: 'uppercase', color: B.dim }}>Score</div>
        <div data-testid="room-score" style={{ ...num, fontSize: 40, marginTop: 4 }}>
          <span style={{ color: B.orange }}>{score.wins}</span><span style={{ color: B.line, padding: '0 8px' }}>:</span><span style={{ color: B.teal }}>{score.losses}</span>
        </div>
        <div style={{ fontSize: 12.5, fontWeight: 700, color: B.text, marginTop: 4 }}>
          {!played ? 'First to win leads' : lead > 0 ? 'You lead' : lead < 0 ? `${them?.name || 'Your friend'} leads` : 'All square'}
        </div>
        {score.draws > 0 && <div style={{ fontSize: 12, color: B.dim }}>{score.draws} {score.draws === 1 ? 'draw' : 'draws'}</div>}
      </div>
      <div data-testid="total-record" title="Every friend battle played in this browser" style={{ fontSize: 12, color: B.dim, borderTop: `1px solid ${B.line}`, paddingTop: 8, width: '100%' }}>
        Your all-time<br /><b style={{ color: B.teal }}>{total.wins} W</b> · <b style={{ color: '#F87171' }}>{total.losses} L</b>{total.draws > 0 && <> · {total.draws} D</>}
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
    <div data-testid="friend-room" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12, padding: '0 28px 18px', width: '100%', maxWidth: 1320, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', background: B.panel, padding: '8px 14px', clipPath: CUT }}>
        <span style={{ fontSize: 11, fontWeight: 900, letterSpacing: '.22em', textTransform: 'uppercase', color: B.dim }}>Room code</span>
        <b data-testid="room-code" style={{ ...num, fontSize: 28, letterSpacing: '0.16em', color: B.orangeLt }}>{room.code}</b>
        <button style={{ ...btnStyle(), padding: '7px 14px' }} onClick={() => copy('code', room.code)} data-testid="copy-code">{copied === 'code' ? '✓ Copied' : 'Copy code'}</button>
        <button style={{ ...btnStyle(), padding: '7px 14px' }} onClick={invite} data-testid="copy-invite">{copied === 'link' ? '✓ Copied' : 'Copy invite link'}</button>
        <span style={{ marginLeft: 'auto', marginRight: 8, fontSize: 13, fontWeight: 700, color: status === 'online' ? B.teal : '#FDE68A' }}>{status === 'online' ? '● Connected' : '○ Reconnecting…'}</span>
      </div>

      <div style={{ flex: 1, display: 'flex', gap: 14, flexWrap: 'wrap', minHeight: 290 }}>
        <Seat p={me} you color={B.orange} robotId={playerId} score={score} />
        <Scoreboard score={score} total={totalRecord()} them={them} />
        <Seat p={them} color={B.teal} robot={them && robots[them.playerId]} score={{ wins: score.losses, losses: score.wins }} onInvite={invite} invited={copied === 'link'} />
      </div>

      {(rejected || error) && (
        <div role="alert" data-testid={rejected ? 'robot-rejected' : 'room-error'} style={{ background: '#3A1418', color: '#FECACA', borderRadius: 10, padding: '10px 14px', fontSize: 14 }}>{rejected || error}</div>
      )}

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'stretch' }}>
        <section aria-label="Choose your Battle" style={{ flex: '1 1 340px', display: 'flex', flexDirection: 'column', gap: 6, justifyContent: 'center' }}>
          <span data-testid="mode-agreement" role="status" style={{ fontSize: 13, fontWeight: 700, color: agreed ? B.teal : '#FDE68A' }}>
            {agreed ? `✓ Both players agreed — ${MODES[agreed].name}` : !them ? 'Pick a mode. Your friend picks one too.' : me?.mode && them.mode ? '⚠ Choose the same Battle mode to continue.' : me?.mode ? `Waiting for ${them.name} to pick.` : 'Pick a Battle mode.'}
          </span>
          <ModeCards compact value={me?.mode || null} onChange={pickMode} picks={picks} disabled={busyPhase || busy} />
        </section>
        <div style={{ flex: '1 1 340px', display: 'flex', flexDirection: 'column', gap: 6, justifyContent: 'flex-end' }}>
          <span data-testid="room-hint" style={{ fontSize: 13, color: B.dim, textAlign: 'center', minHeight: 18 }}>
            {notice ? notice : busyPhase ? 'Building the arena…' : !them ? 'Send your friend the code or the link.' : !them.connected ? 'Your friend is reconnecting.' : me?.ready ? `Waiting for ${them.name}.` : them.ready ? `${them.name} is ready.` : ''}
          </span>
          <button onClick={ready} disabled={busy || busyPhase || !playerId || (!agreed && !me?.ready)} data-testid="ready-up" title={agreed ? '' : 'Both players must pick the same Battle mode first'}
            style={{ ...btnStyle(me?.ready ? 'plain' : 'primary'), ...slant, fontSize: 20, letterSpacing: '.14em', padding: 16, border: 0, borderRadius: 0, clipPath: 'polygon(16px 0, 100% 0, calc(100% - 16px) 100%, 0 100%)', opacity: busy || busyPhase || !playerId || (!agreed && !me?.ready) ? 0.45 : 1 }}>{me?.ready ? 'Not ready' : 'I’m ready'}</button>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end' }}>
        {!busyPhase && !me?.ready && <FrontPicker rootId={playerId} />}
        <button style={btnStyle()} onClick={onControls}>Controls</button>
        <button style={btnStyle()} onClick={onEdit} data-testid="change-robot">Change robot</button>
        <button style={btnStyle()} onClick={leave} data-testid="leave-room">Leave room</button>
      </div>
    </div>
  )
}
