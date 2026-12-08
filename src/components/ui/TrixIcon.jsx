import { PATHS } from './Icon.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// TrixIcon — a toolbar / navigation button picture. It draws the shared Icon set
// bare (no tile, no drop shadow) in the button's own text colour:
//
//   resting    line drawing with a light tint
//   selected   accent colour with a deeper tint
//   muted      faded (a switched-off toggle)
//
// shape="circle" at 40px and up is a big round action button (Run / Stop on the
// Blocks canvas): a filled disc with a white glyph. Inline SVG only.
// ─────────────────────────────────────────────────────────────────────────────

export const TRIX = {
  pink:   '#FF2191',
  purple: '#8726F6',
  yellow: '#FFDE21',
  cyan:   '#19BCCF',
  sky:    '#2FADE7',
  green:  '#1ECE21',
  blue:   '#2926DC',
  orange: '#FF7104',
  red:    '#FF2C11',
  ink:    'var(--trix-ink)',
}

const ALIAS = { run: 'play', settings: 'gear', save: 'package' }
const ACCENT = 'rgb(var(--a-600))'

export default function TrixIcon({ name, glyph, color, shape = 'tile', size = 28, title, className = '', style, flat = false, selected = false, muted = false, mono = false }) {
  const key = glyph ?? ALIAS[name] ?? name
  const g = PATHS[key]
  if (!g) return null
  const a11y = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true }
  const disc = size >= 40
  const own = !mono && color && color !== TRIX.ink ? color : undefined
  const px = disc ? size : Math.round(size * 0.92)
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={px} height={px} viewBox={disc ? '-8 -8 40 40' : '0 0 24 24'}
      fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className={className} {...a11y}
      style={{
        display: 'block', flexShrink: 0,
        color: disc ? '#fff' : selected ? ACCENT : own,
        stroke: 'currentColor',
        opacity: muted ? 0.4 : undefined,
        '--ic-tint': selected ? 0.3 : 0.14,
        filter: disc && !flat ? 'drop-shadow(0 4px 10px rgb(0 0 0 / 0.18))' : undefined,
        ...style,
      }}>
      {disc && <circle cx="12" cy="12" r="19" stroke="none" fill={own ?? (name === 'run' ? '#C2410C' : '#374151')} />}
      {g}
    </svg>
  )
}
