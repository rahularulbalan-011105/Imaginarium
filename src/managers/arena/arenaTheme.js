// How the arena LOOKS. Visual only: every theme sits on the identical physics
// layout (combat/arenaLayout.js), so a theme can never change how a match plays.
export const ARENA_THEMES = [
  ['minimal', 'Studio White', 'Matte white, black seams, one red accent'],
  ['industrial', 'Steel Hall', 'The original dark steel arena'],
]
export const DEFAULT_ARENA_THEME = 'minimal'
const KEY = 'arena.theme'

export function arenaTheme() {
  try { const t = localStorage.getItem(KEY); return ARENA_THEMES.some(([id]) => id === t) ? t : DEFAULT_ARENA_THEME } catch { return DEFAULT_ARENA_THEME }
}
export function setArenaTheme(id) {
  try { localStorage.setItem(KEY, id) } catch { /* private mode */ }
}
