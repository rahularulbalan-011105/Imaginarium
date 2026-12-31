import { useEffect } from 'react'
import { onlineBattle } from '../managers/net/onlineBattle.js'
import { openBattle } from './battle/battleNav.js'

// The Battle tab opens the full-screen battle setup directly (NavRail), so this
// side panel is only a fallback for an old link to the 'battle' panel: one
// button into the battle screen. The keys are listed under Menu → Controls
// during a fight.
export default function BattlePanel() {
  // Someone who followed an invite link lands straight in the room.
  useEffect(() => { if (onlineBattle.constructor.codeFromUrl?.()) openBattle() }, [])
  return (
    <div className="flex flex-col gap-3 p-3" data-testid="battle-home">
      <p className="text-[13px] m-0" style={{ color: 'rgb(var(--g-400))' }}>Fight a bot, or a friend online.</p>
      <button onClick={openBattle} data-testid="open-lobby" className="ui-btn ui-btn-primary w-full !h-11 justify-center text-[16px] font-bold">
        Open battle
      </button>
    </div>
  )
}
