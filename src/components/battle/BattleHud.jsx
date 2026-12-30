import { useEffect, useState } from 'react'
import { weaponStage } from '../../combat/battleBalance.js'
import { modeOf } from '../../combat/battleModes.js'
import { combatManager } from '../../managers/CombatManager.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { useGameStore } from '../../stores/gameStore.js'
import { actionsOf } from '../../combat/contactWeapons.js'
import { battleKeys, keyFor, keyLabel } from '../../combat/battleControls.js'
import { weaponById, WEAPON_THUMB_DIR } from '../../combat/weaponCatalogue.js'
import { B, btnStyle, FONT } from './battleTheme.js'
import { DamageMap, HitLine } from './BattleExtras.jsx'

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const shade = '0 1px 3px rgba(0,0,0,.9)'
const plain = (n) => (n || '').replace(/_\d+$/, '')

// The HP a robot just lost lingers on its bar (`ghost`) and drains after a
// moment; `hits` counts drops, so the bar's flash restarts on every new hit.
function useLostHealth(f) {
  const [ghost, setGhost] = useState(f)
  const [hits, setHits] = useState(0)
  useEffect(() => {
    if (f >= ghost) { setGhost(f); return }
    if (ghost - f > 0.002) setHits(n => n + 1)
    const t = setTimeout(() => setGhost(f), 500)
    return () => clearTimeout(t)
  }, [f]) // eslint-disable-line react-hooks/exhaustive-deps
  return { ghost: Math.max(ghost, f), hits }
}

function Fighter({ a, right, color, tag }) {
  // Hooks first: every hook runs on every render, before any early return.
  const max = a ? a.armorMax + a.coreMax : 0, hp = a ? Math.max(0, a.armor + a.core) : 0, f = max ? hp / max : 0
  const { ghost, hits } = useLostHealth(f)
  const still = useGameStore(s => s.fx?.reducedMotion)
  if (!a) return <div style={{ flex: 1 }} />
  return (
    <div style={{ flex: 1, maxWidth: 420, textAlign: right ? 'right' : 'left' }} data-testid={right ? 'hud-enemy' : 'hud-player'}>
      <div style={{ display: 'flex', flexDirection: right ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'baseline', textShadow: shade }}>
        <b style={{ fontSize: 15, fontWeight: 700, color }}>{plain(a.name)} <span style={{ color: B.dim, fontSize: 12, fontWeight: 500 }}>{tag}</span></b>
        <span style={{ fontSize: 14, fontWeight: 600, color: B.text, fontVariantNumeric: 'tabular-nums' }}>{Math.ceil(hp)}</span>
      </div>
      <div key={hits} role="meter" aria-label={`${a.name} health`} aria-valuenow={Math.round(f * 100)} aria-valuemin={0} aria-valuemax={100}
        style={{ position: 'relative', height: 12, marginTop: 4, borderRadius: 3, background: 'rgba(16,19,23,.75)', overflow: 'hidden', animation: hits && !still ? 'arena-hit 320ms ease-out' : f > 0 && f < 0.25 ? 'arena-critical 900ms ease-in-out infinite' : 'none' }}>
        {/* The HP just lost: white for a moment, then it drains away. */}
        <div style={{ position: 'absolute', top: 0, bottom: 0, [right ? 'right' : 'left']: 0, width: `${ghost * 100}%`, background: 'rgba(255,255,255,.85)', transition: ghost > f ? 'none' : 'width 450ms ease-in' }} />
        <div style={{ position: 'absolute', top: 0, bottom: 0, [right ? 'right' : 'left']: 0, width: `${f * 100}%`, background: color, transition: 'width 160ms ease-out' }} />
      </div>
      <div style={{ fontSize: 12, marginTop: 3, color: '#FDE68A', minHeight: 16, textShadow: shade }}>
        {a.state === 'destroyed' ? 'Out' : a.powerDown ? 'No power' : a.overheated ? 'Overheated' : a.staggered ? 'Dazed' : combatManager.faultOf(a.id)}
      </div>
      <HitLine id={a.id} />
    </div>
  )
}

const Key = ({ children }) => <kbd style={{ background: B.raised, border: `1px solid ${B.line}`, borderRadius: 5, padding: '2px 7px', fontSize: 12, fontWeight: 700, fontFamily: 'inherit', color: B.text }}>{children}</kbd>

// A weapon's durability: a bar and one plain word (battleBalance.js stages).
const STATE_COLOR = { Ready: '#2DD4BF', Damaged: '#FDE68A', Critical: '#F87171', Disabled: '#F87171', Detached: '#F87171' }
function WeaponHealth({ live }) {
  const h = Math.max(0, Math.min(1, live.health ?? 1))
  const word = live.detached ? 'Detached' : !live.ok ? 'Disabled' : weaponStage(h).name
  return (
    <div data-testid="weapon-health" data-state={word} style={{ marginTop: 3 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
        <span style={{ color: B.dim }}>Weapon</span>
        <span style={{ color: STATE_COLOR[word], fontWeight: 700 }}>{word}{word !== 'Detached' && word !== 'Disabled' ? ` ${Math.round(h * 100)}%` : ''}</span>
      </div>
      <div role="meter" aria-label="Weapon durability" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(h * 100)}
        style={{ height: 4, background: B.raised, borderRadius: 2 }}><div style={{ width: `${h * 100}%`, height: '100%', borderRadius: 2, background: STATE_COLOR[word], transition: 'width 300ms ease' }} /></div>
    </div>
  )
}

/** A spinner's speed: 0–100 % with a clear Max mark at the right end. */
function SpinSpeed({ l, many }) {
  const f = Math.max(0, Math.min(1, l.charge || 0)), pct = Math.round(f * 100), max = pct >= 99
  return (
    <div data-testid={`weapon-state-${l.channel}`} data-speed={pct} style={{ marginTop: 3 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: B.dim }}>
        <span>{many ? `${l.label} speed` : 'Speed'}</span>
        <span data-testid="spin-speed" style={{ color: max ? B.orange : f > 0 ? '#FDE68A' : B.dim, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{max ? 'Max' : `${pct}%`}</span>
      </div>
      <div role="meter" aria-label="Spin speed" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
        style={{ position: 'relative', height: 6, background: B.raised, borderRadius: 3 }}>
        <div style={{ width: `${f * 100}%`, height: '100%', borderRadius: 3, background: max ? B.orange : B.teal }} />
        <div title="Max" style={{ position: 'absolute', right: 0, top: -3, bottom: -3, width: 2, background: B.text }} />
      </div>
      <div style={{ textAlign: 'right', fontSize: 10, fontWeight: 700, color: B.dim, marginTop: 1 }}>Max</div>
    </div>
  )
}

/** The picked weapon: what it is, what its keys do, what it is doing now. */
function WeaponCard({ player }) {
  const slot = useCombatStore(s => s.weaponSlot)
  const controls = useGameStore(s => s.controls)
  const slots = combatManager.mountedSlots()
  const cur = slots[slot] || slots[0]
  if (!cur) return <div style={{ color: B.dim, fontSize: 13, textShadow: shade }}>No weapon: you can only ram</div>
  const live = player.contact?.find(c => c.slot === cur.slot)
  const w = cur.weaponId ? weaponById(cur.weaponId) : null
  return (
    <div data-hud-ui data-testid="weapon-card" style={{ pointerEvents: 'auto', background: 'rgba(16,19,23,.82)', borderRadius: 12, padding: 12, width: 270, fontFamily: FONT }}>
      {slots.length > 1 && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          {slots.map((s, i) => (
            <button key={i} onClick={(e) => { combatManager.selectSlot(i); e.currentTarget.blur() }} aria-pressed={i === cur.slot} title={s.name}
              style={{ flex: 1, padding: '4px 0', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: `1px solid ${i === cur.slot ? B.orange : B.line}`, background: i === cur.slot ? B.orange : 'transparent', color: i === cur.slot ? '#1A0B02' : B.text }}>{i + 1}</button>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        {w && <img src={`${import.meta.env.BASE_URL}${WEAPON_THUMB_DIR}/${w.model.thumb}.webp`} alt="" width={52} height={40} style={{ objectFit: 'contain', background: '#F4F7F5', borderRadius: 6 }} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <b style={{ fontSize: 14, color: B.text }}>{cur.gun ? player.weaponName || cur.name : cur.name}</b>
          {live && <WeaponHealth live={live} />}
          {live?.ok && live.lines.map(l => l.spin ? <SpinSpeed key={l.channel} l={l} many={live.lines.length > 1} /> : (
            <div key={l.channel} data-testid={`weapon-state-${l.channel}`} style={{ marginTop: 3 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: B.dim }}><span>{live.lines.length > 1 ? l.label : ''}</span><span style={{ color: l.busy ? '#FDE68A' : B.teal }}>{live.holding ? 'Holding on' : l.text}</span></div>
              <div style={{ height: 4, background: B.raised, borderRadius: 2 }}><div style={{ width: `${Math.max(0, Math.min(1, l.charge)) * 100}%`, height: '100%', borderRadius: 2, background: B.teal }} /></div>
            </div>
          ))}
          {cur.gun && <div style={{ fontSize: 12, color: B.dim }}>{player.reloading ? 'Reloading' : player.ammo != null ? `${player.ammo} / ${player.magSize}` : ''}</div>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
        {(cur.gun ? [{ id: 'fire', label: 'Fire' }] : actionsOf(cur.weaponId)).map(a => (
          <button key={a.id} data-testid={`act-${a.id}`} tabIndex={-1}
            onPointerDown={(e) => { e.preventDefault(); combatManager.weaponAction(cur.slot, a.id, 'press') }}
            onPointerUp={() => combatManager.weaponAction(cur.slot, a.id, 'release')}
            onPointerLeave={(e) => { if (e.buttons) combatManager.weaponAction(cur.slot, a.id, 'release') }}
            style={{ display: 'flex', gap: 6, alignItems: 'center', background: 'transparent', border: 0, color: B.text, fontSize: 13, cursor: 'pointer', padding: 2 }}>
            <Key>{keyLabel(cur.gun ? battleKeys(controls).A : keyFor(controls, cur.weaponId, a).key)}</Key>{a.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function Intro({ player, enemy }) {
  const at = useCombatStore(s => s.countdownAt)
  const mode = useCombatStore(s => s.mode)
  const [now, tick] = useState(performance.now())
  useEffect(() => { const t = setInterval(() => tick(performance.now()), 60); return () => clearInterval(t) }, [])
  const n = Math.ceil((at + 3000 - now) / 1000)
  return (
    <div data-testid="battle-intro" style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textShadow: '0 3px 14px rgba(0,0,0,.8)' }}>
      {now >= at
        ? <div style={{ textAlign: 'center' }}><div key={n} style={{ fontSize: 104, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: B.text, lineHeight: 1, animation: 'battle-pop 320ms ease-out' }}>{Math.max(1, Math.min(3, n))}</div>{mode && <div style={{ fontSize: 22, fontWeight: 800, color: B.text, marginTop: 8 }}>{modeOf(mode).objective}</div>}</div>
        : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 28, fontSize: 'clamp(26px, 4.6vw, 58px)', fontWeight: 900 }}>
              <span style={{ color: B.orange }}>{plain(player?.name)}</span>
              <span style={{ color: B.text, fontSize: '0.5em' }}>vs</span>
              <span style={{ color: B.teal }}>{plain(enemy?.name)}</span>
            </div>
            {mode && <div data-testid="mode-objective" style={{ marginTop: 16, fontSize: 'clamp(18px, 2.4vw, 28px)', fontWeight: 800, color: B.text }}>{modeOf(mode).objective}</div>}
            <div style={{ marginTop: 14, color: B.dim, fontSize: 14 }}>Press Space to skip</div>
          </>
        )}
    </div>
  )
}

function Shout({ at, text, ms = 900 }) {
  const [on, set] = useState(false)
  useEffect(() => {
    if (!at) return
    set(true)
    const t = setTimeout(() => set(false), ms)
    return () => clearTimeout(t)
  }, [at, ms])
  if (!on) return null
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', zIndex: 2 }}>
      <div style={{ fontSize: 'clamp(60px, 11vw, 140px)', fontWeight: 900, color: B.orange, textShadow: '0 4px 0 #5A2604, 0 8px 24px rgba(0,0,0,.7)', rotate: '-4deg', animation: 'battle-pop 300ms ease-out' }}>{text}</div>
    </div>
  )
}

/** The fight screen: two bars, a clock, one weapon, and a clear middle. */
const named = (a, n) => (a && n ? { ...a, name: n } : a)
export default function BattleHud({ player: me, enemy: foe, remaining, status, paused, practice }) {
  const controls = useGameStore(s => s.controls)
  const hints = useGameStore(s => s.fx.hints !== false)
  const fightAt = useCombatStore(s => s.fightAt)
  const names = combatManager.netNames
  const player = named(me, names?.mine), enemy = named(foe, names?.theirs)
  const k = battleKeys(controls)
  const fighting = status === 'fighting'
  const over = fighting && player?.tipped && player.state !== 'destroyed'
  const count = player?.koLeft ?? enemy?.koLeft
  const mode = useCombatStore(s => s.mode)
  return (
    <>
      <style>{'@keyframes battle-pop{from{transform:scale(1.5);opacity:0}}'}</style>
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, display: 'flex', justifyContent: 'space-between', gap: 20, padding: '16px 22px 30px', background: 'linear-gradient(180deg, rgba(10,12,15,.7), transparent)' }}>
        <Fighter a={player} color={B.orange} tag="You" />
        {!practice && <div style={{ textAlign: 'center' }}>
          <div data-testid="hud-clock" style={{ fontSize: 26, fontWeight: 800, color: remaining <= 10 ? '#FCA5A5' : B.text, fontVariantNumeric: 'tabular-nums', textShadow: shade, lineHeight: 1.1 }}>{clock(remaining)}</div>
          {mode && <div data-testid="hud-mode" style={{ fontSize: 12, fontWeight: 700, color: B.dim, textShadow: shade, marginTop: 2 }}>{modeOf(mode).name}</div>}
        </div>}
        <Fighter a={enemy} right color={B.teal} tag="Opponent" />
      </div>
      {status === 'intro' && <Intro player={player} enemy={enemy} />}
      {fighting && !paused && <Shout at={fightAt} text="FIGHT!" />}

      {fighting && count != null && (
        <div style={{ position: 'absolute', top: '20%', left: 0, right: 0, textAlign: 'center', color: player?.koLeft != null ? '#FCA5A5' : B.teal, textShadow: shade }}>
          <div style={{ fontSize: 15 }}>{player?.koLeft != null ? 'You are being counted out' : 'Opponent is being counted out'}</div>
          <div style={{ fontSize: 54, fontWeight: 900, lineHeight: 1 }}>{count}</div>
        </div>
      )}
      {over && (
        <div data-testid="recover-prompt" style={{ position: 'absolute', left: '50%', bottom: '24%', transform: 'translateX(-50%)', background: 'rgba(16,19,23,.88)', borderRadius: 12, padding: '12px 18px', textAlign: 'center', color: B.text }}>
          <b style={{ fontSize: 16 }}>Robot overturned</b>
          <div style={{ marginTop: 6, fontSize: 14, color: B.dim }}>{player.powerDown ? 'No power left to get up' : player.flipReady ? <><Key>{keyLabel(k.recover)}</Key> Recover</> : `Recover is recharging${player.recoverIn ? ` (${Math.ceil(player.recoverIn / 1000)})` : ''}`}</div>
        </div>
      )}
      {(fighting || status === 'intro') && !paused && player && (
        <div style={{ position: 'absolute', bottom: 16, left: 20, right: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16 }}>
          <div>
            <DamageMap parts={player.parts} />
            {hints && (
              <div style={{ display: 'flex', gap: 14, marginBottom: 10, fontSize: 13, color: B.text, textShadow: shade, flexWrap: 'wrap' }}>
                <span><Key>{[k.up, k.left, k.down, k.right].map(keyLabel).join(' ')}</Key> Drive</span>
                <span><Key>{keyLabel(k.camera)}</Key> Camera</span>
              </div>
            )}
            <button data-hud-ui tabIndex={-1} style={{ ...btnStyle(), padding: '8px 14px', fontSize: 13, pointerEvents: 'auto' }} onClick={() => combatManager.togglePause()}>Menu</button>
          </div>
          <WeaponCard player={player} />
        </div>
      )}
    </>
  )
}
