import { useEffect, useRef, useState } from 'react'
import { combatManager } from '../../managers/CombatManager.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { useGameStore } from '../../stores/gameStore.js'
import { SIDES, SIDE_GLYPH } from '../../combat/armorSides.js'
import { JUDGE_POINTS, JUDGE_TOTAL } from '../../combat/judge.js'
import BattleReport from './BattleReport.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// CombatHUD — BattleBot Arena overlay.
//
// Rendered inside the Viewport container (absolute, not fixed): it covers the
// 3D view only — never the header, right panel or status bar.
//
//   Top-left / right : YOU / ENEMY cards (armor · HP · stability · heat · weapon)
//   Top-centre       : match clock + difficulty + camera mode
//   Centre           : mouse crosshair (CombatManager.aim x/y — the camera ray
//                      that picks the aim point) + an IMPACT PIP where the gun's
//                      real barrel ray lands (aim ix/iy — it swivels toward the
//                      crosshair within its arc), target / arc / range / reload
//                      state, hit marker only on hits confirmed by the damage pipeline
//   Bottom           : weapon slots (LMB / RMB) with live readiness, controls
//                      (from the user's actual bindings), Pause + Exit
//   Overlays         : Pause (Resume / Restart / Exit), Result (Rematch / Exit),
//                      combat callouts (component lost, …)
//
// Purely presentational: reads combatStore (mirrored from CombatManager) and the
// per-frame aim object; calls combatManager.stop / restart / togglePause only.
// Damage numbers render in DamageNumbers (own layer, z 95).
// ─────────────────────────────────────────────────────────────────────────────

const TEAM = { player: '#22c55e', enemy: '#ef4444' }
const Z_HUD = 90

function Bar({ value, max, color, label, right }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0
  return (
    <div style={{ marginBottom: 4 }}>
      <div style={{ display: 'flex', flexDirection: right ? 'row-reverse' : 'row', justifyContent: 'space-between', fontSize: 9, color: 'rgb(var(--g-400))', marginBottom: 2 }}>
        <span>{label}</span><span>{Math.ceil(value)}</span>
      </div>
      <div style={{ height: 8, borderRadius: 4, background: 'rgb(var(--g-800))', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, marginLeft: right ? 'auto' : 0, background: color, transition: 'width 110ms linear' }} />
      </div>
    </div>
  )
}

// (SIDES / SIDE_GLYPH come from combat/armorSides.js — one vocabulary for
// the builder card and the battle HUD.)

// ── Directional armour strip ─────────────────────────────────────────────────
// Five pips: how well each side is plated (combat/armorSides.js). Thickness of
// the fill = how much damage that side turns away, so a bare flank reads as an
// obvious gap. The side that was just hit flashes, which is how a player learns
// they are being flanked without reading numbers.
const ARMOR_PIPS = SIDES.map(key => ({ key, glyph: SIDE_GLYPH[key] }))
const MAT_COLOR = { steel: '#94a3b8', aluminium: '#cbd5e1', plastic: '#c7d2fe' }

function ArmorSides({ sides, lastHitSide, lastHitAt, right }) {
  if (!sides) return null
  const fresh = lastHitAt && performance.now() - lastHitAt < 650
  return (
    <div style={{ display: 'flex', flexDirection: right ? 'row-reverse' : 'row', gap: 3, marginTop: 5 }}
      title="Directional armour — how well each side is plated">
      {ARMOR_PIPS.map(({ key, glyph }) => {
        const rec = sides[key] || {}
        // resist 1 = bare, lower = tougher. Show what it stops, not what it lets through.
        const stops = Math.max(0, Math.min(1, 1 - (rec.resist ?? 1)))
        const hit = fresh && lastHitSide === key
        return (
          <div key={key} style={{ flex: 1, textAlign: 'center' }}>
            <div style={{
              height: 4, borderRadius: 2, marginBottom: 2,
              background: `linear-gradient(90deg, ${MAT_COLOR[rec.material] || '#64748b'} ${stops * 100}%, rgba(255,255,255,.12) ${stops * 100}%)`,
              boxShadow: hit ? '0 0 7px #fbbf24' : 'none',
            }} />
            <span style={{ fontSize: 7, fontWeight: 700, color: hit ? '#fbbf24' : rec.plates ? 'rgb(var(--g-400))' : 'rgb(var(--g-600))' }}>{glyph}</span>
          </div>
        )
      })}
    </div>
  )
}

// ── Critical systems ─────────────────────────────────────────────────────────
// Power, brain, drive. Only shown for the systems a robot actually carries, so
// a robot built from plain shapes (no board, no battery) shows just its drive
// rather than two meaningless full bars.
function CriticalSystems({ c, right }) {
  if (!c) return null
  const rows = [
    c.hasBattery    && { k: 'PWR', v: c.power },
    c.hasController && { k: 'CPU', v: c.controller },
    { k: 'DRV', v: c.drive },
  ].filter(Boolean)
  if (!rows.length) return null
  return (
    <div style={{ display: 'flex', flexDirection: right ? 'row-reverse' : 'row', gap: 5, marginTop: 5 }}
      title="Critical systems — lose power or the controller and the robot is disabled">
      {rows.map(({ k, v }) => {
        const dead = v <= 0.001
        const hurt = v < 0.6
        return (
          <span key={k} style={{
            fontSize: 8, fontWeight: 800, letterSpacing: '.04em', padding: '1px 5px', borderRadius: 4,
            background: dead ? '#7f1d1d' : 'rgb(var(--g-800))',
            color: dead ? '#fecaca' : hurt ? '#fbbf24' : 'rgb(var(--g-400))',
            textDecoration: dead ? 'line-through' : 'none',
          }}>{k} {Math.round(v * 100)}%</span>
        )
      })}
    </div>
  )
}

// The player's self-right key, as they have bound it.
function flipKeyLabel() {
  const k = useGameStore.getState().controls?.p1?.flip || 'r'
  return k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k
}

function CombatantCard({ a, side }) {
  const right = side === 'right'
  const accent = right ? TEAM.enemy : TEAM.player
  const dead = a.state === 'destroyed'
  const heatWarn = a.heat > a.heatMax * 0.8
  const weaponState = !a.weaponName ? null : a.weaponCondition === 'OFFLINE' || a.weaponCondition === 'JAMMED' ? a.weaponCondition
    : a.reloading ? 'RELOADING' : a.ammo <= 0 ? 'EMPTY' : 'READY'
  return (
    <div style={{
      width: 'min(250px, 32vw)', padding: '11px 13px', borderRadius: 14, textAlign: right ? 'right' : 'left',
      background: 'linear-gradient(180deg, rgba(48,55,66,.94), rgba(20,25,32,.94))', border: `1.5px solid ${accent}`, borderTopWidth: 3,
      boxShadow: a.overheated ? '0 0 16px #ef444488' : '0 4px 18px rgba(0,0,0,.4)', opacity: dead ? 0.55 : 1,
    }}>
      <div style={{ display: 'flex', flexDirection: right ? 'row-reverse' : 'row', alignItems: 'center', gap: 6, marginBottom: 7, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 8, fontWeight: 800, letterSpacing: '.06em', textTransform: 'uppercase', padding: '2px 6px', borderRadius: 5, background: accent, color: '#fff' }}>
          {right ? 'Enemy' : 'You'}
        </span>
        {a.class && <span style={{ fontSize: 8, fontWeight: 700, textTransform: 'uppercase', padding: '1px 5px', borderRadius: 4, background: 'rgb(var(--g-800))', color: 'rgb(var(--g-300))' }}>{a.class}</span>}
        <span style={{ fontSize: 12, fontWeight: 700, color: 'rgb(var(--g-100))', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 130 }}>{a.name}{dead && ' 💥'}</span>
        {a.staggered && <span style={badge('#f59e0b')}>STAGGER</span>}
        {a.overheated && <span style={badge('#ef4444')}>OVERHEAT</span>}
        {a.powerDown && <span style={badge('#7f1d1d')}>{a.brainDead ? 'NO CPU' : 'NO POWER'}</span>}
      </div>
      <Bar value={a.armor} max={a.armorMax} color="#38bdf8" label="ARMOR" right={right} />
      <Bar value={a.core} max={a.coreMax} color={accent} label="HP" right={right} />
      <Bar value={a.stability} max={a.stabilityMax} color="#f59e0b" label="STABILITY" right={right} />
      <Bar value={a.heat} max={a.heatMax} color={heatWarn ? '#ef4444' : '#fb923c'} label="HEAT" right={right} />
      <ArmorSides sides={a.armorSides} lastHitSide={a.lastHitSide} lastHitAt={a.lastHitAt} right={right} />
      <CriticalSystems c={a.critical} right={right} />
      <div style={{ display: 'flex', flexDirection: right ? 'row-reverse' : 'row', justifyContent: 'space-between', fontSize: 10, marginTop: 5, color: 'rgb(var(--g-300))' }}>
        <span>🔫 {a.weaponName || 'No weapon — melee only'}</span>
        {weaponState && (
          <span style={{ color: weaponState === 'READY' ? (a.weaponCondition === 'DAMAGED' ? '#fbbf24' : '#86efac') : weaponState === 'OFFLINE' ? '#f87171' : '#f59e0b', fontWeight: 700 }}>
            {weaponState === 'READY' ? `${a.ammo}/${a.magSize}${a.weaponCondition === 'DAMAGED' ? ' · DMG' : ''}` : weaponState}
          </span>
        )}
      </div>
    </div>
  )
}

// ── Crosshair ────────────────────────────────────────────────────────────────
// Positioned every animation frame from combatManager.aim (imperative DOM, no
// React re-render). Colour/label reflect the REAL firing state:
//   white  = aim point in open space        orange = enemy in the beam, in range
//   dim    = enemy in the beam, out of range / weapon not ready
//   X mark = a hit confirmed by the damage pipeline (hitMarkerAt)
function Crosshair({ active }) {
  const ref = useRef(null), labelRef = useRef(null), ringRef = useRef(null), pipRef = useRef(null)
  const hitAt = useCombatStore((s) => s.hitMarkerAt)
  const [hit, setHit] = useState(false)
  useEffect(() => {
    if (!hitAt) return
    setHit(true)
    const t = setTimeout(() => setHit(false), 160)
    return () => clearTimeout(t)
  }, [hitAt])
  useEffect(() => {
    if (!active) return
    let raf = 0, lastLabel = ''
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const el = ref.current, aim = combatManager.aim, pip = pipRef.current
      if (!el) return
      if (pip) {
        // The gun's real impact point; hidden when it sits on the crosshair.
        const show = aim.visible && aim.impactVisible && Math.hypot(aim.ix - aim.x, aim.iy - aim.y) > 6
        pip.style.opacity = show ? '1' : '0'
        if (show) {
          pip.style.transform = `translate(${aim.ix}px, ${aim.iy}px) translate(-50%, -50%) rotate(45deg)`
          pip.style.borderColor = aim.willHit ? '#fb923c' : 'rgba(255,255,255,.8)'
        }
      }
      if (!aim.visible) { el.style.opacity = '0'; return }
      el.style.opacity = '1'
      el.style.transform = `translate(${aim.x}px, ${aim.y}px) translate(-50%, -50%)`
      const hot = aim.onTarget && aim.inRange && aim.ready && !aim.outOfArc
      const color = aim.onTarget ? (hot ? '#fb923c' : 'rgba(251,146,60,.55)') : 'rgba(255,255,255,.75)'
      const ring = ringRef.current
      if (ring) { ring.style.borderColor = color; ring.style.transform = aim.onTarget ? 'scale(0.82)' : 'scale(1)' }
      const label = !aim.weapon ? '' : aim.reloading ? 'RELOADING' : aim.outOfArc ? 'OUT OF ARC' : aim.onTarget && !aim.inRange ? `OUT OF RANGE · ${Math.round(aim.dist)}` : aim.onTarget ? (aim.ready ? 'TARGET' : 'COOLING') : ''
      if (label !== lastLabel && labelRef.current) { labelRef.current.textContent = label; lastLabel = label }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [active])
  if (!active) return null
  return (
    <>
    <div ref={pipRef} title="Where your weapon will actually hit" style={{ position: 'fixed', left: 0, top: 0, width: 12, height: 12, opacity: 0, willChange: 'transform', pointerEvents: 'none', border: '2px solid rgba(255,255,255,.8)', transform: 'rotate(45deg)', boxShadow: '0 0 0 1px rgba(0,0,0,.5)' }} />
    <div ref={ref} style={{ position: 'fixed', left: 0, top: 0, width: 44, height: 44, opacity: 0, willChange: 'transform', pointerEvents: 'none' }}>
      <div ref={ringRef} style={{ position: 'absolute', inset: 4, borderRadius: '50%', border: '1.5px solid rgba(255,255,255,.75)', transition: 'transform 90ms, border-color 90ms', boxShadow: '0 0 0 1px rgba(0,0,0,.45), inset 0 0 0 1px rgba(0,0,0,.45)' }} />
      <div style={{ position: 'absolute', top: '50%', left: '50%', width: 3, height: 3, borderRadius: '50%', background: '#fff', boxShadow: '0 0 0 1px rgba(0,0,0,.6)', transform: 'translate(-50%,-50%)' }} />
      {['0deg', '90deg'].map((r) => (
        <div key={r} style={{ position: 'absolute', top: '50%', left: '50%', width: 14, height: 1.5, background: 'rgba(255,255,255,.75)', boxShadow: '0 0 0 0.5px rgba(0,0,0,.5)', transform: `translate(-50%,-50%) rotate(${r})` }} />
      ))}
      {hit && ['45deg', '-45deg'].map((r) => (
        <div key={r} style={{ position: 'absolute', top: '50%', left: '50%', width: 26, height: 3, background: '#fca5a5', borderRadius: 2, boxShadow: '0 0 6px #ef4444', transform: `translate(-50%,-50%) rotate(${r})` }} />
      ))}
      <div ref={labelRef} style={{ position: 'absolute', top: 46, left: '50%', transform: 'translateX(-50%)', whiteSpace: 'nowrap', fontSize: 9, fontWeight: 800, letterSpacing: '.08em', color: '#fde68a', textShadow: '0 1px 2px #000' }} />
    </div>
    </>
  )
}

// Bottom weapon slots — real readiness from the actor mirror (WeaponManager).
function WeaponSlots({ player }) {
  const slots = [
    { key: 'LMB', icon: '🔫', name: player?.weaponName, ready: !!player?.weaponName && !player.reloading && player.ammo > 0 && player.weaponCondition !== 'OFFLINE' && player.weaponCondition !== 'JAMMED',
      sub: player?.weaponName ? (player.weaponCondition === 'OFFLINE' || player.weaponCondition === 'JAMMED' ? player.weaponCondition.toLowerCase() : player.reloading ? 'reload' : `${player.ammo}/${player.magSize}`) : 'none' },
    { key: 'RMB', icon: '🗡', name: player?.secondaryName || 'Melee Strike', ready: player?.secondaryReady !== false,
      sub: player?.secondaryCondition === 'OFFLINE' || player?.secondaryCondition === 'JAMMED' ? player.secondaryCondition.toLowerCase() : player?.secondaryReady === false ? 'cooling' : 'ready' },
  ]
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      {slots.map((s) => (
        <div key={s.key} title={s.name || 'No weapon mounted'} style={{
          minWidth: 78, padding: '6px 8px', borderRadius: 10, display: 'flex', flexDirection: 'column', alignItems: 'center',
          background: 'rgb(var(--g-900) / 0.9)', border: `1px solid ${s.ready ? 'rgb(var(--a-500))' : 'rgb(var(--g-700))'}`, opacity: s.name ? 1 : 0.5,
        }}>
          <span style={{ fontSize: 16, lineHeight: 1 }}>{s.icon}</span>
          <span style={{ fontSize: 9, color: 'rgb(var(--g-200))', marginTop: 3, fontWeight: 700 }}>{s.key}</span>
          <span style={{ fontSize: 8, color: s.ready ? '#86efac' : '#f59e0b', marginTop: 1, textTransform: 'uppercase', letterSpacing: '.04em' }}>{s.sub}</span>
        </div>
      ))}
    </div>
  )
}

const keyName = (k) => ({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ' ': 'Space' }[k] ?? (k || '').toUpperCase())
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
const CAM_LABELS = { default: 'Combat', shoulder: 'Shoulder (F1)', tactical: 'Tactical (F2)', orbit: 'Orbit (F3)', topdown: 'Top-Down (F4)' }

function Notices() {
  const notices = useCombatStore((s) => s.notices)
  const [, force] = useState(0)
  useEffect(() => { const t = setInterval(() => force(n => n + 1), 500); return () => clearInterval(t) }, [])
  const now = performance.now()
  const live = notices.filter(n => now - n.at < 4200)
  if (!live.length) return null
  return (
    <div style={{ position: 'absolute', bottom: 96, left: '50%', transform: 'translateX(-50%)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
      {live.map(n => (
        <div key={n.id} style={{ fontSize: 12, fontWeight: 700, color: '#fde68a', background: 'rgb(var(--g-900) / 0.85)', border: '1px solid #f59e0b88', padding: '4px 12px', borderRadius: 8, opacity: Math.max(0.15, 1 - (now - n.at - 2800) / 1400) }}>
          ⚠ {n.text}
        </div>
      ))}
    </div>
  )
}

function PauseOverlay() {
  return (
    <div data-hud-ui style={{ ...sheet, pointerEvents: 'auto' }}>
      <div style={panel}>
        <div style={{ fontSize: 24, fontWeight: 900, letterSpacing: '.08em', color: '#fff' }}>PAUSED</div>
        <div style={{ fontSize: 11, color: 'rgb(var(--g-400))', marginTop: 4 }}>Esc to resume · the robots are frozen</div>
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <button onClick={() => combatManager.togglePause(false)} style={btn('rgb(var(--a-600))')}>▶ Resume</button>
          <button onClick={() => combatManager.restart()} style={btn('rgb(var(--g-700))')}>↻ Restart</button>
          <button onClick={() => combatManager.stop()} style={btn('#dc2626')}>Exit Arena</button>
        </div>
      </div>
    </div>
  )
}

function ResultOverlay({ result }) {
  // Two views of the same match: the scoreboard, and why it went that way.
  // The report is a TAB rather than a separate screen so the loop stays one
  // click wide — look at what broke, then go fix it.
  const [tab, setTab] = useState('result')
  const title = result.outcome === 'victory' ? 'VICTORY' : result.outcome === 'defeat' ? 'DEFEAT' : 'DRAW'
  const color = result.outcome === 'victory' ? '#22c55e' : result.outcome === 'defeat' ? '#ef4444' : '#f59e0b'
  const you = result.stats[result.playerId], foe = result.stats[result.enemyId]
  const ys = result.scores?.[result.playerId], fs = result.scores?.[result.enemyId]
  const judged = /JUDGE/i.test(result.method || '')
  const myReport = result.report?.[result.playerId] || null
  const Row = ({ label, a, b }) => (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 1fr', fontSize: 12, padding: '3px 0', borderTop: '1px solid rgb(var(--g-800))' }}>
      <span style={{ textAlign: 'right', color: '#fff', fontWeight: 700 }}>{a}</span>
      <span style={{ textAlign: 'center', color: 'rgb(var(--g-400))', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</span>
      <span style={{ textAlign: 'left', color: '#fff', fontWeight: 700 }}>{b}</span>
    </div>
  )
  return (
    <div data-hud-ui style={{ ...sheet, pointerEvents: 'auto', background: 'rgba(0,0,0,.35)' }}>
      <div style={{ ...panel, minWidth: tab === 'report' ? 520 : 360, maxWidth: 560, borderColor: color }}>
        <div style={{ fontSize: 30, fontWeight: 900, letterSpacing: '.1em', color }}>{title}</div>
        {/* How it was won, stated plainly — a judge's decision and a knockout
            are very different results and the screen should never blur them. */}
        <div style={{
          display: 'inline-block', marginTop: 6, padding: '3px 12px', borderRadius: 999,
          fontSize: 11, fontWeight: 900, letterSpacing: '.12em',
          background: 'rgb(var(--g-800))', color, border: `1px solid ${color}`,
        }}>
          {result.method || 'KNOCKOUT'}
        </div>
        <div style={{ fontSize: 12, color: 'rgb(var(--g-300))', marginTop: 6 }}>
          {result.winnerName ? `${result.winnerName} wins` : 'No winner'} · {fmtTime(result.elapsed)}
        </div>
        {/* Tabs. Only offered when a report actually exists. */}
        {myReport && (
          <div data-hud-ui style={{ display: 'flex', gap: 4, marginTop: 12, pointerEvents: 'auto' }}>
            {[['result', 'Result'], ['report', 'Battle report']].map(([k, label]) => (
              <button key={k} data-testid={`result-tab-${k}`} onClick={() => setTab(k)}
                style={{
                  ...btn(tab === k ? 'rgb(var(--a-600))' : 'rgb(var(--g-700))'),
                  padding: '5px 14px', fontSize: 11,
                }}>{label}</button>
            ))}
          </div>
        )}

        {tab === 'report' && myReport && (
          <div style={{ marginTop: 14, width: '100%' }}>
            <BattleReport report={myReport} name={you?.name} />
          </div>
        )}

        {tab === 'result' && <div style={{ marginTop: 14, width: '100%' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 1fr', fontSize: 11, fontWeight: 800, marginBottom: 2 }}>
            <span style={{ textAlign: 'right', color: TEAM.player }}>{you?.name || 'You'}</span><span /><span style={{ textAlign: 'left', color: TEAM.enemy }}>{foe?.name || 'Enemy'}</span>
          </div>
          <Row label="hits landed" a={you?.hits ?? 0} b={foe?.hits ?? 0} />
          <Row label="damage dealt" a={you?.dealt ?? 0} b={foe?.dealt ?? 0} />
          <Row label="damage taken" a={you?.taken ?? 0} b={foe?.taken ?? 0} />
          <Row label="parts lost" a={you?.partsLost ?? 0} b={foe?.partsLost ?? 0} />
        </div>}

        {/* The judges' card. Always shown, not only on a decision: these are
            the numbers the match WOULD have been decided on, which is how a
            competitor learns what the scoring actually rewards. */}
        {tab === 'result' && ys && fs && (
          <div style={{ marginTop: 14, width: '100%' }}>
            <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.1em', color: 'rgb(var(--g-400))', textAlign: 'center', marginBottom: 3 }}>
              JUDGES' SCORECARD{judged ? '' : ' (not used — match ended early)'}
            </div>
            <Row label={`damage · ${JUDGE_POINTS.damage}`} a={ys.damage} b={fs.damage} />
            <Row label={`aggression · ${JUDGE_POINTS.aggression}`} a={ys.aggression} b={fs.aggression} />
            <Row label={`control · ${JUDGE_POINTS.control}`} a={ys.control} b={fs.control} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 1fr', fontSize: 15, padding: '6px 0 0', borderTop: `2px solid ${color}`, marginTop: 2 }}>
              <span style={{ textAlign: 'right', fontWeight: 900, color: ys.total >= fs.total ? '#fff' : 'rgb(var(--g-500))' }}>{ys.total}</span>
              <span style={{ textAlign: 'center', color: 'rgb(var(--g-400))', fontSize: 10, textTransform: 'uppercase', letterSpacing: '.06em', alignSelf: 'center' }}>total · {JUDGE_TOTAL}</span>
              <span style={{ textAlign: 'left', fontWeight: 900, color: fs.total >= ys.total ? '#fff' : 'rgb(var(--g-500))' }}>{fs.total}</span>
            </div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, marginTop: 18, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button onClick={() => combatManager.restart()} style={btn('rgb(var(--a-600))')}>↻ Rematch</button>
          {/* Straight from "my rear plate broke" to the part, selected, with
              Properties open. That is the whole learning loop in one click. */}
          <button data-testid="quick-rebuild" onClick={() => combatManager.editRobot()} style={btn('#0ea5e9')}>🔧 Edit bot</button>
          <button onClick={() => combatManager.stop()} style={btn('rgb(var(--g-700))')}>Back to Editor</button>
        </div>
      </div>
    </div>
  )
}

// ── Replay controls ──────────────────────────────────────────────────────────
// Shown instead of the live match furniture when the arena is replaying. Play /
// pause, a speed picker, a scrubbable timeline, and a switch for which robot
// the camera follows — the spectator controls, reused here.
function ReplayBar({ replay, robots, followId }) {
  const pct = replay.duration > 0 ? (replay.t / replay.duration) * 100 : 0
  const fmt = (v) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`
  return (
    <div data-hud-ui data-testid="replay-bar" style={{
      position: 'absolute', left: '50%', bottom: 18, transform: 'translateX(-50%)',
      pointerEvents: 'auto', width: 'min(560px, 82vw)', padding: '10px 14px', borderRadius: 12,
      background: 'rgba(16,20,26,.93)', border: '1px solid rgba(148,163,184,.3)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 7 }}>
        <span style={{ fontSize: 9, fontWeight: 900, letterSpacing: '.12em', color: '#38bdf8' }}>REPLAY</span>
        <span style={{ fontSize: 11, color: 'rgb(var(--g-300))', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{replay.name}</span>
        <span style={{ marginLeft: 'auto', fontSize: 11, fontVariantNumeric: 'tabular-nums', color: 'rgb(var(--g-400))' }}>
          {fmt(replay.t)} / {fmt(replay.duration)}
        </span>
      </div>

      <input
        type="range" min={0} max={Math.max(0.01, replay.duration)} step={0.01} value={replay.t}
        data-testid="replay-scrub"
        onChange={(e) => combatManager.replayControl({ seek: Number(e.target.value) })}
        style={{ width: '100%', accentColor: '#38bdf8' }}
      />

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 7 }}>
        <button data-testid="replay-play" onClick={() => combatManager.replayControl({ playing: !replay.playing })}
          style={btn('rgb(var(--a-600))')}>{replay.playing ? '❚❚ Pause' : '▶ Play'}</button>
        {[0.5, 1, 2].map(v => (
          <button key={v} onClick={() => combatManager.replayControl({ speed: v })}
            style={{ ...btn(replay.speed === v ? '#38bdf8' : 'rgb(var(--g-700))'), padding: '5px 9px', fontSize: 10 }}>
            {v}×
          </button>
        ))}
        {/* Follow: a replay is watched, so the camera is yours to point. */}
        {robots.length > 1 && (
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
            {robots.map((r, i) => (
              <button key={r.id} data-testid={`replay-follow-${i}`} onClick={() => combatManager.followRobot(r.id)}
                title={`Follow ${r.name}`}
                style={{ ...btn(followId === r.id ? '#38bdf8' : 'rgb(var(--g-700))'), padding: '5px 9px', fontSize: 10, maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {r.name}
              </button>
            ))}
          </span>
        )}
        <button onClick={() => combatManager.stop()} style={{ ...btn('rgb(var(--g-700))'), padding: '5px 9px', fontSize: 10 }}>Exit</button>
      </div>
    </div>
  )
}

// ── Test arena readout ───────────────────────────────────────────────────────
// What you came to find out: is the weapon doing damage, and how much. Plus a
// repair button, because testing the same thing twice is the whole point.
function PracticeBar({ practice }) {
  const stat = (label, value, color = '#fff') => (
    <span style={{ fontSize: 10, color: 'rgb(var(--g-400))' }}>
      {label} <b style={{ color, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
    </span>
  )
  return (
    <div data-hud-ui data-testid="practice-bar" style={{
      position: 'absolute', left: '50%', bottom: 72, transform: 'translateX(-50%)',
      pointerEvents: 'auto', display: 'flex', alignItems: 'center', gap: 14,
      padding: '8px 14px', borderRadius: 11,
      background: 'rgba(16,20,26,.93)', border: '1px solid rgba(56,189,248,.35)',
    }}>
      <span style={{ fontSize: 9, fontWeight: 900, letterSpacing: '.12em', color: '#38bdf8' }}>TEST ARENA</span>
      {stat('DPS', practice.dps ?? 0, '#86efac')}
      {stat('dealt', practice.dealt ?? 0)}
      {stat('accuracy', practice.accuracy == null ? '—' : `${practice.accuracy}%`)}
      {stat('hardest hit taken', practice.peakTaken ?? 0, '#fca5a5')}
      <button data-testid="repair-dummy" onClick={() => combatManager.repairDummy()}
        style={{ ...btn('rgb(var(--g-700))'), padding: '5px 10px', fontSize: 10 }}>↻ Repair</button>
      <button onClick={() => combatManager.stop()}
        style={{ ...btn('#dc2626'), padding: '5px 10px', fontSize: 10 }}>Exit</button>
    </div>
  )
}

export default function CombatHUD() {
  const arenaActive = useCombatStore((s) => s.arenaActive)
  const actors = useCombatStore((s) => s.actors)
  const status = useCombatStore((s) => s.status)
  const playerId = useCombatStore((s) => s.playerId)
  const enemyId = useCombatStore((s) => s.enemyId)
  const cameraMode = useCombatStore((s) => s.cameraMode)
  const paused = useCombatStore((s) => s.paused)
  const elapsed = useCombatStore((s) => s.elapsed)
  const remaining = useCombatStore((s) => s.remaining)
  const replay = useCombatStore((s) => s.replay)
  const practice = useCombatStore((s) => s.practice)
  const difficulty = useCombatStore((s) => s.difficulty)
  const result = useCombatStore((s) => s.result)
  const keys = useGameStore((s) => s.controls.p1)
  if (!arenaActive) return null

  const list = Object.values(actors)
  const player = (playerId && actors[playerId]) || list[0]
  const enemy = (enemyId && actors[enemyId]) || list[1]
  const fighting = status === 'fighting'

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: Z_HUD, pointerEvents: 'none', userSelect: 'none' }}>
      {/* Player (top-left) + Enemy (top-right) */}
      <div style={{ position: 'absolute', top: 14, left: 14 }}>{player && <CombatantCard a={player} side="left" />}</div>
      <div style={{ position: 'absolute', top: 14, right: 14 }}>{enemy && <CombatantCard a={enemy} side="right" />}</div>

      {/* Match clock + difficulty + camera mode (top-centre). A replay shows
          its own timeline on the replay bar, so this would just be wrong. */}
      {!replay && !practice && <div style={{ position: 'absolute', top: 14, left: '50%', transform: 'translateX(-50%)', textAlign: 'center' }}>
        {/* Counts DOWN from 3:00. Turns amber under 30s and red under 10s, so
            the last of the round reads at a glance without a separate warning. */}
        <div style={{
          fontSize: 22, fontWeight: 900, fontVariantNumeric: 'tabular-nums',
          color: remaining <= 10 ? '#fca5a5' : remaining <= 30 ? '#fbbf24' : '#fff',
          textShadow: '0 1px 3px #000, 0 0 10px rgba(34,211,238,.35)',
          background: 'linear-gradient(180deg, rgba(58,65,76,.92), rgba(24,29,37,.92))',
          padding: '2px 16px', borderRadius: 10, border: '1px solid rgba(148,163,184,.35)',
          borderBottom: `2px solid ${remaining <= 10 ? '#ef4444' : '#f59e0b'}`,
        }}>
          {fmtTime(remaining)}
        </div>
        <div style={{ fontSize: 9, color: 'rgb(var(--g-400))', marginTop: 4, background: 'rgb(var(--g-900) / 0.6)', padding: '2px 8px', borderRadius: 6, display: 'inline-block' }}>
          AI {difficulty} · 📷 {CAM_LABELS[cameraMode] || 'Combat'} · F1–F4
        </div>
      </div>}

      {/* Crosshair on the real aim point (only while fighting and not paused) */}
      <Crosshair active={fighting && !paused && !replay} />

      {/* Player overheat vignette */}
      {player?.overheated && (
        <div style={{ position: 'absolute', inset: 0, boxShadow: 'inset 0 0 180px 40px rgba(239,68,68,.35)' }} />
      )}

      {/* Tipped over — tell the player what to press, and whether it is ready.
          A robot with no power cannot right itself, so say that instead. */}
      {player?.tipped && player?.state !== 'destroyed' && (
        <div style={{
          position: 'absolute', left: '50%', top: '58%', transform: 'translateX(-50%)',
          padding: '9px 16px', borderRadius: 11, textAlign: 'center', pointerEvents: 'none',
          background: 'rgba(20,25,32,.9)', border: `1.5px solid ${player.powerDown ? '#7f1d1d' : '#f59e0b'}`,
        }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: player.powerDown ? '#fecaca' : '#fbbf24' }}>
            {player.powerDown ? 'DISABLED' : 'TIPPED OVER'}
          </div>
          <div style={{ fontSize: 10, color: 'rgb(var(--g-300))', marginTop: 2 }}>
            {player.powerDown
              ? 'No power — you cannot right yourself'
              : player.flipReady ? <>Press <b>{flipKeyLabel()}</b> to right yourself</> : 'Righting… recharging'}
          </div>
        </div>
      )}

      {/* Knockout count. Shown for whoever is being counted out, because a
          player needs to know both "get up" and "nearly there". */}
      {(player?.koLeft != null || enemy?.koLeft != null) && status === 'fighting' && (() => {
        const onPlayer = player?.koLeft != null
        const n = onPlayer ? player.koLeft : enemy.koLeft
        return (
          <div style={{
            position: 'absolute', left: '50%', top: '22%', transform: 'translateX(-50%)',
            padding: '10px 22px', borderRadius: 12, textAlign: 'center', pointerEvents: 'none',
            background: 'rgba(20,25,32,.92)', border: `2px solid ${onPlayer ? '#ef4444' : '#22c55e'}`,
          }}>
            <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: '.12em', color: 'rgb(var(--g-400))' }}>
              {onPlayer ? 'YOU ARE BEING COUNTED OUT' : 'OPPONENT COUNTED OUT'}
            </div>
            <div style={{ fontSize: 34, fontWeight: 900, fontVariantNumeric: 'tabular-nums', color: onPlayer ? '#fca5a5' : '#86efac' }}>{n}</div>
          </div>
        )
      })()}

      {replay && <ReplayBar replay={replay} robots={Object.values(actors)} followId={playerId} />}
      {practice && !replay && status === 'fighting' && <PracticeBar practice={practice} />}

      {status === 'loading' && <div style={bannerStyle}>Deploying…</div>}

      <Notices />

      {/* Bottom: weapons · controls · pause/exit (the pause / result sheets carry their own actions) */}
      {!replay && !(paused && fighting) && status !== 'over' && <div style={{ position: 'absolute', bottom: 16, left: 0, right: 0, display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', padding: '0 18px', gap: 12 }}>
        <div data-hud-ui style={{ pointerEvents: 'auto' }}><WeaponSlots player={player} /></div>
        <div style={{ fontSize: 11, color: 'rgb(var(--g-400))', textAlign: 'center', alignSelf: 'center', background: 'rgb(var(--g-900) / 0.6)', padding: '4px 10px', borderRadius: 8 }}>
          <b style={kb}>{keyName(keys.up)}{keyName(keys.left)}{keyName(keys.down)}{keyName(keys.right)}</b> drive · <b style={kb}>Mouse</b> aim · <b style={kb}>LMB</b> fire · <b style={kb}>RMB</b> melee · <b style={kb}>Esc</b> pause
        </div>
        <div data-hud-ui style={{ pointerEvents: 'auto', display: 'flex', gap: 8 }}>
          {fighting && <button onClick={() => combatManager.togglePause()} style={btn('rgb(var(--g-700))', true)}>{paused ? '▶ Resume' : '❚❚ Pause'}</button>}
          <button onClick={() => combatManager.stop()} style={btn('#dc2626', true)}>Exit Arena</button>
        </div>
      </div>}

      {paused && fighting && <PauseOverlay />}
      {status === 'over' && result && <ResultOverlay result={result} />}
    </div>
  )
}

const kb = { color: 'rgb(var(--g-200))' }
const badge = (color) => ({ fontSize: 8, fontWeight: 800, letterSpacing: '.06em', padding: '1px 5px', borderRadius: 4, background: color, color: '#fff' })
const btn = (bg, small) => ({ padding: small ? '8px 14px' : '10px 18px', borderRadius: 9, fontWeight: 700, fontSize: 12, color: '#fff', background: bg, border: 'none', cursor: 'pointer' })
// Sheets start below the top cards (≈ 250 px) so they never overlap them, and
// scroll on short viewports.
const sheet = { position: 'absolute', inset: 0, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'min(250px, 28vh) 16px 16px', overflow: 'auto' }
const panel = { display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '22px 30px', borderRadius: 16, background: 'rgb(var(--g-900) / 0.96)', border: '1.5px solid rgb(var(--a-500))', boxShadow: '0 12px 40px rgba(0,0,0,.5)' }
const bannerStyle = {
  position: 'absolute', top: '40%', left: '50%', transform: 'translate(-50%,-50%)',
  padding: '12px 28px', borderRadius: 12, fontSize: 22, fontWeight: 800, color: '#fff',
  background: 'rgb(var(--g-900) / 0.9)', border: '1.5px solid rgb(var(--a-500))', pointerEvents: 'none',
}
