import { useOnboardingStore } from '../../onboarding/onboardingStore.js'

// A small, one-time explanation shown the first time a user opens a given panel.
// Dismissible; the dismissed state is remembered in the onboarding store
// (localStorage). Purely informational — renders nothing once dismissed.

const HINTS = {
  properties: { icon: '🛠', text: 'Set exact sizes and positions here. Colour and material are on the card next to the part.' },
  objects:    { icon: '📋', text: 'Every part is listed here. Click one to select it. The eye hides it.' },
  wiring:     { icon: '⚡', text: 'Click a pin, then the pin it should join.' },
  joints:     { icon: '⚙', text: 'Joints let two parts move together. Shift-click a second part to start.' },
  blocks:     { icon: '🧩', text: 'Program visually using drag-and-drop blocks. No typing: it makes the Arduino code for you.' },
  code:       { icon: '{ }', text: 'Write Arduino code here, then press Run. Use the Templates menu for a quick start.' },
  library:    { icon: '📦', text: 'Click a part, then click the grid to place it.' },
}

export default function PanelHint({ panelId }) {
  const dismissed   = useOnboardingStore((s) => s.dismissedHints)
  const dismissHint = useOnboardingStore((s) => s.dismissHint)
  const dismissAll  = useOnboardingStore((s) => s.dismissAllHints)

  const hint = HINTS[panelId]
  // Once someone has closed 3 tips they know the pattern — stop showing the
  // rest (a banner at the top of every tab was repeated noise), or after "Hide all".
  const closedCount = Object.keys(dismissed).filter((k) => k !== '__all').length
  if (!hint || dismissed[panelId] || dismissed.__all || closedCount >= 3) return null

  return (
    <div className="px-4 pt-2.5 pb-2"
      style={{ background: 'rgb(var(--g-800))', borderBottom: '1px solid rgb(var(--g-700))', color: 'rgb(var(--g-400))' }}>
      <p className="pop-text">{hint.text}</p>
      <div className="flex items-center justify-end gap-3 mt-1.5">
        <button onClick={dismissAll} className="pop-link" style={{ minHeight: 28 }}>
          Hide all tips
        </button>
        <button
          onClick={() => dismissHint(panelId)}
          title="Hide this tip"
          className="ui-btn !h-7 !px-3 font-semibold"
          style={{ minHeight: 28 }}
        >
          Got it
        </button>
      </div>
    </div>
  )
}
