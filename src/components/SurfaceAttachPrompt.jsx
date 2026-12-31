import { useCallback, memo } from 'react'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { connectPatches } from '../managers/surfaceAttach.js'
import { startAttachAdjust } from '../managers/attachAdjust.js'
import { useHistory } from '../hooks/useHistory.js'

// One card, one place, whatever the tool has to say — so the prompt never
// just vanishes.
function Shell({ children }) {
  return (
    <div className="min-h-0 max-w-[min(360px,100%)] pointer-events-auto select-none">
      <div className="hud">{children}</div>
    </div>
  )
}

function SurfaceAttachPrompt() {
  const surfaceToolActive = useUiStore(s => s.surfaceToolActive)
  const patches          = useSurfaceStore(s => s.patches)
  const selectedPatchIds = useSurfaceStore(s => s.selectedIds)


  const { snapshot } = useHistory()

  const selectedPatches = selectedPatchIds.map(id => patches[id]).filter(Boolean)
  const canAttach = selectedPatches.length === 2 &&
    selectedPatches[0]?.objectId !== selectedPatches[1]?.objectId

  // Connecting finishes the job: the tool closes and the slide / turn
  // arrows appear on the part (attachAdjust.js).
  const handleAttach = useCallback(() => {
    const [a, b] = selectedPatches
    if (!connectPatches(a, b)) return
    snapshot()
    useUiStore.getState().setSurfaceTool(false)
    startAttachAdjust(a.objectId, b.objectId)
  }, [selectedPatches, snapshot])

  const nameOf = (patch) => useSceneStore.getState().objects.find(o => o.id === patch.objectId)?.name ?? 'part'

  // The tool is off: nothing to say.
  if (!surfaceToolActive) return null

  // Every state below used to render NOTHING, which is why the prompt looked
  // like it "sometimes doesn't appear": picking two faces on one part, or
  // ending up with one selection, is indistinguishable from the feature being
  // broken unless the UI says so.
  if (!canAttach) {
    const sameObject = selectedPatches.length === 2
    const text = sameObject
      ? 'Both faces are on the same part. Pick one on another part.'
      : selectedPatches.length === 1
        ? 'Now click a side of another part, or drag on it to draw a spot. Drag empty space to turn the view.'
        : 'Click a side, or drag on it to draw a spot. Drag empty space to turn the view.'
    return (
      <Shell>
        <span className="hud-dot" style={sameObject ? { background: '#d97706' } : undefined} />
        <span className="leading-snug">{text}</span>
      </Shell>
    )
  }

  return (
    <div className="pointer-events-auto select-none">
      <button onClick={handleAttach} data-tour="surface-bond" title={`Join ${nameOf(selectedPatches[0])} and ${nameOf(selectedPatches[1])}`} className="hud-btn hud-btn-primary !h-10 !px-5 shadow-lg">Connect Surfaces</button>
    </div>
  )
}

// Memoized: rendered with no props inside Viewport, which re-renders on every
// object change (mesh sync). Without this, each drag frame re-rendered it.
export default memo(SurfaceAttachPrompt)
