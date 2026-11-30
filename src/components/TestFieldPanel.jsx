import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { objectManager } from '../managers/ObjectManager.js'
import { recordSnapshot } from '../managers/history/editorDispatch.js'
import { FIELDS, FIELD_KINDS, fieldOf } from '../utils/fields.js'

// ─────────────────────────────────────────────────────────────────────────────
// Test fields (utils/fields.js): pick a line track / obstacle course / maze /
// sumo ring to try a sensor robot on. One field at a time; it lies on the floor
// at the origin. "Put robot at start" slides the robot (every part that isn't
// the field or a loose object) onto the printed START arrow.
// ─────────────────────────────────────────────────────────────────────────────

const GROUPS = [...new Set(FIELD_KINDS.map((k) => FIELDS[k].group))]

/** Slide the robot so its centre sits on the field's START mark (heading unchanged). */
export function placeRobotAtStart(fieldObj) {
  const field = fieldOf(fieldObj)
  const st = useSceneStore.getState()
  const attached = useElectronicsStore.getState().attachments
  const robot = st.objects.filter((o) => o.type !== 'field' && !o.loose && !st.standaloneIds.includes(o.id))
  if (!field || !robot.length) return false
  const box = new THREE.Box3()
  for (const o of robot) { const m = objectManager.getMesh(o.id); if (m) { m.updateMatrixWorld(true); box.expandByObject(m) } }
  if (box.isEmpty()) return false
  const c = box.getCenter(new THREE.Vector3())
  const fm = objectManager.getMesh(fieldObj.id)
  fm?.updateMatrixWorld(true)
  const target = new THREE.Vector3(field.start.x, 0, field.start.z)
  if (fm) target.applyMatrix4(fm.matrixWorld)
  const dx = target.x - c.x, dz = target.z - c.z
  for (const o of robot) {
    if (attached[o.id]) continue                       // rides its motor / servo
    st.updateObject(o.id, { position: { ...o.position, x: o.position.x + dx, z: o.position.z + dz } })
  }
  return true
}

export default function TestFieldPanel() {
  const objects = useSceneStore((s) => s.objects)
  const fields = objects.filter((o) => o.type === 'field')
  const addObject = useSceneStore((s) => s.addObject)
  const removeObject = useSceneStore((s) => s.removeObject)
  const simActive = useUiStore((s) => s.simActive)
  const current = fields[0] ?? null
  const def = fieldOf(current)

  const choose = (kind) => {
    if (simActive || current?.fieldKind === kind) return
    for (const f of fields) removeObject(f.id)
    addObject('field', undefined, { fieldKind: kind, name: FIELDS[kind].label })
    recordSnapshot('Test field')
  }
  const toStart = () => { if (current && placeRobotAtStart(current)) recordSnapshot('Robot to start') }
  const remove = () => { for (const f of fields) removeObject(f.id); recordSnapshot('Remove test field') }

  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wider mb-1.5" style={{ color: 'rgb(var(--g-500))' }}>Test field</div>
      {GROUPS.map((g) => (
        <div key={g} className="mb-1.5">
          <div className="text-[10px] mb-1" style={{ color: 'rgb(var(--g-400))' }}>{g}</div>
          <div className="grid grid-cols-1 gap-1">
            {FIELD_KINDS.filter((k) => FIELDS[k].group === g).map((k) => {
              const active = current?.fieldKind === k
              return (
                <button key={k} onClick={() => choose(k)} disabled={simActive}
                  className="text-left px-2 py-1.5 rounded-lg text-xs font-medium transition-colors disabled:opacity-50"
                  style={active ? { background: 'rgb(var(--a-600))', color: '#fff' } : { background: 'rgb(var(--g-800) / 0.6)', color: 'rgb(var(--g-300))' }}>
                  {FIELDS[k].label.replace(/^Line track · /, '〰 ')}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      {def ? (
        <div className="mt-2 p-2 rounded-lg text-[11px] leading-snug" style={{ background: 'rgb(var(--g-800) / 0.5)', color: 'rgb(var(--g-300))' }}>
          <div className="mb-1.5">{def.hint}</div>
          <div className="flex gap-1.5">
            <button onClick={toStart} disabled={simActive}
              className="flex-1 py-1.5 rounded-md text-[11px] font-semibold text-white disabled:opacity-50" style={{ background: 'rgb(var(--a-600))' }}>
              Put robot at start
            </button>
            <button onClick={remove} disabled={simActive}
              className="px-2 py-1.5 rounded-md text-[11px] disabled:opacity-50" style={{ background: 'rgb(var(--g-700))', color: 'rgb(var(--g-200))' }}>
              Remove
            </button>
          </div>
          <div className="mt-1.5 text-[10px]" style={{ color: 'rgb(var(--g-500))' }}>
            The robot should face the START arrow (+Z). IR sensors: point one at the floor for lines, forward for obstacles (select it → Properties).
          </div>
        </div>
      ) : (
        <div className="text-[11px]" style={{ color: 'rgb(var(--g-500))' }}>Drop a mat or arena under your robot to test its sensors.</div>
      )}
    </div>
  )
}
