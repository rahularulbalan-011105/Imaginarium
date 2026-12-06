import { memo, useEffect, useState } from 'react'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useShallow } from 'zustand/react/shallow'
import { useUiStore } from '../stores/uiStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { useAnyOverlay } from './ui/overlay.js'
import { SHAPE_COLORS } from '../utils/shapeColors.js'
import Icon from './ui/Icon.jsx'
import * as edit from '../managers/editActions.js'
import { locatePanel } from './shell/nav.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { attachmentOf, unstick, isElectronicPart } from '../managers/attach.js'
import PropertiesPanel from './PropertiesPanel.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// SelectionInspector — the small card that appears in the 3D view whenever
// something is selected (Tinkercad's shape inspector). It covers the edits made
// most often — rename, colour, material, solid/hole (boards, sensors and
// motors are never resized) —
// and "More settings" opens every other part setting + Joints inside the card
// (Design has no Edit tab). Mirror, lock and hide live here (not in the edit
// row); copy / duplicate / delete are keyboard shortcuts. Nothing is repeated. Hidden while simulating, outside Design and under any popup/overlay.
// Every control calls the same store action the Edit tab uses.
// ─────────────────────────────────────────────────────────────────────────────

// Parts (not shapes) that still have settings of their own in More settings.
const PART_SETTINGS = new Set(['caster', 'stepper', 'pca9685', 'gripper', 'motor_bo', 'motor_enc', 'gear'])
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')
const K = isMac ? '⌘' : 'Ctrl+'
// Parts that aren't shapes but are still printed/painted: they keep Colour + Material.
const COLOURED_PARTS = new Set(['wheel', 'caster'])
const MATERIALS = [['standard', 'Plastic'], ['metallic', 'Metal'], ['transparent', 'Glass']]
const SWATCHES = ['#8726F6', '#FF2191', '#FF2C11', '#FF7104', '#FFC21A', '#1ECE21', '#0E9AAA', '#19BCCF', '#2FADE7', '#2926DC', '#f4f4f5', '#27272a']

// Types that are plain geometry (colour + solid/hole make sense for them).
const isShapeType = (t) => t in SHAPE_COLORS || t === 'csg' || t === 'text' || t === 'gear' || t === 'model'

const cardStyle = (labels, hidden) => ({
  maxHeight: `calc(100% - ${labels ? 152 : 136}px)`,
  zIndex: 25, opacity: hidden ? 0 : 1, transition: 'opacity 150ms ease',
  visibility: hidden ? 'hidden' : 'visible',
  background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-700))', boxShadow: '0 6px 20px rgb(0 0 0 / 0.10)',
})

/** Two or more parts selected: one Colour + Material for every paintable one. */
function MultiCard({ labels, hidden }) {
  const objs = useSceneStore(useShallow((s) => selectedIdsOf(s).map((id) => s.objects.find((o) => o.id === id)).filter(Boolean)))
  const updateObject = useSceneStore((s) => s.updateObject)
  const { snapshot } = useHistory()
  const paintable = objs.filter((o) => (isShapeType(o.type) && !o.isHole) || COLOURED_PARTS.has(o.type))
  if (!paintable.length) return null
  const same = (k, d) => { const v = paintable[0][k] ?? d; return paintable.every((o) => (o[k] ?? d) === v) ? v : null }
  const color = (same('color', '') ?? '').toLowerCase(), material = same('material', 'standard')
  const setAll = (patch, record = true) => { for (const o of paintable) updateObject(o.id, patch); if (record) snapshot() }
  return (
    <div role="dialog" aria-label={`${objs.length} parts settings`} data-inspector
      className={`absolute right-3 w-[232px] rounded-lg pointer-events-auto flex flex-col overflow-y-auto overscroll-contain ${labels ? 'top-[140px]' : 'top-[124px]'}`}
      style={cardStyle(labels, hidden)} onPointerDown={(e) => e.stopPropagation()}>
      <div className="flex items-center px-2.5 h-10 text-[13px] font-semibold" style={{ borderBottom: '1px solid rgb(var(--g-700))' }}>
        {objs.length} parts selected
      </div>
      <div className="p-2.5 flex flex-col gap-2.5">
        <div>
          <div className="text-[11px] mb-1.5" style={{ color: 'rgb(var(--g-500))' }}>Colour{paintable.length < objs.length ? ` (${paintable.length} of ${objs.length} parts)` : ''}</div>
          <div className="grid grid-cols-6 gap-1.5">
            {SWATCHES.map((c) => {
              const on = color === c
              return (
                <button key={c} onClick={() => setAll({ color: c })} title={c} aria-label={`Colour ${c}`} aria-pressed={on}
                  className="h-6 rounded-md"
                  style={{ background: c, boxShadow: on ? '0 0 0 2px rgb(var(--g-900)), 0 0 0 4px rgb(var(--a-600))' : 'inset 0 0 0 1px rgb(0 0 0 / 0.12)' }} />
              )
            })}
          </div>
          <label className="mt-2 flex items-center gap-2 text-[11px] cursor-pointer" style={{ color: 'rgb(var(--g-500))' }}>
            <input type="color" value={color || '#888888'} onChange={(e) => setAll({ color: e.target.value }, false)}
              onBlur={() => snapshot()} className="w-6 h-6 rounded border-0 p-0 bg-transparent cursor-pointer" />
            Pick any colour
          </label>
          <div className="text-[11px] mt-2.5 mb-1.5" style={{ color: 'rgb(var(--g-500))' }}>Material</div>
          <div className="ui-seg" role="radiogroup" aria-label="Material">
            {MATERIALS.map(([m, label]) => (
              <button key={m} role="radio" aria-checked={material === m} aria-selected={material === m}
                onClick={() => { if (material !== m) setAll({ material: m }) }}>{label}</button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function SelectionInspector() {
  const obj = useSceneStore((s) => s.objects.find((o) => o.id === s.selectedId))
  const twoSelected = useSceneStore((s) => !!s.secondaryId)
  const updateObject = useSceneStore((s) => s.updateObject)
  const toggleHole = useSceneStore((s) => s.toggleHole)
  const simActive = useUiStore((s) => s.simActive)
  // Only while designing: when Build / Code / Simulate / Settings is open, the
  // card is noise over the work (and it used to linger across sections).
  const more = useUiStore((s) => s.inspectorMore)
  const setMore = useUiStore((s) => s.setInspectorMore)
  const otherSection = useUiStore((s) => s.panelOpen && locatePanel(s.activePanel).parent.id !== 'cad')
  const labels = useUiStore((s) => s.toolLabels)
  // Re-render when what this part is stuck to changes.
  useRigidStore((s) => s.bonds)
  useElectronicsStore((s) => s.attachments)
  const anyOverlay = useAnyOverlay()
  const { snapshot } = useHistory()
  const [name, setName] = useState('')
  useEffect(() => { setName(obj?.name ?? '') }, [obj?.id, obj?.name])

  if (!obj || simActive || otherSection) return null
  if (twoSelected) return <MultiCard labels={labels} hidden={anyOverlay} />
  const shape = isShapeType(obj.type)

  const commitName = () => {
    const n = name.trim()
    if (n && n !== obj.name) { updateObject(obj.id, { name: n }); snapshot() } else setName(obj.name)
  }
  const setColor = (c) => { updateObject(obj.id, { color: c }); snapshot() }

  return (
    <div
      role="dialog" aria-label={`${obj.name} settings`} data-inspector
      // Below the View Cube AND the two toolbar rows, so it can never cover a tool
      // on a narrow window (it used to sit over Hide / Show / Names).
      className={`absolute right-3 ${more ? 'w-[300px]' : 'w-[232px]'} rounded-lg pointer-events-auto flex flex-col overflow-y-auto overscroll-contain ${labels ? 'top-[140px]' : 'top-[124px]'}`}
      style={cardStyle(labels, anyOverlay)}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Name + quick actions */}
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
      </div>

      {/* What it's attached to — one click frees it (drop-to-attach, managers/attach.js) */}
      {(() => {
        const at = attachmentOf(obj.id)
        if (!at) return null
        return (
          <div className="flex items-center gap-2 px-2.5 h-9 text-[12px]" style={{ borderBottom: '1px solid rgb(var(--g-700))', color: 'rgb(var(--g-300))' }}>
            <Icon name="link" size={14} />
            <span className="flex-1 min-w-0 truncate">{at.kind === 'shaft' ? 'On ' : 'Stuck to '}<b style={{ color: 'rgb(var(--g-100))' }}>{at.name}</b>{at.kind === 'shaft' ? '’s shaft' : ''}</span>
            <button className="ui-btn !h-7 !px-2.5 text-[11.5px]" onClick={() => unstick([obj.id])}>{at.kind === 'shaft' ? 'Take off' : 'Unstick'}</button>
          </div>
        )
      })()}

      <div className="p-2.5 flex flex-col gap-2.5">
        {(shape || COLOURED_PARTS.has(obj.type)) && (
          <>
            {/* Solid / Hole — the Tinkercad idea: a hole cuts itself out of what it's grouped with */}
            {shape && obj.type !== 'model' && <div className="ui-seg" role="tablist" aria-label="Solid or hole">
              <button role="tab" aria-selected={!obj.isHole} onClick={() => { if (obj.isHole) { toggleHole(obj.id); snapshot() } }}>Solid</button>
              <button role="tab" aria-selected={!!obj.isHole} onClick={() => { if (!obj.isHole) { toggleHole(obj.id); snapshot() } }}
                title="A hole cuts itself out of the shapes you group it with">Hole</button>
            </div>}
            {!obj.isHole && (
              <div>
                <div className="text-[11px] mb-1.5" style={{ color: 'rgb(var(--g-500))' }}>Colour</div>
                <div className="grid grid-cols-6 gap-1.5">
                  {SWATCHES.map((c) => {
                    const on = (obj.color ?? '').toLowerCase() === c
                    return (
                      <button key={c} onClick={() => setColor(c)} title={c} aria-label={`Colour ${c}`} aria-pressed={on}
                        className="h-6 rounded-md"
                        style={{ background: c, boxShadow: on ? '0 0 0 2px rgb(var(--g-900)), 0 0 0 4px rgb(var(--a-600))' : 'inset 0 0 0 1px rgb(0 0 0 / 0.12)' }} />
                    )
                  })}
                </div>
                <label className="mt-2 flex items-center gap-2 text-[11px] cursor-pointer" style={{ color: 'rgb(var(--g-500))' }}>
                  <input type="color" value={obj.color ?? '#888888'} onChange={(e) => updateObject(obj.id, { color: e.target.value })}
                    onBlur={() => snapshot()} className="w-6 h-6 rounded border-0 p-0 bg-transparent cursor-pointer" />
                  Pick any colour
                </label>
                <div className="text-[11px] mt-2.5 mb-1.5" style={{ color: 'rgb(var(--g-500))' }}>Material</div>
                <div className="ui-seg" role="radiogroup" aria-label="Material">
                  {MATERIALS.map(([m, label]) => (
                    <button key={m} role="radio" aria-checked={(obj.material ?? 'standard') === m} aria-selected={(obj.material ?? 'standard') === m}
                      onClick={() => { if (obj.material !== m) { updateObject(obj.id, { material: m }); snapshot() } }}>{label}</button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
        {/* Mirror (not boards/sensors: their pins would end up mirrored), lock, hide */}
        <div className={`grid ${isElectronicPart(obj) ? 'grid-cols-2' : 'grid-cols-3'} gap-1`}>
          {!isElectronicPart(obj) && (
            <button className="ui-btn !h-8 text-[12px]" onClick={() => edit.mirrorSelection('x')} title="Mirror: flip it left ↔ right">
              <Icon name="mirror" size={14} />Mirror
            </button>
          )}
          <button className="ui-btn !h-8 text-[12px]" aria-pressed={!!obj.locked} onClick={edit.toggleLockSelection}
            title={obj.locked ? `Unlock (${K}L)` : `Lock (${K}L): stops it being moved or resized`}>
            <Icon name={obj.locked ? 'unlock' : 'lock'} size={14} />{obj.locked ? 'Unlock' : 'Lock'}
          </button>
          <button className="ui-btn !h-8 text-[12px]" onClick={edit.hideSelection} title={`Hide (${K}Shift+H). Show it again with Show all.`}>
            <Icon name="eyeOff" size={14} />Hide
          </button>
        </div>
        {(shape || PART_SETTINGS.has(obj.type)) && <button onClick={() => setMore(!more)} className="ui-btn w-full" aria-expanded={more}>
          {more ? 'Fewer settings' : 'More settings'}
          <Icon name={more ? 'chevronDown' : 'chevronRight'} size={13} />
        </button>}
      </div>
      {/* The rest of this part's settings (rotation, part options, edges,
          bend, text) — Design has no Edit tab. */}
      {more && (shape || PART_SETTINGS.has(obj.type)) && (
        <div className="inspector-more">
          <PropertiesPanel />
        </div>
      )}
    </div>
  )
}

export default memo(SelectionInspector)
