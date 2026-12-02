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
// Copy / duplicate / delete are keyboard-only; mirror, lock and hide live in the
// selection card — nothing is repeated.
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
  const mount = mountPair(objs)   // two parts, one electronic — or a wheel + a motor
  const canUngroup = n === 1 && Array.isArray(objs[0]?.groupMembers) && objs[0].groupMembers.length > 0
  // Contextual: nothing to act on → no bar. Only actions that apply are shown.
  if (!n && !clip && !anyHidden) return null

  const groups = [
    [
      clip > 0 && <Btn key="paste" icon="paste" label="Paste" color={TRIX.blue} title={`Paste (${K}V)`} onClick={edit.paste} />,
    ],
    [
      n >= 2 && <Btn key="group" icon="group" label="Group" color={TRIX.green} title={`Group (${K}G): joins solids, cuts holes`} onClick={edit.groupSelection} />,
      mount && <Btn key="mount" icon="cpu" label="Mount" color={TRIX.cyan} title={mount.shaft ? `Mount ${mount.mover.name} on ${mount.base.name}’s shaft` : `Mount ${mount.mover.name} on ${mount.base.name}: it sits flush on the nearest face and sticks there`} onClick={mountSelection} />,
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
    ],
    [
      anyHidden && <Btn key="show" icon="eye" label="Show all" color={TRIX.ink} title="Show all hidden parts" onClick={edit.showAll} />,
    ],
  ].map((g) => g.filter(Boolean)).filter((g) => g.length)
  if (!groups.length) return null

  return (
    <div role="toolbar" aria-label="Edit actions" data-tour="edit-bar"
      className={`trix-tray trix-tray-enter absolute z-20 left-3 pointer-events-auto ${labels ? 'top-[72px]' : 'top-[56px]'}`}>
      {groups.map((g, i) => [i > 0 && <Sep key={`sep${i}`} />, ...g])}
    </div>
  )
}

export default memo(EditBar)
