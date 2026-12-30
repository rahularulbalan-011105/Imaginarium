import { useGameStore } from '../../stores/gameStore.js'
import { useUiStore } from '../../stores/uiStore.js'
import { useSceneStore } from '../../stores/sceneStore.js'

// Moving between the battle screens and the editor. The setup screen lies on top
// of the editor and never changes its section, so closing it puts the player
// back exactly where they were.

export const openBattle = () => useGameStore.getState().sync({ lobbyOpen: true })

/** Close the setup screen; nothing is left pending in the editor. */
export const closeBattle = () => useGameStore.getState().sync({ lobbyOpen: false, backToBattle: null })

/**
 * Leave battle to change the robot: opens an editor section and offers a
 * "Back to battle" button there. `from` = 'bot' | 'friend', the screen to return to.
 */
export function leaveToEditor(panel, { from = 'bot', robotId = null } = {}) {
  useGameStore.getState().sync({ lobbyOpen: false, backToBattle: from })
  if (panel === 'properties' && robotId) useSceneStore.getState().selectObject(robotId)   // its settings show for the selected part
  if (panel) useUiStore.getState().setActivePanel(panel)
}
