import { SIDES, SIDE_LABEL, SIDE_GLYPH } from '../../combat/armorSides.js'
import { fmtT } from '../../combat/BattleAnalytics.js'

// ─────────────────────────────────────────────────────────────────────────────
// Battle report — why you won or lost, and what to change.
//
// Three parts, in the order a person actually asks the questions:
//   1. WHERE was I hit?      a plan view, shaded by damage taken per side
//   2. WHAT broke, and when? the ordered failure timeline
//   3. SO WHAT do I change?  tips that each name a number and an action
//
// Everything here is a read of the telemetry CombatManager already finished.
// No calculations, so the numbers on screen are exactly the numbers that were
// recorded.
// ─────────────────────────────────────────────────────────────────────────────

const heat = (share) => {
  // Cool grey → amber → red. A side nobody touched should look inert, not green
  // (green reads as "good armour" rather than "never hit").
  if (share <= 0.001) return 'rgb(var(--g-800))'
  const t = Math.min(1, share / 0.6)
  const r = Math.round(120 + 135 * t)
  const g = Math.round(130 - 90 * t)
  const b = Math.round(140 - 110 * t)
  return `rgb(${r},${g},${b})`
}

const KIND = {
  damaged:  { icon: '•', color: 'rgb(var(--g-400))' },
  wrecked:  { icon: '✕', color: '#fbbf24' },
  broke:    { icon: '⚠', color: '#f87171' },
  disabled: { icon: '⛔', color: '#fca5a5' },
  heat:     { icon: '🔥', color: '#fb923c' },
  tip:      { icon: '🔄', color: '#fbbf24' },
  flip:     { icon: '↻', color: '#86efac' },
  stagger:  { icon: '≈', color: '#fbbf24' },
}

/** Plan view of the robot with each side shaded by the damage it absorbed. */
function HeatMap({ tel }) {
  const share = tel.sideShare || {}
  const cell = (side, style) => (
    <div
      key={side}
      title={`${SIDE_LABEL[side]}: ${Math.round(tel.bySide[side] || 0)} damage (${Math.round((share[side] || 0) * 100)}%)`}
      style={{
        ...style, background: heat(share[side] || 0), borderRadius: 4,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        color: (share[side] || 0) > 0.25 ? '#fff' : 'rgb(var(--g-400))', fontWeight: 800,
      }}
    >
      <span style={{ fontSize: 9, letterSpacing: '.08em' }}>{SIDE_GLYPH[side]}</span>
      <span style={{ fontSize: 10 }}>{Math.round((share[side] || 0) * 100)}%</span>
    </div>
  )
  return (
    <div>
      {/* Front at the top: the robot is drawn as you drive it. */}
      <div style={{ display: 'grid', gridTemplateColumns: '34px 1fr 34px', gridTemplateRows: '30px 54px 30px', gap: 4, width: 190 }}>
        <div /> {cell('front', { gridColumn: '2' })} <div />
        {cell('left', {})} {cell('top', {})} {cell('right', {})}
        <div /> {cell('rear', { gridColumn: '2' })} <div />
      </div>
      <div style={{ fontSize: 9, color: 'rgb(var(--g-500))', marginTop: 5 }}>
        {Math.round(tel.totalTaken || 0)} damage taken{tel.unknownSide > 0 ? ` · ${Math.round(tel.unknownSide)} undirected` : ''}
      </div>
    </div>
  )
}

function WorstParts({ tel }) {
  const parts = (tel.worstParts || []).filter(p => p.damage > 0)
  if (!parts.length) return <div style={{ fontSize: 11, color: 'rgb(var(--g-500))' }}>No component took a scratch.</div>
  const max = parts[0].damage || 1
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {parts.map(p => (
        <div key={p.id} style={{ display: 'grid', gridTemplateColumns: '1fr 58px', gap: 6, alignItems: 'center' }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 10, color: p.broke ? '#f87171' : 'rgb(var(--g-300))', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {p.name}{p.critical ? ` · ${p.critical}` : ''}{p.broke ? ' · broke off' : p.wrecked ? ' · wrecked' : ''}
            </div>
            <div style={{ height: 4, borderRadius: 2, background: 'rgb(var(--g-800))', marginTop: 2 }}>
              <div style={{ width: `${(p.damage / max) * 100}%`, height: '100%', borderRadius: 2, background: p.broke ? '#ef4444' : '#f59e0b' }} />
            </div>
          </div>
          <div style={{ fontSize: 10, textAlign: 'right', color: 'rgb(var(--g-400))', fontVariantNumeric: 'tabular-nums' }}>
            {Math.round(p.damage)}{p.brokeAt != null ? ` · ${fmtT(p.brokeAt)}` : ''}
          </div>
        </div>
      ))}
    </div>
  )
}

function Timeline({ tel }) {
  const events = tel.timeline || []
  if (!events.length) return <div style={{ fontSize: 11, color: 'rgb(var(--g-500))' }}>Nothing broke and nothing went wrong.</div>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 148, overflowY: 'auto' }}>
      {events.map((e, i) => {
        const k = KIND[e.kind] || KIND.damaged
        return (
          <div key={i} style={{ display: 'flex', gap: 7, alignItems: 'baseline', fontSize: 10.5 }}>
            <span style={{ fontVariantNumeric: 'tabular-nums', color: 'rgb(var(--g-500))', minWidth: 30 }}>{fmtT(e.t)}</span>
            <span style={{ color: k.color }}>{k.icon}</span>
            <span style={{ color: 'rgb(var(--g-300))' }}>{e.text}</span>
          </div>
        )
      })}
    </div>
  )
}

function Tips({ tips }) {
  const tone = { high: '#f87171', mid: '#fbbf24', ok: '#86efac' }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
      {(tips || []).map((t, i) => (
        <div key={i} style={{ borderLeft: `3px solid ${tone[t.level] || tone.mid}`, paddingLeft: 8 }}>
          <div style={{ fontSize: 11.5, fontWeight: 800, color: '#fff' }}>{t.title}</div>
          <div style={{ fontSize: 10.5, color: 'rgb(var(--g-300))', lineHeight: 1.45, marginTop: 1 }}>{t.body}</div>
        </div>
      ))}
    </div>
  )
}

const Section = ({ title, children }) => (
  <div>
    <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: '.1em', color: 'rgb(var(--g-500))', marginBottom: 5 }}>{title}</div>
    {children}
  </div>
)

export default function BattleReport({ report, name }) {
  if (!report?.telemetry) {
    return <div style={{ fontSize: 11, color: 'rgb(var(--g-400))', padding: '12px 0' }}>No telemetry was recorded for this match.</div>
  }
  const tel = report.telemetry
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'left', width: '100%' }}>
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
        <Section title="WHERE YOU WERE HIT"><HeatMap tel={tel} /></Section>
        <div style={{ flex: 1, minWidth: 190 }}>
          <Section title="WHAT TOOK THE DAMAGE"><WorstParts tel={tel} /></Section>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 14, fontSize: 10, color: 'rgb(var(--g-400))', flexWrap: 'wrap' }}>
        <span>DPS <b style={{ color: '#fff' }}>{tel.dps}</b></span>
        <span>accuracy <b style={{ color: '#fff' }}>{tel.accuracy == null ? '—' : `${tel.accuracy}%`}</b></span>
        <span>hardest hit taken <b style={{ color: '#fff' }}>{Math.round(tel.peakImpact)}</b></span>
        {tel.overheats > 0 && <span>overheats <b style={{ color: '#fb923c' }}>{tel.overheats}</b></span>}
        {tel.tipOvers > 0 && <span>tip-overs <b style={{ color: '#fbbf24' }}>{tel.tipOvers}</b></span>}
      </div>

      <Section title="WHAT BROKE, AND WHEN"><Timeline tel={tel} /></Section>
      <Section title={`WHAT TO CHANGE${name ? ` ON ${name.toUpperCase()}` : ''}`}><Tips tips={report.tips} /></Section>
    </div>
  )
}
