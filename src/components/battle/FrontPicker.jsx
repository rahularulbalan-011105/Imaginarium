import { useSceneStore } from '../../stores/sceneStore.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { combatManager } from '../../managers/CombatManager.js'
import { frontIndicator } from '../../managers/FrontIndicator.js'
import { recordSnapshot } from '../../managers/history/editorDispatch.js'
import { resolveFront, turnFront } from '../../combat/robotFront.js'
import { btnStyle } from './battleTheme.js'

/** Re-renders with the robot's front. */
export const useFront = (rootId) => useSceneStore(s => (rootId && s.objects.some(o => o.id === rootId) ? resolveFront(rootId).front : null))

/** Which way is forward? Each press turns it a quarter turn. */
export default function FrontPicker({ rootId, style, className, onTurned }) {
  const front = useFront(rootId)
  const live = useCombatStore(s => s.arenaActive)
  if (!front || (live && combatManager.online)) return null     // not in the middle of a friend's match
  const turn = () => {
    turnFront(rootId)
    // In a fight the robot is already standing one way, so the fight starts over.
    if (live) { onTurned?.(); combatManager.restart(); return }
    frontIndicator.flash(rootId)
    recordSnapshot('Robot front')
  }
  return <button className={className} style={className ? style : { ...btnStyle(), ...style }} data-testid="turn-front" data-front={front} onClick={turn}>{live ? '↻ Turn front (restarts the fight)' : '↻ Turn front'}</button>
}
