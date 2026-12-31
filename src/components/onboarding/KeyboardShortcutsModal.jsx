import { useOnboardingStore } from '../../onboarding/onboardingStore.js'
import Sheet from '../ui/Sheet.jsx'

const GROUPS = [
  {
    title: 'Add a shape',
    rows: [
      ['1', 'Cylinder'], ['2', 'Cone'], ['3', 'Cube'], ['4', 'Sphere'], ['5', 'Tetrahedron'],
      ['6', 'Square pyramid'], ['7', 'Pentagonal pyramid'], ['8', 'Octahedron'],
      ['9', 'Dodecahedron'], ['0', 'Rectangular prism'],
    ],
  },
  {
    title: 'Move and turn',
    rows: [
      ['Q', 'Resize handles'],
      ['W', 'Move arrows'], ['E', 'Rotate rings'], ['R', 'Scale handles'],
      ['Arrow keys', 'Nudge (Shift: up, down)'],
      ['Shift + S', 'Straighten'],
    ],
  },
  {
    title: 'Edit',
    rows: [
      ['Ctrl + Z', 'Undo'], ['Ctrl + Y', 'Redo'],
      ['Ctrl + C', 'Copy'], ['Ctrl + V', 'Paste'],
      ['Ctrl + D', 'Duplicate'], ['Delete', 'Delete'],
      ['Ctrl + G', 'Group'],
      ['Ctrl + L', 'Lock or unlock'], ['Ctrl + Shift + H', 'Hide'],
    ],
  },
  {
    title: 'View',
    rows: [
      ['F', 'Zoom to the part'],
      ['Tab', 'Hide or show the right side'],
      ['Esc', 'Cancel'],
    ],
  },
  {
    title: 'Mouse',
    rows: [
      ['Drag it', 'Move a part'], ['Drag empty space', 'Turn the view'],
      ['Right-drag', 'Slide the view'], ['Scroll', 'Zoom'], ['Alt + drag', 'Turn the view (trackpad)'],
    ],
  },
]

export default function KeyboardShortcutsModal() {
  const open  = useOnboardingStore((s) => s.shortcutsOpen)
  const close = useOnboardingStore((s) => s.closeShortcuts)

  if (!open) return null

  return (
    <Sheet title="Shortcuts" size="lg" onClose={close}>
      <div className="pt-2 sm:columns-2 gap-x-8">
        {GROUPS.map((g) => (
          <div key={g.title} className="mb-4 break-inside-avoid">
            <div className="pop-label mb-2">{g.title}</div>
            <div className="space-y-1">
              {g.rows.map(([key, desc]) => (
                <div key={key} className="flex items-center justify-between gap-3">
                  <span className="pop-text">{desc}</span>
                  <kbd className="pop-kbd">{key}</kbd>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Sheet>
  )
}
