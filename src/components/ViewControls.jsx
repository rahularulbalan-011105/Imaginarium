import { memo, useState } from 'react'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { sceneManager } from '../managers/SceneManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import TrixIcon, { TRIX } from './ui/TrixIcon.jsx'

// Tinkercad's view buttons, stacked in the bottom-left corner of the 3D view:
// Home · Fit · Zoom in · Zoom out · Perspective / Flat.
function ViewControls() {
  const simActive = useUiStore((s) => s.simActive)
  const [flat, setFlat] = useState(() => sceneManager.isFlatView)
  if (simActive) return null

  const fit = () => {
    const ids = selectedIdsOf(useSceneStore.getState())
    const meshes = ids.map((id) => objectManager.getMesh(id)).filter(Boolean)
    sceneManager.fitAll(meshes.length ? meshes : null)
  }
  // Trix-style round view buttons (pack icons for zoom, ink circles for the rest).
  const B = ({ icon, trix, title, onClick, active }) => (
    <button onClick={onClick} data-tip={title} aria-label={title} aria-pressed={active ? true : undefined}
      className="trix-tip-right relative w-9 h-9 flex items-center justify-center rounded-full transition-transform hover:scale-110 active:scale-95">
      <TrixIcon name={trix} glyph={icon} shape="circle" mono selected={!!active} size={30} />
    </button>
  )
  return (
    <div role="toolbar" aria-label="View" aria-orientation="vertical"
      // Bottom-left, like Tinkercad/Figma: keeps the top-left corner for the two
      // toolbar rows only (it was one of three crowded clusters there).
      className="absolute z-20 left-3 bottom-11 flex flex-col items-center gap-1.5 pointer-events-auto">
      <B icon="home" title="Home view" onClick={() => sceneManager.resetCamera()} />
      <B icon="fit" title="Fit: show the selection, or everything (F)" onClick={fit} />
      <B trix="zoomIn" title="Zoom in (scroll)" onClick={() => sceneManager.zoomBy(0.8)} />
      <B trix="zoomOut" title="Zoom out (scroll)" onClick={() => sceneManager.zoomBy(1.25)} />
      <B icon={flat ? 'flat' : 'persp'} active={flat}
        title={flat ? 'Flat view: on (sizes read true). Click for perspective.' : 'Perspective view. Click for a flat view where sizes read true.'}
        onClick={() => { sceneManager.setFlatView(!flat); setFlat(!flat) }} />
    </div>
  )
}

export default memo(ViewControls)
