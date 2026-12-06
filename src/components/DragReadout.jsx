import { useHandleDrag } from '../managers/HandlesManager.js'

/** The angle / size / lift value, shown beside the pointer while a part is changed.
 *  Its own component so a drag doesn't re-render the whole 3D view. */
export default function DragReadout() {
  const { label, x, y } = useHandleDrag()
  if (!label) return null
  return (
    <div className="absolute z-30 pointer-events-none select-none whitespace-nowrap rounded-md px-2.5 py-1 text-[14px] font-semibold text-white tabular-nums"
      style={{ left: x + 16, top: y - 36, background: 'rgba(31,41,55,0.94)', boxShadow: '0 4px 12px rgba(0,0,0,0.2)' }}>
      {label}
    </div>
  )
}
