import { useEffect, useMemo, useState } from 'react'
import { useSceneStore } from '../../stores/sceneStore.js'
import { useRigidStore } from '../../stores/rigidStore.js'
import { useGameStore } from '../../stores/gameStore.js'
import { useUiStore } from '../../stores/uiStore.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { combatManager } from '../../managers/CombatManager.js'
import { contactWeaponsOn } from '../../managers/ContactWeaponManager.js'
import { robotOptions, assemblyMembers } from '../../utils/robotAssembly.js'
import { assessMatch } from '../../combat/arenaReadiness.js'
import { battleReadiness } from '../../combat/battleReady.js'
import { rateRobot } from '../../combat/robotRating.js'
import { OPPONENTS } from '../../combat/stockOpponent.js'
import { weaponById, WEAPON_THUMB_DIR } from '../../combat/weaponCatalogue.js'
import { onlineBattle, onlineAvailable, lastRoom } from '../../managers/net/onlineBattle.js'
import { useOnlineStore } from '../../stores/onlineStore.js'
import RobotPreview from './RobotPreview.jsx'
import BattleControls from './BattleControls.jsx'
import FriendRoom from './FriendRoom.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import ModeCards from './ModeCards.jsx'
import { isMode, DEFAULT_MODE } from '../../combat/battleModes.js'
import { BALANCE } from '../../combat/battleBalance.js'
import { B, btnStyle } from './battleTheme.js'
import { ARENA_THEMES, arenaTheme, setArenaTheme } from '../../managers/arena/arenaTheme.js'

const recall = (k, d) => { try { return localStorage.getItem(k) || d } catch { return d } }
const keep = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

function Stat({ label, value, frac }) {
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
        <span style={{ color: B.dim }}>{label}</span><b style={{ fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: B.raised, overflow: 'hidden' }}>
        <div style={{ width: `${Math.max(4, Math.min(100, frac * 100))}%`, height: '100%', background: B.orange }} />
      </div>
    </div>
  )
}

function Pills({ label, options, value, onChange, testid }) {
  return (
    <div role="radiogroup" aria-label={label}>
      <div style={{ fontSize: 13, color: B.dim, marginBottom: 6 }}>{label}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {options.map(([id, text, hint]) => (
          <button key={id} role="radio" aria-checked={value === id} title={hint} data-testid={`${testid}-${id}`} onClick={() => onChange(id)}
            style={{ padding: '8px 13px', borderRadius: 999, fontSize: 13, fontWeight: 600, cursor: 'pointer', color: value === id ? '#1A0B02' : B.text, background: value === id ? B.orange : 'transparent', border: `1px solid ${value === id ? B.orange : B.line}` }}>{text}</button>
        ))}
      </div>
    </div>
  )
}

export default function BattleLobby() {
  const open = useGameStore(s => s.lobbyOpen)
  const arena = useCombatStore(s => s.arenaActive)
  return !open || arena ? null : <Lobby />
}

function Lobby() {
  const objects = useSceneStore(s => s.objects)
  const bonds = useRigidStore(s => s.bonds)
  const ruleset = useCombatStore(s => s.ruleset)
  const battleError = useGameStore(s => s.battleError)
  const close = () => useGameStore.getState().sync({ lobbyOpen: false })
  const robots = useMemo(() => robotOptions().filter(o => !objects.find(x => x.id === o.id)?.transient), [objects, bonds])
  const [picked, setPicked] = useState(() => recall('arena.robot', ''))
  const playerId = robots.find(r => r.id === picked)?.id
    || [...robots].sort((a, b) => assemblyMembers(b.id).length - assemblyMembers(a.id).length)[0]?.id || null
  const front = useFront(playerId)
  const [difficulty, setDifficulty] = useState(() => recall('arena.difficulty', 'normal'))
  const [foe, setFoe] = useState(() => recall('arena.opponent', 'vertical-spinner'))
  const [mode, setMode] = useState(() => { const m = recall('arena.mode', DEFAULT_MODE); return isMode(m) ? m : DEFAULT_MODE })
  const [theme, setTheme] = useState(() => arenaTheme())
  const [controls, setControls] = useState(false)
  const [friend, setFriend] = useState(() => !!(onlineAvailable() && (onlineBattle.constructor.codeFromUrl?.() || useOnlineStore.getState().room?.code || lastRoom())))

  const match = useMemo(() => assessMatch(playerId, 'stock', null), [playerId, objects, bonds, ruleset])   // eslint-disable-line react-hooks/exhaustive-deps
  const me = match.player
  const ready = useMemo(() => battleReadiness(me), [me])
  const rating = useMemo(() => (me?.stats ? rateRobot(me, me.armor) : null), [me])
  const weapons = useMemo(() => (playerId ? contactWeaponsOn(playerId) : []), [playerId, objects, bonds])   // eslint-disable-line react-hooks/exhaustive-deps
  const guns = (me?.weapons || []).filter(w => !w.contact)
  const can = !!playerId && match.level !== 'invalid'

  useEffect(() => {
    const on = (e) => { if (e.key === 'Escape' && !controls && !friend) close() }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [controls, friend])

  const fight = () => combatManager.startArena([playerId], { difficulty, stock: true, opponentWeapon: foe, mode })
  const train = () => combatManager.startArena([playerId], { difficulty: 'easy', practice: { behaviour: 'stationary', cls: 'medium', material: 'aluminium', infiniteAmmo: true } })
  const workshop = () => {
    close()
    useUiStore.getState().setActivePanel('electronics')
    window.setTimeout(() => { document.querySelector('[data-testid="battle-weapons-toggle"]')?.click(); document.getElementById('battle-weapons')?.scrollIntoView({ block: 'start' }) }, 180)
  }
  const s = me?.stats
  const hp = s ? s.armorMax + s.coreMax : 0

  return (
    <div data-theme="dark" data-testid="battle-lobby" style={{ position: 'fixed', inset: 0, zIndex: 110, background: B.bg, color: B.text, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px' }}>
        <h1 style={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.01em', color: B.text }}>Robot <span style={{ color: B.orange }}>Battle</span></h1>
        <button style={btnStyle()} onClick={close} data-testid="lobby-back">Back to Editor</button>
      </header>
      {friend && <FriendRoom playerId={playerId} onClose={() => setFriend(false)} onControls={() => setControls(true)} onEdit={close} />}
      {!friend && <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap', gap: 24, padding: '0 28px 28px', minHeight: 0 }}>
        <div style={{ flex: '2 1 420px', minHeight: 320, position: 'relative', borderRadius: 16, background: `radial-gradient(ellipse at 50% 75%, #2A2018 0%, ${B.panel} 55%, ${B.bg} 100%)`, overflow: 'hidden' }}>
          {playerId ? <RobotPreview key={`${playerId}:${objects.length}`} robotId={playerId} front={front} /> : <p style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: B.dim }}>Build a robot in the editor first.</p>}
          <div style={{ position: 'absolute', left: 20, top: 16, right: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div>
              <div style={{ fontSize: 24, fontWeight: 800 }}>{me?.name?.replace(/_\d+$/, '') || 'No robot yet'}</div>
              {robots.length > 1 && (
                <select value={playerId || ''} onChange={e => { setPicked(e.target.value); keep('arena.robot', e.target.value) }} aria-label="Choose your robot"
                  style={{ marginTop: 6, background: B.raised, color: B.text, border: `1px solid ${B.line}`, borderRadius: 8, padding: '6px 8px', fontSize: 13, maxWidth: 260 }}>
                  {robots.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              )}
            </div>
            <FrontPicker rootId={playerId} style={{ marginLeft: 'auto', padding: '6px 12px', fontSize: 13 }} />
            <span data-testid="lobby-ready" style={{ fontSize: 13, fontWeight: 700, padding: '6px 12px', borderRadius: 999, background: can ? '#0F2E2A' : '#3A1418', color: can ? B.teal : '#FECACA' }}>{can ? '✓ Ready' : '! Setup required'}</span>
          </div>
          <div style={{ position: 'absolute', left: 20, right: 20, bottom: 16, display: 'flex', gap: 10, flexWrap: 'wrap' }} data-testid="lobby-weapons">
            {weapons.map((w, i) => (
              <div key={w.rootId} style={{ display: 'flex', gap: 10, alignItems: 'center', background: 'rgba(16,19,23,.85)', border: `1px solid ${B.line}`, borderRadius: 10, padding: 8, paddingRight: 14 }}>
                <img src={`${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${weaponById(w.weaponId).model.thumb}.webp`} alt="" width={56} height={42} style={{ objectFit: 'contain', background: '#F4F7F5', borderRadius: 6 }} />
                <span><b style={{ fontSize: 14, display: 'block' }}>{w.name}</b><span style={{ fontSize: 12, color: B.teal }}>Ready{weapons.length > 1 ? `, key ${i + 1}` : ''}</span></span>
              </div>
            ))}
            {guns.map(w => <div key={w.id} style={{ background: 'rgba(16,19,23,.85)', border: `1px solid ${B.line}`, borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 700 }}>{w.name}</div>)}
            {!weapons.length && !guns.length && playerId && <button style={btnStyle()} onClick={workshop}>Add a weapon</button>}
          </div>
        </div>

        <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          {s && rating && (
            <section style={{ display: 'grid', gap: 11 }} data-testid="lobby-stats">
              <Stat label="Health" value={Math.round(hp)} frac={hp / 1800} />
              <Stat label="Speed" value={`${rating.speed.value} / 5`} frac={rating.speed.value / 5} />
              <Stat label="Defence" value={`${rating.defence.value} / 5`} frac={rating.defence.value / 5} />
              <Stat label="Power" value={`${rating.strength.value} / 5`} frac={rating.strength.value / 5} />
              <Stat label="Weight" value={`${s.mass.toFixed(1)} kg`} frac={s.mass / 40} />
            </section>
          )}
          {ready.headline && ready.fix !== 'none' && <p style={{ fontSize: 14, color: ready.blocking ? '#FECACA' : B.dim, lineHeight: 1.5 }}><b style={{ color: B.text }}>{ready.headline}</b> {ready.detail}</p>}
          <section aria-label="Choose your Battle">
            <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 8 }}>Choose your Battle</div>
            <ModeCards value={mode} onChange={(m) => { setMode(m); keep('arena.mode', m) }} />
          </section>
          <Pills label="Opponent" testid="foe" value={foe} onChange={v => { setFoe(v); keep('arena.opponent', v) }} options={OPPONENTS.map(o => [o.id, o.name, o.hint])} />
          <Pills label="Difficulty" testid="level" value={difficulty} onChange={v => { setDifficulty(v); keep('arena.difficulty', v) }}
            options={[['easy', 'Easy', 'Slow reactions'], ['normal', 'Normal'], ['hard', 'Hard']]} />
          <Pills label="Arena look" testid="theme" value={theme} onChange={v => { setTheme(v); setArenaTheme(v) }} options={ARENA_THEMES} />
          <div style={{ fontSize: 13, color: B.dim }} data-testid="adaptive-arena">{Math.round(BALANCE.matchSeconds / 60)}-minute match. The arena is sized to fit both robots.</div>
          {battleError && <div role="alert" style={{ fontSize: 14, color: '#FECACA' }}>{battleError}</div>}
          <div style={{ display: 'grid', gap: 10, marginTop: 'auto' }}>
            <button style={{ ...btnStyle('primary'), fontSize: 18, padding: 16, opacity: can ? 1 : 0.45 }} disabled={!can} onClick={fight} data-testid="lobby-fight">Start Battle</button>
            <button style={{ ...btnStyle(), borderColor: B.teal, opacity: onlineAvailable() ? 1 : 0.5 }} disabled={!playerId || !onlineAvailable()} onClick={() => setFriend(true)} data-testid="lobby-friend" title={onlineAvailable() ? '' : 'Online battles are not switched on yet'}>{onlineAvailable() ? 'Play with a Friend' : 'Play with a Friend (not available yet)'}</button>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <button style={btnStyle()} disabled={!can} onClick={train} data-testid="lobby-train">Training</button>
              <button style={btnStyle()} onClick={() => setControls(true)} data-testid="lobby-controls">Controls</button>
            </div>
          </div>
        </div>
      </div>}
      {controls && <BattleControls rootId={playerId} weapons={weapons.map(w => w.weaponId)} onClose={() => setControls(false)} />}
    </div>
  )
}
