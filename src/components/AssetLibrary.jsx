import Icon, { ICON_NAMES } from './ui/Icon.jsx'

// Library card glyph per shape type (inline SVG from the shared icon set).
const GLYPH = { box: 'cube' }
import MechanicalLibrary from './MechanicalLibrary.jsx'
import CodeLibrary from './CodeLibrary.jsx'
import { useRef, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { useSceneStore, selectedIdsOf } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useAssetStore } from '../stores/assetStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { freeSpot } from '../stores/sceneStore.js'
import { BufferGeometryLoader, Vector3 } from 'three'
import { importPose } from '../managers/importPose.js'
import { requestFrame } from '../managers/viewFit.js'
import { loadGLTFFromFile, loadSTLFromFile, flattenToGeometry } from '../utils/modelLoader.js'
import { storeImportedGeometry } from '../managers/ObjectManager.js'
import { svgTextToGeometry } from '../utils/svgImport.js'
import { trackEvent } from '../utils/utmTracking.js'
import { BUILD_MATERIALS, BUILD_MATERIAL_KEYS, materialPatch, materialSelectable } from '../combat/buildMaterials.js'

// Battle chassis presets. Four are a plain box at a combat-useful footprint —
// the proportions ARE the design choice (a long robot is hard to spin, a wide
// one is hard to tip) — and the wedge is its own solid, sloped to deflect.
// `scale` is applied right after the part is created, so each lands ready to
// build on instead of needing three number fields first.
const CHASSIS = [
  { type: 'box',   label: 'Box',   icon: '⬛', scale: { x: 1.4, y: 0.6, z: 1.8 }, blurb: 'All-rounder' },
  // The wedge slopes along X, so it is laid lengthwise and its low end is the front.
  { type: 'wedge', label: 'Wedge', icon: '◢', scale: { x: 1.8, y: 0.6, z: 1.4 }, front: '+x', blurb: 'Sloped front — rides under rammers' },
  { type: 'box',   label: 'Long',  icon: '▬', scale: { x: 1.0, y: 0.6, z: 2.6 }, blurb: 'Hard to spin, strong nose' },
  { type: 'box',   label: 'Low',   icon: '▭', scale: { x: 1.6, y: 0.35, z: 2.0 }, blurb: 'Low centre of mass — hard to tip' },
  { type: 'box',   label: 'Wide',  icon: '⬜', scale: { x: 2.2, y: 0.6, z: 1.6 }, blurb: 'Stable, wide track' },
]
import ScribblePad from './ScribblePad.jsx'
import { PRESETS, trialPresets, presetThumb, openPreset as loadPreset } from '../utils/presets.js'
import { useOnboardingStore } from '../onboarding/onboardingStore.js'
import { isCloudMode } from '../managers/CloudProjectManager.js'
import { usePlacement, placeCardProps } from '../managers/placement.js'
import { askConfirm } from './ui/dialog.jsx'

const SHAPE_GROUPS = [
  {
    label: 'Basic',
    color: 'gray',
    items: [
      { type: 'box',         label: 'Cube',       icon: '⬛' },
      { type: 'sphere',      label: 'Sphere',     icon: '●'  },
      { type: 'cylinder',    label: 'Cylinder',   icon: '⬤'  },
      { type: 'cone',        label: 'Cone',       icon: '▲'  },
      { type: 'rectprism',   label: 'Long box',   icon: '▬'  },
      { type: 'plane',       label: 'Plane',      icon: '□'  },
      { type: 'torus',       label: 'Torus',      icon: '◯'  },
      { type: 'capsule',     label: 'Capsule',    icon: '💊' },
      { type: 'text',        label: 'Text',       icon: '🅣' },
    ],
  },
  {
    label: 'More shapes',
    color: 'purple',
    items: [
      { type: 'tetrahedron',  label: 'Tetrahedron', icon: '△' },
      { type: 'octahedron',   label: 'Octahedron',  icon: '◈' },
      { type: 'dodecahedron', label: 'Dodecahedron',       icon: '⬡' },
      { type: 'prism',        label: 'Triangle prism',   icon: '▷' },
      { type: 'hexagon',      label: 'Hexagon prism',   icon: '⬡' },
      { type: 'pyramid',      label: 'Pyramid',  icon: '▲' },
      { type: 'pentpyramid',  label: '5-sided pyramid',    icon: '⛛' },
      { type: 'icosahedron',  label: 'Icosahedron', icon: '⬣' },
    ],
  },
  {
    // The rest of Tinkercad's Basic Shapes (utils/shapes3d.js).
    label: 'Other shapes',
    color: 'orange',
    items: [
      { type: 'half_sphere', label: 'Half sphere', icon: '◓' },
      { type: 'round_roof',  label: 'Round roof',  icon: '⌓' },
      { type: 'wedge',       label: 'Wedge',       icon: '◺' },
      { type: 'tube',        label: 'Tube',        icon: '◎' },
      { type: 'polygon',     label: 'Polygon',     icon: '⬠' },
      { type: 'paraboloid',  label: 'Paraboloid',  icon: '⏶' },
      { type: 'star_shape',  label: 'Star',        icon: '★' },
      { type: 'heart',       label: 'Heart',       icon: '♥' },
      { type: 'scribble',    label: 'Scribble',    icon: '✎', scribble: true },
    ],
  },
]

// Electronics + Mechanical part creation moved to their own dedicated right-panel
// sections (ElectronicsLibrary.jsx / MechanicalLibrary.jsx) so nothing is
// duplicated. This Library section covers shapes, mechanical parts, starter
// projects and My parts (file import GLB/GLTF/STL/SVG + saved parts, together).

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
  const { snapshot } = useHistory()
  // The picker sets what NEW parts are made of. Parts already in the scene keep
  // theirs — so when some are selected, offer to change those too (the mass on
  // the robot card follows each part's own material, not this picker).
  const toChange = useSceneStore((st) => {
    const ids = new Set(selectedIdsOf(st))
    return st.objects
      .filter(o => ids.has(o.id) && materialSelectable(o) && o.physics?.material !== chosen)
      .map(o => o.id).join(',')
  })
  const ids = toChange ? toChange.split(',') : []
  const applyToSelected = () => {
    const { objects, updateObject } = useSceneStore.getState()
    for (const id of ids) {
      const o = objects.find(x => x.id === id)
      if (o) updateObject(id, materialPatch(o, chosen))
    }
    snapshot()
  }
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
      {ids.length > 0 && (
        <button
          data-testid="build-mat-apply-selected"
          onClick={applyToSelected}
          className="ui-btn w-full mt-1.5 text-[10px]"
        >
          Make the {ids.length === 1 ? 'selected part' : `${ids.length} selected parts`} {BUILD_MATERIALS[chosen]?.label}
        </button>
      )}
    </div>
  )
}

export default function AssetLibrary() {
  const addObject    = useSceneStore((s) => s.addObject)
  const updateObject = useSceneStore((s) => s.updateObject)
  const insertObject = useSceneStore((s) => s.insertObject)
  const addCSGObject = useSceneStore((s) => s.addCSGObject)
  const { snapshot } = useHistory()
  const { assets: allAssets, deleteAsset, saveAsset } = useAssetStore()
  // My parts lists only files the user imported.
  const assets = allAssets.filter((a) => a._imported)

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
        ...(preset.front ? { front: preset.front } : {}),
      })
    }
    snapshot()
  }
  const pendingKey = usePlacement((st) => st.pending?.key)
  const [scribbling, setScribbling] = useState(false)

  // Every import is also kept in My parts, so it can be added again later.
  const keepImport = (obj) => {
    useUiStore.getState().resetTransformMode()
    if (!saveAsset(obj, { _imported: true })) setImportErr(`${obj.name} was added, but it is too big to keep in My parts.`)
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
          const svgObj = addCSGObject(name, geo.toJSON(), '#22c55e', importPose(geo))
          requestFrame(svgObj.id)
          snapshot()
          keepImport(svgObj)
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
        const imported = {
          id:          objId,
          name,
          type:        'model',
          geometryJSON,
          position:    importPose(geometry),
          rotation:    { x: 0, y: 0, z: 0 },
          scale:       { x: 1, y: 1, z: 1 },
          color:       '#a8c8e8',
          material:    'standard',
          visible:     true,
          metadata:    { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        }
        insertObject(imported)
        snapshot()
        requestFrame(objId)
        if (geometryJSON) keepImport(imported)
        else setImportErr(`${file.name} was added, but it can't be kept in My parts.`)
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
  // A visitor on trial sees just four other robots; everyone else sees them all.
  const trialRobot = useOnboardingStore((s) => (s.robotTutorialActive && !isCloudMode() ? s.robotTutorialRobot : null))
  const starters = trialRobot !== null ? trialPresets(trialRobot) : PRESETS

  // `constructa:starter-pick` reports each step of opening a starter project
  // (start → cancel | done | error) for listeners such as the robot tutorial.
  // `start` can be cancelled with preventDefault (the trial asks for an account instead).
  // `done` means the project was handed to the loader; `constructa:project-applied`
  // follows once it is in the scene.
  const pickEvent = (phase, file, label) =>
    window.dispatchEvent(new CustomEvent('constructa:starter-pick', { cancelable: true, detail: { phase, file, label } }))

  const openPreset = async ({ file, label }) => {
    if (!pickEvent('start', file, label)) return
    if (useSceneStore.getState().objects.length > 0 &&
        !(await askConfirm({ title: `Open "${label}"?`, message: 'It replaces what is on screen now.', ok: 'Open' }))) {
      pickEvent('cancel', file, label)
      return
    }
    setPresetBusy(file)
    setImportErr(null)
    try {
      await loadPreset({ file, label })
      trackEvent('preset_opened', { preset: file })
      pickEvent('done', file, label)
    } catch (e) {
      setImportErr(`Could not load preset "${label}": ${e.message}`)
      pickEvent('error', file, label)
    }
    setPresetBusy(null)
  }

  const handleAddSaved = (asset) => {
    const id = uuidv4()
    // A saved model sits wholly above the grid, like a fresh import.
    let position = null
    if (asset.type === 'model' && asset.geometryJSON) {
      try {
        const geo = new BufferGeometryLoader().parse(asset.geometryJSON)
        const s = asset.scale ?? { x: 1, y: 1, z: 1 }
        position = importPose(geo.scale(...new Vector3(s.x, s.y, s.z).toArray()))
      } catch { /* unreadable geometry: place it like any other part */ }
    }
    insertObject({
      ...JSON.parse(JSON.stringify(asset)),
      id,
      name:     asset._imported ? asset.name : asset.name + '_copy',
      position: position ?? freeSpot(useSceneStore.getState().objects, { x: 0, y: 1, z: 0 }),
      metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      _savedId: undefined,
      _imported: undefined,
    })
    snapshot()
    if (asset.type === 'model') requestFrame(id)
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto px-2 pb-4">
      {/* Material first: it applies to everything created below it. */}
      <MaterialPicker />
      {/* ── Shapes ───────────────────────────────────────────────────────── */}
      {SHAPE_GROUPS.map((group) => (
        <section key={group.label}>
          <div className="ui-lib-head">{group.label === 'Basic' ? 'Basic shapes' : group.label}</div>
          <div className="grid grid-cols-3 gap-0.5">
            {group.items.map(({ type, label, scribble }) => (
              <button
                key={type}
                data-tour={`shape-${type}`}
                {...(scribble
                  ? { onClick: () => setScribbling(true) }   // draw it first, then it is added
                  : placeCardProps({ key: `shape:${type}`, label: label.toLowerCase(), create: () => withMaterial(addObject(type), type) }, pendingKey))}
                title={scribble ? `${label}: click to draw a shape` : `${label}: click, then click the grid to place it (or drag it onto the grid)`}
                className="ui-lib-card"
              >
                <span className="ui-lib-glyph"><ShapeThumb type={type} /></span>
                <span className="ui-lib-label">{label}</span>
              </button>
            ))}
          </div>
        </section>
      ))}

      {/* ── Mechanical parts (wheels, caster, gear, fasteners) ─────────────── */}
      <MechanicalLibrary />

      {/* ── Starter projects (ready-made projects) ───────────────────────── */}
      <section data-tour="starter-projects">
        <div className="ui-lib-head">Starter projects</div>
        <div className="grid grid-cols-2 gap-2">
          {starters.map((p) => (
            <button
              key={p.file}
              onClick={() => openPreset(p)}
              disabled={presetBusy !== null}
              title={`${p.blurb} Opens the ${p.label} project (replaces what is on screen).`}
              className="starter-card"
            >
              <img src={presetThumb(p.file)} alt="" loading="lazy" decoding="async" draggable={false} />
              <span className="starter-card-label">{presetBusy === p.file ? 'Opening…' : p.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* ── My parts: import a file or save a part; both stay listed here ── */}
      <section>
        <div className="ui-lib-head">My parts</div>
        <div
          className="rounded-md px-3 py-3 text-center cursor-pointer select-none transition-colors"
          role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click() } }}
          style={{
            border: `1px dashed ${dropOver ? 'rgb(var(--a-600))' : 'rgb(var(--g-600))'}`,
            background: dropOver ? 'rgb(var(--a-600) / 0.06)' : 'transparent',
            color: 'rgb(var(--g-400))',
          }}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDropOver(true) }}
          onDragLeave={() => setDropOver(false)}
          onDrop={handleDrop}
        >
          <div className="text-[12px] font-medium" style={{ color: 'rgb(var(--g-200))' }}>
            {importing ? 'Importing…' : 'Import a file: drop it here or click'}
          </div>
          <div className="text-[11px] mt-0.5">GLB, GLTF, STL or SVG</div>
        </div>
        {importErr && (
          <div className="mt-1 text-[12px] px-1" style={{ color: '#dc2626' }}>{importErr}</div>
        )}
        <input
          ref={fileRef}
          type="file"
          accept=".glb,.gltf,.stl,.svg"
          multiple
          className="hidden"
          onChange={handleFilePick}
        />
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
        {assets.length === 0 ? (
          <div className="mt-2 px-1 text-[12px] leading-relaxed" style={{ color: 'rgb(var(--g-500))' }}>
            Files you import stay here, so you can add them again later.
          </div>
        ) : (
          <div className="mt-2 grid grid-cols-3 gap-0.5">
            {assets.map((asset) => (
              <div key={asset._savedId} className="relative group">
                <button
                  onClick={() => handleAddSaved(asset)}
                  title={`Add ${asset.name}${asset._imported ? ' (imported file)' : ''}`}
                  className="ui-lib-card w-full"
                >
                  <span className="ui-lib-glyph">
                    <span className="w-10 h-10 rounded-md flex items-center justify-center" style={{ background: asset.color, color: '#fff' }}>
                      {asset._imported && <Icon name="package" size={16} />}
                    </span>
                  </span>
                  <span className="ui-lib-label truncate w-full">{asset.name}</span>
                </button>
                <button
                  onClick={() => deleteAsset(asset._savedId)}
                  title="Remove from My parts"
                  aria-label={`Remove ${asset.name} from My parts`}
                  className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus:opacity-100 w-5 h-5 flex items-center justify-center ui-icon-btn"
                >
                  <Icon name="close" size={11} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {scribbling && <ScribblePad onCancel={() => setScribbling(false)}
        onDone={(pts) => { setScribbling(false); addObject('scribble', undefined, { scribblePoints: pts }); snapshot() }} />}
      {/* ── Code files imported from the C++ editor ───────────────────────── */}
      <CodeLibrary />
    </div>
  )
}

// A shape's picture (rendered by tools/thumbs in the shape's own colour); shapes
// without one (Text) fall back to the line icon.
function ShapeThumb({ type }) {
  const [failed, setFailed] = useState(false)
  if (failed || type === 'text') return <Icon name={ICON_NAMES.includes(GLYPH[type] ?? type) ? (GLYPH[type] ?? type) : 'cube'} size={34} />
  return <img src={`${import.meta.env.BASE_URL}thumbs/shape_${type}.webp?v=trix3`} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />
}
