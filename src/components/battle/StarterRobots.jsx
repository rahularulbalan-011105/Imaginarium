// ─────────────────────────────────────────────────────────────────────────────
// "No robot yet": ready-made battle robots to fight with right away, and a way
// out to build one's own. Used by the bot setup and by the friend battle.
//
// Opening one replaces the project (asking first if anything is on screen). The
// player stays on the battle screen; the robot appears on the disc once the
// editor says the project is in (`constructa:project-applied`).
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from 'react'
import { useSceneStore } from '../../stores/sceneStore.js'
import { BATTLE_ROBOT_PRESETS, openPreset, presetThumb } from '../../utils/presets.js'
import { askConfirm } from '../ui/dialog.jsx'
import { buildMyOwn } from './battleNav.js'

const OPEN_TIMEOUT_MS = 30000

/** Resolves when the editor has applied the project just asked for. */
function projectApplied() {
  let done
  const p = new Promise((resolve, reject) => {
    const t = setTimeout(() => { window.removeEventListener('constructa:project-applied', on); reject(new Error('timed out')) }, OPEN_TIMEOUT_MS)
    const on = () => { clearTimeout(t); window.removeEventListener('constructa:project-applied', on); resolve() }
    window.addEventListener('constructa:project-applied', on)
    done = () => { clearTimeout(t); window.removeEventListener('constructa:project-applied', on) }
  })
  p.cancel = done
  return p
}

/** Load one ready-made robot in place of whatever is on screen. true = it is in. */
export async function openStarterRobot(preset) {
  if (useSceneStore.getState().objects.some(o => !o.transient)) {
    const ok = await askConfirm({ title: `Open "${preset.label}"?`, message: 'It replaces what is on screen now.', ok: 'Open' })
    if (!ok) return false
  }
  const applied = projectApplied()
  try { await openPreset(preset) } catch (e) { applied.cancel(); throw e }
  await applied
  return true
}

const line = (p) => [p.speed != null && `Speed ${Math.round(p.speed)}`, p.health != null && `Health ${Math.round(p.health)}`].filter(Boolean).join(' · ')

/**
 * The "No robot yet" plate. `label` = the small line over the title (You).
 * With `onCancel` it is "Change robot": the same list over a robot you already have.
 */
export default function StarterRobots({ label = 'You', className = '', onCancel = null }) {
  const [opening, setOpening] = useState(null)
  const [failed, setFailed] = useState(null)
  const pick = async (p) => {
    if (opening) return
    setFailed(null)
    setOpening(p.file)
    try { await openStarterRobot(p) } catch { setFailed(p.label) } finally { setOpening(null) }
  }
  return (
    <section className={`pm-plate pm-starter ${className}`} aria-label="Pick a robot" data-testid="no-robot">
      {label && <small>{label}</small>}
      <h2>{onCancel ? 'Change robot' : 'No robot yet'}</h2>
      <p>{onCancel ? 'Pick a ready-made robot, or build your own.' : 'Pick a ready-made one to fight right away.'}</p>
      <ul className="pm-starters" data-testid="starter-robots">
        {BATTLE_ROBOT_PRESETS.map(p => (
          <li key={p.file}>
            <button onClick={() => pick(p)} disabled={!!opening} data-testid={`starter-${p.file}`} aria-busy={opening === p.file}
              title={p.weapons?.length ? `Weapons: ${p.weapons.join(', ')}` : p.blurb}>
              <img src={presetThumb(p.file)} alt="" width={64} height={48} />
              <span>
                <b>{opening === p.file ? 'Opening…' : p.label}</b>
                {p.type && <i>{p.type}</i>}
                {line(p) && <em>{line(p)}</em>}
                {p.weapons?.length > 0 && <em>{p.weapons.join(' + ')}</em>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className="pm-note" data-bad="true" data-testid="starter-failed">{failed} did not open. Check your connection and try again.</p>}
      <div className="pm-starter-acts">
        <button className="pm-btn-text" onClick={buildMyOwn} data-testid="build-my-own">Build my own</button>
        {onCancel && <button className="pm-btn-text" onClick={onCancel} data-testid="change-robot-cancel">Keep my robot</button>}
      </div>
    </section>
  )
}
