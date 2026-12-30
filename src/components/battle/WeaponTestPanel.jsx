import { useEffect, useState } from 'react'
import { weaponTest } from '../../managers/ContactWeaponManager.js'
import { contactWeapon } from '../../combat/contactWeapons.js'
import { useSceneStore } from '../../stores/sceneStore.js'
import { useCombatStore } from '../../stores/combatStore.js'
import { weaponRootFor } from '../../utils/weaponAssembly.js'
import { sceneManager } from '../../managers/SceneManager.js'

/** Try a weapon on the bench: no code, no wiring, no match. */
export default function WeaponTestPanel({ selectedId }) {
  const rootId = weaponRootFor(selectedId)
  const weaponId = useSceneStore(s => s.objects.find(o => o.id === rootId)?.weaponId)
  const def = contactWeapon(weaponId)
  const [on, setOn] = useState(false)
  const [lines, setLines] = useState([])
  const arena = useCombatStore(s => s.arenaActive)
  useEffect(() => {
    setOn(false)
    return () => weaponTest.stop()
  }, [rootId, arena])
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => setLines(weaponTest.status()), 120)
    // Nothing keeps turning while the player is in another window or tab.
    const away = () => setOn(false), hidden = () => { if (document.hidden) setOn(false) }
    window.addEventListener('blur', away); document.addEventListener('visibilitychange', hidden)
    return () => { clearInterval(t); window.removeEventListener('blur', away); document.removeEventListener('visibilitychange', hidden); weaponTest.stop(); sceneManager.requestRender() }
  }, [on])
  if (!def) return null
  const start = () => { if (weaponTest.start(rootId)) setOn(true) }
  return (
    <div className="rounded-lg border p-2.5 flex flex-col gap-2 mb-2" style={{ borderColor: 'rgb(var(--g-700))' }} data-testid="weapon-test">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold" style={{ color: 'rgb(var(--g-100))' }}>Test weapon</span>
        <button onClick={on ? () => setOn(false) : start} data-testid="weapon-test-toggle" className="text-[11px] font-semibold px-2.5 py-1 rounded-lg text-white" style={{ background: on ? 'rgb(var(--g-600))' : 'rgb(var(--a-600))' }}>{on ? 'Stop' : 'Start'}</button>
      </div>
      {on && (
        <>
          <div className="flex gap-1.5 flex-wrap">
            {def.actions.map(a => (
              <button key={a.id} data-testid={`test-${a.id}`} onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); weaponTest.do(a.id) }} onLostPointerCapture={() => weaponTest.do(a.id, 'release')}
                className="flex-1 py-1.5 rounded-lg text-[11px] font-semibold border" style={{ borderColor: 'rgb(var(--g-600))', color: 'rgb(var(--g-100))' }}>{a.label}</button>
            ))}
          </div>
          <div className="text-[11px]" style={{ color: 'rgb(var(--g-400))' }}>{lines.map(l => `${l.label}: ${l.text}${l.channel === 'spin' ? ` ${Math.round(l.charge * 100)}%` : ''}`).join(', ')}</div>
        </>
      )}
    </div>
  )
}
