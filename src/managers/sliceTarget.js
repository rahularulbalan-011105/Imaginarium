// What the Slice tool may cut: exactly one selected shape that can be edited.
// The toolbar uses it to enable the Slice button, and the slice overlay checks
// it again when it opens, whenever the selection changes and before cutting.
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { isShapeType } from '../components/selectionKinds.js'

/** Why `o` can't be sliced (a sentence for a toast), or null when it can. */
export function sliceTargetProblem(o) {
  if (!o) return 'Select a model to slice first.'
  if (selectedIdsOf(useSceneStore.getState()).length > 1) return 'Select just one model to slice.'
  if (!isShapeType(o.type)) return `Slice cuts shapes and models, not ${o.name}.`
  if (o.locked) return `${o.name} is locked. Unlock it to slice it.`
  if (useElectronicsStore.getState().attachments[o.id]) return `${o.name} is on a shaft. Detach it first.`
  if (o.visible === false) return `${o.name} is hidden. Show it to slice it.`
  return null
}

/** The selected part, when it is a valid slice target (else null). */
export function sliceTarget() {
  const s = useSceneStore.getState()
  const o = s.objects.find((x) => x.id === s.selectedId)
  return o && !sliceTargetProblem(o) ? o : null
}
