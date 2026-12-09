import Icon, { ICON_NAMES } from './ui/Icon.jsx'

// Library card glyph per shape type (inline SVG from the shared icon set).
const GLYPH = { box: 'cube' }
import { useRef, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { useSceneStore } from '../stores/sceneStore.js'
import { useAssetStore } from '../stores/assetStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { loadGLTFFromFile, loadSTLFromFile, cloneModel, flattenToGeometry, ensureModels, loadModel } from '../utils/modelLoader.js'
import { storeImportedGeometry } from '../managers/ObjectManager.js'
import { svgTextToGeometry } from '../utils/svgImport.js'
import { trackEvent } from '../utils/utmTracking.js'
import { useUiStore } from '../stores/uiStore.js'
import { BUILD_MATERIALS, BUILD_MATERIAL_KEYS, materialPatch, materialSelectable } from '../combat/buildMaterials.js'

// Battle chassis presets. Four are a plain box at a combat-useful footprint —
// the proportions ARE the design choice (a long robot is hard to spin, a wide
// one is hard to tip) — and the wedge is its own solid, sloped to deflect.
// `scale` is applied right after the part is created, so each lands ready to
// build on instead of needing three number fields first.
const CHASSIS = [
  { type: 'box',   label: 'Box',   icon: '⬛', scale: { x: 1.4, y: 0.6, z: 1.8 }, blurb: 'All-rounder' },
  { type: 'wedge', label: 'Wedge', icon: '◢', scale: { x: 1.4, y: 0.6, z: 1.8 }, blurb: 'Sloped front — rides under rammers' },
  { type: 'box',   label: 'Long',  icon: '▬', scale: { x: 1.0, y: 0.6, z: 2.6 }, blurb: 'Hard to spin, strong nose' },
  { type: 'box',   label: 'Low',   icon: '▭', scale: { x: 1.6, y: 0.35, z: 2.0 }, blurb: 'Low centre of mass — hard to tip' },
  { type: 'box',   label: 'Wide',  icon: '⬜', scale: { x: 2.2, y: 0.6, z: 1.6 }, blurb: 'Stable, wide track' },
]

const SHAPE_GROUPS = [
  {
    label: 'Basic',
    color: 'gray',
    items: [
      { type: 'box',         label: 'Cube',       icon: '⬛' },
      { type: 'sphere',      label: 'Sphere',     icon: '●'  },
      { type: 'cylinder',    label: 'Cylinder',   icon: '⬤'  },
      { type: 'cone',        label: 'Cone',       icon: '▲'  },
      { type: 'rectprism',   label: 'Rect Box',   icon: '▬'  },
      { type: 'plane',       label: 'Plane',      icon: '□'  },
      { type: 'torus',       label: 'Torus',      icon: '◯'  },
      { type: 'capsule',     label: 'Capsule',    icon: '💊' },
      { type: 'text',        label: 'Text',       icon: '🅣' },
    ],
  },
  {
    label: 'Polyhedra',
    color: 'purple',
    items: [
      { type: 'tetrahedron',  label: 'Tetrahedron', icon: '△' },
      { type: 'octahedron',   label: 'Octahedron',  icon: '◈' },
      { type: 'dodecahedron', label: 'Dodeca',       icon: '⬡' },
      { type: 'prism',        label: 'Tri Prism',   icon: '▷' },
      { type: 'hexagon',      label: 'Hex Prism',   icon: '⬡' },
      { type: 'pyramid',      label: 'Sq Pyramid',  icon: '▲' },
      { type: 'pentpyramid',  label: 'Pent Pyr',    icon: '⛛' },
    ],
  },
]

// Electronics + Mechanical part creation moved to their own dedicated right-panel
// sections (ElectronicsLibrary.jsx / MechanicalLibrary.jsx) so nothing is
// duplicated. This Library section now covers shapes, built-in models, file
// import (GLB/GLTF/STL/SVG) and saved assets.

// Built-in GLB models (preloaded in modelLoader.js). Inserted as `model` objects
// keyed by `modelKey` so they survive save/reload.
const MODELS = [
  { key: 'free_wheels', label: 'Wheels', icon: '🛞', color: '#cfd2d6' },
]

// Ready-made Constructa presets (full project files in public/presets/, fetched
// on click). Opening one loads it as the current project via the same
// `constructa:load-project` path as the debug mission.
const PRESETS = [
  { file: '2-wheel-chassis', label: '2-Wheel Chassis', icon: '🚙' },
  { file: '4-wheel-chassis', label: '4-Wheel Chassis', icon: '🚗' },
  { file: 'single-leg',      label: 'Single Leg',      icon: '🦿' },
  { file: 'simple-claw',     label: 'Simple Claw',     icon: '🦾' },
  { file: 'robotic-head',    label: 'Robotic Head',    icon: '🤖' },
  { file: 'propeller',       label: 'Propeller',       icon: '🌀' },
  { file: 'name-plate',      label: 'Name Plate',      icon: '🏷️' },
]

const LABEL_COLORS = {
  gray:   'text-gray-500',
  purple: 'text-purple-500',
  orange: 'text-orange-500',
}

// Weight / Strength pips. Three dots, filled to the material's rating — a
// child can compare two materials at a glance without being shown a density in
// kg/m³. Shape AND fill carry the meaning, never colour alone.
function Pips({ n, label }) {
  return (
    <span className="inline-flex items-center gap-[3px]" title={`${label}: ${n} of 3`} aria-label={`${label} ${n} of 3`}>
      {[1, 2, 3].map(i => (
        <span key={i} className={`w-[5px] h-[5px] rounded-full border ${i <= n ? 'bg-current border-current' : 'border-current opacity-30'}`} />
      ))}
    </span>
  )
}

// Spec §6: material is chosen HERE, in the library, before placing a part —
// not buried in a battle setup panel. The chosen material is remembered, so a
// player picks "Iron" once and builds a whole iron robot.
function MaterialPicker() {
  const chosen = useUiStore(s => s.buildMaterial)
  const setChosen = useUiStore(s => s.setBuildMaterial)
  return (
    <div className="px-2 pt-3" data-testid="material-picker">
      <div className="text-[9px] uppercase tracking-wider mb-1.5 font-semibold text-gray-400">
        Build with
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {BUILD_MATERIAL_KEYS.map((k) => {
          const m = BUILD_MATERIALS[k]
          const on = chosen === k
          return (
            <button
              key={k}
              data-testid={`build-mat-${k}`}
              onClick={() => setChosen(k)}
              aria-pressed={on}
              title={`${m.label} — ${m.blurb}. ${m.hint}`}
              className={`flex flex-col items-center gap-1 py-2 px-1 rounded-lg border transition-colors ${
                on ? 'bg-indigo-700/50 border-indigo-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900'}`}
            >
              <span className="w-5 h-5 rounded border border-black/20" style={{ background: m.swatch }} />
              <span className="text-[10px] font-semibold leading-none">{m.label}</span>
              <span className="text-[8px] leading-tight opacity-80 text-center">{m.blurb}</span>
              <span className="flex flex-col gap-[2px] mt-0.5">
                <Pips n={m.pips.weight} label="Weight" />
                <Pips n={m.pips.strength} label="Strength" />
              </span>
              {/* Checkmark, so the selection is not signalled by colour alone.
                  Rendered conditionally rather than hidden with opacity, or an
                  invisible tick still reaches screen readers and text scrapes. */}
              <span className="text-[9px] leading-none h-[9px]" aria-hidden="true">{on ? '✓' : ''}</span>
            </button>
          )
        })}
      </div>
      <div className="text-[9px] text-gray-500 mt-1 leading-snug">
        New parts are built from this. Heavier materials are tougher but harder to get moving.
      </div>
    </div>
  )
}

export default function AssetLibrary() {
  const addObject    = useSceneStore((s) => s.addObject)
  const updateObject = useSceneStore((s) => s.updateObject)
  const insertObject = useSceneStore((s) => s.insertObject)
  const addCSGObject = useSceneStore((s) => s.addCSGObject)
  const { snapshot } = useHistory()
  const { assets, deleteAsset } = useAssetStore()

  const fileRef = useRef(null)
  const [importing, setImporting] = useState(false)
  const [dropOver, setDropOver]   = useState(false)
  const [importErr, setImportErr] = useState(null)

  // Every part made here is built from the chosen material. It is applied at
  // creation rather than offered afterwards, because "what is it made of?" is
  // part of picking a shape, not a property you go hunting for later.
  // Components with a fixed physical definition (boards, motors, batteries)
  // ignore it — see materialSelectable.
  const withMaterial = (obj, type) => {
    if (!obj?.id || !materialSelectable(type)) return obj
    const key = useUiStore.getState().buildMaterial
    if (!BUILD_MATERIALS[key]) return obj
    updateObject(obj.id, materialPatch(obj, key))
    return obj
  }

  const addShape = (type) => { withMaterial(addObject(type), type); snapshot() }
  // Chassis presets: create, then size it. One snapshot, so undo takes the
  // whole thing back rather than leaving a wrongly-sized block behind.
  const addChassis = (preset) => {
    const obj = withMaterial(addObject(preset.type), preset.type)
    if (obj?.id && preset.scale) {
      const sc = preset.scale
      // Sit it ON the workplane and set it BACK. New primitives always spawn at
      // { x: count*2.5, y: 1, z: 0 } stepped by same-TYPE count, so a Wedge
      // chassis (type 'wedge') leaves the box counter at zero and the next cube
      // lands dead inside it — which makes picking a face on each part for
      // Surface attach very nearly impossible. Parking the chassis behind the
      // spawn lane means the parts you add next appear in front of it.
      updateObject(obj.id, {
        scale: { ...sc },
        position: { x: 0, y: sc.y, z: -(sc.z + 1.7) },
        name: `${preset.label} chassis`,
      })
    }
    snapshot()
  }

  // Insert a built-in GLB model. Clones the preloaded model into the per-id
  // registry so it renders immediately; `modelKey` lets it reload later.
  const addModel = async (key, name, color) => {
    await ensureModels([key])          // on-demand model load (deduplicated, cached)
    const objId = uuidv4()
    const model = cloneModel(key)
    if (model) storeImportedGeometry(objId, model)
    insertObject({
      id:        objId,
      name,
      type:      'model',
      modelKey:  key,
      geometryJSON: null,
      position:  { x: 0, y: 1, z: 0 },
      rotation:  { x: 0, y: 0, z: 0 },
      scale:     { x: 1, y: 1, z: 1 },
      color:     color || '#cccccc',
      material:  'standard',
      visible:   true,
      metadata:  { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    })
    snapshot()
  }

  const importFiles = async (files) => {
    setImporting(true)
    setImportErr(null)
    try {
      for (const file of files) {
        const ext  = file.name.split('.').pop().toLowerCase()
        const name = file.name.replace(/\.[^.]+$/, '')
        let geometry = null

        if (['glb', 'gltf'].includes(ext)) {
          geometry = await loadGLTFFromFile(file)
        } else if (ext === 'stl') {
          geometry = await loadSTLFromFile(file)
        } else if (ext === 'svg') {
          // SVG import (relocated from the old floating toolbox): extrude the
          // drawing into a solid via the same svgTextToGeometry path.
          const svg = await file.text()
          const geo = svgTextToGeometry(svg)
          if (!geo) { setImportErr('No filled shapes found in that SVG.'); continue }
          addCSGObject(name, geo.toJSON(), '#22c55e', { x: 0, y: 1, z: 0 })
          snapshot()
          continue
        } else {
          setImportErr(`Unsupported format: .${ext}`)
          continue
        }

        if (!geometry) continue

        const objId = uuidv4()
        storeImportedGeometry(objId, geometry)   // rich model for the live session
        // Serialize so the import survives save → reload (instead of becoming a box)
        // and can be boolean-combined: STL is already one geometry; a GLB/GLTF group
        // is flattened + merged into a single geometry.
        let geometryJSON = null
        try {
          const solid = geometry.isBufferGeometry ? geometry : flattenToGeometry(geometry)
          geometryJSON = solid ? solid.toJSON() : null
        } catch (e) { console.warn('[Import] could not serialize model geometry:', e) }
        insertObject({
          id:          objId,
          name,
          type:        'model',
          geometryJSON,
          position:    { x: 0, y: 1, z: 0 },
          rotation:    { x: 0, y: 0, z: 0 },
          scale:       { x: 1, y: 1, z: 1 },
          color:       '#a8c8e8',
          material:    'standard',
          visible:     true,
          metadata:    { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        })
        snapshot()
      }
    } catch (err) {
      setImportErr(err.message)
    }
    setImporting(false)
  }

  const handleDrop = (e) => {
    e.preventDefault()
    setDropOver(false)
    importFiles(Array.from(e.dataTransfer.files))
  }

  const handleFilePick = (e) => {
    const files = Array.from(e.target.files || [])
    if (files.length) importFiles(files)
    e.target.value = ''
  }

  const [presetBusy, setPresetBusy] = useState(null)

  const openPreset = async ({ file, label }) => {
    if (useSceneStore.getState().objects.length > 0 &&
        !confirm(`Open the "${label}" preset? It replaces the current scene — unsaved changes will be lost.`)) return
    setPresetBusy(file)
    setImportErr(null)
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}presets/${file}.json`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      // Fresh id so saving never overwrites another copy of the same preset.
      window.dispatchEvent(new CustomEvent('constructa:load-project', {
        detail: { ...data, projectId: uuidv4(), name: label },
      }))
      trackEvent('preset_opened', { preset: file })
    } catch (e) {
      setImportErr(`Could not load preset "${label}": ${e.message}`)
    }
    setPresetBusy(null)
  }

  const handleAddSaved = (asset) => {
    insertObject({
      ...JSON.parse(JSON.stringify(asset)),
      id:       uuidv4(),
      name:     asset.name + '_copy',
      position: { x: 0, y: 1, z: 0 },
      metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      _savedId: undefined,
    })
    snapshot()
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      {/* Material first: it applies to everything created below it. */}
      <MaterialPicker />

      {/* ── Import drop zone ─────────────────────────────────────────────── */}
      <div className="px-3 pt-3">
        <div
          className={`border-2 border-dashed rounded-lg p-3 text-center cursor-pointer transition-colors select-none ${
            dropOver
              ? 'border-indigo-400 bg-indigo-900/20 text-indigo-700'
              : 'border-gray-600 hover:border-indigo-600/50 text-gray-400'
          }`}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDropOver(true) }}
          onDragLeave={() => setDropOver(false)}
          onDrop={handleDrop}
        >
          <div className="text-2xl mb-1">{importing ? '⏳' : '📥'}</div>
          <div className="text-[11px] font-medium">
            {importing ? 'Importing…' : 'Drop file or click to import'}
          </div>
          <div className="text-[9px] text-gray-600 mt-0.5">GLB · GLTF · STL · SVG</div>
        </div>
        {importErr && (
          <div className="mt-1 text-[10px] text-red-700 px-1">{importErr}</div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".glb,.gltf,.stl,.svg"
          multiple
          className="hidden"
          onChange={handleFilePick}
        />
      </div>

      {/* ── Battle chassis ───────────────────────────────────────────────── */}
      <div className="px-2 pt-3" data-tour="chassis-presets">
        <div className="text-[9px] uppercase tracking-wider mb-1.5 font-semibold text-orange-500">Battle chassis</div>
        <div className="grid grid-cols-2 gap-1.5">
          {CHASSIS.map((c) => (
            <button
              key={c.label}
              onClick={() => addChassis(c)}
              title={`${c.label} chassis — ${c.blurb}`}
              className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-gray-800/70 border border-transparent hover:border-orange-500/40 hover:bg-orange-500/10 transition-all duration-150 text-left"
            >
              <span className="text-sm leading-none">{c.icon}</span>
              <span className="min-w-0">
                <span className="block text-[11px] font-medium text-gray-200 truncate">{c.label}</span>
                <span className="block text-[9px] text-gray-500 truncate">{c.blurb}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Shape groups ─────────────────────────────────────────────────── */}
      {SHAPE_GROUPS.map((group) => (
        <div key={group.label} className="px-2 pt-3">
          <div className={`text-[9px] uppercase tracking-wider mb-1.5 font-semibold ${LABEL_COLORS[group.color]}`}>
            {group.label}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {group.items.map(({ type, label, icon }) => (
              <button
                key={type}
                data-tour={`shape-${type}`}
                onClick={() => addShape(type)}
                title={label}
                className="ui-lib-card"
              >
                <span className="ui-lib-glyph">{ICON_NAMES.includes(GLYPH[type] ?? type) ? <Icon name={GLYPH[type] ?? type} size={22} /> : <span className="text-lg leading-none">{icon}</span>}</span>
                <span className="ui-lib-label">{label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}

      {/* ── Models (built-in GLB) ────────────────────────────────────────── */}
      <div className="px-3 pt-3">
        <div className="text-[9px] text-cyan-600 uppercase tracking-wider mb-1.5 font-semibold">Models</div>
        <div className="grid grid-cols-3 gap-1.5">
          {MODELS.map(({ key, label, icon, color }) => (
            <button
              key={key}
              onClick={() => addModel(key, label, color)}
              onPointerEnter={() => loadModel(key)}
              title={label}
              className="ui-lib-card"
            >
              <span className="ui-lib-glyph"><span className="text-lg leading-none">{icon}</span></span>
              <span className="ui-lib-label">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Presets (ready-made projects) ────────────────────────────────── */}
      <div className="px-3 pt-3">
        <div className="text-[9px] text-orange-500 uppercase tracking-wider mb-1.5 font-semibold">Presets</div>
        <div className="grid grid-cols-3 gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.file}
              onClick={() => openPreset(p)}
              disabled={presetBusy !== null}
              title={`Open the ${p.label} preset`}
              className="ui-lib-card"
            >
              <span className="ui-lib-glyph"><span className="text-lg leading-none">{presetBusy === p.file ? '⏳' : p.icon}</span></span>
              <span className="ui-lib-label">{p.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ── My Assets ────────────────────────────────────────────────────── */}
      <div className="px-3 pt-3 pb-4">
        <div className="text-[9px] text-indigo-500 uppercase tracking-wider mb-1.5 font-semibold">My Assets</div>
        {assets.length === 0 ? (
          <div className="text-[10px] text-gray-600 text-center py-4 leading-relaxed">
            No saved assets.<br />
            Select an object → Properties → Save as Asset
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1">
            {assets.map((asset) => (
              <div key={asset._savedId} className="relative group">
                <button
                  onClick={() => handleAddSaved(asset)}
                  title={`Add ${asset.name}`}
                  className="w-full flex flex-col items-center gap-1 py-2 px-1 rounded transition-colors hover:bg-indigo-900/30"
                  style={{ background: `${asset.color}18` }}
                >
                  <div
                    className="w-7 h-7 rounded"
                    style={{ background: asset.color, opacity: 0.85 }}
                  />
                  <span className="text-[8px] text-gray-400 leading-none truncate w-full text-center">
                    {asset.name}
                  </span>
                </button>
                <button
                  onClick={() => deleteAsset(asset._savedId)}
                  title="Remove saved asset"
                  className="absolute top-0.5 right-0.5 opacity-0 group-hover:opacity-100 text-[9px] text-gray-500 hover:text-red-400 leading-none px-0.5 transition-all"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
