import { memo } from 'react'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useToolsStore } from '../stores/toolsStore.js'
import { patchManager } from '../managers/PatchManager.js'
import { clearModel } from '../managers/editActions.js'
import { stopSimulation } from '../managers/simControl.js'
import CxIcon from './ui/CxIcon.jsx'
import { askConfirm } from './ui/dialog.jsx'

/** Remove every part, after asking. Undo brings them back. */
async function confirmClearAll() {
  const count = useSceneStore.getState().objects.length
  const sure = await askConfirm({
    title: 'Clear everything?',
    message: `This removes ${count === 1 ? 'the 1 part' : `all ${count} parts`} in the project, including hidden and locked ones, with their wiring. Your code stays. Undo brings it all back.${useUiStore.getState().simActive ? ' The simulation will stop.' : ''}`,
    ok: 'Clear all', danger: true,
  })
  if (!sure) return
  stopSimulation()   // nothing left to drive; also stops the sketch
  patchManager.clearExtrudeHover()
  const tools = useToolsStore.getState()
  tools.clearPickMode()
  tools.setRuler(null)
  clearModel()
}

// Fixed in the bottom-right corner of the 3D view. It stays put whatever is
// selected; greyed out when there is nothing to clear or a pick is in progress.
// While simulating, DrivePanel places it just above its pane (`position`).
function ClearAllButton({ position = 'bottom-2' }) {
  const anyParts = useSceneStore((s) => s.objects.length > 0)
  const busy = useUiStore((s) => s.surfaceToolActive || !!s.shaftPick)
  const disabled = !anyParts || busy
  return (
    <div className={`topbar absolute right-3 ${position} z-20 pointer-events-auto`}>
      <button type="button" className="topbar-btn" data-tour="tool-clear" onClick={confirmClearAll} disabled={disabled}
        title="Clear all: remove every part from the project" style={disabled ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}>
        <CxIcon glyph="trash" size={22} />
        Clear all
      </button>
    </div>
  )
}

export default memo(ClearAllButton)
