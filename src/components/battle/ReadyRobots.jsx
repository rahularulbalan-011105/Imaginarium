import { useState } from 'react'
import { findPreset, openPreset, presetThumb } from '../../utils/presets.js'
import { askConfirm } from '../ui/dialog.jsx'
import { useSceneStore } from '../../stores/sceneStore.js'
import { builtRobots } from '../../utils/robotAssembly.js'

// Ready-made robots to fight with at once, and a way to build your own.
// Used by the bot setup and by the friend battle.

const FILES = ['battle-bot', 'battle-bot-saw', 'battle-bot-hammer-saw']

/** Load a preset and wait until it stands on the workspace. Throws if it did not get there. */
async function load(preset) {
  let done
  const applied = new Promise((resolve) => { done = resolve })
  window.addEventListener('constructa:project-applied', done, { once: true })
  try {
    await openPreset(preset)
    await applied
  } finally { window.removeEventListener('constructa:project-applied', done) }
  // the event also fires when applying the project failed
  if (!builtRobots().length) throw new Error('no robot after loading')
}

export default function ReadyRobots({ onBuild, onOpened }) {
  const [busy, setBusy] = useState(null)
  const [failed, setFailed] = useState(null)
  const pick = async (p) => {
    if (busy) return
    if (useSceneStore.getState().objects.length > 0 &&
      !(await askConfirm({ title: `Open "${p.label}"?`, message: 'It replaces what is on screen now.', ok: 'Open' }))) return
    setBusy(p.file); setFailed(null)
    try { await load(p); onOpened?.() } catch (e) { console.warn('[battle] preset did not open', p.file, e); setFailed(p.label) }
    setBusy(null)
  }
  return (
    <div className="pm-ready" data-testid="ready-robots">
      {FILES.map(findPreset).map((p) => (
        <button key={p.file} type="button" className="pm-ready-card" disabled={!!busy} onClick={() => pick(p)} data-testid={`ready-${p.file}`}>
          <img src={presetThumb(p.file)} alt="" width={64} height={48} draggable={false} />
          <span>{busy === p.file ? 'Opening…' : p.label}</span>
        </button>
      ))}
      {failed && <p role="alert" className="pm-note" data-bad="true">{failed} did not open. Check your connection and try again.</p>}
      <div className="pm-tools"><button type="button" disabled={!!busy} onClick={onBuild} data-testid="build-my-own">Build my own</button></div>
    </div>
  )
}
