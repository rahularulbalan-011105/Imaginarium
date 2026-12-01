import { useEffect, useState } from 'react'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { applyHoles, pendingHoles, setHoleSettings } from '../managers/holeTool.js'
import { useHoleDragMessage } from '../managers/holeDrag.js'
import { HOLE_SHAPES } from '../utils/holeShapes.js'

// Controls of the Hole tool — the same bottom-centre toast as the other tool
// modes: hole shape, width, depth, Apply Hole and Done.
// Fields keep the theme's own surface: globals.css forces the theme text colour
// on inputs, which is unreadable directly on this dark bar.
const field = 'h-7 rounded-md bg-gray-900 text-[12px] px-1.5 border border-gray-600'
const round = (v) => Math.round(v * 100) / 100

export default function HolePanel() {
  const targetId = useUiStore((s) => s.holeTargetId)
  const shape = useUiStore((s) => s.holeShape)
  const width = useUiStore((s) => s.holeWidth)
  const depth = useUiStore((s) => s.holeDepth)
  const setHoleTool = useUiStore((s) => s.setHoleTool)
  const objects = useSceneStore((s) => s.objects)
  const selected = useSceneStore((s) => s.objects.find((o) => o.id === s.selectedId))
  const target = objects.find((o) => o.id === targetId)
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)
  const dragMessage = useHoleDragMessage((s) => s.message)

  // The newest word wins: a drag's result replaces what Apply Hole said.
  useEffect(() => { setMessage(dragMessage) }, [dragMessage])
  useEffect(() => () => useHoleDragMessage.setState({ message: null }), [])

  // The model was deleted, or undo took it away: the tool has nothing to work on.
  useEffect(() => { if (!target) setHoleTool(false) }, [target, setHoleTool])
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) setHoleTool(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setHoleTool])

  if (!target) return null
  const hole = selected?.isHole ? selected : null
  const count = pendingHoles(targetId, objects).length
  const shownShape = hole?.holeShape ?? shape
  const shownWidth = hole ? round(Math.abs(hole.scale.x) * 2) : width

  const change = (patch) => { setMessage(null); setHoleSettings(patch) }
  const apply = async () => {
    setBusy(true)
    setMessage(null)
    await new Promise((r) => setTimeout(r, 20))   // let "Cutting…" paint first
    const res = await applyHoles(targetId)
    setMessage(res.message)
    setBusy(false)
  }

  return (
    <div role="group" aria-label="Hole tool"
      className="absolute bottom-10 left-1/2 -translate-x-1/2 z-[26] w-max max-w-[95%] flex flex-col gap-1.5 px-3 py-2 rounded-lg text-[12px] text-white"
      style={{ background: 'rgba(31,41,55,0.96)', boxShadow: '0 6px 20px rgba(0,0,0,0.18)' }}
      onKeyDown={(e) => e.stopPropagation()}>
      <span className="text-center" aria-live="polite">
        {message ?? (count
          ? 'Drag a hole to move it, or resize and turn it. Click the model to add another.'
          : `Click on ${target.name} to place a hole. Drag a hole to move it.`)}
      </span>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <label className="flex items-center gap-1">Shape
          <select className={field} value={shownShape} onChange={(e) => change({ holeShape: e.target.value })}>
            {HOLE_SHAPES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">Width
          <input type="number" min="0.1" step="0.1" className={`${field} w-16`} value={shownWidth}
            onChange={(e) => { const v = parseFloat(e.target.value); if (v > 0) change({ holeWidth: v }) }} />
        </label>
        <label className="flex items-center gap-1">Depth
          <input type="number" min="0.1" step="0.1" className={`${field} w-20`} value={depth ?? ''} placeholder="Through"
            title="Leave empty to cut right through the model"
            onChange={(e) => { const v = parseFloat(e.target.value); change({ holeDepth: v > 0 ? v : null }) }} />
        </label>
        <button onClick={apply} disabled={busy || !count}
          className="h-7 px-3 rounded-md font-semibold bg-orange-500 hover:bg-orange-600 text-white disabled:opacity-40 disabled:cursor-not-allowed">
          {busy ? 'Cutting…' : `Apply Hole${count ? ` (${count})` : ''}`}
        </button>
        <button onClick={() => setHoleTool(false)} className="h-7 px-3 rounded-md font-semibold bg-white/10 hover:bg-white/20">Done</button>
      </div>
    </div>
  )
}
