import { useState } from 'react'
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { objectManager } from '../managers/ObjectManager.js'
import { recordSnapshot } from '../managers/history/editorDispatch.js'
import * as edit from '../managers/editActions.js'
import Icon from './ui/Icon.jsx'
import { useGearStore } from '../stores/gearStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { applyFillet } from '../managers/FilletTool.js'
import { attachmentOf, unstick } from '../managers/attach.js'
import { keepAboveFloor, reshapeKeepingBase } from '../managers/floor.js'
import { SHAPE_PARAMS } from '../utils/shapes3d.js'
import { radToDeg, degToRad, snapRotationToAxes } from '../utils/helpers.js'

// The settings card for a CAD shape: every setting on one page, in plain words,
// with nothing hidden behind a second level.

const picture = (d, extra) => (
  <svg viewBox="0 0 40 40" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />{extra}
  </svg>
)
const EDGES = [
  ['sharp', 'Sharp', picture('M7 7H33V33H7Z')],
  ['round', 'Round', picture('M17 7H23Q33 7 33 17V23Q33 33 23 33H17Q7 33 7 23V17Q7 7 17 7Z')],
  ['flat', 'Cut corner', picture('M15 7H25L33 15V25L25 33H15L7 25V15Z')],
]
const MATERIALS = [['standard', 'Plastic'], ['metallic', 'Metal'], ['transparent', 'Glass']]
const BEND_AXES = [['x', 'Way 1'], ['y', 'Way 2'], ['z', 'Way 3']]

const Title = ({ children }) => <div className="shape-title">{children}</div>

function Slider({ label, value, min, max, step, onChange, show }) {
  return (
    <label className="flex items-center gap-2">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))} onPointerUp={() => recordSnapshot(label)} onKeyUp={() => recordSnapshot(label)}
        className="flex-1 cursor-pointer" style={{ accentColor: 'rgb(var(--a-600))' }} />
      <span className="shape-value">{show}</span>
    </label>
  )
}

// A typed value that commits when the box is left (or on Enter).
function Num({ label, value, step, min, onChange }) {
  const [text, setText] = useState(null)
  return (
    <label className="shape-num">
      <span>{label}</span>
      <input type="number" step={step} min={min} value={text ?? Math.round(value * 100) / 100}
        onChange={(e) => { setText(e.target.value); const v = parseFloat(e.target.value); if (!Number.isNaN(v) && (min == null || v >= min)) onChange(v) }}
        onBlur={() => { setText(null); recordSnapshot(label) }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); e.stopPropagation() }} />
    </label>
  )
}

// A labelled slider row (name on the left).
const Row = ({ name, ...props }) => (
  <div className="flex items-center gap-2">
    <span className="shape-row-name">{name}</span>
    <div className="flex-1 min-w-0"><Slider label={name} {...props} /></div>
  </div>
)

function Seg({ label, options, value, onPick }) {
  return (
    <div className="ui-seg" role="radiogroup" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} role="radio" aria-checked={value === id} aria-selected={value === id} onClick={() => onPick(id)}>{text}</button>
      ))}
    </div>
  )
}

// Which of the four long edges of a box get rounded or cut.
function EdgePicker({ obj, pick }) {
  const partial = obj.filletMode === 'partial'
  const corners = obj.filletCorners ?? [true, true, true, true]
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <Seg label="Which edges" value={partial ? 'partial' : 'all'} onPick={(v) => pick({ filletMode: v }, 'Edges')}
        options={[['all', 'All edges'], ['partial', 'Choose edges']]} />
      {partial && (
        <>
          <Seg label="Edge direction" value={obj.filletAxis ?? 'z'} onPick={(v) => pick({ filletAxis: v }, 'Edges')} options={BEND_AXES} />
          <div className="grid grid-cols-2 gap-1.5 w-28 mx-auto">
            {[[3, 'rounded-tl-2xl'], [2, 'rounded-tr-2xl'], [0, 'rounded-bl-2xl'], [1, 'rounded-br-2xl']].map(([i, shape]) => (
              <button key={i} aria-label={`Edge ${i + 1}`} aria-pressed={corners[i]} className={`shape-corner ${corners[i] ? shape : ''}`}
                onClick={() => pick({ filletCorners: corners.map((c, j) => (j === i ? !c : c)) }, 'Edges')} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

// Rounding for shapes that aren't boxes: bakes the new edges into the shape.
function RoundOther({ obj }) {
  const addCSGObject = useSceneStore((s) => s.addCSGObject)
  const removeObject = useSceneStore((s) => s.removeObject)
  const [kind, setKind] = useState('round')
  const [radius, setRadius] = useState(0.2)
  const [error, setError] = useState(null)
  const apply = () => {
    setError(null)
    try {
      const mesh = objectManager.getMesh(obj.id)
      let src = mesh?.isGroup ? null : mesh?.geometry
      if (mesh?.isGroup) mesh.traverse((c) => { if (c.isMesh && !src) src = c.geometry })
      if (!src) return setError("This shape can't be rounded.")
      const geo = src.clone().applyMatrix4(new THREE.Matrix4().makeScale(obj.scale.x, obj.scale.y, obj.scale.z))
      const out = applyFillet(geo, radius, kind === 'flat' ? 1 : 3, 30)
      out.computeBoundingBox()
      const c = out.boundingBox.getCenter(new THREE.Vector3())
      out.translate(-c.x, -c.y, -c.z)
      addCSGObject(`${obj.name} rounded`, out.toJSON(), obj.color,
        { x: obj.position.x + c.x, y: obj.position.y + c.y, z: obj.position.z + c.z }, { x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, undefined, obj)
      removeObject(obj.id)
      recordSnapshot('Edges')
    } catch (e) {
      console.error(e)
      setError("This shape can't be rounded.")
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Title>Edges</Title>
      <Seg label="Edge kind" value={kind} onPick={setKind} options={[['round', 'Round'], ['flat', 'Cut corner']]} />
      <label className="flex items-center gap-2">
        <input type="range" aria-label="Edge size" min={0.05} max={1} step={0.05} value={radius}
          onChange={(e) => setRadius(parseFloat(e.target.value))} className="flex-1 cursor-pointer" style={{ accentColor: 'rgb(var(--a-600))' }} />
        <span className="shape-value">{radius.toFixed(2)}</span>
      </label>
      <button className="ui-btn !h-8" onClick={apply}>Apply to edges</button>
      {error && <div className="text-[11.5px] text-red-500">{error}</div>}
    </div>
  )
}

function Gear({ obj, set }) {
  const objects = useSceneStore((s) => s.objects)
  const { meshPairs, addMeshPair, removeMeshPair } = useGearStore()
  const p = { teeth: obj.teeth ?? 12, module: obj.module ?? 0.25, faceWidth: obj.faceWidth ?? 0.5, bore: obj.bore ?? 0 }
  const change = (key, v) => { set({ [key]: v }); objectManager.rebuildGear(obj.id, { ...p, [key]: v }) }
  const pairs = meshPairs.filter((m) => m.gearAId === obj.id || m.gearBId === obj.id)
  const other = (m) => (m.gearAId === obj.id ? m.gearBId : m.gearAId)
  const used = new Set(pairs.map(other))
  const free = objects.filter((o) => o.type === 'gear' && o.id !== obj.id && !used.has(o.id))
  return (
    <div className="flex flex-col gap-1.5">
      <Title>Gear</Title>
      <Row name="Teeth" value={p.teeth} min={6} max={48} step={1} show={p.teeth} onChange={(v) => change('teeth', v)} />
      <Row name="Tooth size" value={p.module} min={0.1} max={0.6} step={0.05} show={p.module.toFixed(2)} onChange={(v) => change('module', v)} />
      <Row name="Thickness" value={p.faceWidth} min={0.1} max={2} step={0.1} show={p.faceWidth.toFixed(1)} onChange={(v) => change('faceWidth', v)} />
      <Row name="Hole" value={p.bore} min={0} max={0.8} step={0.05} show={p.bore ? p.bore.toFixed(2) : 'none'} onChange={(v) => change('bore', v)} />
      {pairs.map((m) => (
        <div key={m.id} className="flex items-center gap-2 text-[12px]">
          <span className="flex-1 truncate">Turns with {objects.find((o) => o.id === other(m))?.name ?? 'a deleted gear'}</span>
          <button className="shape-close" aria-label="Disconnect gear" onClick={() => removeMeshPair(m.id)}>×</button>
        </div>
      ))}
      {free.length > 0 && (
        <select className="shape-select" value="" aria-label="Connect to a gear" onChange={(e) => { if (e.target.value) addMeshPair(obj.id, e.target.value) }}>
          <option value="">Connect to a gear…</option>
          {free.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      )}
    </div>
  )
}

export default function ShapeCard({ obj }) {
  const updateObject = useSceneStore((s) => s.updateObject)
  const deUnionAll = useSceneStore((s) => s.deUnionAll)
  useRigidStore((s) => s.bonds)
  useElectronicsStore((s) => s.attachments)
  const at = attachmentOf(obj.id)
  const params = Object.entries(SHAPE_PARAMS[obj.type] ?? {})
  // Turning also has to carry along whatever is stuck to this shape.
  const turn = (rotation) => {
    updateObject(obj.id, { rotation })
    objectManager.getMesh(obj.id)?.rotation.set(rotation.x, rotation.y, rotation.z)
    keepAboveFloor(obj.id)   // a turned part may swing a corner under the grid
  }
  const set = (patch) => updateObject(obj.id, patch)
  // Shape parameters keep the part standing where it was (shapes grow about their centre).
  const reshape = (patch) => reshapeKeepingBase(obj.id, patch)
  const pick = (patch, label) => { set(patch); recordSnapshot(label) }

  const boxy = obj.type === 'box' || obj.type === 'rectprism'
  const maxR = obj.type === 'rectprism' ? 0.7 : 0.95
  const radius = obj.fillet ?? 0
  const edge = !radius ? 'sharp' : (obj.filletSegments ?? 3) === 1 ? 'flat' : 'round'
  const chooseEdge = (id) => pick(id === 'sharp'
    ? { fillet: 0 }
    : { fillet: radius || 0.3, filletSegments: id === 'flat' ? 1 : 3, filletMode: 'all' }, 'Edges')

  const canBend = obj.type !== 'csg' && obj.type !== 'model'
  const bend = obj.deform?.bend ?? 0
  const axis = obj.deform?.bendAxis ?? 'y'
  const setBend = (angle, a = axis) => { set({ deform: { bend: angle, bendAxis: a } }); objectManager.setBend(obj.id, angle, a) }

  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex items-center justify-between">
        <span className="text-[14px] font-bold truncate">{obj.name}</span>
        <button className="shape-close" aria-label="Close settings" title="Close"
          onClick={() => { const ui = useUiStore.getState(); ui.setInspectorMore(false); ui.setCardOpen(false) }}><Icon name="close" size={14} /></button>
      </div>

      {at && (
        <div className="shape-note">
          <span className="flex-1 min-w-0 truncate">{at.kind === 'shaft' ? 'On ' : 'Stuck to '}<b>{at.name}</b></span>
          <button className="ui-btn !h-7 !px-2.5 text-[11.5px]" onClick={() => unstick([obj.id])}>{at.kind === 'shaft' ? 'Detach' : 'Split'}</button>
        </div>
      )}

      {obj.type === 'text' && (
        <div className="flex flex-col gap-1.5">
          <Title>Words</Title>
          <input type="text" className="shape-input" aria-label="Words" value={obj.textContent ?? ''} placeholder="Type here…"
            onChange={(e) => reshape({ textContent: e.target.value })} onBlur={() => recordSnapshot('Text')} onKeyDown={(e) => e.stopPropagation()} />
          <div className="grid grid-cols-2 gap-1.5">
            <Num label="Size" value={obj.textSize ?? 1} step={0.1} min={0.1} onChange={(v) => reshape({ textSize: v })} />
            <Num label="Thick" value={obj.textHeight ?? 0.4} step={0.1} min={0.05} onChange={(v) => reshape({ textHeight: v })} />
          </div>
        </div>
      )}

      {params.length > 0 && (
        <div className="flex flex-col gap-1.5" data-tour="shape-params">
          <Title>Shape</Title>
          {params.map(([key, p]) => (
            <Row key={key} name={p.label} value={obj[key] ?? p.default} min={p.min} max={p.max} step={p.step}
              show={obj[key] ?? p.default} onChange={(v) => reshape({ [key]: v })} />
          ))}
        </div>
      )}

      {obj.type === 'gear' && <Gear obj={obj} set={set} />}

      {boxy && (
        <div>
          <Title>Edges</Title>
          <div className="grid grid-cols-3 gap-1.5">
            {EDGES.map(([id, label, art]) => (
              <button key={id} className="shape-choice" aria-pressed={edge === id} onClick={() => chooseEdge(id)}>{art}<span>{label}</span></button>
            ))}
          </div>
          {edge !== 'sharp' && (
            <div className="mt-1.5">
              <Slider label="How round" value={radius} min={0.05} max={maxR} step={0.01} show={`${Math.round((radius / maxR) * 100)}%`}
                onChange={(v) => set({ fillet: v })} />
            </div>
          )}
          {edge !== 'sharp' && <EdgePicker obj={obj} pick={pick} />}
        </div>
      )}

      {!boxy && obj.type !== 'gear' && <RoundOther obj={obj} />}

      {canBend && (
        <div>
          <Title>Bend</Title>
          <Slider label="Bend" value={bend} min={-180} max={180} step={5} show={`${bend}°`} onChange={(v) => setBend(v)} />
          {bend !== 0 && (
            <div className="flex gap-1 mt-1.5">
              <div className="ui-seg flex-1" role="radiogroup" aria-label="Bend direction">
                {BEND_AXES.map(([a, label]) => (
                  <button key={a} role="radio" aria-checked={axis === a} aria-selected={axis === a} onClick={() => { setBend(bend, a); recordSnapshot('Bend') }}>{label}</button>
                ))}
              </div>
              <button className="ui-btn !h-7 text-[11.5px]" onClick={() => { setBend(0); recordSnapshot('Bend') }}>Straight</button>
            </div>
          )}
        </div>
      )}

      {at?.kind !== 'shaft' && (
        <div>
          <Title>Turn (degrees)</Title>
          <div className="grid grid-cols-3 gap-1.5">
            {['x', 'y', 'z'].map((a) => (
              <Num key={a} label={a.toUpperCase()} value={radToDeg(obj.rotation[a])} step={5}
                onChange={(v) => turn({ ...obj.rotation, [a]: degToRad(v) })} />
            ))}
          </div>
          <button className="ui-btn !h-8 w-full mt-1.5 text-[12px]" onClick={() => { turn(snapRotationToAxes(obj.rotation)); recordSnapshot('Straighten') }}>Straighten</button>
        </div>
      )}

      {!obj.isHole && (
        <div>
          <Title>Look</Title>
          <div className="ui-seg" role="radiogroup" aria-label="Material">
            {MATERIALS.map(([m, label]) => {
              const on = (obj.material ?? 'standard') === m
              return <button key={m} role="radio" aria-checked={on} aria-selected={on} onClick={() => { if (!on) pick({ material: m }, 'Look') }}>{label}</button>
            })}
          </div>
        </div>
      )}

      {!at && (
        <label className="flex items-center gap-2 text-[12px] cursor-pointer">
          <input type="checkbox" checked={!!obj.loose} style={{ accentColor: 'rgb(var(--a-600))' }}
            onChange={(e) => pick({ loose: e.target.checked || undefined }, 'Loose')} />
          <span>Loose — a gripper can pick it up</span>
        </label>
      )}

      {obj.unionMembers?.length >= 2 && (
        <button className="ui-btn !h-8 text-[12px]" onClick={() => { if (deUnionAll(obj.id)) recordSnapshot('Split') }}>Split into {obj.unionMembers.length} shapes</button>
      )}

      <div className="grid grid-cols-3 gap-1">
        <button className="ui-btn !h-8 text-[12px]" onClick={() => edit.mirrorSelection('x')} title="Flip it left to right"><Icon name="mirror" size={14} />Mirror</button>
        <button className="ui-btn !h-8 text-[12px]" aria-pressed={!!obj.locked} onClick={edit.toggleLockSelection}><Icon name={obj.locked ? 'unlock' : 'lock'} size={14} />{obj.locked ? 'Unlock' : 'Lock'}</button>
        <button className="ui-btn !h-8 text-[12px]" onClick={edit.hideSelection}><Icon name="eyeOff" size={14} />Hide</button>
      </div>
    </div>
  )
}
