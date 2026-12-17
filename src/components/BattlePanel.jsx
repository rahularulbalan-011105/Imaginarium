import { useEffect, useState } from 'react'
import { useGameStore } from '../stores/gameStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useCombatStore } from '../stores/combatStore.js'
import { robotOptions, assemblyMembers } from '../utils/robotAssembly.js'
import { BASE_LABELS, battleKeys, keyLabel } from '../combat/battleControls.js'
import { onlineBattle } from '../managers/net/onlineBattle.js'
import { frontIndicator } from '../managers/FrontIndicator.js'

// The Battle section of the editor: which robot, one button into the lobby, and
// the keys you will drive it with. Everything else happens in the lobby.

const recall = () => { try { return localStorage.getItem('arena.robot') || '' } catch { return '' } }
const keep = (id) => { try { localStorage.setItem('arena.robot', id) } catch { /* private mode */ } }
const openLobby = () => useGameStore.getState().sync({ lobbyOpen: true })

/** The keys, following the player's saved bindings. */
function Keys() {
  const controls = useGameStore(s => s.controls)
  const k = battleKeys(controls)
  const rows = [...Object.keys(BASE_LABELS).map(id => [BASE_LABELS[id], keyLabel(k[id])]), ['Pick a weapon', '1 to 4'], ['Menu', 'Esc']]
  return (
    <section data-testid="controls-card">
      <h3 className="text-[13px] font-semibold mb-1" style={{ color: 'rgb(var(--g-200))' }}>Controls</h3>
      <dl className="m-0">
        {rows.map(([label, key]) => (
          <div key={label} className="flex items-center justify-between gap-2 py-1.5" style={{ borderTop: '1px solid rgb(var(--g-700))' }}>
            <dt className="text-[13px]" style={{ color: 'rgb(var(--g-400))' }}>{label}</dt>
            <dd className="m-0">
              <kbd className="inline-block min-w-[2.5rem] text-center px-2 py-0.5 rounded border text-[12px] font-semibold"
                style={{ borderColor: 'rgb(var(--g-600))', color: 'rgb(var(--g-100))' }}>{key}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export default function BattlePanel() {
  const objects = useSceneStore(s => s.objects)
  // re-subscribe so the list of robots refreshes when bonds or attachments change
  useRigidStore(s => s.bonds)
  useElectronicsStore(s => s.attachments)
  const arenaActive = useCombatStore(s => s.arenaActive)
  // One entry per assembled robot; arena-only parts (the stock opponent) never show.
  const robots = robotOptions().filter(o => !objects.find(x => x.id === o.id)?.transient)
  const [picked, setPicked] = useState(recall)
  const playerId = robots.find(r => r.id === picked)?.id
    || [...robots].sort((a, b) => assemblyMembers(b.id).length - assemblyMembers(a.id).length)[0]?.id || null

  // The FRONT arrow on the picked robot while this panel is open.
  useEffect(() => { frontIndicator.pin(arenaActive ? null : playerId); return () => frontIndicator.pin(null) }, [playerId, arenaActive])
  // Someone who followed an invite link lands straight in the room.
  useEffect(() => { if (onlineBattle.constructor.codeFromUrl?.()) openLobby() }, [])

  return (
    <div className="flex flex-col gap-4 p-3" data-testid="battle-home">
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] font-semibold" style={{ color: 'rgb(var(--g-200))' }}>Choose your robot</span>
        <select value={playerId || ''} disabled={!robots.length} data-testid="home-robot-select"
          onChange={e => { setPicked(e.target.value); keep(e.target.value) }}
          className="h-9 w-full px-2 rounded-md text-[13px] focus:outline-none"
          style={{ background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-600))', color: 'rgb(var(--g-100))' }}>
          {!robots.length && <option value="">No robot yet</option>}
          {robots.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </label>
      <button onClick={openLobby} data-testid="open-lobby" className="ui-btn ui-btn-primary w-full !h-11 justify-center text-[15px] font-semibold">
        Battle
      </button>
      <Keys />
    </div>
  )
}
