// How the arena LOOKS. Visual only: every theme sits on the identical physics
// layout (combat/arenaLayout.js), so a theme can never change how a match plays.
export const ARENA_THEMES = [
  ['minimal', 'Studio White', 'Matte white, black seams, one red accent'],
  ['industrial', 'Steel Hall', 'The original dark steel arena'],
]
export const DEFAULT_ARENA_THEME = 'minimal'

// One look for every match: Studio White, toned to a soft grey so sparks and bare
// metal still show against it. (To bring a picker back, read localStorage 'arena.theme' here.)
export function arenaTheme() { return DEFAULT_ARENA_THEME }
export function setArenaTheme() { /* one look only */ }
