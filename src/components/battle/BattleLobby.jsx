import { useEffect, useMemo, useRef, useState } from 'react'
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
import { DIFFICULTIES, foeFor } from '../../combat/opponentDesigns.js'
import { weaponById, WEAPON_THUMB_DIR } from '../../combat/weaponCatalogue.js'
import { onlineBattle, onlineAvailable, lastRoom } from '../../managers/net/onlineBattle.js'
import { useOnlineStore } from '../../stores/onlineStore.js'
import RobotPreview from './RobotPreview.jsx'
import OpponentPreview from './OpponentPreview.jsx'
import BattleControls from './BattleControls.jsx'
import FriendRoom from './FriendRoom.jsx'
import FrontPicker, { useFront } from './FrontPicker.jsx'
import ModeCards from './ModeCards.jsx'
import PlayModeCards from './PlayModeCards.jsx'
import { DEFAULT_MODE } from '../../combat/battleModes.js'
import { BALANCE } from '../../combat/battleBalance.js'
import { B, btnStyle } from './battleTheme.js'

const recall = (k, d) => { try { return localStorage.getItem(k) || d } catch { return d } }
const keep = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

const ICONS = {
  speed: <path d="M13 2 4 14h6l-1 8 9-12h-6z" />,
  power: <path d="M12 2c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-4-1-6 1-9z" />,
  weight: <path d="M6 7h12l3 13H3zM12 3a3 3 0 0 1 3 4H9a3 3 0 0 1 3-4z" />,
}
const CUT = 'polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 14px 100%, 0 calc(100% - 14px))'
const SLANT_BTN = { border: 0, borderRadius: 0, background: B.raised, color: B.text, fontStyle: 'italic', fontWeight: 900, fontSize: 14, letterSpacing: '.14em', textTransform: 'uppercase', padding: 13, clipPath: 'polygon(12px 0, 100% 0, calc(100% - 12px) 100%, 0 100%)' }
function Tile({ kind, label, value, unit, color, frac, hint }) {
  return (
    <div data-testid={`lobby-stat-${kind}`} title={hint} style={{ position: 'relative', padding: '12px 12px 12px 16px', background: `linear-gradient(135deg, ${color}22 0%, ${B.panel} 60%)`, clipPath: CUT }}>
      <div aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, background: color }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color, fontSize: 11, fontWeight: 900, letterSpacing: '.2em', textTransform: 'uppercase' }}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill={color} aria-hidden="true">{ICONS[kind]}</svg>{label}
      </div>
      <div style={{ marginTop: 6, display: 'flex', alignItems: 'baseline', gap: 5 }}>
        <span style={{ fontSize: 38, fontWeight: 900, fontStyle: 'italic', lineHeight: 1, fontVariantNumeric: 'tabular-nums', color: B.text, textShadow: `0 0 18px ${color}55` }}>{value}</span>
        <span style={{ fontSize: 12, fontWeight: 800, color: B.dim, textTransform: 'uppercase', letterSpacing: '.06em' }}>{unit}</span>
      </div>
      <div style={{ marginTop: 9, display: 'flex', gap: 3 }} aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => <i key={i} style={{ flex: 1, height: 5, transform: 'skewX(-25deg)', background: i < Math.round(Math.max(0.1, Math.min(1, frac)) * 10) ? color : '#262E37' }} />)}
      </div>
    </div>
  )
}

function Pills({ label, options, value, onChange, testid }) {
  return (
    <div role="radiogroup" aria-label={label}>
      <div style={{ fontSize: 11, fontWeight: 900, letterSpacing: '.2em', textTransform: 'uppercase', color: B.dim, marginBottom: 8 }}>{label}</div>
      <div style={{ display: 'flex', gap: 4 }}>
        {options.map(([id, text, hint], i) => {
          const on = value === id
          return (
            <button key={id} role="radio" aria-checked={on} title={hint} data-testid={`${testid}-${id}`} onClick={() => onChange(id)}
              style={{ flex: 1, padding: '11px 6px', cursor: 'pointer', border: 0, transform: 'skewX(-14deg)', fontSize: 13, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '.08em',
                color: on ? '#1A0B02' : B.dim, background: on ? B.orange : B.raised, boxShadow: on ? `0 0 20px ${B.orange}66` : 'none', transition: 'background .15s, color .15s' }}>
              <span style={{ display: 'block', transform: 'skewX(14deg)' }}>{text}<span style={{ display: 'block', fontSize: 9, letterSpacing: '.2em', opacity: .75, marginTop: 2 }}>{'\u25B0'.repeat(i + 1)}</span></span>
            </button>
          )
        })}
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
  const foe = foeFor(difficulty)   // difficulty picks the bot; the picture shows who it is
  const foeInfo = OPPONENTS.find(o => o.id === foe)
  const stars = { easy: 1, normal: 2, hard: 3 }[difficulty] || 2
  const [mode, setMode] = useState(DEFAULT_MODE)   // only the Ultimate Battle is offered
  const [controls, setControls] = useState(false)
  const [stage, setStage] = useState('choose')   // 'choose' = the two cards · 'bot' = set up a match vs the AI
  const panel = useRef(null)
  // The clash lands at ~0.55 s: shake the whole stage once.
  useEffect(() => {
    if (stage !== 'bot' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const a = panel.current?.animate([{ transform: 'translate(0,0)' }, { transform: 'translate(-9px,5px)' }, { transform: 'translate(8px,-6px)' }, { transform: 'translate(-6px,-3px)' }, { transform: 'translate(4px,3px)' }, { transform: 'translate(0,0)' }], { duration: 420, delay: 520, easing: 'ease-out' })
    return () => a?.cancel()
  }, [foe, stage])
  const [friend, setFriend] = useState(() => !!(onlineAvailable() && (onlineBattle.constructor.codeFromUrl?.() || useOnlineStore.getState().room?.code || lastRoom())))

  const match = useMemo(() => assessMatch(playerId, 'stock', null), [playerId, objects, bonds, ruleset])   // eslint-disable-line react-hooks/exhaustive-deps
  const me = match.player
  const ready = useMemo(() => battleReadiness(me), [me])
  const rating = useMemo(() => (me?.stats ? rateRobot(me, me.armor) : null), [me])
  const weapons = useMemo(() => (playerId ? contactWeaponsOn(playerId) : []), [playerId, objects, bonds])   // eslint-disable-line react-hooks/exhaustive-deps
  const guns = (me?.weapons || []).filter(w => !w.contact)
  const can = !!playerId && match.level !== 'invalid'

  useEffect(() => {
    const on = (e) => { if (e.key === 'Escape' && !controls && !friend) { if (stage === 'bot') setStage('choose'); else close() } }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [controls, friend, stage])

  const fight = () => combatManager.startArena([playerId], { difficulty, stock: true, opponentWeapon: foe, mode })
  const train = () => combatManager.startArena([playerId], { difficulty: 'easy', practice: { behaviour: 'stationary', cls: 'medium', material: 'aluminium', infiniteAmmo: true } })
  const workshop = () => {
    close()
    useUiStore.getState().setActivePanel('electronics')
    window.setTimeout(() => { document.querySelector('[data-testid="battle-weapons-toggle"]')?.click(); document.getElementById('battle-weapons')?.scrollIntoView({ block: 'start' }) }, 180)
  }
  const s = me?.stats

  return (
    <div data-theme="dark" data-testid="battle-lobby" style={{ position: 'fixed', inset: 0, zIndex: 110, background: B.bg, color: B.text, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px' }}>
        <h1 style={{ fontSize: 30, fontWeight: 900, letterSpacing: '-0.01em', color: B.text }}>Robot <span style={{ color: B.orange }}>Battle</span></h1>
        {!friend && stage === 'bot'
          ? <button style={btnStyle()} onClick={() => setStage('choose')} data-testid="lobby-back-modes">← Back</button>
          : <button style={btnStyle()} onClick={close} data-testid="lobby-back">Back to Editor</button>}
      </header>
      {friend && <FriendRoom playerId={playerId} onClose={() => setFriend(false)} onControls={() => setControls(true)} onEdit={close} />}
      {!friend && stage === 'choose' && (
        <PlayModeCards onBot={() => setStage('bot')} onFriend={() => setFriend(true)}
          friendOk={!!playerId && onlineAvailable()}
          friendNote={!playerId ? 'Build a robot first' : 'Online battles are not switched on yet'} />
      )}
      {!friend && stage === 'bot' && <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap', gap: 24, padding: '0 28px 28px', minHeight: 0 }}>
        <div ref={panel} style={{ flex: '2 1 420px', minHeight: 320, position: 'relative', borderRadius: 16, background: `radial-gradient(ellipse at 22% 80%, #3A2412 0%, transparent 55%), radial-gradient(ellipse at 78% 80%, #0F3A3A 0%, transparent 55%), linear-gradient(180deg, ${B.panel} 0%, ${B.bg} 100%)`, overflow: 'hidden', border: '1px solid #2B323B', boxShadow: 'inset 0 0 80px #000c' }}>
          <div aria-hidden="true" style={{ position: 'absolute', inset: 10, borderRadius: 10, border: '1px solid rgba(233,196,106,.22)', pointerEvents: 'none' }} />
          <div aria-hidden="true" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '38%', opacity: .35, pointerEvents: 'none', backgroundImage: 'repeating-linear-gradient(0deg, rgba(255,255,255,.07) 0 1px, transparent 1px 26px), repeating-linear-gradient(90deg, rgba(255,255,255,.05) 0 1px, transparent 1px 48px)', WebkitMaskImage: 'linear-gradient(0deg, #000, transparent)', maskImage: 'linear-gradient(0deg, #000, transparent)' }} />
          <div style={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
            <div className="vs-anim" style={{ position: 'relative', animation: 'duelL .6s cubic-bezier(.2,.9,.25,1.12) both' }}>
              {playerId ? <RobotPreview key={`${playerId}:${objects.length}`} robotId={playerId} front={front} duel /> : <p style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: B.dim }}>Build a robot in the editor first.</p>}
            </div>
            <div key={`foe-${foe}`} className="vs-anim" style={{ position: 'relative', animation: 'duelR .6s cubic-bezier(.2,.9,.25,1.12) both' }} data-testid="lobby-foe">
              <OpponentPreview key={foe} kind={foe} color={B.teal} label={`Opponent: ${foeInfo?.name || ''}`} />
              <div style={{ position: 'absolute', right: 20, top: 16, textAlign: 'right' }}>
                <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.18em', color: B.teal }}>OPPONENT</div>
                <div style={{ fontSize: 24, fontWeight: 800, fontFamily: 'Georgia, serif' }}>{foeInfo?.name}</div>
                <div style={{ fontSize: 14, letterSpacing: 3, color: '#E9C46A' }} title={`${DIFFICULTIES.find(d => d[0] === difficulty)?.[1]} difficulty`}>{'★'.repeat(stars)}<span style={{ color: '#3a4350' }}>{'★'.repeat(3 - stars)}</span></div>
              </div>
              <div style={{ position: 'absolute', right: 20, bottom: 16, padding: '8px 14px', borderRadius: 8, background: 'rgba(16,19,23,.85)', border: `1px solid ${B.teal}`, borderLeftWidth: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.14em', color: B.dim, display: 'block' }}>WEAPON</span>
                <b style={{ fontSize: 15 }}>{foeInfo?.hint}</b>
              </div>
            </div>
          </div>
          <div aria-hidden="true" style={{ position: 'absolute', left: '50%', top: 24, bottom: 24, width: 2, transform: 'translateX(-50%)', background: 'linear-gradient(180deg, transparent, #E9C46A 30%, #E9C46A 70%, transparent)', opacity: .55 }} />
          <style>{`
            @keyframes duelL { 0% { transform: translateX(-85%) skewX(14deg); opacity: 0; filter: blur(10px) } 70% { opacity: 1; filter: blur(0) } 100% { transform: none; opacity: 1 } }
            @keyframes duelR { 0% { transform: translateX(85%) skewX(-14deg); opacity: 0; filter: blur(10px) } 70% { opacity: 1; filter: blur(0) } 100% { transform: none; opacity: 1 } }
            @keyframes vsSlam { 0% { transform: translate(-50%,-50%) scale(8) rotate(-14deg); opacity: 0 }
              12% { opacity: 1 }
              38% { transform: translate(-50%,-50%) scale(.78) rotate(3deg) }
              54% { transform: translate(-50%,-50%) scale(1.28) rotate(-2deg) }
              72% { transform: translate(-50%,-50%) scale(.94) rotate(0) }
              100% { transform: translate(-50%,-50%) scale(1) rotate(0); opacity: 1 } }
            @keyframes vsFlash { 0%, 100% { opacity: 0 } 18% { opacity: .9 } }
            @keyframes vsShock { 0% { transform: translate(-50%,-50%) scale(.4); opacity: .95 } 100% { transform: translate(-50%,-50%) scale(8); opacity: 0 } }
            @keyframes vsRays { 0% { transform: translate(-50%,-50%) scale(.3) rotate(0); opacity: 1 } 100% { transform: translate(-50%,-50%) scale(1.7) rotate(14deg); opacity: 0 } }
            @keyframes vsGlow { 0%, 100% { box-shadow: 0 0 0 4px #101317, 0 0 26px 2px rgba(249,115,22,.4), 0 12px 30px #000c } 50% { box-shadow: 0 0 0 4px #101317, 0 0 52px 10px rgba(45,212,191,.55), 0 12px 30px #000c } }
            @media (prefers-reduced-motion: reduce) { .vs-anim { animation: none !important } }
          `}</style>
          <div key={`flash-${foe}`} className="vs-anim" aria-hidden="true" style={{ position: 'absolute', inset: 0, zIndex: 7, pointerEvents: 'none', background: 'radial-gradient(circle at 50% 46%, #fff 0%, rgba(255,214,150,.6) 30%, transparent 70%)', opacity: 0, animation: 'vsFlash .5s ease-out .5s both' }} />
          <div key={`shock-${foe}`} className="vs-anim" aria-hidden="true" style={{ position: 'absolute', left: '50%', top: '46%', zIndex: 5, width: 92, height: 92, borderRadius: '50%', pointerEvents: 'none', border: `4px solid ${B.orange}`, boxShadow: `0 0 30px ${B.orange}, inset 0 0 20px ${B.teal}`, opacity: 0, animation: 'vsShock .9s ease-out .52s both' }} />
          <svg key={`rays-${foe}`} className="vs-anim" aria-hidden="true" viewBox="-100 -100 200 200" width="320" height="320" style={{ position: 'absolute', left: '50%', top: '46%', zIndex: 5, pointerEvents: 'none', opacity: 0, animation: 'vsRays .8s ease-out .52s both' }}>
            {Array.from({ length: 16 }, (_, i) => <line key={i} x1="0" y1={i % 2 ? -52 : -46} x2="0" y2={i % 2 ? -96 : -80} stroke={i % 3 ? '#FBE9B0' : B.orange} strokeWidth={i % 2 ? 2 : 4} strokeLinecap="round" transform={`rotate(${i * 22.5})`} />)}
          </svg>
          <div key={`vs-${foe}`} className="vs-anim" aria-hidden="true" data-testid="lobby-vs" style={{ position: 'absolute', left: '50%', top: '46%', zIndex: 6, transform: 'translate(-50%,-50%)', animation: 'vsSlam .95s cubic-bezier(.2,.8,.3,1) .45s both, vsGlow 2.6s ease-in-out 1.6s infinite', width: 92, height: 92, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'conic-gradient(from 210deg, #8A6B1E, #F6E3A1, #B88A2B, #F6E3A1, #8A6B1E)', }}>
            <div style={{ width: 74, height: 74, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'radial-gradient(circle at 35% 30%, #2B323B, #0B0D10)', border: '2px solid #101317' }}>
              <span style={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 32, fontWeight: 900, fontStyle: 'italic', letterSpacing: '-0.03em', color: '#FBE9B0', textShadow: `0 0 14px ${B.orange}, 0 2px 0 #000` }}>VS</span>
            </div>
          </div>
          <div style={{ position: 'absolute', left: 20, top: 16, right: '50%', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.18em', color: B.orange }}>YOU</div>
              <div style={{ fontSize: 24, fontWeight: 800, fontFamily: 'Georgia, serif' }}>{me?.name?.replace(/_\d+$/, '') || 'No robot yet'}</div>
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
          <div style={{ position: 'absolute', left: 20, right: 'calc(50% + 20px)', bottom: 16, display: 'flex', gap: 10, flexWrap: 'wrap' }} data-testid="lobby-weapons">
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
            <section style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }} data-testid="lobby-stats">
              <Tile kind="speed" label="Speed" value={Math.round(rating.numbers.topSpeed)} unit="cm/s" color={B.teal} frac={rating.speed.value / 5} hint={rating.speed.why} />
              <Tile kind="power" label="Power" value={Math.round(rating.numbers.damagePerSecond)} unit="dmg/s" color={B.orange} frac={rating.strength.value / 5} hint={rating.strength.why} />
              <Tile kind="weight" label="Weight" value={s.mass.toFixed(1)} unit="kg" color="#E9C46A" frac={s.mass / 40} hint="Heavier robots shove lighter ones." />
            </section>
          )}
          {ready.headline && ready.fix !== 'none' && <p style={{ fontSize: 13.5, margin: 0, padding: '10px 14px', color: ready.blocking ? '#FECACA' : B.dim, lineHeight: 1.5, background: ready.blocking ? '#2A1215' : B.panel, borderLeft: `4px solid ${ready.blocking ? '#EF4444' : B.line}` }}><b style={{ color: B.text }}>{ready.headline}</b> {ready.detail}</p>}
          <section aria-label="Choose your Battle">
            <div style={{ fontSize: 11, fontWeight: 900, letterSpacing: '.2em', textTransform: 'uppercase', color: B.dim, marginBottom: 8 }}>Battle type</div>
            <ModeCards value={mode} onChange={(m) => { setMode(m); keep('arena.mode', m) }} />
          </section>
          <Pills label="Difficulty" testid="level" value={difficulty} onChange={v => { setDifficulty(v); keep('arena.difficulty', v) }}
            options={DIFFICULTIES} />
          <div style={{ fontSize: 13, color: B.dim }} data-testid="adaptive-arena">{Math.round(BALANCE.matchSeconds / 60)}-minute match. The arena is sized to fit both robots.</div>
          {battleError && <div role="alert" style={{ fontSize: 14, color: '#FECACA' }}>{battleError}</div>}
          <div style={{ display: 'grid', gap: 10, marginTop: 'auto' }}>
            <button style={{ ...btnStyle('primary'), fontSize: 20, padding: 17, fontStyle: 'italic', fontWeight: 900, letterSpacing: '.14em', textTransform: 'uppercase', border: 0, borderRadius: 0, clipPath: 'polygon(16px 0, 100% 0, calc(100% - 16px) 100%, 0 100%)', boxShadow: can ? `0 0 30px ${B.orange}66` : 'none', opacity: can ? 1 : 0.45 }} disabled={!can} onClick={fight} data-testid="lobby-fight">Start Battle</button>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <button style={{ ...btnStyle(), ...SLANT_BTN, opacity: can ? 1 : 0.45 }} disabled={!can} onClick={train} data-testid="lobby-train">Training</button>
              <button style={{ ...btnStyle(), ...SLANT_BTN }} onClick={() => setControls(true)} data-testid="lobby-controls">Controls</button>
            </div>
          </div>
        </div>
      </div>}
      {controls && <BattleControls rootId={playerId} weapons={weapons.map(w => w.weaponId)} onClose={() => setControls(false)} />}
    </div>
  )
}
