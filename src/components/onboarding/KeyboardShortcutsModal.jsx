import { useEffect } from 'react'
import { useOnboardingStore } from '../../onboarding/onboardingStore.js'

const GROUPS = [
  {
    title: 'Create shapes',
    rows: [
      ['1', 'Cylinder'], ['2', 'Cone'], ['3', 'Cube'], ['4', 'Sphere'], ['5', 'Tetrahedron'],
      ['6', 'Square pyramid'], ['7', 'Pentagonal pyramid'], ['8', 'Octahedron'],
      ['9', 'Dodecahedron'], ['0', 'Rectangular prism'],
    ],
  },
  {
    title: 'Transform',
    rows: [
      ['Q', 'Handles: squares resize, cone lifts, arrows turn'],
      ['W', 'Move arrows'], ['E', 'Rotate rings'], ['R', 'Scale handles'],
      ['Arrow keys', 'Nudge (Shift = up/down)'],
      ['Shift + S', 'Snap rotation to nearest axis'],
    ],
  },
  {
    title: 'Edit',
    rows: [
      ['Ctrl + Z', 'Undo'], ['Ctrl + Y', 'Redo'],
      ['Ctrl + C', 'Copy selected'], ['Ctrl + V', 'Paste'],
      ['Ctrl + D', 'Duplicate (repeat to copy the last step)'], ['Delete', 'Delete selected'],
      ['Ctrl + G', 'Group'],
      ['Ctrl + L', 'Lock / unlock'], ['Ctrl + Shift + H', 'Hide'],
    ],
  },
  {
    title: 'View & selection',
    rows: [
      ['G', 'Toggle grid'], ['A', 'Toggle axes'], ['F', 'Frame / fit selection'],
      ['Tab', 'Hide / show the right side'],
      ['Esc', 'Deselect / cancel'],
    ],
  },
  {
    title: 'Camera (mouse)',
    rows: [
      ['Drag a part', 'Move it on the grid'], ['Drag empty space / right-drag', 'Orbit'],
      ['Middle-drag / Shift + right-drag', 'Pan'], ['Scroll', 'Zoom'], ['Alt + drag', 'Orbit (trackpad)'],
    ],
  },
]

export default function KeyboardShortcutsModal() {
  const open  = useOnboardingStore((s) => s.shortcutsOpen)
  const close = useOnboardingStore((s) => s.closeShortcuts)

  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center p-4">
      <div className="absolute inset-0 sheet-dim" onClick={close} />
      <div className="relative w-full max-w-2xl sheet overflow-hidden"
        >
        <div className="cx-sheet-head">
          <h2 className="cx-pop-title">Shortcuts</h2>
          <button onClick={close} aria-label="Close" className="cx-sheet-close">×</button>
        </div>

        <div className="p-5 max-h-[70vh] overflow-y-auto grid sm:grid-cols-2 gap-x-8 gap-y-5">
          {GROUPS.map((g) => (
            <div key={g.title}>
              <div className="text-[13px] font-semibold text-gray-100 mb-2">{g.title}</div>
              <div className="space-y-1">
                {g.rows.map(([key, desc]) => (
                  <div key={key} className="flex items-center justify-between gap-3">
                    <span className="text-[11px] text-gray-400">{desc}</span>
                    <kbd className="cx-kbd">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
