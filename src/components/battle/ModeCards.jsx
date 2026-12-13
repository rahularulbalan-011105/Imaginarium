import { MODES, MODE_IDS as ALL_MODE_IDS } from '../../combat/battleModes.js'
import { B } from './battleTheme.js'

// Only the Ultimate Battle is offered for now; the other modes stay in battleModes.js.
const MODE_IDS = ALL_MODE_IDS.filter(id => id === 'COMBINED')

// A small top view of each arena: the floor, and the pits when there are some.
function ArenaIcon({ id, color }) {
  const pits = MODES[id].pits
  return (
    <svg viewBox="0 0 64 48" width="64" height="48" aria-hidden="true">
      <rect x="4" y="4" width="56" height="40" rx="4" fill="#3B434D" stroke="#8B95A1" strokeWidth="1.5" />
      <circle cx="32" cy="24" r="8" fill="none" stroke={B.orange} strokeWidth="2" />
      <circle cx="32" cy="24" r="4.5" fill="none" stroke={B.teal} strokeWidth="1.5" />
      {pits && [[4, 4], [48, 4], [4, 34], [48, 34]].map(([x, y]) => <rect key={`${x}${y}`} x={x} y={y} width="12" height="10" rx="1.5" fill="#0B0D10" stroke="#F5B53D" strokeWidth="1.2" />)}
      {id === 'KNOCKOUT_ONLY' && <path d="M32 13 l7 3 v6 c0 5 -3 8 -7 10 c-4 -2 -7 -5 -7 -10 v-6 z" fill={color} opacity=".9" />}
      {id === 'COMBINED' && <path d="M25 17 l14 14 M39 17 l-14 14" stroke={color} strokeWidth="3" strokeLinecap="round" />}
      {id === 'PIT_ELIMINATION' && <path d="M22 24 h14 m-4 -4 l4 4 l-4 4" stroke={color} strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  )
}

/**
 * Choose your Battle: three cards, one picked. `picks` (online) = who picked
 * which, e.g. { COMBINED: ['You'], PIT_ELIMINATION: ['Ben'] }.
 */
export default function ModeCards({ value, onChange, picks = null, disabled = false, compact = false }) {
  const move = (e, i) => {
    const k = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]
    if (!k || disabled) return
    e.preventDefault()
    const next = MODE_IDS[(i + k + MODE_IDS.length) % MODE_IDS.length]
    onChange(next)
    e.currentTarget.parentElement.children[MODE_IDS.indexOf(next)]?.focus()
  }
  return (
    <div role="radiogroup" aria-label="Choose your Battle" data-testid="mode-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
      {MODE_IDS.map((id, i) => {
        const m = MODES[id], on = value === id
        return (
          <button key={id} role="radio" aria-checked={on} tabIndex={on || (!value && i === 0) ? 0 : -1} disabled={disabled}
            data-testid={`mode-${id}`} onClick={() => onChange(id)} onKeyDown={(e) => move(e, i)}
            style={{ textAlign: 'left', padding: '12px 16px', cursor: disabled ? 'default' : 'pointer', color: B.text, border: 0, position: 'relative', clipPath: 'polygon(0 0, calc(100% - 18px) 0, 100% 18px, 100% 100%, 18px 100%, 0 calc(100% - 18px))', background: on ? `repeating-linear-gradient(115deg, transparent 0 12px, ${B.orange}14 12px 14px), linear-gradient(135deg, ${B.orange}33, #1A130D)` : B.raised, boxShadow: on ? `inset 4px 0 0 ${B.orange}` : 'none', display: 'flex', flexDirection: compact ? 'row' : 'column', alignItems: compact ? 'center' : 'stretch', gap: compact ? 12 : 6, ...(compact && { padding: '8px 16px' }), opacity: disabled && !on ? 0.55 : 1, outlineOffset: 2 }}>
            {compact ? (
              <>
                <ArenaIcon id={id} color={on ? B.orange : '#C9D1D9'} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ display: 'block', fontSize: 17, fontStyle: 'italic', textTransform: 'uppercase' }}>{m.name}</b>
                  <span style={{ display: 'block', fontSize: 12, color: B.dim, lineHeight: 1.35 }}>{m.short}</span>
                  {picks?.[id]?.length > 0 && <span style={{ display: 'block', fontSize: 12, fontWeight: 700, color: B.teal }}>{picks[id].join(' and ')} picked this</span>}
                </span>
                {on && <span aria-hidden="true" style={{ fontSize: 18, fontWeight: 900, color: B.orange }}>✓</span>}
              </>
            ) : (
              <>
                <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <ArenaIcon id={id} color={on ? B.orange : '#C9D1D9'} />
                  {on && <span style={{ fontSize: 10, fontWeight: 900, letterSpacing: '.2em', textTransform: 'uppercase', color: '#1A0B02', background: B.orange, padding: '3px 8px', transform: 'skewX(-14deg)' }}>Selected</span>}
                </span>
                <b style={{ fontSize: 22, fontStyle: 'italic', textTransform: 'uppercase', letterSpacing: '.01em' }}>{m.name}</b>
                <span style={{ fontSize: 12.5, color: B.dim, lineHeight: 1.35 }}>{m.short}</span>
                {picks?.[id]?.length > 0 && <span style={{ fontSize: 12, fontWeight: 700, color: B.teal }}>{picks[id].join(' and ')} picked this</span>}
              </>
            )}
          </button>
        )
      })}
    </div>
  )
}
