// How the arena LOOKS. Visual only: every theme sits on the identical physics
// layout (combat/arenaLayout.js), so a theme can never change how a match plays.
export const ARENA_THEMES = [
  ['minimal', 'Studio White', 'Matte white, black seams, one red accent'],
  ['industrial', 'Steel Hall', 'The original dark steel arena'],
]
export const DEFAULT_ARENA_THEME = 'minimal'

// Studio White is the only look offered, for every match — including players who
// once saved Steel Hall. (To bring a picker back, read localStorage 'arena.theme' here.)
export function arenaTheme() { return DEFAULT_ARENA_THEME }
export function setArenaTheme() { /* one look only */ }
