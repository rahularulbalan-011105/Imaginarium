// The battle screens' own palette. Used only here; the editor keeps its theme.
// Dark chrome around a concrete floor, the same floor the arena is painted on:
// orange is your side, teal is the other.
export const B = {
  bg: '#14171B', panel: '#1C2025', raised: '#272D34', line: '#363E47',
  orange: '#F97316', orangeLt: '#FB923C', teal: '#2DD4BF', text: '#F4F5F6', dim: '#9BA5B0',
  floor: '#C9C7C0', ink: '#14171B', inkDim: '#4B525A', orangeInk: '#B4480A', tealInk: '#0B6B62', paint: '#A9A69D',
}

// Engineering signage lettering that ships with Windows; no web font to load.
export const FONT = "'Bahnschrift', 'Roboto Condensed', 'Arial Narrow', system-ui, sans-serif"
export const head = (size) => ({ fontFamily: FONT, fontStretch: '75%', fontWeight: 700, fontSize: size, lineHeight: 1.02, margin: 0 })

export const btnStyle = (kind = 'plain') => ({
  padding: '11px 18px', borderRadius: 6, fontWeight: 600, fontSize: 14, cursor: 'pointer',
  border: `1px solid ${kind === 'primary' ? B.orange : B.line}`,
  background: kind === 'primary' ? B.orange : B.raised,
  color: kind === 'primary' ? '#1A0B02' : B.text,
})

/** The one action a screen is for. */
export const goStyle = (on = true) => ({
  ...btnStyle('primary'), ...head(24), padding: '14px 40px', opacity: on ? 1 : 0.4, cursor: on ? 'pointer' : 'not-allowed', whiteSpace: 'nowrap',
})
