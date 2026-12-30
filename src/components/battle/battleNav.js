// ─────────────────────────────────────────────────────────────────────────────
// Into the battle screen and back out of it.
//
// The Battle tab opens the full-screen setup at once. Leaving it puts the
// editor back the way it was: the same section, the side panel open or closed
// as it was. A "fix it" button (Add a motor, Add a weapon…) leaves for the
// right editor section and lights a "Back to battle" button there.
// ─────────────────────────────────────────────────────────────────────────────

import { useGameStore } from '../../stores/gameStore.js'
import { useUiStore } from '../../stores/uiStore.js'
import { FIX_TARGET } from '../../combat/battleReady.js'

let cameFrom = null   // { activePanel, panelOpen, railHidden } when the battle screen opened

/** Open the battle setup, remembering the editor as it is now. */
export function openBattle() {
  const ui = useUiStore.getState()
  if (!useGameStore.getState().lobbyOpen) cameFrom = { activePanel: ui.activePanel, panelOpen: ui.panelOpen, railHidden: ui.railHidden }
  useGameStore.getState().sync({ lobbyOpen: true, backToBattle: false })
}

/** Close it and put the editor back as it was (Back to editor, Escape). */
export function closeBattle() {
  useGameStore.getState().sync({ lobbyOpen: false })
  const was = cameFrom
  cameFrom = null
  if (!was) return
  const ui = useUiStore.getState()
  // the fallback Battle side panel is not a place anyone came "from"
  if (was.activePanel && was.activePanel !== 'battle') useUiStore.setState({ activePanel: was.activePanel })
  ui.setPanelOpen(!!was.panelOpen)
  if (!!ui.railHidden !== !!was.railHidden) useUiStore.setState({ railHidden: !!was.railHidden })
}

/** Leave the battle screen for an editor section, with a way straight back. */
export function leaveForEditor(panel) {
  cameFrom = null
  useGameStore.getState().sync({ lobbyOpen: false, backToBattle: true })
  const ui = useUiStore.getState()
  ui.setRailHidden?.(false)
  ui.setActivePanel(panel)
}

/** The fix button for a robot check: { label, run } or null. */
export function fixAction(fix) {
  const t = FIX_TARGET[fix]
  return t ? { label: t.label, run: () => leaveForEditor(t.panel) } : null
}

/** "Build my own": out to the parts library. */
export const buildMyOwn = () => leaveForEditor('library')
