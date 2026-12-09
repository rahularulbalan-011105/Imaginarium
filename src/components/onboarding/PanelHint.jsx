import { useOnboardingStore } from '../../onboarding/onboardingStore.js'

// A small, one-time explanation shown the first time a user opens a given panel.
// Dismissible; the dismissed state is remembered in the onboarding store
// (localStorage). Purely informational — renders nothing once dismissed.

const HINTS = {
  properties: { icon: '🛠', text: 'Type exact sizes and positions, and change part settings, edges and attachments. Colour, material and copy/delete are on the card next to the part.' },
  objects:    { icon: '📋', text: 'Everything in your scene is listed here. Click one to select it; use the eye to hide it.' },
  wiring:     { icon: '⚡', text: 'Connect electronics together. Click a pin on one component, then a pin on another, to run a wire.' },
  joints:     { icon: '⚙', text: 'Joints link two parts so they move together — hinges, sliders, and pivots. Shift-click a 2nd object to start.' },
  blocks:     { icon: '🧩', text: 'Program visually using drag-and-drop blocks. No typing — it generates Arduino code for you.' },
  code:       { icon: '{ }', text: 'Write Arduino code here, then press Run. Use the Templates menu for a quick start.' },
  battle:     { icon: '⚔', text: 'Fight in the arena — against a training bot, or against a friend anywhere in the world.' },
  library:    { icon: '📦', text: 'Add more shapes, import your own 3D models (GLB/GLTF/STL), or reuse parts you saved.' },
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
    <div className="px-4 pt-2.5 pb-2 text-[12px] leading-snug"
      style={{ background: 'rgb(var(--g-800))', borderBottom: '1px solid rgb(var(--g-700))', color: 'rgb(var(--g-400))' }}>
      <p className="m-0">{hint.text}</p>
      <div className="flex items-center justify-end gap-3 mt-1.5">
        <button onClick={dismissAll} className="text-[11px] underline-offset-2 hover:underline" style={{ color: 'rgb(var(--g-400))', minHeight: 28 }}>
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
