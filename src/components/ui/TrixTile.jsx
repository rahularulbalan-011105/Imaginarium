// The earlier tile icons, kept for the Build (electronics) and Code areas.
import { TRIX_ICONS } from './trixIcons.js'
import { PATHS } from './IconClassic.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// TrixIcon — the AtumX / Trix house icon style: a solid, brightly coloured
// rounded tile (or circle) with a bold white glyph and a soft drop-shadow.
//
//   <TrixIcon name="save" />                    // a real icon from the Trix pack
//   <TrixIcon glyph="cube" color={TRIX.purple} /> // an editor glyph drawn in the same style
//   <TrixIcon glyph="cpu" color={TRIX.cyan} shape="circle" />
//
// Pack icons come from trixIcons.js (generated from app-icons.zip). Anything the
// pack doesn't have is drawn from the line-icon set (Icon.jsx PATHS) in white on
// a Trix-palette tile, so both kinds sit together. Inline SVG only — offline /
// strict-CSP safe, like Icon.jsx. Ink (black) tiles follow --trix-ink per theme.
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

const SHADOW = 'drop-shadow(1px 2px 1.5px rgb(0 0 0 / 0.28))'

export const TRIX_NAMES = Object.keys(TRIX_ICONS)

// `selected` = the Trix "-selected" look: white tile, coloured glyph + coloured rim
// (used for the active tool). `muted` = a switched-off toggle: grey tile.
// `mono` = the black-and-white editor look: any colour becomes Trix ink (black in
// light theme), so tiles are black with white glyphs. `selected` inverts a mono
// tile in the ONE accent colour (orange) — the only colour on the main screen,
// reserved for the current tool/section and the primary action (Von Restorff).
const ACCENT = 'rgb(var(--a-600))'
export default function TrixIcon({ name, glyph, color, shape = 'tile', size = 28, title, className = '', style, flat = false, selected = false, muted = false, mono = false }) {
  const base = { display: 'block', flexShrink: 0, filter: flat ? undefined : SHADOW, ...style }
  const a11y = title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true }

  const def = name && TRIX_ICONS[name]
  if (def) {
    let body = mono && def.color ? def.body.replace(`fill="${def.color}"`, 'style="fill:var(--trix-ink)"') : def.body
    if (mono && selected) {  // inverted: white tile, accent rim + accent glyph
      body = body
        .replace('style="fill:var(--trix-ink)"', `style="fill:#fff;stroke:${ACCENT};stroke-width:5"`)
        .replace(/fill="white"/g, `style="fill:${ACCENT}"`)
        .replace(/stroke="white"/g, `style="stroke:${ACCENT}"`)
    }
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox={def.viewBox} fill="none"
        className={className} style={base} {...a11y}
        dangerouslySetInnerHTML={{ __html: body }} />
    )
  }
  if (mono) color = selected ? ACCENT : TRIX.ink

  const g = PATHS[glyph ?? name]
  if (!g) return null
  const tone = muted ? 'var(--trix-muted)' : (color ?? TRIX.ink)
  const bg = selected ? '#fff' : tone
  const ink = selected ? tone : '#fff'
  const rim = selected ? { stroke: tone, strokeWidth: 5 } : null
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 64 64" fill="none"
      className={`${className}${muted ? ' trix-muted' : ''}`} style={base} {...a11y}>
      {shape === 'circle'
        ? <circle cx="32" cy="32" r={selected ? 29.5 : 32} style={{ fill: bg, ...rim }} />
        : <rect x={selected ? 2.5 : 0} y={selected ? 2.5 : 0} width={selected ? 59 : 64} height={selected ? 59 : 64} rx="8" style={{ fill: bg, ...rim }} />}
      <g transform="translate(14 14) scale(1.5)" style={{ stroke: ink }} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill="none">
        {g}
      </g>
    </svg>
  )
}
