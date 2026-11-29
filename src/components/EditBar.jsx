import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import * as edit from '../managers/editActions.js'
import { stickSelection, mountPair, mountSelection } from '../managers/attach.js'
import ToolPopover from './ui/ToolPopover.jsx'
import TrixIcon, { TRIX } from './ui/TrixIcon.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// EditBar — Tinkercad's edit actions as a contextual row under the tool toolbar.
// It appears only when there is something to act on (a selection, a clipboard,
// hidden parts) and shows only the actions that apply — no rows of greyed-out
// buttons. Each calls the same action as its shortcut (managers/editActions.js).
// ─────────────────────────────────────────────────────────────────────────────

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')
const K = isMac ? '⌘' : 'Ctrl+'

// Trix-style action tile; greys out when it can't act on the selection.
function Btn({ icon, label, color, title, onClick, disabled, active, setting }) {
  const labels = useUiStore((s) => s.toolLabels)
  return (
    <button onClick={onClick} disabled={disabled} data-tip={title} aria-label={title} aria-pressed={active ? true : undefined}
      data-labeled={labels ? 'true' : undefined} data-setting={setting ? '' : undefined} className="trix-tool">
      <TrixIcon glyph={icon} color={color} size={labels ? 22 : 25} mono selected={!setting && !!active} muted={!!setting && !active} />
      {labels && <span className="trix-tool-label">{label}</span>}
    </button>
  )
}
const Sep = () => <span className="trix-tool-sep" aria-hidden="true" />

function Popover({ icon, label, color, title, disabled, children, id }) {
  return (
    <ToolPopover id={id} disabled={disabled} button={(open, toggle) => (
      <Btn icon={icon} label={label} color={color} title={title} disabled={disabled} active={open} onClick={toggle} />
    )}>{children}</ToolPopover>
  )
}

const ALIGN_ROWS = [
  ['x', 'Left to right', ['Left', 'Centre', 'Right']],
  ['z', 'Back to front', ['Back', 'Centre', 'Front']],
  ['y', 'Up and down',   ['Bottom', 'Middle', 'Top']],
]

function EditBar() {
  const objs = useSceneStore(useShallow((s) => selectedIdsOf(s).map((id) => s.objects.find((o) => o.id === id)).filter(Boolean)))
  const anyHidden = useSceneStore((s) => s.objects.some((o) => o.visible === false))
  const clip = edit.useClipboard((s) => s.count)
  const simActive = useUiStore((s) => s.simActive)
  const labels = useUiStore((s) => s.toolLabels)
  if (simActive) return null

  const n = objs.length
  const allLocked = n > 0 && objs.every((o) => o.locked)
  const mount = mountPair(objs)   // two parts, one of them electronic
  const canUngroup = n === 1 && Array.isArray(objs[0]?.groupMembers) && objs[0].groupMembers.length > 0
  // Contextual: nothing to act on → no bar. Only actions that apply are shown.
  if (!n && !clip && !anyHidden) return null

  const groups = [
    [
      n > 0 && <Btn key="copy" icon="copy" label="Copy" color={TRIX.blue} title={`Copy (${K}C)`} onClick={edit.copySelection} />,
      clip > 0 && <Btn key="paste" icon="paste" label="Paste" color={TRIX.blue} title={`Paste (${K}V)`} onClick={edit.paste} />,
      n > 0 && <Btn key="dup" icon="duplicate" label="Clone" color={TRIX.blue} title={`Duplicate (${K}D). Move the copy, then duplicate again to repeat the step.`} onClick={edit.duplicateSelection} />,
      n > 0 && <Btn key="del" icon="trash" label="Delete" color={TRIX.red} title="Delete (Del)" onClick={edit.deleteSelection} />,
    ],
    [
      n >= 2 && <Btn key="group" icon="group" label="Group" color={TRIX.green} title={`Group (${K}G): joins solids, cuts holes`} onClick={edit.groupSelection} />,
      mount && <Btn key="mount" icon="cpu" label="Mount" color={TRIX.cyan} title={`Mount ${mount.mover.name} on ${mount.base.name}: it sits flush on the nearest face and sticks there`} onClick={mountSelection} />,
      n >= 2 && <Btn key="stick" icon="link" label="Stick" color={TRIX.green} title="Stick together: join the selected parts where they are, so they move as one (they stay separate parts)" onClick={stickSelection} />,
      canUngroup && <Btn key="ungroup" icon="ungroup" label="Ungroup" color={TRIX.green} title={`Ungroup (${K}Shift+G)`} onClick={edit.ungroupSelection} />,
    ],
    [
      n >= 2 && (
        <Popover key="align" id="align-menu" icon="align" label="Align" color={TRIX.sky} title="Align: line up the selected parts">
          <div className="flex flex-col gap-2 w-[248px]">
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
        </Popover>
      ),
      n > 0 && (
        <Popover key="mirror" id="mirror-menu" icon="mirror" label="Mirror" color={TRIX.sky} title="Mirror: flip the selection">
          <div className="flex flex-col gap-1 w-[200px]">
            <button data-close className="ui-btn justify-start" onClick={() => edit.mirrorSelection('x')}>Flip left ↔ right</button>
            <button data-close className="ui-btn justify-start" onClick={() => edit.mirrorSelection('z')}>Flip front ↔ back</button>
            <button data-close className="ui-btn justify-start" onClick={() => edit.mirrorSelection('y')}>Flip upside down</button>
            <div className="text-[11px] mt-1 leading-snug" style={{ color: 'rgb(var(--g-500))' }}>Boards and sensors are not flipped (their pins would end up mirrored).</div>
          </div>
        </Popover>
      ),
    ],
    [
      n > 0 && <Btn key="lock" icon={allLocked ? 'unlock' : 'lock'} label={allLocked ? 'Unlock' : 'Lock'} color={TRIX.ink} title={allLocked ? `Unlock (${K}L)` : `Lock (${K}L): stops it being moved or resized`} active={allLocked} onClick={edit.toggleLockSelection} />,
      n > 0 && <Btn key="hide" icon="eyeOff" label="Hide" color={TRIX.ink} title={`Hide (${K}Shift+H)`} onClick={edit.hideSelection} />,
      anyHidden && <Btn key="show" icon="eye" label="Show all" color={TRIX.ink} title="Show all hidden parts" onClick={edit.showAll} />,
    ],
  ].map((g) => g.filter(Boolean)).filter((g) => g.length)

  return (
    <div role="toolbar" aria-label="Edit actions" data-tour="edit-bar"
      className={`trix-tray trix-tray-enter absolute z-20 left-3 pointer-events-auto ${labels ? 'top-[72px]' : 'top-[56px]'}`}>
      {groups.map((g, i) => [i > 0 && <Sep key={`sep${i}`} />, ...g])}
    </div>
  )
}

export default memo(EditBar)
