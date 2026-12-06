import { memo, useEffect, useState } from 'react'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { useAnyOverlay } from './ui/overlay.js'
import Icon from './ui/Icon.jsx'
import { locatePanel } from './shell/nav.js'
import PropertiesPanel from './PropertiesPanel.jsx'

import { isShapeType, PART_SETTINGS } from './selectionKinds.js'

// ─────────────────────────────────────────────────────────────────────────────
// SelectionInspector — the detailed settings card (name, exact values, part
// options, joints). It opens only from "Settings" in the ContextBar, so a click
// on an object shows no panel. Colour, solid/hole, mirror, lock and hide live in
// the ContextBar — nothing is repeated.
// ─────────────────────────────────────────────────────────────────────────────

function SelectionInspector() {
  const obj = useSceneStore((s) => s.objects.find((o) => o.id === s.selectedId))
  const twoSelected = useSceneStore((s) => !!s.secondaryId)
  const updateObject = useSceneStore((s) => s.updateObject)
  const simActive = useUiStore((s) => s.simActive)
  // Only while designing: when Build / Code / Simulate / Settings is open, the
  // card is noise over the work (and it used to linger across sections).
  const open = useUiStore((s) => s.inspectorMore)
  const setOpen = useUiStore((s) => s.setInspectorMore)
  const otherSection = useUiStore((s) => s.panelOpen && locatePanel(s.activePanel).parent.id !== 'cad')
  const labels = useUiStore((s) => s.toolLabels)
  const anyOverlay = useAnyOverlay()
  const { snapshot } = useHistory()
  const [name, setName] = useState('')
  useEffect(() => { setName(obj?.name ?? '') }, [obj?.id, obj?.name])

  if (!open || !obj || twoSelected || simActive || otherSection) return null

  const commitName = () => {
    const n = name.trim()
    if (n && n !== obj.name) { updateObject(obj.id, { name: n }); snapshot() } else setName(obj.name)
  }

  return (
    <div
      role="dialog" aria-label={`${obj.name} settings`} data-inspector
      // Below the View Cube and the toolbar, so it can never cover a tool.
      className={`absolute right-3 w-[300px] rounded-xl pointer-events-auto flex flex-col overflow-y-auto overscroll-contain ${labels ? 'top-[140px]' : 'top-[124px]'}`}
      style={{
        maxHeight: `calc(100% - ${labels ? 152 : 136}px)`,
        zIndex: 25, opacity: anyOverlay ? 0 : 1, transition: 'opacity 150ms ease',
        visibility: anyOverlay ? 'hidden' : 'visible',
        background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-700))', boxShadow: '0 10px 30px rgb(0 0 0 / 0.12)',
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="sticky top-0 z-10 shrink-0 flex items-center gap-1 pl-2 pr-1 h-10" style={{ borderBottom: '1px solid rgb(var(--g-700))', background: 'rgb(var(--g-900))' }}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(obj.name); e.currentTarget.blur() } e.stopPropagation() }}
          aria-label="Name"
          title="Rename"
          className="flex-1 min-w-0 h-7 px-1.5 rounded-md bg-transparent text-[13px] font-semibold border border-transparent hover:border-gray-600 focus:border-gray-500 focus:outline-none"
        />
        <button className="ui-btn !h-7 !px-1.5" onClick={() => setOpen(false)} aria-label="Close settings" title="Close">
          <Icon name="close" size={14} />
        </button>
      </div>
      {(isShapeType(obj.type) || PART_SETTINGS.has(obj.type)) ? (
        <div className="inspector-more" style={{ borderTop: 0 }}>
          <PropertiesPanel />
        </div>
      ) : (
        <div className="p-3 text-[12px]" style={{ color: 'rgb(var(--g-500))' }}>This part has no other settings.</div>
      )}
    </div>
  )
}

export default memo(SelectionInspector)
