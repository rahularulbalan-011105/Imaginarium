import { useEffect, useState } from 'react'
import { combatManager } from '../../managers/CombatManager.js'
import { onlineBattle } from '../../managers/net/onlineBattle.js'
import { useOnlineStore } from '../../stores/onlineStore.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { B, btnStyle } from './battleTheme.js'

/** A match against a person: how the connection is doing, and nothing else. */
export default function OnlineStatus() {
  const status = useCombatStore(s => s.status)
  const conn = useOnlineStore(s => s.status)
  const waiting = useOnlineStore(s => s.waiting)
  const room = useOnlineStore(s => s.room)
  const ping = useOnlineStore(s => s.ping)
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick(n => n + 1), 500)
    const p = setInterval(() => { onlineBattle.ping().then(ms => useOnlineStore.getState().set({ ping: ms })) }, 3000)
    return () => { clearInterval(t); clearInterval(p) }
  }, [])
  if (status === 'over') return null
  const them = room?.players?.find(p => p.playerId !== onlineBattle.you)
  const age = combatManager.netAge
  const off = conn !== 'online', slow = status === 'fighting' && !waiting && (age > 900 || ping > 350)
  const left = waiting ? Math.max(0, Math.ceil((waiting.until - Date.now()) / 1000)) : 0
  const big = off ? ['You lost connection', `Trying to get you back in${waiting ? ` (${left})` : ''}…`]
    : waiting ? [`${them?.name || 'Your friend'} lost connection`, `The fight is paused. Waiting ${left} seconds for them.`]
      : status === 'waiting' ? ['Almost there', `Waiting for ${them && !them.loaded ? them.name : 'the arena'}…`] : null
  return (
    <>
      <div data-testid="net-dot" style={{ position: 'absolute', top: 62, left: '50%', transform: 'translateX(-50%)', fontSize: 12, color: off || slow ? '#FDE68A' : B.teal, textShadow: '0 1px 3px #000' }}>
        {off ? 'Reconnecting' : slow ? 'Slow connection' : 'Online'}
      </div>
      {big && (
        <div data-testid="net-banner" role="status" style={{ position: 'absolute', top: '34%', left: '50%', transform: 'translate(-50%,-50%)', background: 'rgba(16,19,23,.9)', borderRadius: 14, padding: '18px 28px', textAlign: 'center', color: B.text }}>
          <b style={{ fontSize: 20 }}>{big[0]}</b>
          <div style={{ fontSize: 15, color: B.dim, marginTop: 6 }}>{big[1]}</div>
        </div>
      )}
    </>
  )
}

/** Rematch, as both players have to agree to it. Sits in the result scoreboard. */
export function OnlineRematch() {
  const room = useOnlineStore(s => s.room)
  const notice = useOnlineStore(s => s.notice)
  const me = room?.players?.find(p => p.playerId === onlineBattle.you)
  const them = room?.players?.find(p => p.playerId !== onlineBattle.you)
  const label = !them ? 'Your friend left' : me?.rematch ? `Waiting for ${them.name}…` : them.rematch ? `${them.name} wants a rematch!` : 'Rematch'
  return (
    <>
      <button data-main data-testid="online-rematch" disabled={!them} onClick={async () => { await onlineBattle.renew(); onlineBattle.rematch(!me?.rematch) }} style={{ ...btnStyle(me?.rematch ? 'plain' : 'primary'), fontSize: me?.rematch || !them ? 14 : 18, fontWeight: 700, padding: '12px 28px', opacity: them ? 1 : 0.5 }}>{label}</button>
      {notice && <div style={{ fontSize: 14, color: B.dim, maxWidth: 260 }}>{notice}</div>}
    </>
  )
}
