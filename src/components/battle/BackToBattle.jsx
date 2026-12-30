import { useGameStore } from '../../stores/gameStore.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { openBattle } from './battleNav.js'

/** In the editor, after leaving battle to fix the robot: one button back. */
export default function BackToBattle() {
  const back = useGameStore((s) => s.backToBattle && !s.lobbyOpen)
  const arena = useCombatStore((s) => s.arenaActive)
  if (!back || arena) return null
  return (
    <button type="button" onClick={openBattle} data-testid="back-to-battle" className="ui-btn"
      style={{ position: 'fixed', left: '50%', bottom: 84, transform: 'translateX(-50%)', zIndex: 45, height: 40, padding: '0 18px', fontSize: 14, fontWeight: 600, boxShadow: '0 4px 16px rgba(0,0,0,.25)' }}>
      ← Back to battle
    </button>
  )
}
