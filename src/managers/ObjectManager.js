import * as THREE from 'three'
import { BufferGeometryLoader } from 'three'
import { WHEEL_DEFAULTS, CASTER_DEFAULTS, WHEEL_TYRE_COLOR, CASTER_BALL_COLOR } from '../utils/wheels.js'
import { SHAPE_TYPES, createGeometry, createMaterial, applyBendDeform, createSpurGearGeometry, createWheelParts, createMecanumParts, createCasterParts, createBoltGroup, createScrewGroup, createFilletedBoxGeometry, createPartialFilletedBoxGeometry, createTextGeometry } from '../utils/geometryFactory.js'
import { fieldWalls } from './testField.js'
import { createArduinoGroup, createSuboGroup, createEsp32Group, createMotorGroup, createMotorBOGroup, createMotorDCGroup, createLEDGroup, createServoGroup, createIRSensorGroup, createUltrasonicGroup, createBuzzerGroup, createGasSensorGroup, createOLEDGroup, createTft28Group, createColorSensorGroup, createLDRGroup, createDHT11Group, createL298NGroup, createStepperGroup, createUln2003Group, createContinuousServoGroup, createEncoderMotorGroup, createPca9685Group, createGripperGroup, createModuleSensorGroup, isModuleSensorType, createGearMotorGroup, isGearMotorModel } from '../utils/electronicsFactory.js'
import { cloneModel, loadWeaponModel } from '../utils/modelLoader.js'
import { assemblyMembers } from '../utils/robotAssembly.js'
import { wireManager } from './WireManager.js'
import { createOutline } from '../utils/selectionOutline.js'
import { ELECTRONICS_TYPES } from '../utils/elecTypes.js'
import { getPart, partsLoaded, onPartsRegistered } from '../parts/registry.js'
import { LEGACY_ELEC_TYPES } from '../utils/elecTypes.js'
import { SHAPE_PARAMS, shapeParamKey } from '../utils/shapes3d.js'
import { buildPartObject, partModelKey } from '../parts/buildPart.js'

// Live geometry registry — holds imported model geometries by object ID.
// Bypasses the toJSON/parse round-trip which can silently produce empty geometries.
const _importedGeoms = new Map()

// Catalogue parts that arrive before the catalogue chunk (see createMesh).
const _pendingParts = new Map()          // id → latest scene object
const NON_CATALOG = new Set([...LEGACY_ELEC_TYPES, 'gear', 'wheel', 'caster', 'bolt', 'screw', 'text', 'csg', 'model', 'note'])
function isMaybeCatalogType(type) {
  return !!type && !NON_CATALOG.has(type) && !SHAPE_TYPES.has(type) && !type.startsWith('weapon_')
}
export function storeImportedGeometry(id, geo) { _importedGeoms.set(id, geo) }
export function clearImportedGeometry(id) { _importedGeoms.delete(id) }

// ── Fillet helpers (uniform "all 12 edges" vs partial "selected edges") ──────
// A stable string describing exactly which geometry a box's fillet settings map
// to. When it changes, the mesh geometry is rebuilt.
function filletKey(obj, radius, segs) {
  if (obj.filletMode === 'partial') {
    const corners = (obj.filletCorners ?? [true, true, true, true]).map(c => (c ? 1 : 0)).join('')
    return `p|${obj.type}|${radius.toFixed(3)}|${segs}|${obj.filletAxis ?? 'z'}|${corners}`
  }
  return `a|${obj.type}|${radius.toFixed(3)}|${segs}`
}

function buildFilletedBox(obj, radius, segs) {
  if (obj.filletMode === 'partial') {
    return createPartialFilletedBoxGeometry(
      obj.type, radius, segs,
      obj.filletAxis ?? 'z',
      obj.filletCorners ?? [true, true, true, true],
    )
  }
  return createFilletedBoxGeometry(obj.type, radius, segs)
}

function stampFilletKey(geo, obj, radius, segs) {
  geo.userData._filletKey  = filletKey(obj, radius, segs)
  geo.userData._fillet     = radius
  geo.userData._filletSegs = segs
}

// A material's own look, captured before the editor first changes it, so that
// highlighting / un-holing a part gives back exactly what an imported model had.
// (A WeakMap, not userData: userData is copied when a material is cloned.)
const _baseLook = new WeakMap()
function baseLook(m) {
  let b = _baseLook.get(m)
  if (!b) {
    b = { transparent: m.transparent, opacity: m.opacity, depthWrite: m.depthWrite, color: m.color?.clone(), emissive: m.emissive?.clone() }
    _baseLook.set(m, b)
  }
  return b
}

// Past this, edge outlines on every mesh pile up (drawn through the model) into
// a solid cyan blob that hides it — one box around the part is used instead.
const OUTLINE_MAX_MESHES = 24
const OUTLINE_MAX_SEGMENTS = 2000

// Box around `meshes` in `root`'s own frame (so it turns and scales with it).
function meshesBox(root, meshes) {
  root.updateMatrixWorld(true)
  const toRoot = root.matrixWorld.clone().invert(), m = new THREE.Matrix4(), box = new THREE.Box3()
  for (const mesh of meshes) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    box.union(mesh.geometry.boundingBox.clone().applyMatrix4(m.multiplyMatrices(toRoot, mesh.matrixWorld)))
  }
  return box
}

// Render a shape as a translucent "hole" (Tinkercad-style) or as a normal solid.
// Holes are see-through and don't write depth so overlapping solids stay visible.
function applyHoleStyle(object3d, obj) {
  const wantHole   = !!obj.isHole
  const wantTransp = obj.material === 'transparent'
  object3d.traverse(child => {
    if (!child.isMesh || !child.material) return
    for (const m of [].concat(child.material)) {
      const base = baseLook(m)
      const transparent = wantHole || wantTransp || base.transparent
      const depthWrite = wantHole ? false : base.depthWrite
      // Only flag a material rebuild when its render state really changes — this runs
      // on every transform update (each frame of a gizmo drag).
      if (m.transparent !== transparent || m.depthWrite !== depthWrite) m.needsUpdate = true
      m.transparent = transparent
      m.opacity     = wantHole ? 0.28 : (wantTransp ? 0.45 : base.opacity)
      m.depthWrite  = depthWrite
    }
  })
}

// Wheel / caster geometry from the object's size fields, stamped with a key so
// updateMesh rebuilds only when a size actually changes.
const roundPartKey = (obj) => obj.type === 'wheel'
  ? `w:${obj.wheelDiameter ?? WHEEL_DEFAULTS.wheelDiameter}:${obj.wheelWidth ?? WHEEL_DEFAULTS.wheelWidth}:${obj.wheelStyle === 'mecanum' ? `m${obj.rollerHand ?? 'A'}` : ''}`
  : `c:${obj.casterHeight ?? CASTER_DEFAULTS.casterHeight}:${obj.casterBall ?? CASTER_DEFAULTS.casterBall}`
// mesh → simpler geometry to draw its selection outline from (wheel tyre: the
// smooth ring, not every tread-block edge). A WeakMap, not userData: three.js
// JSON-copies userData on clone(), which would serialise the whole geometry.
const _outlineGeo = new WeakMap()

// Wheel and caster are each a Group of two meshes, so their parts can differ in
// colour/material. `roundParts` gives the geometries keyed by part name; each
// mesh carries `userData.roundPart` so a resize swaps in the matching geometry.
//   wheel : rim  → obj.color / obj.material (the normal pickers)
//           tyre → obj.tyreColor, always matte rubber
//   caster: body → obj.color / obj.material
//           ball → always polished steel
// userData.colorKey / defaultColor / fixedMaterial tell updateMesh's colour pass
// to treat a part differently from obj.color / obj.material.
const roundParts = (obj) => obj.type === 'wheel'
  ? (obj.wheelStyle === 'mecanum'      // mecanum: rollers instead of a tyre (utils/mecanum.js)
    ? createMecanumParts({ diameter: obj.wheelDiameter ?? WHEEL_DEFAULTS.wheelDiameter, width: obj.wheelWidth ?? WHEEL_DEFAULTS.wheelWidth, hand: obj.rollerHand ?? 'A' })
    : createWheelParts({ diameter: obj.wheelDiameter ?? WHEEL_DEFAULTS.wheelDiameter, width: obj.wheelWidth ?? WHEEL_DEFAULTS.wheelWidth }))
  : createCasterParts({ height: obj.casterHeight ?? CASTER_DEFAULTS.casterHeight, ball: obj.casterBall ?? CASTER_DEFAULTS.casterBall })
const ROUND_PART_SPECS = {
  wheel: [
    { part: 'tyre', colorKey: 'tyreColor', defaultColor: WHEEL_TYRE_COLOR, fixedMaterial: 'standard', outline: 'tyreOutline' },
    { part: 'rim' },
    // mecanum only: the grey hub bushing (a plain wheel's hub is part of its rim)
    { part: 'hub', colorKey: 'hubColor', defaultColor: '#b8bcc3', fixedMaterial: 'standard' },
  ],
  caster: [
    { part: 'body' },
    { part: 'ball', colorKey: 'ballColor', defaultColor: CASTER_BALL_COLOR, fixedMaterial: 'steel' },
  ],
}
export function buildRoundGroup(obj) {
  const g = new THREE.Group()
  fillRoundGroup(g, obj, roundParts(obj))
  g.userData._roundKey = roundPartKey(obj)
  g.userData.shapeVersion = 0
  return g
}
// One mesh per part this shape has (a plain wheel has no separate hub).
function fillRoundGroup(g, obj, geos) {
  for (const spec of ROUND_PART_SPECS[obj.type]) {
    if (!geos[spec.part]) continue
    const color = spec.colorKey ? (obj[spec.colorKey] ?? spec.defaultColor) : obj.color
    const m = new THREE.Mesh(geos[spec.part], createMaterial(color, spec.fixedMaterial ?? obj.material))
    m.userData.roundPart = spec.part
    if (spec.colorKey) Object.assign(m.userData, { colorKey: spec.colorKey, defaultColor: spec.defaultColor })
    if (spec.fixedMaterial) m.userData.fixedMaterial = spec.fixedMaterial
    if (spec.outline) _outlineGeo.set(m, geos[spec.outline])
    m.castShadow = true; m.receiveShadow = true
    g.add(m)
  }
}

const ELECTRONICS  = ELECTRONICS_TYPES   // legacy + catalogue parts (utils/elecTypes.js)
const MOTOR_TYPES  = new Set(['motor', 'motor_bo', 'motor_dc', 'motor_enc'])
// Types that expose a rotorGroup for prop attachment (motors + servos + steppers)
const SHAFT_TYPES  = new Set(['motor', 'motor_bo', 'motor_dc', 'motor_enc', 'servo', 'servo_cr', 'stepper'])

class ObjectManager {
  constructor() {
    this.scene = null
    // id → THREE.Mesh | THREE.Group
    this.objects = new Map()
    // id → THREE.Line (connection wires)
    this.wires = new Map()
    // objectId → motorId  (mesh is a child of that motor's rotorGroup)
    this.attachedObjects = new Map()
    // Gear animation state (survives propagateAllBonds overwriting rotations)
    this._gearTotalAngles = new Map()  // id → cumulative rotation since sim start
    this._gearFrameDeltas = new Map()  // id → delta just for this frame
  }

  init(scene) {
    this.scene = scene
    // Selection outlines live in their own overlay group, NOT inside the objects:
    // they're fat-line meshes (isMesh), so as children they'd leak into every
    // "collect this object's meshes" pass (Boolean, STL export, slice, recolour…).
    this._outlineLayer = new THREE.Group()
    this._outlineLayer.name = 'selection-outlines'
    scene.add(this._outlineLayer)
    // Each render, place every outline on its source mesh (world matrices are
    // already up to date here) and hide it if that mesh isn't visible on screen.
    const prev = scene.onBeforeRender
    scene.onBeforeRender = (...args) => { prev?.apply(scene, args); this._syncOutlines() }
  }

  _syncOutlines() {
    const layer = this._outlineLayer
    if (!layer || layer.children.length === 0) return
    for (const ls of layer.children) {
      const m = ls.userData.source
      let shown = !!m, n = m
      while (n && shown) { if (!n.visible) shown = false; if (!n.parent && n !== this.scene) shown = false; n = n.parent }
      ls.visible = shown
      if (shown) ls.matrixWorld.copy(m.matrixWorld)
    }
  }

  // ── Create ────────────────────────────────────────────────────────────────

  createMesh(obj) {
    const object3d = this.buildObject3d(obj)
    this._applyTransform(object3d, obj)
    object3d.visible = this._shown(obj)
    object3d.userData.arenaOnly = !!obj.transient
    object3d.userData.designVisible = obj.visible !== false
    object3d.userData.arenaHeld = !!(this.arenaHold && obj.transient && obj.visible !== false)
    this.scene.add(object3d)
    this.objects.set(obj.id, object3d)

    // Register pins for interactive wire drawing
    if (ELECTRONICS.has(obj.type) && wireManager.scene) {
      wireManager.registerComponent(object3d, obj.id, obj.type)
    }

    return object3d
  }

  // A part's 3D object exactly as the editor draws it, NOT placed, added to the
  // scene or registered. The battle lobby uses it to draw a friend's robot the
  // same way their own editor does (motors, boards and their shafts included).
  // `detached`: a catalogue part whose definitions are still loading gets an
  // empty group instead of being queued for a rebuild.
  buildObject3d(obj, { detached = false } = {}) {
    let object3d

    const catalogPart = getPart(obj.type)
    if (catalogPart) {
      // Catalogue part (src/parts): its own real-size model + pin table.
      object3d = buildPartObject(catalogPart, obj)
    } else if (!partsLoaded() && isMaybeCatalogType(obj.type)) {
      // A saved catalogue part loading before the catalogue chunk: hold a
      // placeholder, rebuilt as soon as its definition registers.
      object3d = new THREE.Group()
      if (!detached) _pendingParts.set(obj.id, obj)
    } else if (isGearMotorModel(obj)) {
      // N20 / metal gear motors: a motor_bo / motor_enc variant with its own model.
      object3d = createGearMotorGroup(obj.variant)
    } else if (obj.type === 'arduino') {
      object3d = createArduinoGroup()
    } else if (obj.type === 'subo') {
      object3d = createSuboGroup()
    } else if (obj.type === 'esp32') {
      object3d = createEsp32Group()
    } else if (obj.type === 'motor_bo') {
      object3d = createMotorBOGroup({ single: obj.variant === 'bo_single' })
    } else if (obj.type === 'motor_dc') {
      object3d = createMotorDCGroup()
    } else if (obj.type === 'motor') {
      object3d = createMotorGroup()
    } else if (obj.type === 'led') {
      object3d = createLEDGroup(obj.color)
    } else if (obj.type === 'servo') {
      object3d = createServoGroup()
    } else if (obj.type === 'ir_sensor') {
      object3d = createIRSensorGroup()
    } else if (obj.type === 'ultrasonic') {
      object3d = createUltrasonicGroup()
    } else if (obj.type === 'buzzer') {
      object3d = createBuzzerGroup()
    } else if (obj.type === 'gas_sensor') {
      object3d = createGasSensorGroup()
    } else if (obj.type === 'oled') {
      object3d = createOLEDGroup()
    } else if (obj.type === 'tft28') {
      object3d = createTft28Group()   // Waveshare 2.8" capacitive touch LCD (utils/tft28.js)
    } else if (obj.type === 'color_sensor') {
      object3d = createColorSensorGroup()
    } else if (obj.type === 'ldr_sensor') {
      object3d = createLDRGroup()
    } else if (obj.type === 'dht11') {
      object3d = createDHT11Group()
    } else if (obj.type === 'l298n') {
      object3d = createL298NGroup()   // motor driver (utils/l298n.js has the logic)
    } else if (obj.type === 'motor_enc') {
      object3d = createEncoderMotorGroup()  // BO motor + Hall encoder (utils/encoderMotor.js)
    } else if (obj.type === 'servo_cr') {
      object3d = createContinuousServoGroup()  // servo body, spins like a motor (utils/continuousServo.js)
    } else if (obj.type === 'stepper') {
      object3d = createStepperGroup()  // 28BYJ-48 (utils/stepper.js has the logic)
    } else if (obj.type === 'gripper') {
      object3d = createGripperGroup()  // servo claw (utils/gripper.js, managers/GripperSystem.js)
    } else if (obj.type === 'pca9685') {
      object3d = createPca9685Group()  // 16-channel servo driver (utils/pca9685.js)
    } else if (obj.type === 'uln2003') {
      object3d = createUln2003Group()  // its driver board
    } else if (isModuleSensorType(obj.type)) {
      object3d = createModuleSensorGroup(obj.type)  // PIR / flame / soil / rain / sound / touch / BMP280 / MPU6050 / Hall
    } else if (obj.type === 'note') {
      // Note (Tinkercad Notes): a map-pin marker; its text is an HTML overlay (NotesOverlay).
      object3d = new THREE.Group()
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.5 }))
      head.position.y = 0.75
      const stem = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.6, 12), new THREE.MeshStandardMaterial({ color: 0xa16207, roughness: 0.6 }))
      stem.rotation.x = Math.PI
      stem.position.y = 0.3
      object3d.add(head, stem)
      object3d.userData.isNote = true
    } else if (obj.type === 'gear') {
      const geo = createSpurGearGeometry({
        teeth: obj.teeth ?? 12, module: obj.module ?? 0.25, faceWidth: obj.faceWidth ?? 0.5,
      })
      const mat = createMaterial(obj.color, obj.material)
      object3d = new THREE.Mesh(geo, mat)
    } else if (obj.type === 'wheel') {
      // Tyre + rim group (utils/wheels.js has the defaults + drive rule).
      object3d = buildRoundGroup(obj)
    } else if (obj.type === 'caster') {
      // Housing + steel ball group.
      object3d = buildRoundGroup(obj)
    } else if (obj.type && obj.type.startsWith('weapon_')) {
      object3d = this._makeWeaponMesh(obj)
    } else if (obj.type === 'bolt') {
      object3d = createBoltGroup(obj.color)
    } else if (obj.type === 'screw') {
      object3d = createScrewGroup(obj.color)
    } else if (obj.type === 'text') {
      const geo = createTextGeometry(obj.textContent ?? 'Text', obj.textSize ?? 1, obj.textHeight ?? 0.4)
      const mat = createMaterial(obj.color, obj.material)
      object3d = new THREE.Mesh(geo, mat)
    } else if (obj.type === 'csg' && obj.geometryJSON) {
      const geo = new BufferGeometryLoader().parse(obj.geometryJSON)
      const mat = createMaterial(obj.color, obj.material)
      if (obj.doubleSided) mat.side = THREE.DoubleSide   // a cut imported model
      object3d = new THREE.Mesh(geo, mat)
    } else if (obj.type === 'model') {
      // Built-in library models (and reloads) resolve from the preloaded cache by
      // modelKey; user-imported files live in the per-id _importedGeoms registry.
      let stored = _importedGeoms.get(obj.id)
      if (!stored && obj.modelKey) stored = cloneModel(obj.modelKey)
      if (stored && (stored.isGroup || stored.isObject3D) && !stored.isBufferGeometry) {
        // GLB/GLTF: flat Group of normalized meshes — clone the whole hierarchy
        object3d = stored.clone(true)
        object3d.traverse(c => { if (c.isMesh && c.material) c.material = c.material.clone() })
      } else {
        // STL or fallback: single BufferGeometry → Mesh
        let geo = stored && stored.isBufferGeometry ? stored.clone() : null
        if (!geo && obj.geometryJSON) {
          try { geo = new BufferGeometryLoader().parse(obj.geometryJSON) }
          catch (e) { console.warn('[Model] geometryJSON parse failed:', e) }
        }
        if (!geo) geo = new THREE.BoxGeometry(2, 2, 2)
        const mat = createMaterial(obj.color, obj.material)
        mat.side = THREE.DoubleSide
        object3d = new THREE.Mesh(geo, mat)
      }
    } else {
      const fillet = obj.fillet ?? 0
      const filletSegs = obj.filletSegments ?? 3
      const isFillable = obj.type === 'box' || obj.type === 'rectprism'
      const geo = (fillet > 0 && isFillable)
        ? buildFilletedBox(obj, fillet, filletSegs)
        : createGeometry(obj.type, obj)
      if (fillet > 0 && isFillable) stampFilletKey(geo, obj, fillet, filletSegs)
      geo.userData.shapeKey = shapeParamKey(obj.type, obj)
      const mat = createMaterial(obj.color, obj.material)
      object3d = new THREE.Mesh(geo, mat)
      if (obj.deform?.bend) applyBendDeform(geo, obj.deform.bend, obj.deform.bendAxis ?? 'y')
    }

    object3d.userData.id = obj.id
    object3d.userData.type = obj.type
    // An imported model keeps its own colours until the user picks a new one.
    if (obj.type === 'model' && !object3d.isMesh) object3d.userData.ownColors = { initial: obj.color, applied: obj.color }
    // Mark every descendant so raycasting can walk up to the root
    object3d.traverse(child => { child.userData.rootId = obj.id })

    if (!ELECTRONICS.has(obj.type)) {
      object3d.castShadow = true
      object3d.receiveShadow = true
    }

    // Stamp the material type so updateMesh only rebuilds the material when the
    // type actually changes (not on every colour tweak).
    if (!ELECTRONICS.has(obj.type) && obj.material) {
      object3d.traverse(c => { if (c.isMesh && c.material) c.material.userData.matType = c.userData.fixedMaterial ?? obj.material })
    }

    if (!ELECTRONICS.has(obj.type)) applyHoleStyle(object3d, obj)

    return object3d
  }

  isElectronicsType(type) { return ELECTRONICS.has(type) }

  // Detached preview of a part (not registered, not in the scene), built by the
  // same code path as the real object so a drag ghost matches it exactly.
  // Returns null for types without a preview builder.
  buildMountPreview(type) {
    if (typeof type === 'string' && type.startsWith('weapon_')) return this._makeWeaponMesh({ id: null, type })
    return null
  }

  // Weapon part: a holder Group showing a barrel placeholder immediately, then
  // swapping in the real weapon GLB (lazy-loaded) once it arrives. The holder's
  // identity stays in this.objects so transforms / attachments are preserved.
  _makeWeaponMesh(obj) {
    const holder = new THREE.Group()
    const fit = (g) => {
      g.updateMatrixWorld(true)
      const box = new THREE.Box3().setFromObject(g)
      const sz = box.getSize(new THREE.Vector3())
      const longest = Math.max(sz.x, sz.y, sz.z) || 1
      g.scale.multiplyScalar(3.5 / longest)
      g.updateMatrixWorld(true)
      const c = new THREE.Box3().setFromObject(g).getCenter(new THREE.Vector3())
      g.position.sub(c)
    }
    const install = (g) => {
      fit(g)
      holder.clear()
      holder.add(g)
      holder.traverse(ch => { ch.userData.rootId = obj.id })
      holder.userData.modelReady = true      // real geometry in place (muzzle/aim can be measured)
    }
    const cached = cloneModel(obj.type)
    if (cached) { install(cached) }
    else {
      // placeholder barrel
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.34, 2.4, 14),
        new THREE.MeshStandardMaterial({ color: 0x9aa7b5, metalness: 0.6, roughness: 0.4 }),
      )
      barrel.rotation.x = Math.PI / 2
      holder.add(barrel)
      loadWeaponModel(obj.type).then(() => {
        const g = cloneModel(obj.type)
        if (g && this.objects.get(obj.id) === holder) install(g)
        else if (!g) holder.userData.modelReady = 'missing'   // no GLB: the placeholder barrel IS the weapon
      })
    }
    return holder
  }

  // ── Update ────────────────────────────────────────────────────────────────

  updateMesh(id, obj) {
    const o = this.objects.get(id)
    if (!o) return
    if (_pendingParts.has(id)) { _pendingParts.set(id, obj); return }   // placeholder: keep the latest data

    const attached = this.attachedObjects.has(id)
    // Remember the geometry so the selection outline is rebuilt only when the shape
    // changes — outlines follow transforms on their own (_syncOutlines).
    const geo0 = o.geometry, bend0 = geo0?.userData.currentBend
    // Transform is managed by Three.js parenting while attached to a rotor, so
    // skip it for attached objects — but DO still apply colour/material below.
    if (!attached) this._applyTransform(o, obj)
    o.visible = this._shown(obj)

    // Keep attachmentOffset in userData in sync with Zustand
    if (obj.attachmentOffset !== undefined) {
      o.userData.attachmentOffset = obj.attachmentOffset
    }

    // Colour + material apply to ALL non-electronics objects — including attached
    // wheels and CSG/boolean results (these were previously skipped, which is why
    // recolouring them did nothing).
    if (!ELECTRONICS.has(obj.type)) {
      // Selecting / moving must not repaint a multi-colour model: only a colour
      // change does, and returning to the first colour restores its own colours.
      const own = o.userData.ownColors
      const repaint = !own || own.applied !== obj.color
      if (own) own.applied = obj.color
      o.traverse(child => {
        if (!child.isMesh || !child.material?.color) return
        // A sub-part may take its colour from another field (wheel tyre →
        // obj.tyreColor) and keep a fixed material (rubber stays matte).
        const ud = child.userData
        const color = ud.colorKey ? (obj[ud.colorKey] ?? ud.defaultColor) : obj.color
        const matType = ud.fixedMaterial ?? obj.material
        if (repaint) {
          const base = baseLook(child.material)
          if (own && color === own.initial) child.material.color.copy(base.color)
          else child.material.color.set(color)
        }
        if (matType && child.material.userData.matType !== matType) {
          const newMat = createMaterial(color, matType)
          newMat.userData.matType = matType
          newMat.side = child.material.side
          child.material.dispose()
          child.material = newMat
        }
      })
      // Hole vs solid translucency (runs after any material swap above)
      applyHoleStyle(o, obj)
    }

    // Catalogue part whose model depends on a property (resistor bands, LED
    // colour, NeoPixel count …): rebuild the model in place, keep the root
    // (its transform, attachments and id) and re-register its pins.
    const part = getPart(obj.type)
    if (part && o.userData.partKey !== partModelKey(part, obj)) {
      const fresh = buildPartObject(part, obj)
      for (const c of [...o.children]) { o.remove(c); c.traverse(n => { n.geometry?.dispose?.() }) }
      for (const c of [...fresh.children]) o.add(c)
      o.userData.partKey = fresh.userData.partKey
      o.userData.dynamicPins = fresh.userData.dynamicPins
      o.userData.partHandles = fresh.userData.partHandles
      o.traverse(child => { child.userData.rootId = obj.id })
      if (wireManager.scene) { wireManager.unregisterComponent(obj.id); wireManager.registerComponent(o, obj.id, obj.type) }
    }

    // Geometry rebuilds (gear params / fillet / bend) — shapes only, not CSG.
    if (!ELECTRONICS.has(obj.type) && obj.type !== 'csg') {
      // Parametric Tinkercad shapes (polygon sides, tube wall, star points, scribble outline).
      if (SHAPE_PARAMS[obj.type] && o.geometry && o.geometry.userData.shapeKey !== shapeParamKey(obj.type, obj)) {
        o.geometry.dispose()
        o.geometry = createGeometry(obj.type, obj)
        o.geometry.userData.shapeKey = shapeParamKey(obj.type, obj)
        if (obj.deform?.bend) applyBendDeform(o.geometry, obj.deform.bend, obj.deform.bendAxis ?? 'y')
        o.userData.shapeVersion = (o.userData.shapeVersion ?? 0) + 1   // DimensionOverlay watches this
        this.refreshOutline(id)
      }
      // Gear: rebuild geometry when parameters change
      if (obj.type === 'gear' && o.geometry) {
        const t = obj.teeth ?? 12, m = obj.module ?? 0.25, fw = obj.faceWidth ?? 0.5, b = obj.bore ?? 0
        const ud = o.geometry.userData
        if (ud._gt !== t || ud._gm !== m || ud._gfw !== fw || ud._gb !== b) {
          o.geometry.dispose()
          o.geometry = createSpurGearGeometry({ teeth: t, module: m, faceWidth: fw, bore: b })
          Object.assign(o.geometry.userData, { _gt: t, _gm: m, _gfw: fw, _gb: b })
        }
      }
      // Wheel / caster: rebuild when a size parameter changes (not on recolour).
      if ((obj.type === 'wheel' || obj.type === 'caster') && o.isGroup && o.userData._roundKey !== roundPartKey(obj)) {
        const parts = roundParts(obj)
        const specs = ROUND_PART_SPECS[obj.type]
        // a different set of parts (plain ↔ mecanum): rebuild the meshes, not just their shapes
        const have = o.children.map((c) => c.userData.roundPart).filter(Boolean).sort().join()
        const want = specs.map((sp) => sp.part).filter((k) => parts[k]).sort().join()
        if (have !== want) {
          for (const c of [...o.children]) if (c.userData.roundPart) { o.remove(c); c.geometry.dispose() }
          fillRoundGroup(o, obj, parts)
        }
        else for (const c of o.children) {
          const g = parts[c.userData.roundPart]
          if (!g) continue
          c.geometry.dispose()
          c.geometry = g
          const outlineKey = specs.find((s) => s.part === c.userData.roundPart)?.outline
          if (outlineKey) { _outlineGeo.get(c)?.dispose(); _outlineGeo.set(c, parts[outlineKey]) }
        }
        o.userData._roundKey = roundPartKey(obj)
        o.userData.shapeVersion = (o.userData.shapeVersion ?? 0) + 1   // DimensionOverlay watches this
        this.refreshOutline(id)   // a Group has no single .geometry for the check below
      }
      // Box/rectprism: rebuild geometry when fillet radius / type / edge selection changes
      if ((obj.type === 'box' || obj.type === 'rectprism') && o.geometry) {
        const newFillet = obj.fillet ?? 0
        const oldKey = o.geometry.userData._filletKey ?? ''
        const newKey = newFillet > 0 ? filletKey(obj, newFillet, obj.filletSegments ?? 3) : ''
        if (oldKey !== newKey) {
          o.geometry.dispose()
          o.geometry = (newFillet > 0)
            ? buildFilletedBox(obj, newFillet, obj.filletSegments ?? 3)
            : createGeometry(obj.type, obj)
          stampFilletKey(o.geometry, obj, newFillet, obj.filletSegments ?? 3)
          // Re-apply bend on the new geometry if one was set
          if (obj.deform?.bend) applyBendDeform(o.geometry, obj.deform.bend, obj.deform.bendAxis ?? 'y')
        }
      }
      if (o.geometry && obj.deform?.bend !== undefined) {
        applyBendDeform(o.geometry, obj.deform.bend ?? 0, obj.deform.bendAxis ?? 'y')
      }
      // Text: rebuild geometry when the string / size / depth changes
      if (obj.type === 'text' && o.geometry) {
        const str = String(obj.textContent ?? 'Text') || 'Text'
        const sz  = Math.max(0.05, obj.textSize ?? 1)
        const th  = Math.max(0.01, obj.textHeight ?? 0.4)
        const ud  = o.geometry.userData
        if (ud._txt !== str || ud._tsz !== sz || ud._th !== th) {
          o.geometry.dispose()
          o.geometry = createTextGeometry(str, sz, th)
          // The bend above ran on the old letters: bend the new ones too.
          if (obj.deform?.bend) applyBendDeform(o.geometry, obj.deform.bend, obj.deform.bendAxis ?? 'y')
          o.userData.shapeVersion = (o.userData.shapeVersion ?? 0) + 1   // DimensionOverlay watches this
        }
      }
    }
    // Keep the selection outline hugging the geometry after a live shape edit.
    // (Rebuilding it on every move recompiled its shader each drag frame.)
    if (o.geometry !== geo0 || o.geometry?.userData.currentBend !== bend0) this.refreshOutline(id)
  }

  // Apply bend deformation directly to the mesh geometry (used by PropertiesPanel for live preview)
  setBend(id, angleDeg, axis = 'y') {
    const o = this.objects.get(id)
    if (!o || !o.geometry) return
    applyBendDeform(o.geometry, angleDeg, axis)
  }

  _applyTransform(o, obj) {
    o.position.set(obj.position.x, obj.position.y, obj.position.z)
    o.rotation.set(obj.rotation.x, obj.rotation.y, obj.rotation.z)
    o.scale.set(obj.scale.x, obj.scale.y, obj.scale.z)
  }

  // ── Shaft attachment ──────────────────────────────────────────────────────

  // Reparent objectId's mesh into motorId's rotorGroup so it spins automatically.
  // snapX:  explicit X along shaft axis (null = derive from world position).
  // alignX: 'center' | 'front' | 'back'
  //   center → mesh origin at snapX
  //   front  → +X extremity of mesh at snapX (e.g. cone tip pointing toward shaft)
  //   back   → -X extremity of mesh at snapX (e.g. cone base at shaft, tip extends past)
  // ── Attachment mount frame ────────────────────────────────────────────────
  //
  // A part's mount used to be "whatever world orientation it happened to have,
  // re-expressed in this rotor's frame". That makes the result depend on how the
  // PART and the SERVO were each rotated beforehand, so the same propeller
  // mounted differently on two differently-rotated servos. These helpers derive
  // the mount from geometry instead, so it is identical on every rotor.

  /** Bounding box of a part in its OWN local space (works for GLB groups too). */
  _localBox(mesh) {
    const box = new THREE.Box3()
    mesh.updateMatrixWorld(true)
    const inv = new THREE.Matrix4().copy(mesh.matrixWorld).invert()
    mesh.traverse(c => {
      if (!c.isMesh || !c.geometry) return
      if (c.userData.isPatchMesh || c.userData.isPinSphere || c.userData.isAttachMarker) return
      c.updateMatrixWorld(true)
      c.geometry.computeBoundingBox()
      if (!c.geometry.boundingBox) return
      box.union(c.geometry.boundingBox.clone()
        .applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, c.matrixWorld)))
    })
    return box.isEmpty() ? null : box
  }

  /**
   * The orientation a part takes when mounted on a rotor, with no face picked.
   *
   * A propeller, wheel or horn is a flat thing: the axis it is thinnest along is
   * the one you push onto the shaft. Aligning that axis to the rotor axis gives a
   * mount that depends only on the part's geometry and the rotor — never on how
   * either happened to be rotated in the world beforehand.
   */
  _canonicalMountQuat(mesh, rAxis) {
    const box = this._localBox(mesh)
    if (!box) return null
    const size = box.getSize(new THREE.Vector3())
    const thin = size.x <= size.y && size.x <= size.z ? 'x' : (size.y <= size.z ? 'y' : 'z')
    // Degenerate (a cube, or a part with no clear flat axis): no canonical answer,
    // so leave the caller to keep its existing behaviour rather than guess.
    const dims = [size.x, size.y, size.z].sort((a, b) => a - b)
    if (!(dims[0] > 0) || dims[0] > dims[1] * 0.9) return null

    const from = new THREE.Vector3(); from[thin] = 1
    const to   = new THREE.Vector3(); to[rAxis] = 1
    return new THREE.Quaternion().setFromUnitVectors(from, to)
  }

  /**
   * Local transform of an attachment = its base mount, then the user's correction.
   *
   * Rotation is post-multiplied so a correction reads in the PART's own mount
   * frame ("spin it 90 degrees in its own plane"); the offset is added in the
   * ROTOR's frame, which is what the along-shaft / radial fields already mean.
   */
  _composeAttach(base, align) {
    const q = new THREE.Quaternion(base.quaternion.x, base.quaternion.y, base.quaternion.z, base.quaternion.w)
    const p = new THREE.Vector3(base.position.x, base.position.y, base.position.z)
    if (align?.rot) {
      const d = Math.PI / 180
      q.multiply(new THREE.Quaternion().setFromEuler(
        new THREE.Euler(align.rot.x * d, align.rot.y * d, align.rot.z * d, 'XYZ')))
    }
    if (align?.pos) p.add(new THREE.Vector3(align.pos.x || 0, align.pos.y || 0, align.pos.z || 0))
    return { position: p, quaternion: q }
  }

  /** Remember the un-corrected mount so a correction stays reversible. */
  _setAttachBase(mesh) {
    mesh.userData.attachBase = {
      position:   { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
      quaternion: { x: mesh.quaternion.x, y: mesh.quaternion.y, z: mesh.quaternion.z, w: mesh.quaternion.w },
    }
  }

  /** The correction currently applied to an attached part, if any. */
  getAttachAlign(objectId) {
    return this.objects.get(objectId)?.userData.attachAlign ?? null
  }

  /** The base mount of an attached part, if one was recorded. */
  getAttachBase(objectId) {
    return this.objects.get(objectId)?.userData.attachBase ?? null
  }

  /**
   * Apply a correction to an already-attached part. Live: the viewport updates as
   * the user drags a field, with no detach/reattach and no accumulated drift,
   * because every correction is composed against the stored base, not the
   * current (already-corrected) transform.
   */
  setAttachAlign(objectId, align) {
    const mesh = this.objects.get(objectId)
    if (!mesh || !this.attachedObjects.has(objectId)) return false
    const base = mesh.userData.attachBase
    if (!base) return false
    const { position, quaternion } = this._composeAttach(base, align)
    mesh.position.copy(position)
    mesh.quaternion.copy(quaternion)
    mesh.updateMatrixWorld(true)
    mesh.userData.attachAlign = align || null
    return true
  }

  attachMeshToRotor(objectId, motorId, snapX = null, alignX = 'center') {
    const mesh = this.objects.get(objectId)
    const motorMesh = this.objects.get(motorId)
    if (!mesh || !motorMesh?.userData.rotorGroup) return false

    const rotorGroup = motorMesh.userData.rotorGroup
    motorMesh.updateMatrixWorld(true)
    mesh.updateMatrixWorld(true)

    // Preserve the mesh's world orientation as rotor-local orientation so the
    // user's deliberate rotations (e.g. cone tip pointing toward shaft) survive.
    const worldQuat = new THREE.Quaternion()
    mesh.getWorldQuaternion(worldQuat)
    const rotorWorldQuat = new THREE.Quaternion()
    rotorGroup.getWorldQuaternion(rotorWorldQuat)
    const localQuat = rotorWorldQuat.clone().invert().multiply(worldQuat)

    const ap = mesh.userData.attachmentOffset

    if (ap?.normal) {
      // ── Face-flush / perpendicular-to-shaft attachment ──────────────────────
      const rotorAxis = motorMesh.userData.rotorAxis ?? 'y'

      // Shaft direction in WORLD space (motor may be rotated, so apply rotorWorldQuat)
      const shaftDirLocal = new THREE.Vector3()
      shaftDirLocal[rotorAxis] = 1
      const shaftDirWorld = shaftDirLocal.clone().applyQuaternion(rotorWorldQuat)

      // Face normal from mesh local → world space
      const faceNormalWorld = new THREE.Vector3(ap.normal.x, ap.normal.y, ap.normal.z)
        .normalize().applyQuaternion(worldQuat)

      // Rotate so the picked face becomes perpendicular to the shaft
      // (face normal anti-parallel to shaft direction = face plane ⊥ shaft axis).
      // Do this entirely in world space, then convert to rotor-local once.
      let alignedWorldQuat = worldQuat.clone()
      if (faceNormalWorld.lengthSq() > 0.0001) {
        const alignQuat = new THREE.Quaternion()
          .setFromUnitVectors(faceNormalWorld, shaftDirWorld.clone().negate())
        alignedWorldQuat = alignQuat.multiply(worldQuat)
      }
      const newLocalQuat = rotorWorldQuat.clone().invert().multiply(alignedWorldQuat)

      // Offset: move mesh so the picked point lands at the shaft tip (rotorGroup origin)
      const attachPt = new THREE.Vector3(
        ap.x * mesh.scale.x,
        ap.y * mesh.scale.y,
        ap.z * mesh.scale.z
      ).applyQuaternion(newLocalQuat)

      if (mesh.parent) mesh.parent.remove(mesh)
      rotorGroup.add(mesh)
      mesh.position.copy(new THREE.Vector3().sub(attachPt))
      mesh.quaternion.copy(newLocalQuat)
      this._snapPropCenterToAxis(mesh, rotorGroup, rotorAxis)
      // This path already derives the mount from the picked face and the shaft,
      // so it needs no canonical override - only a base to correct against.
      this._setAttachBase(mesh)
      this.attachedObjects.set(objectId, motorId)
      return true
    }

    // ── Standard snap-based attachment (no face picked) ────────────────────────
    // Keep the ALONG-AXIS position (or the snapX override) and zero BOTH
    // perpendicular offsets, so the prop sits ON the rotor axis and spins in
    // PLACE. Otherwise a laterally-offset prop (e.g. a shaft placed slightly off
    // centre) orbits the motor centre. The spin axis is per-motor (rotorAxis),
    // so this must key off it — the old code assumed X and broke y/z-shaft motors.
    const rAxis = motorMesh.userData.rotorAxis ?? 'y'
    const perps = ['x', 'y', 'z'].filter((a) => a !== rAxis)
    const worldPos = new THREE.Vector3()
    mesh.getWorldPosition(worldPos)
    const localPos = rotorGroup.worldToLocal(worldPos.clone())
    localPos[rAxis] = snapX !== null ? snapX : localPos[rAxis]
    localPos[perps[0]] = 0
    localPos[perps[1]] = 0

    // Bounding-box alignment: shift along the axis so the chosen face lands at
    // snapX (only meaningful for X-shaft motors, where this snap flow is used).
    if (rAxis === 'x' && snapX !== null && alignX !== 'center' && mesh.geometry) {
      mesh.geometry.computeBoundingBox()
      const bb = mesh.geometry.boundingBox
      if (bb) {
        const ms = new THREE.Vector3(); mesh.getWorldScale(ms)
        const rs = new THREE.Vector3(); rotorGroup.getWorldScale(rs)
        let minXc = Infinity, maxXc = -Infinity
        for (let xi = 0; xi < 2; xi++)
          for (let yi = 0; yi < 2; yi++)
            for (let zi = 0; zi < 2; zi++) {
              const c = new THREE.Vector3(
                (xi === 0 ? bb.min.x : bb.max.x) * ms.x / rs.x,
                (yi === 0 ? bb.min.y : bb.max.y) * ms.y / rs.y,
                (zi === 0 ? bb.min.z : bb.max.z) * ms.z / rs.z,
              )
              c.applyQuaternion(localQuat)
              if (c.x < minXc) minXc = c.x
              if (c.x > maxXc) maxXc = c.x
            }
        if (alignX === 'front') localPos.x = snapX - maxXc
        if (alignX === 'back')  localPos.x = snapX - minXc
      }
    }

    // Simple offset (attachment point set but no face normal)
    if (ap) {
      const offset = new THREE.Vector3(ap.x * mesh.scale.x, ap.y * mesh.scale.y, ap.z * mesh.scale.z)
      offset.applyQuaternion(localQuat)
      localPos.sub(offset)
    }

    if (mesh.parent) mesh.parent.remove(mesh)
    rotorGroup.add(mesh)
    mesh.position.copy(localPos)
    // The mount comes from the part's own geometry (its flat axis onto the shaft),
    // NOT from whatever world orientation it happened to have. That is what makes
    // the same part mount identically on every servo. Parts with no clear flat
    // axis (a cube) have no canonical answer, so they keep the old behaviour.
    const canonical = this._canonicalMountQuat(mesh, rAxis)
    mesh.quaternion.copy(canonical ?? localQuat)
    this._snapPropCenterToAxis(mesh, rotorGroup, rAxis)
    this._setAttachBase(mesh)
    this.attachedObjects.set(objectId, motorId)
    return true
  }

  // Shift an attached prop so its GEOMETRIC CENTRE (bbox centre) lands on the
  // rotor axis. Putting the node ORIGIN on the axis isn't enough — many GLB props
  // (e.g. wheels) have an off-centre origin, so the wheel still orbits. Only the
  // two axes perpendicular to the spin axis are corrected; the along-axis depth
  // (shaft tip) is preserved.
  _snapPropCenterToAxis(mesh, rotorGroup, rAxis) {
    try {
      const perps = ['x', 'y', 'z'].filter((a) => a !== (rAxis ?? 'y'))
      rotorGroup.updateMatrixWorld(true)
      mesh.updateMatrixWorld(true)
      const cWorld = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3())
      const cLocal = rotorGroup.worldToLocal(cWorld)
      mesh.position[perps[0]] -= cLocal[perps[0]]
      mesh.position[perps[1]] -= cLocal[perps[1]]
    } catch { /* best effort */ }
  }

  // An arena-only part (a battle opponent: `transient: 'arena'`) is built off to
  // the side of the design and only then moved to its start. While the arena is
  // being built (`arenaHold`) it stays hidden, so it never shows hanging in the
  // air beside the arena; CombatManager releases the hold once it is placed.
  _shown(obj) {
    const m = this.objects.get(obj.id)
    const held = !!(this.arenaHold && obj.transient && obj.visible !== false)
    if (m) { m.userData.arenaOnly = !!obj.transient; m.userData.designVisible = obj.visible !== false; m.userData.arenaHeld = held }
    return obj.visible !== false && !held
  }

  /** Hide (true) or show (false) every arena-only part until it is placed. */
  setArenaHold(on) {
    this.arenaHold = !!on
    for (const m of this.objects.values()) {
      if (!m.userData.arenaOnly) continue
      // Held parts are hidden but still real: `arenaHeld` lets measurements
      // (robustBounds) count them while nobody can see them.
      m.userData.arenaHeld = this.arenaHold && m.userData.designVisible !== false
      m.visible = !this.arenaHold && m.userData.designVisible !== false
    }
  }

  // Re-parent a mesh into a motor's rotorGroup while PRESERVING its current
  // world transform exactly (no shaft-snapping / axis zeroing). Used to restore
  // saved/undone attachments so wheels keep the exact position they were saved at.
  reattachAtWorld(objectId, motorId) {
    const mesh = this.objects.get(objectId)
    const motorMesh = this.objects.get(motorId)
    if (!mesh || !motorMesh?.userData.rotorGroup) return false
    const rotorGroup = motorMesh.userData.rotorGroup
    motorMesh.updateMatrixWorld(true)
    mesh.updateMatrixWorld(true)
    const worldPos = new THREE.Vector3(); mesh.getWorldPosition(worldPos)
    const worldQuat = new THREE.Quaternion(); mesh.getWorldQuaternion(worldQuat)
    const worldScale = new THREE.Vector3(); mesh.getWorldScale(worldScale)
    const rotorQuat = new THREE.Quaternion(); rotorGroup.getWorldQuaternion(rotorQuat)
    const rotorScale = new THREE.Vector3(); rotorGroup.getWorldScale(rotorScale)
    if (mesh.parent) mesh.parent.remove(mesh)
    rotorGroup.add(mesh)
    mesh.position.copy(rotorGroup.worldToLocal(worldPos.clone()))
    mesh.quaternion.copy(rotorQuat.invert().multiply(worldQuat))
    // Keep the WORLD size too: a scaled servo (an SG90 is drawn at 0.6) would
    // otherwise shrink whatever is attached to its horn by the same factor.
    mesh.scale.set(worldScale.x / (rotorScale.x || 1), worldScale.y / (rotorScale.y || 1), worldScale.z / (rotorScale.z || 1))
    mesh.updateMatrixWorld(true)
    this.attachedObjects.set(objectId, motorId)
    return true
  }

  // Write text onto an OLED component's on-screen canvas (rendered in the 3D view).
  setOledScreen(oledId, text) {
    this.objects.get(oledId)?.userData?.oledScreen?.update(text)
  }

  // Drive a SUBO board's on-board 48-LED matrix (setAllLED / setSingleLED /
  // stripclear / playLEDSeq → 'all' / 'one' / 'clear' / 'seq').
  setSuboMatrix(suboId, mode, ...args) {
    const m = this.objects.get(suboId)?.userData?.suboMatrix
    if (!m) return
    if      (mode === 'all')   m.all(args[0], args[1], args[2])
    else if (mode === 'one')   m.one(args[0], args[1], args[2], args[3])
    else if (mode === 'seq')   m.seq(args[0])
    else                       m.clear()   // 'clear' / 'init'
  }

  // Distance (scene units) to the nearest obstacle in FRONT of a sensor — within a
  // cone around the sensor's local +Z (its "face"), so things to the side or behind
  // are ignored, like a real IR / ultrasonic beam. Aim the sensor with the blue (Z)
  // gizmo arrow. Only physical SHAPES count (electronics / arena / the sensor's own
  // bonded assembly are excluded). Returns null if nothing is in the beam.
  // Like senseDistance, but along any local axis with any cone half-angle — the
  // PIR's dome looks up (+Y) over a ~110° field.
  senseAlong(sensorId, localAxis = [0, 1, 0], halfAngleDeg = 55, maxUnits = 140) {
    const mesh = this.objects.get(sensorId)
    if (!mesh || !this.scene) return null
    mesh.updateMatrixWorld(true)
    const origin = mesh.getWorldPosition(new THREE.Vector3())
    const quat   = mesh.getWorldQuaternion(new THREE.Quaternion())
    const fwd    = new THREE.Vector3(...localAxis).applyQuaternion(quat).normalize()
    const coneCos = Math.cos(THREE.MathUtils.degToRad(halfAngleDeg))
    const exclude = new Set(assemblyMembers(sensorId))
    const box = new THREE.Box3(), center = new THREE.Vector3(), dir = new THREE.Vector3()
    let best = Infinity
    for (const [id, m] of this.objects) {
      if (exclude.has(id) || m.userData?.isArena || m.userData?.isBattleProxy) continue
      if (ELECTRONICS.has(m.userData?.type)) continue
      box.setFromObject(m)
      if (box.isEmpty()) continue
      const d = box.distanceToPoint(origin)
      if (d >= best) continue
      if (d > 0.001) {
        dir.copy(box.getCenter(center)).sub(origin).normalize()
        if (dir.dot(fwd) < coneCos) continue
      }
      best = d
    }
    return (best === Infinity || best > maxUnits) ? null : best
  }

  senseDistance(sensorId, maxUnits = 200) {
    const mesh = this.objects.get(sensorId)
    if (!mesh || !this.scene) return null
    mesh.updateMatrixWorld(true)
    const origin = mesh.getWorldPosition(new THREE.Vector3())
    const quat   = mesh.getWorldQuaternion(new THREE.Quaternion())
    const fwd    = new THREE.Vector3(0, 0, 1).applyQuaternion(quat).normalize()
    const CONE_COS = Math.cos(THREE.MathUtils.degToRad(35))   // 35° half-angle beam

    const exclude = new Set(assemblyMembers(sensorId))   // self + bonded/attached parts
    const box = new THREE.Box3()
    const center = new THREE.Vector3()
    const dir = new THREE.Vector3()
    let best = Infinity
    for (const [id, m] of this.objects) {
      if (exclude.has(id) || m.userData?.isArena || m.userData?.isBattleProxy) continue
      if (ELECTRONICS.has(m.userData?.type)) continue
      box.setFromObject(m)
      if (box.isEmpty()) continue
      const d = box.distanceToPoint(origin)   // 0 if origin is inside the box
      if (d >= best) continue
      if (d > 0.001) {
        // Reject objects outside the forward cone. Aim at the object's NEAREST
        // point (where a real echo returns from), not its centre — a wide wall
        // whose centre is off to one side must still echo straight ahead.
        dir.copy(box.clampPoint(origin, center)).sub(origin).normalize()
        if (dir.dot(fwd) < CONE_COS) continue
      }
      best = d
    }
    for (const wall of fieldWalls()) {   // test-field walls stand up too
      box.setFromObject(wall)
      const d = box.distanceToPoint(origin)
      if (d >= best) continue
      if (d > 0.001 && dir.copy(box.clampPoint(origin, center)).sub(origin).normalize().dot(fwd) < CONE_COS) continue
      best = d
    }
    return (best === Infinity || best > maxUnits) ? null : best
  }

  // Get the current world-space position of any mesh (attached or not).
  // Returns plain {x,y,z} or null. Used by snapshot helpers so exports
  // capture the post-attachment visual position, not the stale design position.
  getWorldPos(id) {
    const mesh = this.objects.get(id)
    if (!mesh) return null
    mesh.updateMatrixWorld(true)
    const e = mesh.matrixWorld.elements  // column-major; col 3 = translation
    return { x: e[12], y: e[13], z: e[14] }
  }

  // Read the attached object's local position within the rotorGroup.
  getAttachedLocalPosition(objectId) {
    const mesh = this.objects.get(objectId)
    if (!mesh || !this.attachedObjects.has(objectId)) return null
    return { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z }
  }

  // Read the attached object's FULL local transform within the rotorGroup
  // (position + quaternion + scale). This is the exact ground truth for saving an
  // attachment — restoring it directly (reattachLocal) reproduces the wheel
  // exactly, with no fragile world→local round-trip.
  getAttachedLocalTransform(objectId) {
    const mesh = this.objects.get(objectId)
    if (!mesh || !this.attachedObjects.has(objectId)) return null
    return {
      position:   { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
      quaternion: { x: mesh.quaternion.x, y: mesh.quaternion.y, z: mesh.quaternion.z, w: mesh.quaternion.w },
      scale:      { x: mesh.scale.x, y: mesh.scale.y, z: mesh.scale.z },
      // Enough to reconstruct the correction, not a second copy of the transform:
      // base is the un-corrected mount, align is what the user changed.
      ...(mesh.userData.attachBase  ? { base:  mesh.userData.attachBase  } : {}),
      ...(mesh.userData.attachAlign ? { align: mesh.userData.attachAlign } : {}),
    }
  }

  // Re-parent a mesh into a motor's rotorGroup and set its EXACT saved local
  // transform. Used to restore saved attachments perfectly. Returns false if the
  // motor's mesh/rotorGroup isn't ready yet (e.g. a GLB still loading) so the
  // caller can retry.
  reattachLocal(objectId, motorId, t) {
    const mesh = this.objects.get(objectId)
    const motorMesh = this.objects.get(motorId)
    if (!mesh || !motorMesh?.userData.rotorGroup || !t) return false
    const rotorGroup = motorMesh.userData.rotorGroup
    if (mesh.parent) mesh.parent.remove(mesh)
    rotorGroup.add(mesh)
    mesh.position.set(t.position.x, t.position.y, t.position.z)
    if (t.quaternion) mesh.quaternion.set(t.quaternion.x, t.quaternion.y, t.quaternion.z, t.quaternion.w)
    if (t.scale) mesh.scale.set(t.scale.x, t.scale.y, t.scale.z)
    // Projects saved before attachment corrections existed carry no base; the
    // restored transform IS their base, so corrections start from where they are.
    mesh.userData.attachBase  = t.base ?? {
      position:   { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
      quaternion: { x: mesh.quaternion.x, y: mesh.quaternion.y, z: mesh.quaternion.z, w: mesh.quaternion.w },
    }
    mesh.userData.attachAlign = t.align ?? null
    mesh.updateMatrixWorld(true)
    this.attachedObjects.set(objectId, motorId)
    return true
  }

  // Move an attached object to a new local position within the rotorGroup.
  updateAttachedLocalPosition(objectId, x, y, z) {
    const mesh = this.objects.get(objectId)
    if (!mesh || !this.attachedObjects.has(objectId)) return false
    mesh.position.set(x, y, z)
    return true
  }

  // Remove objectId's mesh from the rotorGroup and place it back in the scene
  // at its current world position. Returns the world position (or null).
  detachMeshFromRotor(objectId) {
    const mesh = this.objects.get(objectId)
    if (!mesh || !this.attachedObjects.has(objectId)) return null

    const worldPos = new THREE.Vector3()
    const worldQuat = new THREE.Quaternion()
    const worldScale = new THREE.Vector3()
    mesh.getWorldPosition(worldPos)
    mesh.getWorldQuaternion(worldQuat)
    mesh.getWorldScale(worldScale)

    mesh.removeFromParent()
    if (this.scene) {
      this.scene.add(mesh)
      mesh.position.copy(worldPos)
      mesh.quaternion.copy(worldQuat)
      // Scale was relative to the rotor's chain; without this a detach silently
      // resizes the part whenever that chain was not unit-scaled.
      mesh.scale.copy(worldScale)
    }

    delete mesh.userData.attachBase
    delete mesh.userData.attachAlign
    this.attachedObjects.delete(objectId)
    return worldPos
  }

  // Returns the motorId if objectId's mesh is within threshold units of any
  // motor body centre, otherwise returns null. Threshold is generous so the
  // drag-drop prompt fires whenever the prop is anywhere near the motor.
  findNearbyMotorShaft(objectId, threshold = 8.0) {
    const mesh = this.objects.get(objectId)
    if (!mesh) return null

    const objPos = new THREE.Vector3()
    mesh.getWorldPosition(objPos)

    for (const [id, motorMesh] of this.objects) {
      if (!SHAFT_TYPES.has(motorMesh.userData.type)) continue
      if (!motorMesh.userData.rotorGroup) continue
      if (id === objectId) continue

      const motorPos = new THREE.Vector3()
      motorMesh.getWorldPosition(motorPos)
      if (objPos.distanceTo(motorPos) < threshold) return id
    }
    return null
  }

  // Returns the motorId / servoId whose centre is closest to objectId.
  findNearestMotor(objectId) {
    const mesh = this.objects.get(objectId)
    if (!mesh) return null

    const objPos = new THREE.Vector3()
    mesh.getWorldPosition(objPos)

    let nearestId = null
    let nearestDist = Infinity

    for (const [id, motorMesh] of this.objects) {
      if (!SHAFT_TYPES.has(motorMesh.userData.type)) continue
      if (!motorMesh.userData.rotorGroup) continue
      if (id === objectId) continue

      const motorPos = new THREE.Vector3()
      motorMesh.getWorldPosition(motorPos)
      const dist = objPos.distanceTo(motorPos)
      if (dist < nearestDist) { nearestDist = dist; nearestId = id }
    }
    return nearestId
  }

  // Compute child's relative transform (flat Matrix4 array) given its new world
  // position/rotation and the parent's current world matrix. Used to keep bond
  // relativeMatrix in sync when a bonded child is repositioned via the UI.
  computeChildRelativeMatrix(parentId, childWorldPos, childWorldRot) {
    const parentMesh = this.objects.get(parentId)
    if (!parentMesh) return null
    parentMesh.updateMatrixWorld(true)
    const pos  = new THREE.Vector3(childWorldPos.x, childWorldPos.y, childWorldPos.z)
    const quat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(childWorldRot.x, childWorldRot.y, childWorldRot.z)
    )
    const childMat = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1))
    return parentMesh.matrixWorld.clone().invert().multiply(childMat).toArray()
  }

  // Bond matrix that keeps `childId` exactly where it is now, fixed to
  // `parentId` (servo mounts). Uses the live meshes, so it is right even when
  // the parent rides a servo horn. Returns a flat Matrix4 array or null.
  computeMountMatrix(parentId, childId) {
    const parentMesh = this.objects.get(parentId)
    const childMesh  = this.objects.get(childId)
    if (!parentMesh || !childMesh) return null
    parentMesh.updateWorldMatrix(true, false)
    childMesh.updateWorldMatrix(true, false)
    return parentMesh.matrixWorld.clone().invert().multiply(childMesh.matrixWorld).toArray()
  }

  // ── Motor animation ───────────────────────────────────────────────────────

  // Called every frame. speed is signed: −255…+255.
  // Positive = forward spin, negative = reverse spin.
  animateMotor(id, speed) {
    const o = this.objects.get(id)
    if (!o) return
    // Real physics turns the wheel itself (its rotor is a physics joint) — adding
    // a visual spin on top would double it.
    if (this._servoRouter) return
    const clamped = Math.max(-255, Math.min(255, speed))
    const radsPerFrame = (clamped / 255) * (Math.PI * 2 * 4) / 60
    const axis = o.userData.rotorAxis ?? 'y'
    if (o.userData.rotorMesh)  o.userData.rotorMesh.rotation[axis]  += radsPerFrame
    if (o.userData.rotorGroup) o.userData.rotorGroup.rotation[axis] += radsPerFrame
  }

  // Called when a Servo.write(angle) executes. angle = 0–180°.
  // Maps write(90) → 0 rad so the horn stays at the model's neutral (export) position.
  // write(0) → -π/2, write(180) → +π/2  (full ±90° sweep around neutral).
  animateServo(id, angle) {
    // While a physics session owns this servo, the command becomes an ACTUATOR
    // TARGET (torque-limited, dynamic) — the horn/mesh is moved only by physics.
    if (this._servoRouter && this._servoRouter(id, angle)) return
    const o = this.objects.get(id)
    if (!o) return
    const clamped = Math.max(0, Math.min(180, angle))
    const rad = ((clamped - 90) / 90) * (Math.PI / 2)
    const axis = o.userData.rotorAxis ?? 'y'
    if (o.userData.rotorMesh)  o.userData.rotorMesh.rotation[axis]  = rad
    if (o.userData.rotorGroup) o.userData.rotorGroup.rotation[axis] = rad
  }

  // 28BYJ-48: put the output shaft at an absolute angle (rad, + = clockwise seen
  // from the shaft end). Parts attached to it turn with it.
  setStepperAngle(id, rad) {
    const g = this.objects.get(id)?.userData.rotorGroup
    if (g) g.rotation.y = -rad
  }

  // ULN2003 indicator LEDs A–D: bits '1010' = A and C lit.
  setUlnLeds(id, bits) {
    const leds = this.objects.get(id)?.userData.ulnLeds
    if (!leds) return
    leds.forEach((m, i) => {
      if (!m?.material) return
      const on = bits[i] === '1'
      m.material.emissive.setHex(on ? 0xff2a1a : 0x000000)
      m.material.emissiveIntensity = on ? 2.4 : 0
    })
  }

  // Module sensors' on-board LEDs (electronicsFactory msLed): pwr = powered,
  // sig = the comparator / output LED. Either may be absent on a module.
  setModuleSensorLeds(id, { pwr = false, sig = false } = {}) {
    const leds = this.objects.get(id)?.userData.moduleLeds
    if (!leds) return
    for (const [m, on] of [[leds.pwr, pwr], [leds.sig, sig]]) {
      if (!m?.material) continue
      m.material.emissive.setHex(on ? (m.userData.ledColor ?? 0xff2a1a) : 0x000000)
      m.material.emissiveIntensity = on ? 2.2 : 0
    }
  }

  /** Route Servo.write() to a physics engine: fn(id, deg) → true if it took it. */
  setServoRouter(fn) { this._servoRouter = fn || null }
  get physicsDriven() { return !!this._servoRouter }

  // Rotate a free (un-attached) gear by a delta in radians around its local Y axis.
  // Clear per-gear angle tracking — call when entering or exiting simulation.
  resetGearAngles() {
    this._gearTotalAngles.clear()
    this._gearFrameDeltas.clear()
  }

  // Drive the gear chain for all gears attached to running motors.
  // Accumulates deltas into _gearTotalAngles / _gearFrameDeltas;
  // call applyGearRotations(bonds) AFTER propagateAllBonds each frame.
  stepGearChains(motorSpeeds, meshPairs, objects, attachments) {
    if (!meshPairs || meshPairs.length === 0) return
    this._gearFrameDeltas.clear()
    for (const [gearId, motorId] of Object.entries(attachments)) {
      const gearObj = objects.find(o => o.id === gearId)
      if (!gearObj || gearObj.type !== 'gear') continue
      const speed = Math.max(-255, Math.min(255, motorSpeeds[motorId] ?? 0))
      if (speed === 0) continue
      const radsPerFrame = (speed / 255) * (Math.PI * 2 * 4) / 60
      this._driveGearChain(gearId, radsPerFrame, gearObj.teeth ?? 12, meshPairs, objects, new Set([gearId]))
    }
  }

  _driveGearChain(driverId, delta, driverTeeth, meshPairs, objects, visited) {
    for (const pair of meshPairs) {
      let drivenId = null
      if      (pair.gearAId === driverId && !visited.has(pair.gearBId)) drivenId = pair.gearBId
      else if (pair.gearBId === driverId && !visited.has(pair.gearAId)) drivenId = pair.gearAId
      if (!drivenId) continue
      const drivenObj = objects.find(o => o.id === drivenId)
      if (!drivenObj || drivenObj.type !== 'gear') continue
      const drivenTeeth = drivenObj.teeth ?? 12
      const drivenDelta = -(driverTeeth / drivenTeeth) * delta
      // Accumulate — applyGearRotations handles the actual mesh update after propagateAllBonds
      this._gearTotalAngles.set(drivenId, (this._gearTotalAngles.get(drivenId) ?? 0) + drivenDelta)
      this._gearFrameDeltas.set(drivenId, (this._gearFrameDeltas.get(drivenId) ?? 0) + drivenDelta)
      visited.add(drivenId)
      this._driveGearChain(drivenId, drivenDelta, drivenTeeth, meshPairs, objects, visited)
    }
  }

  // Apply accumulated gear rotations after propagateAllBonds has run.
  // Bond-child gears get the full cumulative angle (propBonds resets them each frame).
  // Free gears get only this frame's delta (their prior rotation is already in the mesh).
  applyGearRotations(bonds) {
    if (this._gearFrameDeltas.size === 0) return
    const bondChildSet = new Set((bonds ?? []).map(b => b.childId))
    for (const [id, frameDelta] of this._gearFrameDeltas) {
      const o = this.objects.get(id)
      if (!o) continue
      if (bondChildSet.has(id)) {
        // propBonds reset this gear's rotation to bond-base this frame;
        // re-apply the full cumulative spin so it keeps rotating.
        o.rotation.y += this._gearTotalAngles.get(id) ?? frameDelta
      } else {
        // Free gear — propBonds didn't touch it; just add this frame's delta.
        o.rotation.y += frameDelta
      }
    }
  }

  rebuildGear(id, { teeth = 12, module: mod = 0.25, faceWidth = 0.5, bore = 0 } = {}) {
    const mesh = this.objects.get(id)
    if (!mesh || !mesh.geometry) return
    mesh.geometry.dispose()
    mesh.geometry = createSpurGearGeometry({ teeth, module: mod, faceWidth, bore })
    Object.assign(mesh.geometry.userData, { _gt: teeth, _gm: mod, _gfw: faceWidth, _gb: bore })
  }

  // Propagate all rigid bonds every animation frame so bond-children always follow
  // their parents — during editing, simulation, and drive mode.
  // Must be called AFTER motor/servo animation so parent matrices are current.
  // Bonds are sorted topologically so A→B→C chains update in the right order.
  propagateAllBonds(bonds) {
    if (!bonds || bonds.length === 0) return
    // Topological order: a bond runs only after the bond that places its parent.
    // (A two-level "parent is/isn't a child" key is NOT enough: with chassis →
    // body → plate → board, plate→board could run before body→plate and place
    // the board from the plate's old pose. The frame loop hid that a frame
    // later, but a single pass — the arena's capture — kept the board off its
    // mount.) Depth = number of bonds above the parent; cycle-guarded.
    // Recomputed only when the bond list itself changes, not every frame.
    if (bonds !== this._bondsRef) {
      const parentOf = new Map(bonds.map(b => [b.childId, b.parentId]))
      const depthMemo = new Map()
      const depth = (id) => {
        if (depthMemo.has(id)) return depthMemo.get(id)
        let d = 0, cur = id
        const seen = new Set()
        while (parentOf.has(cur) && !seen.has(cur)) { seen.add(cur); cur = parentOf.get(cur); d++ }
        depthMemo.set(id, d)
        return d
      }
      this._bondsSorted = [...bonds].sort((a, b) => depth(a.parentId) - depth(b.parentId))
      this._bondsRef = bonds
    }
    const T = this._bondTmp ??= { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scl: new THREE.Vector3(), rel: new THREE.Matrix4(), inv: new THREE.Matrix4(), world: new THREE.Matrix4() }
    const cache = this._bondCache ??= new Map()   // bondId → { p: Float64Array(16), c: Float64Array(16) }
    for (const bond of this._bondsSorted) {
      const parentMesh = this.objects.get(bond.parentId)
      const childMesh  = this.objects.get(bond.childId)
      if (!parentMesh || !childMesh) continue
      // Ancestors only (not the whole subtree — GLB boards are deep trees).
      parentMesh.updateWorldMatrix(true, false)
      // Idle skip: if neither the parent's world pose nor the child's pose moved
      // since we last applied this bond, the result would be identical.
      let c = cache.get(bond.id)
      if (c && sameMat(c.p, parentMesh.matrixWorld.elements) && sameMat(c.c, childMesh.matrix.elements)) continue
      T.rel.fromArray(bond.relativeMatrix)
      // World-space target for the child
      const worldMat = T.world.copy(parentMesh.matrixWorld).multiply(T.rel)
      // If the child lives inside a group (e.g. drive rootGroup), convert the
      // world-space matrix into that group's local space before applying.
      const cp = childMesh.parent
      if (cp && cp !== this.scene) {
        cp.updateWorldMatrix(true, false)
        T.inv.copy(cp.matrixWorld).invert()
        worldMat.premultiply(T.inv)
      }
      worldMat.decompose(T.pos, T.quat, T.scl)
      childMesh.position.copy(T.pos)
      childMesh.quaternion.copy(T.quat)
      childMesh.updateMatrix()
      childMesh.updateWorldMatrix(false, false)
      if (!c) { c = { p: new Float64Array(16), c: new Float64Array(16) }; cache.set(bond.id, c) }
      c.p.set(parentMesh.matrixWorld.elements); c.c.set(childMesh.matrix.elements)
    }
  }

  // Called from simulation tick or on stop. brightness = 0-255
  animateLed(id, brightness) {
    const o = this.objects.get(id)
    if (!o || !o.userData.emissiveMeshes) return
    const intensity = Math.max(0, Math.min(1, brightness / 255))
    // Parse the LED colour once per LED, not every frame.
    const key = o.userData.ledColor ?? '#ff0000'
    if (o.userData._ledColorKey !== key) { o.userData._ledColor = new THREE.Color(key); o.userData._ledColorKey = key }
    const ledColor  = o.userData._ledColor
    for (const mesh of o.userData.emissiveMeshes) {
      if (!mesh.material) continue
      mesh.material.emissive.copy(ledColor).multiplyScalar(intensity)
      mesh.material.emissiveIntensity = intensity * 3  // ×3 so it visibly glows
    }
  }

  // Turn off all LEDs — called when simulation stops
  resetAllLeds() {
    for (const [id, o] of this.objects) {
      if (o.userData.emissiveMeshes) this.animateLed(id, 0)
    }
  }

  // ── Selection highlights ──────────────────────────────────────────────────

  setSelectionHighlights(primaryId, secondaryId, extraIds = []) {
    const extras = new Set(extraIds)
    this.objects.forEach((o, id) => {
      const tint = id === primaryId || extras.has(id)
        ? new THREE.Color(0x1a2a66)
        : id === secondaryId
          ? new THREE.Color(0x662a00)
          : null

      o.traverse(child => {
        if (!child.isMesh) return
        for (const m of [].concat(child.material ?? [])) {
          if (!m.emissive) continue
          const base = baseLook(m)   // glowing parts of a model get their glow back
          m.emissive.copy(tint ?? base.emissive)
        }
      })

      // Tinkercad-style edge outline: cyan on the primary selection, amber on the
      // secondary. Drawn over the shape's actual edges so it hugs the geometry.
      // With 3+ parts selected every one is a plain selection (cyan); the amber
      // "2nd" only matters for two-part actions (Combine, Align with a reference).
      const outline = id === primaryId || extras.has(id) ? 0x22d3ee
        : id === secondaryId ? (extras.size ? 0x22d3ee : 0xff8c1a) : null
      this._setOutline(o, outline)
    })
  }

  // Add/replace/remove the edge-outline overlay on an object (color=null removes).
  _setOutline(obj, color) {
    const old = obj.userData._outlines
    if (old) for (const ls of old) { ls.removeFromParent(); ls.geometry.dispose(); ls.material.dispose() }
    obj.userData._outlines = null
    obj.userData._outlineColor = color || null
    if (!color) return

    const meshes = []
    const walk = (node) => {
      // Stop at other parts riding inside this one (a wheel on a motor's rotor):
      // selecting the motor outlines the motor, not everything mounted on it.
      if (node !== obj && node.userData.id && this.objects.get(node.userData.id) === node) return
      if (node.isMesh && node.geometry?.isBufferGeometry &&
          !node.userData.isPin && !node.userData.isPinLabel && !node.userData.isSelectionOutline &&
          !node.userData.noOutline) {   // small detail parts of a dense model (L298N SMDs, legs…)
        meshes.push(node)
      }
      for (const c of node.children) walk(c)
    }
    walk(obj)
    let outlines = []
    const add = (ls, source) => {
      ls.userData.isSelectionOutline = true
      ls.renderOrder = 999          // draw over the surface
      ls.raycast = () => {}         // never intercept clicks
      ls.matrixAutoUpdate = false   // placed on its source mesh by _syncOutlines
      ls.frustumCulled = false
      ls.userData.source = source
      this._outlineLayer.add(ls)
      outlines.push(ls)
    }
    let crowded = meshes.length > OUTLINE_MAX_MESHES, segments = 0
    for (const m of crowded ? [] : meshes) {
      // A mesh may offer a simpler outline shape (wheel tyre: the smooth ring,
      // without hundreds of tread-block edges that would turn into a wireframe).
      const ls = createOutline(_outlineGeo.get(m) ?? m.geometry, color, 20)   // 20° crease threshold, 3 px wide
      if (!ls) continue             // too dense to outline legibly
      add(ls, m)
      segments += ls.geometry.attributes.instanceStart.count
      if (meshes.length > 1 && segments > OUTLINE_MAX_SEGMENTS) { crowded = true; break }
    }
    // Crowded, or nothing legible at all: one box so the selection still shows.
    if (crowded || (!outlines.length && meshes.length)) {
      for (const ls of outlines) { ls.removeFromParent(); ls.geometry.dispose(); ls.material.dispose() }
      outlines = []
      const box = meshesBox(obj, meshes)
      if (!box.isEmpty()) {
        const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3())
        const geo = new THREE.BoxGeometry(size.x, size.y, size.z).translate(mid.x, mid.y, mid.z)
        add(createOutline(geo, color), obj)
        geo.dispose()
      }
    }
    obj.userData._outlines = outlines
  }

  // Rebuild the outline after a geometry change, if the object is outlined.
  refreshOutline(id) {
    const o = this.objects.get(id)
    if (o && o.userData._outlineColor) this._setOutline(o, o.userData._outlineColor)
  }

  clearHighlight() {
    this.setSelectionHighlights(null, null)
  }

  setHighlight(id) {
    this.setSelectionHighlights(id, null)
  }

  // ── Wires ─────────────────────────────────────────────────────────────────

  addWire(connId, line) {
    this.scene.add(line)
    this.wires.set(connId, line)
  }

  // Re-route panel-created wires each frame so they follow their components as
  // they move (during simulation the meshes are reparented into the drive group
  // and driven around). Each wire line carries its two endpoint pin ids in
  // userData; we rebuild the arch from the components' live WORLD positions.
  // Skips wires whose endpoints haven't moved.
  updateWires() {
    if (this.wires.size === 0) return
    for (const [, line] of this.wires) {
      const ud = line.userData
      if (!ud?.fromPinId || !ud?.toPinId) continue   // 3D-drag wires use WireManager instead
      const fromMesh = this.objects.get(ud.fromPinId.split(':')[0])
      const toMesh   = this.objects.get(ud.toPinId.split(':')[0])
      if (!fromMesh || !toMesh) continue
      const T = this._wireTmp ??= { a: new THREE.Vector3(), b: new THREE.Vector3() }
      const a = fromMesh.getWorldPosition(T.a); a.y += 0.5
      const b = toMesh.getWorldPosition(T.b);   b.y += 0.5
      if (ud._wa && ud._wb &&
          ud._wa.distanceToSquared(a) < 1e-6 && ud._wb.distanceToSquared(b) < 1e-6) continue
      // (allocation below happens only when the wire actually moved)
      ud._wa = (ud._wa ?? new THREE.Vector3()).copy(a); ud._wb = (ud._wb ?? new THREE.Vector3()).copy(b)
      const archY = Math.max(a.y, b.y) + 1.5
      line.geometry.setFromPoints([
        a,
        new THREE.Vector3(a.x, archY, a.z),
        new THREE.Vector3(b.x, archY, b.z),
        b,
      ])
      line.geometry.computeBoundingSphere()
    }
  }

  removeWire(connId) {
    const line = this.wires.get(connId)
    if (!line) return
    this.scene.remove(line)
    line.geometry.dispose()
    line.material.dispose()
    this.wires.delete(connId)
  }

  getWire(connId) {
    return this.wires.get(connId)
  }

  // ── Remove ────────────────────────────────────────────────────────────────

  removeMesh(id) {
    const o = this.objects.get(id)
    if (!o) return

    // Motor/servo deleted → detach any objects riding its rotor back to the scene
    if (SHAFT_TYPES.has(o.userData.type)) {
      for (const [attachedId, motorId] of this.attachedObjects) {
        if (motorId === id) this.detachMeshFromRotor(attachedId)
      }
    }

    // Unregister pins before removing
    if (ELECTRONICS.has(o.userData.type)) {
      wireManager.unregisterComponent(id)
    }

    // If this object itself is attached, just remove from the rotor group's children list
    if (this.attachedObjects.has(id)) {
      this.attachedObjects.delete(id)
    }

    this._setOutline(o, null)   // outlines sit in the overlay layer, not under `o`

    // removeFromParent works whether parent is the scene or a rotorGroup
    o.removeFromParent()
    o.traverse(disposeNode)
    // The imported source stays registered: undoing a delete rebuilds this id and
    // must get the real model back, not a stand-in.
    this.objects.delete(id)
  }

  // ── Accessors ─────────────────────────────────────────────────────────────

  // ── Motor shaft manual picker ─────────────────────────────────────────────

  getMotorMeshNames(id) {
    return this.objects.get(id)?.userData.motorMeshNames ?? []
  }

  setMotorShaft(id, meshName) {
    const o = this.objects.get(id)
    if (!o) return false
    let target = null
    o.traverse(c => { if (c.isMesh && c.name === meshName) target = c })
    if (!target) return false

    // The shaft spins via target.rotation[axis], which pivots about the mesh's
    // LOCAL origin. In many GLBs that origin isn't on the shaft centerline, so
    // the shaft ORBITS the motor centre instead of spinning in place. Re-pivot
    // the geometry onto its own centre (then compensate position so it doesn't
    // visually move) so it spins about its own axis. Clone the geometry first —
    // GLB clones share geometry, and we must not move every motor's shaft.
    if (target.geometry && !target.userData._rePivoted) {
      target.geometry = target.geometry.clone()
      target.geometry.computeBoundingBox()
      const c = target.geometry.boundingBox.getCenter(new THREE.Vector3())
      target.geometry.translate(-c.x, -c.y, -c.z)
      target.position.add(
        new THREE.Vector3(c.x * target.scale.x, c.y * target.scale.y, c.z * target.scale.z)
          .applyQuaternion(target.quaternion),
      )
      target.userData._rePivoted = true
    }

    target.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(target)
    const s   = box.getSize(new THREE.Vector3())
    let axis = 'x'
    if (s.y > s.x && s.y > s.z) axis = 'y'
    else if (s.z > s.x && s.z > s.y) axis = 'z'

    // Shaft tip position in world/root space
    const tipPos = box.getCenter(new THREE.Vector3())
    tipPos[axis] = box.max[axis]

    // Remove old virtual group if it exists
    const old = o.userData.rotorGroup
    if (old && !old.isMesh) o.remove(old)

    // Create fresh virtual attachment group at the shaft tip. tipPos is in WORLD
    // space, but vGroup is a CHILD of the motor `o`, so it must be converted to
    // o-local — otherwise the motor's own placement is double-counted and every
    // part attached to it lands far from the shaft.
    o.updateMatrixWorld(true)
    const vGroup = new THREE.Group()
    vGroup.position.copy(o.worldToLocal(tipPos.clone()))
    o.add(vGroup)

    o.userData.rotorMesh        = target
    o.userData.rotorGroup       = vGroup
    o.userData.rotorAxis        = axis
    o.userData.currentRotorName = meshName
    return true
  }

  // World bounding box of a component EXCLUDING anything parented under its rotor
  // group (attached wheels / props). Used for dimension display + editing so that
  // attaching a wheel to a motor doesn't balloon the motor's reported W/H/D.
  worldBoxExcludingAttached(root) {
    if (!root) return new THREE.Box3()
    root.updateMatrixWorld(true)
    const rotor = root.userData?.rotorGroup
    if (!rotor) return new THREE.Box3().setFromObject(root)   // nothing attachable → normal box
    const box = new THREE.Box3()
    const v = new THREE.Vector3()
    root.traverse((c) => {
      if (!c.isMesh || !c.geometry) return
      // Skip meshes that live inside the rotor group (i.e. attached props).
      let p = c, skip = false
      while (p && p !== root) { if (p === rotor) { skip = true; break } p = p.parent }
      if (skip) return
      if (!c.geometry.boundingBox) c.geometry.computeBoundingBox()
      const bb = c.geometry.boundingBox
      if (!bb) return
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z)
        v.applyMatrix4(c.matrixWorld)
        box.expandByPoint(v)
      }
    })
    return box.isEmpty() ? new THREE.Box3().setFromObject(root) : box
  }

  // ── Attachment-point marker ───────────────────────────────────────────────

  setAttachmentMarker(id, localPos) {
    const o = this.objects.get(id)
    if (!o) return
    this.clearAttachmentMarker(id)
    const marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xff6600, depthTest: false, transparent: true, opacity: 0.9 })
    )
    marker.position.copy(localPos)
    marker.userData.isAttachMarker = true
    o.add(marker)
    o.userData.attachMarker = marker
  }

  clearAttachmentMarker(id) {
    const o = this.objects.get(id)
    if (!o?.userData.attachMarker) return
    o.remove(o.userData.attachMarker)
    o.userData.attachMarker.geometry?.dispose()
    o.userData.attachMarker.material?.dispose()
    delete o.userData.attachMarker
  }

  // ── Surface-to-surface rigid attach ──────────────────────────────────────

  // Align patchB's object so its surface is face-to-face with patchA's surface.
  // patchA stays fixed; patchB's object is moved/rotated.
  // Returns { position, rotation } for the Zustand store update, or null on failure.
  attachBySurface(patchA, patchB) {
    const meshA = this.objects.get(patchA.objectId)
    const meshB = this.objects.get(patchB.objectId)
    if (!meshA || !meshB) return null

    meshA.updateMatrixWorld(true)
    meshB.updateMatrixWorld(true)

    // World-space center and outward normal of patch A
    const wqA = new THREE.Quaternion(); meshA.getWorldQuaternion(wqA)
    const nA  = new THREE.Vector3(patchA.localNormal.x, patchA.localNormal.y, patchA.localNormal.z)
      .applyQuaternion(wqA).normalize()
    const cA  = new THREE.Vector3(patchA.localCenter.x, patchA.localCenter.y, patchA.localCenter.z)
      .applyMatrix4(meshA.matrixWorld)

    // World-space center and outward normal of patch B
    const wqB = new THREE.Quaternion(); meshB.getWorldQuaternion(wqB)
    const nB  = new THREE.Vector3(patchB.localNormal.x, patchB.localNormal.y, patchB.localNormal.z)
      .applyQuaternion(wqB).normalize()
    const cB  = new THREE.Vector3(patchB.localCenter.x, patchB.localCenter.y, patchB.localCenter.z)
      .applyMatrix4(meshB.matrixWorld)

    // Step 1: Rotate meshB so nB → -nA (patches face each other)
    const rotQ       = new THREE.Quaternion().setFromUnitVectors(nB, nA.clone().negate())
    const newWorldQB = rotQ.clone().multiply(wqB)

    // Step 2: Translate meshB so cB (after rotation) lands on cA
    const meshBPos = new THREE.Vector3(); meshB.getWorldPosition(meshBPos)
    const newCB    = cB.clone().sub(meshBPos).applyQuaternion(rotQ).add(meshBPos)
    const newPos   = meshBPos.clone().add(cA.clone().sub(newCB))

    meshB.position.copy(newPos)
    meshB.quaternion.copy(newWorldQB)
    meshB.updateMatrixWorld(true)
    meshA.updateMatrixWorld(true)

    // Relative transform: child (B) expressed in parent (A)'s local space
    const relMat = meshA.matrixWorld.clone().invert().multiply(meshB.matrixWorld)

    const euler = new THREE.Euler().setFromQuaternion(newWorldQB)
    return {
      position: { x: newPos.x,   y: newPos.y,   z: newPos.z   },
      rotation: { x: euler.x,    y: euler.y,     z: euler.z    },
      relativeMatrix: relMat.toArray(),
    }
  }

  // Compute the new world-space position+rotation for the dependent object in a
  // rigid bond when the "mover" object has just been transformed.
  // isPar = true  → mover is parent, compute child's new world pose
  // isPar = false → mover is child,  compute parent's new world pose
  // Returns { position, rotation } ready for updateObject(), or null on failure.
  propagateBond(moverId, relativeMatrix, isPar, depId) {
    const moverMesh = this.objects.get(moverId)
    const depMesh   = this.objects.get(depId)
    if (!moverMesh || !depMesh) return null

    moverMesh.updateMatrixWorld(true)
    const relMat = new THREE.Matrix4().fromArray(relativeMatrix)
    const newWorldMat = isPar
      ? moverMesh.matrixWorld.clone().multiply(relMat)                   // child = parent × rel
      : moverMesh.matrixWorld.clone().multiply(relMat.clone().invert())  // parent = child × rel⁻¹

    const pos  = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl  = new THREE.Vector3()
    newWorldMat.decompose(pos, quat, scl)
    const euler = new THREE.Euler().setFromQuaternion(quat)

    // Apply directly to mesh for immediate visual response
    depMesh.position.copy(pos)
    depMesh.rotation.set(euler.x, euler.y, euler.z)
    depMesh.updateMatrixWorld(true)

    return {
      position: { x: pos.x,   y: pos.y,   z: pos.z   },
      rotation: { x: euler.x, y: euler.y, z: euler.z },
    }
  }

  // After `moverId`'s mesh has been put at its new pose, carry EVERY part bonded
  // below it (children, grandchildren, …) and return [[id, {position, rotation}]]
  // store patches so each part's logical pose equals its rendered one. The frame
  // loop (propagateAllBonds) only moves meshes; without this a board mounted on
  // a plate on the chassis kept a stale store pose, and the next edit that
  // starts from the store (gizmo release, arrow nudge, Properties) re-derived its
  // bond from that stale spot — the board jumped off the robot.
  cascadeBondDescendants(moverId, bonds) {
    const list = Array.isArray(bonds) ? bonds : Object.values(bonds || {})
    const out = []
    const seen = new Set([moverId])
    const queue = [moverId]
    while (queue.length) {
      const pid = queue.shift()
      for (const b of list) {
        if (b.parentId !== pid || seen.has(b.childId)) continue
        seen.add(b.childId)
        // A rotor-riding part's transform is owned by its motor (rotor-local).
        if (this.attachedObjects.has(b.childId)) continue
        const r = this.propagateBond(pid, b.relativeMatrix, true, b.childId)
        if (r) out.push([b.childId, r])
        queue.push(b.childId)
      }
    }
    return out
  }

  // Rotate selectedId by angleDeg degrees around the bond's contact-surface normal,
  // pivoting at the contact point so the face stays in place.
  // Returns { position, rotation, relativeMatrix } for store updates, or null.
  rotateBondedObjectOnSurface(selectedId, bond, angleDeg = 90) {
    const { parentId, childId, contactLocalNormal, contactLocalCenter } = bond
    const parentMesh = this.objects.get(parentId)
    const childMesh  = this.objects.get(childId)
    if (!parentMesh || !childMesh || !contactLocalNormal || !contactLocalCenter) return null

    parentMesh.updateMatrixWorld(true)
    childMesh.updateMatrixWorld(true)

    // Contact point and outward normal in world space (always stored in parent's local space)
    const parentWorldQuat = new THREE.Quaternion()
    parentMesh.getWorldQuaternion(parentWorldQuat)

    const contactWorld = new THREE.Vector3(
      contactLocalCenter.x, contactLocalCenter.y, contactLocalCenter.z
    ).applyMatrix4(parentMesh.matrixWorld)

    const normalWorld = new THREE.Vector3(
      contactLocalNormal.x, contactLocalNormal.y, contactLocalNormal.z
    ).applyQuaternion(parentWorldQuat).normalize()

    const rotQ  = new THREE.Quaternion().setFromAxisAngle(normalWorld, angleDeg * Math.PI / 180)
    const tPos  = new THREE.Matrix4().makeTranslation(contactWorld.x, contactWorld.y, contactWorld.z)
    const tNeg  = new THREE.Matrix4().makeTranslation(-contactWorld.x, -contactWorld.y, -contactWorld.z)
    const rMat  = new THREE.Matrix4().makeRotationFromQuaternion(rotQ)
    const pivot = new THREE.Matrix4().copy(tPos).multiply(rMat).multiply(tNeg)

    const selectedMesh = this.objects.get(selectedId)
    if (!selectedMesh) return null

    const newWorldMat = pivot.clone().multiply(selectedMesh.matrixWorld.clone())
    const pos  = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl  = new THREE.Vector3()
    newWorldMat.decompose(pos, quat, scl)
    const euler = new THREE.Euler().setFromQuaternion(quat)

    selectedMesh.position.copy(pos)
    selectedMesh.rotation.set(euler.x, euler.y, euler.z)
    selectedMesh.updateMatrixWorld(true)

    // Recompute relative matrix so future bond propagation reflects the new orientation
    parentMesh.updateMatrixWorld(true)
    childMesh.updateMatrixWorld(true)
    const newRelMat = parentMesh.matrixWorld.clone().invert().multiply(childMesh.matrixWorld)

    return {
      position:       { x: pos.x,   y: pos.y,   z: pos.z   },
      rotation:       { x: euler.x, y: euler.y, z: euler.z },
      relativeMatrix: newRelMat.toArray(),
    }
  }

  getMesh(id) { return this.objects.get(id) }

  getAllMeshes() { return Array.from(this.objects.values()) }

  // Resolve a clicked child back to the root id
  resolveId(object3d) {
    if (object3d.userData.id) return object3d.userData.id
    if (object3d.userData.rootId) return object3d.userData.rootId
    let cur = object3d.parent
    while (cur) {
      if (cur.userData.id) return cur.userData.id
      cur = cur.parent
    }
    return null
  }

  clearAll() {
    for (const id of [...this.objects.keys()]) this.removeMesh(id)
    for (const id of [...this.wires.keys()]) this.removeWire(id)
  }
}

// Free a node's GPU resources — except geometry shared with the model cache
// (and textures of GLB materials, which material.dispose() leaves alone). Pin
// label sprites own their canvas texture, so that IS released.
function disposeNode(n) {
  if (n.geometry && !n.geometry.userData?.__shared) n.geometry.dispose()
  // A cloned SkinnedMesh carries its own skeleton (and its bone texture).
  if (n.isSkinnedMesh) n.skeleton?.dispose()
  const mats = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : [])
  for (const m of mats) {
    // Canvas textures (pin labels, OLED screen faces) are drawn per part, so
    // they are this part's to free. GLB textures are shared by every clone and
    // belong to the model cache — never disposed here.
    if (m.map && (n.isSprite || m.map.isCanvasTexture)) m.map.dispose()
    m.dispose()
  }
}

function sameMat(a, b) {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false
  return true
}

export const objectManager = new ObjectManager()

// Rebuild placeholders once their catalogue definition registers.
onPartsRegistered((part) => {
  for (const [id, obj] of _pendingParts) {
    if (obj.type !== part.type) continue
    _pendingParts.delete(id)
    if (!objectManager.objects.has(id)) continue
    objectManager.removeMesh(id)
    objectManager.createMesh(obj)
  }
})
