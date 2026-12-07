// Cut / Merge for two overlapping shapes. The shape you are holding (selected) is
// the cutter, so there is never an "A or B" choice. Both originals are kept on
// the result, so Ungroup brings them back.
import { useSceneStore } from '../stores/sceneStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { visibleBox, showAttachToast } from './attach.js'
import { recordSnapshot } from './history/editorDispatch.js'
import { loadCSG } from '../utils/csgLib.js'
import { isShapeType } from '../components/selectionKinds.js'

const combinable = (o) => !!o && !o.isHole && !o.locked && o.visible !== false && isShapeType(o.type)

/** The shape the given one overlaps the most, or null. */
export function overlapPartner(id) {
  const objects = useSceneStore.getState().objects
  if (!combinable(objects.find((o) => o.id === id))) return null
  const a = visibleBox([id])
  if (a.isEmpty()) return null
  let best = null, most = 0
  for (const o of objects) {
    if (o.id === id || !combinable(o)) continue
    const b = visibleBox([o.id])
    if (b.isEmpty()) continue
    const d = ['x', 'y', 'z'].map((k) => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]))
    if (d.some((v) => v <= 0.05)) continue
    const volume = d[0] * d[1] * d[2]
    if (volume > most) { most = volume; best = o.id }
  }
  return best
}

/** `op`: 'subtract' (the held shape carves the other) or 'union'. */
export async function combine(heldId, op) {
  const otherId = overlapPartner(heldId)
  if (!otherId) return false
  await loadCSG()
  const s = useSceneStore.getState()
  s.setSelectionList([otherId, heldId])
  const result = useSceneStore.getState().groupSelected(op)
  if (!result) {
    s.selectObject(heldId)
    showAttachToast(op === 'subtract' ? 'That cut would leave nothing. Make the cutting shape smaller or move it.' : 'Couldn’t merge these shapes.')
    return false
  }
  const rig = useRigidStore.getState()
  for (const b of rig.getBonds()) if ([heldId, otherId].includes(b.childId) || [heldId, otherId].includes(b.parentId)) rig.removeBond(b.id)
  useSceneStore.getState().selectObject(result.id)
  recordSnapshot(op === 'subtract' ? 'Cut' : 'Merge')
  return true
}
