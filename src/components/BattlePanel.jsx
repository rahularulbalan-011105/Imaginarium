import { openBattle } from './battle/battleNav.js'

// The Battle tab opens the full-screen setup directly (uiStore.setActivePanel),
// so this panel is only a fallback and is normally never seen.
export default function BattlePanel() {
  return (
    <div className="p-3" data-testid="battle-home">
      <button onClick={openBattle} data-testid="open-lobby" className="ui-btn ui-btn-primary w-full !h-11 justify-center text-[16px] font-bold">Open battle</button>
    </div>
  )
}
