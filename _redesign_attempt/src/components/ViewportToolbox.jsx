import { memo, useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import * as edit from '../managers/editActions.js'
import { overlapPartner, combine } from '../managers/cutMerge.js'
import { stickSelection, isElectronicPart, showAttachToast } from '../managers/attach.js'
import { patchManager } from '../managers/PatchManager.js'
import { isShapeType } from './selectionKinds.js'
import ToolPopover from './ui/ToolPopover.jsx'
import Icon from './ui/Icon.jsx'
import { WORKSPACE_PANELS } from './shell/nav.js'

// The shaping toolbar, always visible at the top of the 3D view so the tools can
// be found. A button that can't act yet is dimmed, and pressing it says what to
// do first. Actions on one object (colour, delete…) stay in ContextBar.

const ALIGN_ROWS = [
  ['x', 'Left to right', ['Left', 'Centre', 'Right']],
  ['z', 'Back to front', ['Back', 'Centre', 'Front']],
  ['y', 'Up and down',   ['Bottom', 'Middle', 'Top']],
]

const OVERLAP_HINT = 'First drag one shape into another. The shape you are holding does the work.'

function Tool({ icon, label, color, ready, hint, onClick, active }) {
  return (
    <button className="dock-btn" data-ready={ready || active ? 'true' : undefined} aria-pressed={active ? true : undefined}
      title={ready || active ? label : hint} onClick={() => (ready || active ? onClick?.() : showAttachToast(hint))}>
      <span className="dock-icon" style={{ color, background: `${color}1f` }}><Icon name={icon} size={19} /></span>
      <span>{label}</span>
    </button>
  )
}

function ViewportToolbox() {
  const objs = useSceneStore(useShallow((s) => selectedIdsOf(s).map((id) => s.objects.find((o) => o.id === id)).filter(Boolean)))
  const selectedId = useSceneStore((s) => s.selectedId)
  const objects = useSceneStore((s) => s.objects)
  const anyHidden = objects.some((o) => o.visible === false)
  const simActive = useUiStore((s) => s.simActive)
  const slicing = useUiStore((s) => s.sliceToolActive)
  const activePanel = useUiStore((s) => s.activePanel)

  // Checked a frame later, once the 3D shapes have moved to match the store.
  const [overlapping, setOverlapping] = useState(false)
  useEffect(() => {
    const raf = requestAnimationFrame(() => setOverlapping(!!selectedId && !!overlapPartner(selectedId)))
    return () => cancelAnimationFrame(raf)
  }, [selectedId, objects])

  if (simActive || WORKSPACE_PANELS.has(activePanel)) return null

  const n = objs.length
  const one = n === 1 ? objs[0] : null
  const canSlice = !!one && !isElectronicPart(one) && isShapeType(one.type)
  const canSplit = Array.isArray(one?.groupMembers) && one.groupMembers.length > 0

  const slice = () => {
    const ui = useUiStore.getState()
    ui.setSurfaceTool(false); ui.setExtrudeTool(false); patchManager.clearExtrudeHover()
    ui.setSliceTool(!slicing)
  }

  return (
    <>
      <div data-tour="toolbar" role="toolbar" aria-label="Shape tools" className="dock absolute z-[25] top-3 left-3 pointer-events-auto">
        <Tool icon="slice" label="Cut" color="#f43f5e" ready={overlapping} hint={OVERLAP_HINT} onClick={() => combine(selectedId, 'subtract')} />
        <Tool icon="group" label="Merge" color="#8b5cf6" ready={overlapping || n >= 2} hint={OVERLAP_HINT}
          onClick={() => (n >= 2 ? edit.groupSelection() : combine(selectedId, 'union'))} />
        <Tool icon="boolean" label="Overlap" color="#0ea5e9" ready={overlapping} hint={OVERLAP_HINT} onClick={() => combine(selectedId, 'intersect')} />
        <Tool icon="ungroup" label="Split" color="#f59e0b" ready={canSplit} hint="Click a shape you made with Cut, Merge or Overlap to get the originals back." onClick={edit.ungroupSelection} />
        <span className="dock-sep" aria-hidden="true" />
        <Tool icon="edit" label="Slice" color="#10b981" ready={canSlice} active={slicing} hint="Click one shape first, then draw a line across it." onClick={slice} />
        <Tool icon="link" label="Stick" color="#6366f1" ready={n >= 2} hint="Shift+click two or more parts, then press Stick." onClick={stickSelection} />
        {n >= 2 ? (
          <ToolPopover id="dock-align" width={248} button={(open, toggle) => <Tool icon="align" label="Align" color="#64748b" ready active={open} onClick={toggle} />}>
            <div className="flex flex-col gap-2">
              {ALIGN_ROWS.map(([axis, label, names]) => (
                <div key={axis}>
                  <div className="tool-popover-label">{label}</div>
                  <div className="grid grid-cols-3 gap-1">
                    {['min', 'center', 'max'].map((w, i) => (
                      <button key={w} data-close className="ui-btn" style={{ height: 28 }} onClick={() => edit.alignSelection(axis, w)}>{names[i]}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </ToolPopover>
        ) : <Tool icon="align" label="Align" color="#64748b" hint="Shift+click two or more parts, then line them up." />}
      </div>
      {anyHidden && (
        <button className="ui-btn absolute z-[24] top-[84px] left-3 pointer-events-auto" onClick={edit.showAll}>Show hidden parts</button>
      )}
    </>
  )
}

// Memoized: rendered with no props inside Viewport, which re-renders on every
// object change (mesh sync).
export default memo(ViewportToolbox)
