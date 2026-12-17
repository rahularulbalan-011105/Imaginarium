import { moveAssemblyTo, isBondChild, beginBondResize, refitBondResize } from '../managers/bondCarry.js'
import { resizeWeaponFromScale } from '../managers/weaponResize.js'
import { useCallback, useEffect, useState } from 'react'
import * as THREE from 'three'
import { keepAboveFloor, reshapeKeepingBase } from '../managers/floor.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { effectiveMass } from '../managers/physics/MassCalculator.js'
import { usePhysicsStore } from '../stores/physicsStore.js'
import { GEAR_RATIOS, gearSpecs, ratioOf } from '../utils/gearMotor.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useGearStore } from '../stores/gearStore.js'
import { isElectronicPart } from '../managers/attach.js'
import { connectPatches } from '../managers/surfaceAttach.js'
import { useAssetStore } from '../stores/assetStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { objectManager } from '../managers/ObjectManager.js'
import { surfaceMountManager } from '../managers/SurfaceMountManager.js'
import { r3, radToDeg, degToRad, snapRotationToAxes } from '../utils/helpers.js'
import DimensionEditorPanel from './DimensionEditorPanel.jsx'
import ExtrudePanel from './ExtrudePanel.jsx'
import FilletPanel from './FilletPanel.jsx'
import { loadCSG } from '../utils/csgLib.js'
import { useUiStore } from '../stores/uiStore.js'
import Icon from './ui/IconClassic.jsx'
import Placeholder from './ui/Placeholder.jsx'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { FRONTS, FRONT_LABEL, resolveFront } from '../combat/robotFront.js'
import { frontIndicator } from '../managers/FrontIndicator.js'
import { comIndicator } from '../managers/ComIndicator.js'
import { ARMOR_MATERIALS, ARMOR_MATERIAL_KEYS, SIDES, SIDE_LABEL, deriveSide, armorMaterialOf } from '../combat/armorSides.js'
import { BUILD_MATERIALS, BUILD_MATERIAL_KEYS, materialPatch, materialSelectable } from '../combat/buildMaterials.js'
import WeaponTestPanel from './battle/WeaponTestPanel.jsx'
import WeaponScalePanel from './battle/WeaponScalePanel.jsx'
import { WHEEL_SIZES, WHEEL_TREADS, WHEEL_GEARS, wheelOf, isDrivePart } from '../combat/wheelSpec.js'
import { isWeaponType } from '../combat/weaponRegistry.js'
import { CRITICAL_KINDS } from '../combat/partRules.js'
const AUTO_CONTROLLER = /^(arduino|subo|esp32|microbit|attiny85)$/
const AUTO_MOTOR = /^(motor|motor_bo|motor_dc|motor_enc|servo_cr)$/
import { WHEEL_DEFAULTS, CASTER_DEFAULTS, WHEEL_TYRE_COLOR, wheelWorldRadius, wheelSpeedFactor } from '../utils/wheels.js'
import { STEPPER_WIRES, STEPPER_PLUG, MAX_RPM, buildStepperWiring } from '../utils/stepper.js'
import { ENC_PPR, pulsesPerWheelTurn } from '../utils/encoderMotor.js'
import { GRIP, GRIPPER_SERVOS, servoOf, padForceN, holdCapacityN, maxPayloadKg, angleForGap, FULL_SQUEEZE_CM } from '../utils/gripper.js'
import { SERVO_PRESETS } from '../managers/physics/robotics/ServoActuator.js'
import { PCA_ADDRESSES, PCA_CHANNELS, hex, addrOf, plugWires, boardWires, pcaWiring } from '../utils/pca9685.js'
import { isSupplyPinName, isGroundPinName } from '../stores/electronicsStore.js'
import { v4 as uuidv4 } from 'uuid'
import { PartProperties } from './PartControls.jsx'
import ShapeParams from './ShapeParams.jsx'
import { mirrorPatch } from '../utils/mirror.js'
import { canCarryMounts, mountCandidates, mountedOn, MOUNT_BLOCKER_TEXT } from '../utils/servoMount.js'

function Vec3Input({ label, value, onChange, onBlurSnapshot, step = 0.1 }) {
  const handleChange = (axis) => (e) => {
    const v = parseFloat(e.target.value)
    if (!isNaN(v)) onChange({ ...value, [axis]: v })
  }
  return (
    <div className="mb-3">
      <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">{label}</div>
      <div className="grid grid-cols-3 gap-1">
        {['x', 'y', 'z'].map((axis) => (
          <div key={axis} className="relative">
            <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-gray-500 uppercase">
              {axis}
            </span>
            <input
              type="number"
              value={r3(value[axis])}
              step={step}
              onBlur={onBlurSnapshot}
              onChange={handleChange(axis)}
              className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 pl-4 pr-1 py-1.5 focus:outline-none focus:border-indigo-500"
            />
          </div>
        ))}
      </div>
    </div>
  )
}

const MATERIAL_TYPES = ['standard', 'metallic', 'transparent']

// Emits an event the Viewport listens to for entering pick mode
export const attachPointEvents = new EventTarget()

function PatchDimInput({ label, value, onChange }) {
  const [local, setLocal] = useState(String(value.toFixed(3)))

  // Keep local in sync when store value changes externally (e.g. drag resize)
  useEffect(() => { setLocal(String(value.toFixed(3))) }, [value])

  const commit = () => {
    const v = parseFloat(local)
    if (!isNaN(v) && v > 0.01) onChange(v)
    else setLocal(String(value.toFixed(3)))
  }

  return (
    <div className="flex items-center gap-1">
      <span className="text-[9px] font-bold text-cyan-500 uppercase w-3 shrink-0">{label}</span>
      <input
        type="number"
        value={local}
        min="0.01"
        step="0.1"
        onChange={e => setLocal(e.target.value)}
        onBlur={commit}
        onKeyDown={e => e.key === 'Enter' && commit()}
        className="flex-1 bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1 focus:outline-none focus:border-cyan-500"
      />
    </div>
  )
}

function SurfacePatchPanel({ patches, canAttach, onAttach, onRemove, onUpdatePatch, objects }) {
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="text-[10px] text-cyan-400 uppercase tracking-wider font-semibold mb-1">
        ⬡ Surface Patches
      </div>
      {patches.map((p, i) => {
        const obj = objects.find(o => o.id === p.objectId)
        return (
          <div key={p.id} className="bg-gray-800/60 border border-cyan-700/40 rounded p-2">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] text-cyan-300 font-medium">
                Patch {i + 1} — <span className="text-gray-100">{obj?.name ?? '?'}</span>
              </span>
              <button
                onClick={() => onRemove(p.id)}
                className="text-[9px] text-red-400 hover:text-red-300 px-1"
              >
                ✕
              </button>
            </div>

            {/* Editable W / H */}
            <div className="grid grid-cols-2 gap-1.5 mb-1.5">
              <PatchDimInput
                label="W"
                value={p.width}
                onChange={w => onUpdatePatch(p.id, { width: w })}
              />
              <PatchDimInput
                label="H"
                value={p.height}
                onChange={h => onUpdatePatch(p.id, { height: h })}
              />
            </div>

            <div className="text-[9px] text-gray-500">
              Normal ({p.localNormal.x.toFixed(2)}, {p.localNormal.y.toFixed(2)}, {p.localNormal.z.toFixed(2)})
            </div>
          </div>
        )
      })}

      {canAttach && (
        <button
          onClick={onAttach}
          className="w-full py-2.5 mt-1 bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-semibold rounded transition-colors"
        >
          ⊕ Surface Attach — Align &amp; Bond
        </button>
      )}
      {patches.length === 1 && (
        <div className="text-[9px] text-gray-500 text-center mt-1">
          Select a patch on a second object to enable Surface Attach
        </div>
      )}
      {patches.length === 2 && !canAttach && (
        <div className="text-[9px] text-yellow-600 text-center mt-1">
          Both patches are on the same object
        </div>
      )}
    </div>
  )
}

// A titled block of the Design panel (ATTACH above EDIT, same panel — no tree).
function DesignSection({ title, children }) {
  return (
    <section className="px-4 py-4" style={{ borderBottom: '1px solid rgb(var(--g-700))' }}>
      <h3 className="text-[13px] font-semibold mb-3" style={{ color: 'rgb(var(--g-50))' }}>{title}</h3>
      {children}
    </section>
  )
}

// Parent → child at a glance. The selected object is outlined in orange; the
// arrow always points from the part that holds to the part that is held.
function RelationCard({ kind, parent, child, self }) {
  const box = (role, name) => {
    const mine = self === role
    return (
      <div className="rounded-lg px-2.5 py-1.5" style={mine
        ? { background: 'rgb(var(--a-600) / 0.12)', border: '1.5px solid rgb(var(--a-600))' }
        : { background: 'rgb(var(--g-800))', border: '1.5px solid rgb(var(--g-700) / 0.6)' }}>
        <div className="text-[9px] font-bold uppercase tracking-wider" style={{ color: mine ? 'rgb(var(--a-600))' : 'rgb(var(--g-500))' }}>
          {role === 'parent' ? 'Parent' : 'Child'}{mine ? ' · this object' : ''}
        </div>
        <div className="text-xs font-semibold truncate" style={{ color: 'rgb(var(--g-100))' }}>{name}</div>
      </div>
    )
  }
  return (
    <div className="mb-2">
      <div className="text-[9px] font-semibold uppercase tracking-wider mb-1" style={{ color: 'rgb(var(--g-400))' }}>{kind}</div>
      {box('parent', parent)}
      <div className="flex justify-center py-0.5 text-sm leading-none" style={{ color: 'rgb(var(--a-600))' }} aria-hidden="true">↓</div>
      {box('child', child)}
    </div>
  )
}

// ── Wheel / caster size controls ─────────────────────────────────────────────
function SizeRow({ label, value, min, max, step, onChange, onCommit, suffix }) {
  return (
    <div className="flex items-center gap-2 mb-1.5">
      <span className="text-[9px] text-gray-400 w-14 shrink-0">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(+e.target.value)} onPointerUp={onCommit}
        className="flex-1 accent-orange-500" />
      <span className="text-[10px] text-gray-100 w-10 text-right">{value.toFixed(1)}{suffix}</span>
    </div>
  )
}

function RoundPartControls({ obj, objects, attachedTo, update, snapshot }) {
  if (obj.type === 'wheel') {
    const d = obj.wheelDiameter ?? WHEEL_DEFAULTS.wheelDiameter
    const w = obj.wheelWidth ?? WHEEL_DEFAULTS.wheelWidth
    const factor = wheelSpeedFactor(wheelWorldRadius(obj))
    const mec = obj.wheelStyle === 'mecanum', hand = obj.rollerHand ?? 'A'
    return (
      <div className="mb-3 p-2 bg-gray-800/40 rounded border border-orange-700/30">
        <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-2 font-semibold">Wheel</div>
        <SizeRow label="Diameter" value={d} min={1} max={10} step={0.1} onChange={(v) => update({ wheelDiameter: v })} onCommit={snapshot} />
        <SizeRow label="Width"    value={w} min={0.3} max={4} step={0.1} onChange={(v) => update({ wheelWidth: v })} onCommit={snapshot} />
        {/* Plain tyre or mecanum rollers (utils/mecanum.js); a mecanum wheel comes in two hands. */}
        <div className="flex items-center gap-1 mb-1.5">
          <span className="text-[9px] text-gray-400 w-14 shrink-0">Type</span>
          {[['plain', 'Plain'], ['mecanum', 'Mecanum']].map(([v, label]) => (
            <button key={v} onClick={() => { if ((obj.wheelStyle ?? 'plain') !== v) { update(v === 'mecanum' ? { wheelStyle: 'mecanum', rollerHand: obj.rollerHand ?? 'A' } : { wheelStyle: undefined }); snapshot() } }}
              className={`flex-1 py-0.5 rounded text-[10px] font-semibold ${(obj.wheelStyle ?? 'plain') === v ? 'bg-indigo-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>{label}</button>
          ))}
        </div>
        {mec && (
          <>
            <div className="flex items-center gap-1 mb-1">
              <span className="text-[9px] text-gray-400 w-14 shrink-0">Rollers</span>
              {['A', 'B'].map((h) => (
                <button key={h} onClick={() => { if (hand !== h) { update({ rollerHand: h }); snapshot() } }}
                  className={`flex-1 py-0.5 rounded text-[10px] font-semibold ${hand === h ? 'bg-indigo-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>{h}</button>
              ))}
            </div>
            <div className="text-[9px] text-gray-400 mb-1.5">
              A mecanum robot needs two of each, in an X: <span className="text-gray-100 font-semibold">A</span> on front-left + rear-right,
              <span className="text-gray-100 font-semibold"> B</span> on front-right + rear-left. Mixed up, it can't drive sideways.
            </div>
          </>
        )}
        {/* The rim uses the normal Colour picker; the tyre has its own. */}
        <div className="flex items-center gap-2 mb-1.5">
          <span className="text-[9px] text-gray-400 w-14 shrink-0">{mec ? 'Rollers' : 'Tyre'}</span>
          <input type="color" value={obj.tyreColor ?? WHEEL_TYRE_COLOR}
            onChange={(e) => update({ tyreColor: e.target.value })} onBlur={snapshot}
            className="w-8 h-5 rounded border border-gray-700 bg-transparent cursor-pointer" title="Tyre colour (the rim uses the main Colour)" />
          <span className="text-[9px] text-gray-500">rim = Colour above</span>
        </div>
        <div className="text-[9px] text-gray-400 mt-1">
          Drive speed <span className="text-gray-100 font-semibold">×{factor.toFixed(2)}</span> vs the default wheel — a bigger wheel covers more ground per turn.
        </div>
        <div className={`text-[9px] mt-1 ${attachedTo ? 'text-green-500' : 'text-yellow-500/80'}`}>
          {attachedTo ? `✓ On ${attachedTo.name} — it sets that side's speed.` : '⚠ Not on a motor yet — use “Attach to …” below so it drives the robot.'}
        </div>
      </div>
    )
  }
  // Caster
  const H = obj.casterHeight ?? CASTER_DEFAULTS.casterHeight
  const B = obj.casterBall ?? CASTER_DEFAULTS.casterBall
  const wheels = objects.filter((o) => o.type === 'wheel' || o.modelKey === 'free_wheels')
  // Make the caster's bottom meet the lowest wheel's bottom, keeping its top
  // (where it meets the chassis) in place — so the chassis sits level.
  const levelWithWheels = () => {
    const me = objectManager.getMesh(obj.id)
    if (!me) return
    let bottom = Infinity
    for (const w of wheels) {
      const m = objectManager.getMesh(w.id)
      if (!m) continue
      m.updateMatrixWorld(true)
      const b = new THREE.Box3().setFromObject(m)
      if (!b.isEmpty()) bottom = Math.min(bottom, b.min.y)
    }
    me.updateMatrixWorld(true)
    const top = new THREE.Box3().setFromObject(me).max.y
    const worldH = top - bottom
    if (!isFinite(worldH) || worldH < 0.3) return
    const sy = Math.abs(obj.scale?.y ?? 1) || 1
    update({ casterHeight: +(worldH / sy).toFixed(3), position: { ...obj.position, y: obj.position.y + (top + bottom) / 2 - me.getWorldPosition(new THREE.Vector3()).y } })
    snapshot()
  }
  return (
    <div className="mb-3 p-2 bg-gray-800/40 rounded border border-orange-700/30">
      <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-2 font-semibold">Ball Caster</div>
      <SizeRow label="Height" value={H} min={0.4} max={6} step={0.1} onChange={(v) => update({ casterHeight: v })} onCommit={snapshot} />
      <SizeRow label="Ball ⌀"  value={B} min={0.2} max={3} step={0.1} onChange={(v) => update({ casterBall: v })} onCommit={snapshot} />
      <button
        onClick={levelWithWheels}
        disabled={wheels.length === 0}
        title={wheels.length ? 'Set the height so the ball touches the ground at the same level as the wheels (its top stays where it is)' : 'Add a wheel first'}
        className="w-full mt-1 py-1.5 rounded text-xs bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:hover:bg-indigo-600 text-white transition-colors"
      >
        Level with wheels
      </button>
      <div className="text-[9px] text-gray-500 mt-1">Mount it under the chassis, opposite the wheels. The ball shrinks automatically if it can't fit the height.</div>
    </div>
  )
}

// 28BYJ-48: one click plugs its 5-wire cable into a ULN2003's socket (real wire
// colours), the way the real plug only fits one way. utils/stepper.js has the logic.
function StepperControls({ obj, objects, snapshot }) {
  const connections = useElectronicsStore((s) => s.connections)
  const addWire     = useElectronicsStore((s) => s.addWireConnection)
  const removeWire  = useElectronicsStore((s) => s.removeWireConnection)
  const drivers = objects.filter((o) => o.type === 'uln2003')
  const mine = Object.entries(connections).filter(([, c]) =>
    STEPPER_WIRES.some((w) => c.fromPinId === `${obj.id}:${w}` || c.toPinId === `${obj.id}:${w}`))
  const plugged = buildStepperWiring(connections, objects)
  const into = drivers.find((d) => Object.values(plugged.outMap[d.id] ?? {}).some((l) => l.some((t) => t.id === obj.id)))
  const unplug = () => { for (const [id] of mine) removeWire(id) }
  const plug = (driver) => {
    unplug()
    for (const [out, wire, color] of STEPPER_PLUG) addWire(`${driver.id}:${out}`, `${obj.id}:${wire}`, uuidv4(), { color })
    snapshot()
  }
  return (
    <div className="mb-3 p-2 bg-gray-800/40 rounded border border-orange-700/30">
      <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-2 font-semibold">Stepper · 28BYJ-48</div>
      {into ? (
        <div className="text-[9px] text-green-500 mb-1.5">✓ Plugged into {into.name}{plugged.common.has(obj.id) ? '' : ' — ⚠ red common wire missing'}</div>
      ) : (
        <div className="text-[9px] text-yellow-500/80 mb-1.5">⚠ Not connected — it needs a ULN2003 driver.</div>
      )}
      {drivers.length === 0 && <div className="text-[9px] text-gray-400 mb-1">Add a ULN2003 from Electronics → Motor Drivers.</div>}
      {drivers.filter((d) => d !== into).map((d) => (
        <button key={d.id} onClick={() => plug(d)}
          className="w-full mb-1 py-1.5 rounded text-xs bg-indigo-600 hover:bg-indigo-700 text-white transition-colors">
          Plug into {d.name}
        </button>
      ))}
      {mine.length > 0 && (
        <button onClick={() => { unplug(); snapshot() }}
          className="w-full mb-1 py-1 rounded text-[11px] bg-gray-700 hover:bg-gray-600 text-gray-200 transition-colors">Unplug</button>
      )}
      <div className="text-[9px] text-gray-500 mt-1">
        2048 steps = one turn of the shaft, at most ~{MAX_RPM} RPM. Attach a part to the Stepper Shaft to turn it. In code: <span className="font-mono text-gray-300">Stepper s(2048, 8, 10, 9, 11);</span>
      </div>
    </div>
  )
}

// Servo gripper: which servo drives it (grip strength + speed), and what it can
// hold — every LOOSE part in the scene, judged at that part's width.
function GripperControls({ obj, objects, update, snapshot }) {
  const gravity = Math.abs(usePhysicsStore((s) => s.gravity) ?? 9.81)
  const servo = servoOf(obj)
  const loose = objects.filter((o) => o.loose)
  // a part's narrowest horizontal size (cm) is how wide the jaws must close on it
  const widthOf = (o) => {
    const m = objectManager.getMesh(o.id)
    if (!m) return null
    const b = new THREE.Box3().setFromObject(m)
    return b.isEmpty() ? null : Math.min(b.max.x - b.min.x, b.max.z - b.min.z)
  }
  const pick = (v) => { if (v !== servo) { update({ gripServo: v }); snapshot() } }
  const padN = padForceN(servo, GRIP.maxGap / 2)
  return (
    <div className="mb-3 p-2 bg-gray-800/40 rounded border border-orange-700/30">
      <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-2 font-semibold">Gripper</div>
      <div className="grid grid-cols-3 gap-1 mb-2">
        {GRIPPER_SERVOS.map((v) => (
          <button key={v} onClick={() => pick(v)}
            className={`py-1 rounded text-[11px] font-semibold transition-colors ${v === servo ? 'bg-indigo-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>
            {v.toUpperCase()}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-2 text-[10px] mb-1.5">
        <span className="text-gray-400">Servo</span><span className="text-gray-100 font-semibold text-right">{SERVO_PRESETS[servo].label.split('(')[1]?.replace(')', '')}</span>
        <span className="text-gray-400">Opening</span><span className="text-gray-100 font-semibold text-right">0 – {GRIP.maxGap.toFixed(1)} cm</span>
        <span className="text-gray-400">Squeeze (each pad)</span><span className="text-gray-100 font-semibold text-right">{padN.toFixed(1)} N</span>
        <span className="text-gray-400">Holds up to</span><span className="text-gray-100 font-semibold text-right">{(holdCapacityN(padN) / gravity).toFixed(2)} kg</span>
      </div>
      <div className="text-[9px] text-gray-400 border-t border-gray-700/60 pt-1.5">
        {loose.length === 0
          ? <span className="text-yellow-500/80">⚠ No loose parts. Select the part to pick up and tick “Loose object”.</span>
          : loose.map((o) => {
              const w = widthOf(o), kg = effectiveMass(o)
              const fits = w != null && w <= GRIP.maxGap
              const ok = fits && maxPayloadKg(servo, w, gravity) >= kg
              return (
                <div key={o.id} className="flex justify-between gap-2">
                  <span className="truncate text-gray-300">{o.name} · {kg < 1 ? `${Math.round(kg * 1000)} g` : `${kg.toFixed(2)} kg`}{w != null ? ` · ${w.toFixed(1)} cm` : ''}</span>
                  <span className={ok ? 'text-green-500' : 'text-red-400'}>
                    {!fits ? 'too wide' : ok ? `✓ close to ≥ ${Math.min(180, angleForGap(w) + Math.round(FULL_SQUEEZE_CM * 180 / GRIP.maxGap))}°` : '✕ too heavy'}
                  </span>
                </div>
              )
            })}
      </div>
      <div className="text-[9px] text-gray-500 mt-1.5">
        In code it is a servo: <span className="font-mono text-gray-300">claw.write(0)</span> opens fully, <span className="font-mono text-gray-300">claw.write(180)</span> closes. Close a little past the part so the servo squeezes. Mount it on an arm servo's horn to lift what it holds.
      </div>
    </div>
  )
}

// A part a gripper can pick up: not part of the robot (it doesn't ride along or
// count toward the robot's weight) and not a wall — a loose thing on the table.
function LooseToggle({ obj, update, snapshot }) {
  return (
    <label className="mb-3 flex items-start gap-2 p-2 bg-gray-800/40 rounded border border-gray-700/50 cursor-pointer">
      <input type="checkbox" className="mt-0.5" checked={!!obj.loose}
        onChange={(e) => { update({ loose: e.target.checked || undefined }); snapshot() }} />
      <span className="text-[10px] text-gray-300">
        <span className="font-semibold text-gray-100">Loose object</span> — not part of the robot. A gripper can pick it up; the robot doesn't collide with it.
      </span>
    </label>
  )
}

// PCA9685: address jumpers, one-click header wiring to the board, and servo
// leads plugged onto channels (three wires each, like the real 3-pin header).
// The bus/power checks are the simulator's own (utils/pca9685.js).
const PCA_BOARDS = new Set(['arduino', 'esp32', 'subo'])
function PcaControls({ obj, objects, update, snapshot }) {
  const connections = useElectronicsStore((s) => s.connections)
  const addWire     = useElectronicsStore((s) => s.addWireConnection)
  const removeWire  = useElectronicsStore((s) => s.removeWireConnection)
  const w = pcaWiring(connections, objects, { isSupply: isSupplyPinName, isGround: isGroundPinName })[obj.id]
  const boards = objects.filter((o) => PCA_BOARDS.has(o.type))
  const servos = objects.filter((o) => o.type === 'servo' || o.type === 'servo_cr' || o.type === 'gripper')
  const onCh = new Map()                                  // servoId → channel on THIS board
  for (const [ch, ids] of Object.entries(w?.channels ?? {})) for (const id of ids) onCh.set(id, Number(ch))
  const used = new Set(onCh.values())
  const free = Array.from({ length: PCA_CHANNELS }, (_, i) => i).filter((i) => !used.has(i))
  const [pick, setPick] = useState('')
  const wiresOf = (servoId) => Object.entries(connections).filter(([, c]) =>
    [c.fromPinId, c.toPinId].some((p) => p.startsWith(`${servoId}:`)) && [c.fromPinId, c.toPinId].some((p) => p.startsWith(`${obj.id}:`)))
  const unplug = (servoId) => { for (const [id] of wiresOf(servoId)) removeWire(id) }
  const plug = (servoId, ch) => {
    // a servo lead fits one header: take it off its old board pin / channel first
    for (const [id, c] of Object.entries(connections))
      if ([`${servoId}:SIGNAL`, `${servoId}:VCC`, `${servoId}:GND`].some((p) => c.fromPinId === p || c.toPinId === p)) removeWire(id)
    for (const [a, b, color] of plugWires(obj.id, ch, servoId)) addWire(a, b, uuidv4(), { color })
    snapshot()
  }
  const connectBoard = (board) => {
    for (const [a, b, color] of boardWires(obj.id, board))
      if (!Object.values(connections).some((c) => (c.fromPinId === a && c.toPinId === b) || (c.fromPinId === b && c.toPinId === a)))
        addWire(a, b, uuidv4(), { color })
    snapshot()
  }
  const ok = w && w.sda && w.scl && w.logic
  const unplugged = servos.filter((sv) => !onCh.has(sv.id))
  const nameOf = (id) => objects.find((o) => o.id === id)?.name ?? id
  return (
    <div className="mb-3 p-2 bg-gray-800/40 rounded border border-orange-700/30">
      <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-2 font-semibold">Servo driver · PCA9685</div>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[10px] text-gray-400 w-16">I2C address</span>
        <select value={addrOf(obj)} onChange={(e) => { update({ i2cAddr: Number(e.target.value) }); snapshot() }}
          className="flex-1 bg-gray-900 border border-gray-700 rounded px-1.5 py-1 text-xs text-gray-100">
          {PCA_ADDRESSES.map((a) => (
            <option key={a} value={a}>{hex(a)}{a === 0x40 ? ' (default)' : `  · A${[0, 1, 2].filter((b) => (a - 0x40) & (1 << b)).join('+A')} bridged`}</option>
          ))}
        </select>
      </div>
      {ok ? (
        <div className="text-[9px] text-green-500 mb-1.5">✓ On the I2C bus and powered{w.rail ? '' : ' — ⚠ V+ (servo power) not connected'}</div>
      ) : (
        <div className="text-[9px] text-yellow-500/80 mb-1.5">
          ⚠ {w?.swapped ? 'SDA and SCL are swapped' : !(w?.sda && w?.scl) ? 'Not on the I2C bus (SDA / SCL)' : 'Chip has no power (VCC / GND)'}
        </div>
      )}
      {!ok && boards.map((b) => (
        <button key={b.id} onClick={() => connectBoard(b)}
          className="w-full mb-1 py-1.5 rounded text-xs bg-indigo-600 hover:bg-indigo-700 text-white transition-colors">
          Connect to {b.name}
        </button>
      ))}
      {!ok && boards.length === 0 && <div className="text-[9px] text-gray-400 mb-1">Add an Arduino (or ESP32) to control it.</div>}

      <div className="text-[10px] text-gray-400 mt-2 mb-1">Channels ({onCh.size}/{PCA_CHANNELS} used)</div>
      {[...onCh.entries()].sort((a, b) => a[1] - b[1]).map(([id, ch]) => (
        <div key={id} className="flex items-center gap-2 text-[11px] text-gray-200 py-0.5">
          <span className="font-mono text-orange-300 w-8">CH{ch}</span>
          <span className="flex-1 truncate">{nameOf(id)}</span>
          <button onClick={() => { unplug(id); snapshot() }} className="text-[10px] text-gray-400 hover:text-red-400">unplug</button>
        </div>
      ))}
      {unplugged.length > 0 && free.length > 0 && (
        <div className="flex items-center gap-1.5 mt-1.5">
          <select value={pick} onChange={(e) => setPick(e.target.value)}
            className="flex-1 min-w-0 bg-gray-900 border border-gray-700 rounded px-1.5 py-1 text-xs text-gray-100">
            <option value="">Plug a servo…</option>
            {unplugged.map((sv) => <option key={sv.id} value={sv.id}>{sv.name}</option>)}
          </select>
          <button disabled={!pick} onClick={() => { plug(pick, free[0]); setPick('') }}
            className="px-2 py-1 rounded text-xs bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white">→ CH{free[0]}</button>
        </div>
      )}
      {servos.length === 0 && <div className="text-[9px] text-gray-400 mt-1">Add servos from Electronics → Actuators, then plug them in here.</div>}
      <div className="text-[9px] text-gray-500 mt-2">
        Plugging a servo adds its three wires: SIGNAL → PWM<i>n</i>, VCC → V+, GND → GND. In code:{' '}
        <span className="font-mono text-gray-300">Adafruit_PWMServoDriver pwm{addrOf(obj) === 0x40 ? '' : `(${hex(addrOf(obj))})`};</span> then{' '}
        <span className="font-mono text-gray-300">pwm.setPWM(channel, 0, pulse);</span>
      </div>
    </div>
  )
}

// BO motor gearbox: the same motor behind 1:48 … 1:220 gears. Shows the
// speed/torque trade-off (utils/gearMotor.js).
function GearboxControls({ obj, update, snapshot }) {
  const ratio = ratioOf(obj)
  const spec = gearSpecs(ratio)
  const pick = (r) => { if (r !== ratio) { update({ gearRatio: r }); snapshot() } }
  return (
    <div className="mb-3 p-2 bg-gray-800/40 rounded border border-orange-700/30">
      <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-2 font-semibold">Gearbox</div>
      <div className="grid grid-cols-4 gap-1 mb-2">
        {GEAR_RATIOS.map(({ ratio: r }) => (
          <button key={r} onClick={() => pick(r)}
            className={`py-1 rounded text-[11px] font-semibold transition-colors ${r === ratio ? 'bg-indigo-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>
            1:{r}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-2 text-[10px] mb-1.5">
        <span className="text-gray-400">Speed (no load)</span><span className="text-gray-100 font-semibold text-right">{Math.round(spec.rpm)} RPM</span>
        <span className="text-gray-400">Stall torque</span><span className="text-gray-100 font-semibold text-right">{spec.stallKgCm.toFixed(1)} kg·cm</span>
      </div>
      {obj.type === 'motor_enc' && (
        <div className="text-[9px] text-gray-400 border-t border-gray-700/60 pt-1.5 mt-1.5">
          Encoder: {ENC_PPR} pulses per motor turn × 1:{ratio} = <span className="text-gray-100 font-semibold">{pulsesPerWheelTurn(ratio)}</span> per wheel turn
          (A rising edges; {pulsesPerWheelTurn(ratio) * 4} with 4× counting / the Encoder library).
        </div>
      )}
    </div>
  )
}

export default function PropertiesPanel() {
  const selectedId      = useSceneStore((s) => s.selectedId)
  const secondaryId     = useSceneStore((s) => s.secondaryId)
  const objects         = useSceneStore((s) => s.objects)
  const updateObject    = useSceneStore((s) => s.updateObject)
  const removeObject    = useSceneStore((s) => s.removeObject)
  const duplicateObject = useSceneStore((s) => s.duplicateObject)
  const insertObject    = useSceneStore((s) => s.insertObject)
  const markStandalone  = useSceneStore((s) => s.markStandalone)
  const toggleHole      = useSceneStore((s) => s.toggleHole)
  const groupSelected   = useSceneStore((s) => s.groupSelected)
  const deUnionMember   = useSceneStore((s) => s.deUnionMember)
  const deUnionAll      = useSceneStore((s) => s.deUnionAll)
  const [showDeunion, setShowDeunion] = useState(false)
  const surfaceToolActive = useUiStore((s) => s.surfaceToolActive)
  const { snapshot } = useHistory()

  const attachments     = useElectronicsStore((s) => s.attachments)
  const detachFromMotor = useElectronicsStore((s) => s.detachFromMotor)
  const attachToMotor   = useElectronicsStore((s) => s.attachToMotor)

  // Surface patch state
  const patches             = useSurfaceStore((s) => s.patches)
  const selectedPatchIds    = useSurfaceStore((s) => s.selectedIds)
  const removePatch         = useSurfaceStore((s) => s.removePatch)
  const updatePatch         = useSurfaceStore((s) => s.updatePatch)

  // Rigid bond state
  const bonds      = useRigidStore((s) => s.bonds)
  const addBond    = useRigidStore((s) => s.addBond)
  const removeBond = useRigidStore((s) => s.removeBond)
  const updateBond = useRigidStore((s) => s.updateBond)

  // Gear mesh pair state
  const meshPairs    = useGearStore(s => s.meshPairs)
  const addMeshPair  = useGearStore(s => s.addMeshPair)
  const removeMeshPair = useGearStore(s => s.removeMeshPair)

  const selectedPatches = selectedPatchIds.map(id => patches[id]).filter(Boolean)
  const canRigidAttach  = selectedPatches.length === 2 &&
    selectedPatches[0].objectId !== selectedPatches[1].objectId

  // Recursively propagate a parent-move to all bonded children (and their children).
  const cascadeBonds = (parentId, currentBonds) => {
    for (const [cid, r] of objectManager.cascadeBondDescendants(parentId, currentBonds)) updateObject(cid, r)
  }

  const handleRigidAttach = () => {
    if (connectPatches(...selectedPatches)) snapshot()
  }

  // Fix a servo/motor onto the selected part where it currently stands.
  const handleMountServo = (servoId) => {
    if (!selectedId) return
    const rel = objectManager.computeMountMatrix(selectedId, servoId)
    if (!rel) return
    addBond(selectedId, servoId, rel, undefined, undefined, { kind: 'mount' })
    snapshot()
  }

  const obj = objects.find((o) => o.id === selectedId) ?? null

  // Attachment info for the selected object
  const attachedMotorId = obj ? (attachments[obj.id] ?? null) : null
  const attachedMotor   = attachedMotorId ? objects.find(o => o.id === attachedMotorId) : null

  const MOTOR_TYPES  = ['motor', 'motor_bo', 'motor_dc', 'motor_enc']
  const SHAFT_TYPES  = ['motor', 'motor_bo', 'motor_dc', 'motor_enc', 'servo', 'servo_cr', 'stepper']
  const isMotor      = obj && MOTOR_TYPES.includes(obj.type)
  // Real parts (electronics, wheels, casters) are not shapes: no shape tools for them.
  const isPart = !!obj && (isElectronicPart(obj) || obj.type === 'wheel' || obj.type === 'caster' || obj.type === 'gripper')
  const isElectronics = obj && (SHAFT_TYPES.includes(obj.type) || obj.type === 'arduino' || obj.type === 'subo' || obj.type === 'led' || obj.type === 'uln2003' || obj.type === 'pca9685' || obj.type === 'gripper')

  // Secondary selection: shift-click on a motor or servo → direct Attach button
  const secondaryObj    = objects.find(o => o.id === secondaryId) ?? null
  const secondaryShaft  = secondaryObj && SHAFT_TYPES.includes(secondaryObj.type) ? secondaryObj : null

  // Whether this object can be attached to a motor/servo shaft
  const isAttachable = obj && !attachedMotor && (!isElectronics || obj.type === 'gripper')   // a claw mounts on an arm servo's horn

  // Scene-wide shaft targets (motors + servos that have a valid rotorGroup)
  const shaftTargets = objects.filter(o =>
    SHAFT_TYPES.includes(o.type) && objectManager.getMesh(o.id)?.userData.rotorGroup
  )
  const canAttach = isAttachable && !secondaryShaft && shaftTargets.length > 0

  // Helper: human-readable label for a shaft target
  const shaftLabel = (target) => (target?.type === 'servo' || target?.type === 'servo_cr') ? 'Servo Horn' : target?.type === 'stepper' ? 'Stepper Shaft' : 'Motor Shaft'

  // Rigid bonds involving the currently selected object
  const myBonds = obj
    ? Object.values(bonds).filter(b => b.parentId === obj.id || b.childId === obj.id)
    : []

  // Shaft picker state
  const [currentShaftName, setCurrentShaftName] = useState(null)
  useEffect(() => {
    if (!isMotor || !selectedId) { setCurrentShaftName(null); return }
    setCurrentShaftName(objectManager.getMesh(selectedId)?.userData.currentRotorName ?? null)
  }, [selectedId, isMotor])

  const handleSetShaft = (meshName) => {
    if (!selectedId) return
    objectManager.setMotorShaft(selectedId, meshName)
    setCurrentShaftName(meshName)
  }

  // Pre-attach: which shaft preset to snap to
  const [attachPreset, setAttachPreset] = useState('tip')
  const SHAFT_PRESETS = { tip: 3.0, mid: 2.2, base: 1.5 }

  // Pre-attach: which part of the object lands at the snap point
  // 'center' = object origin · 'front' = +X extremity · 'back' = -X extremity
  const [alignX, setAlignX] = useState('center')

  // Post-attach: local position within rotorGroup (X = along shaft, Y/Z = radial)
  const [shaftPos, setShaftPos] = useState({ x: 2.95, y: 0, z: 0 })

  // Which local axis the part spins about on this rotor — the presets turn it in
  // its mounting plane rather than about an arbitrary world axis.
  const rotorSpinAxis = attachedMotorId
    ? (objectManager.getMesh(attachedMotorId)?.userData.rotorAxis ?? 'y')
    : 'y'

  // Attachment alignment correction, in degrees about the part's own mount frame.
  const [attachRot, setAttachRot] = useState({ x: 0, y: 0, z: 0 })

  // Sync both from Three.js whenever the selected attached object changes
  useEffect(() => {
    if (attachedMotor && selectedId) {
      const pos = objectManager.getAttachedLocalPosition(selectedId)
      if (pos) setShaftPos({ x: r3(pos.x), y: r3(pos.y), z: r3(pos.z) })
      const rot = objectManager.getAttachAlign?.(selectedId)?.rot
      setAttachRot(rot ? { x: r3(rot.x), y: r3(rot.y), z: r3(rot.z) } : { x: 0, y: 0, z: 0 })
    }
  }, [selectedId, attachedMotor])

  // Position is shown as the ABSOLUTE local position (what the snap presets mean),
  // but stored as an offset from the mount base, so one "Reset" undoes both it and
  // the rotation, and neither can drift by being re-applied to itself.
  const applyAlign = (pos, rotDeg) => {
    const base = objectManager.getAttachBase(selectedId)
    if (!base) {          // pre-correction project: fall back to the direct move
      objectManager.updateAttachedLocalPosition(selectedId, pos.x, pos.y, pos.z)
      return
    }
    objectManager.setAttachAlign(selectedId, {
      pos: { x: pos.x - base.position.x, y: pos.y - base.position.y, z: pos.z - base.position.z },
      rot: rotDeg,
    })
  }

  const handleShaftPosChange = (axis, val) => {
    if (isNaN(val)) return
    const next = { ...shaftPos, [axis]: val }
    setShaftPos(next)
    applyAlign(next, attachRot)
  }

  const handleShaftSnap = (x) => {
    const next = { x, y: 0, z: 0 }
    setShaftPos(next)
    applyAlign(next, attachRot)
    snapshot()
  }

  // Live while typing/dragging; one history entry when the edit is committed, so
  // a drag through 45 values does not leave 45 undo steps.
  const handleAttachRotChange = (axis, val) => {
    if (isNaN(val)) return
    const next = { ...attachRot, [axis]: val }
    setAttachRot(next)
    applyAlign(shaftPos, next)
  }

  const handleAttachRotPreset = (axis, deg) => {
    const next = { ...attachRot, [axis]: ((attachRot[axis] + deg) % 360 + 360) % 360 }
    setAttachRot(next)
    applyAlign(shaftPos, next)
    snapshot()
  }

  const handleResetAlign = () => {
    const base = objectManager.getAttachBase(selectedId)
    objectManager.setAttachAlign(selectedId, null)
    setAttachRot({ x: 0, y: 0, z: 0 })
    if (base) setShaftPos({ x: r3(base.position.x), y: r3(base.position.y), z: r3(base.position.z) })
    snapshot()
  }

  const update = useCallback(
    (updates) => {
      if (!selectedId) return
      // Text words / size / thickness: the letters keep standing where they were.
      if ('textContent' in updates || 'textSize' in updates || 'textHeight' in updates) {
        reshapeKeepingBase(selectedId, updates)
        return
      }
      // A part attached to another: a typed position / turn moves the whole
      // welded assembly (the joint never opens — only Split parts them).
      if ((updates.position || updates.rotation) && !updates.scale && isBondChild(selectedId)) {
        const cur = objects.find(o => o.id === selectedId)
        const { position, rotation, ...rest } = updates
        const pos = position ?? cur?.position, rot = rotation ?? cur?.rotation
        if (pos && rot && moveAssemblyTo(selectedId, pos, new THREE.Quaternion().setFromEuler(new THREE.Euler(rot.x, rot.y, rot.z)))) {
          if (Object.keys(rest).length) updateObject(selectedId, rest)
          keepAboveFloor(selectedId)
          return
        }
      }
      // A typed size on a part of an imported weapon: the whole weapon resizes.
      if (updates.scale && resizeWeaponFromScale(selectedId, updates.scale)) return
      // A typed size: parts attached to it stay touching it.
      const bondSnap = updates.scale ? beginBondResize(selectedId) : null
      updateObject(selectedId, updates)
      if (bondSnap) {
        const m = objectManager.getMesh(selectedId)
        const o = useSceneStore.getState().objects.find(x => x.id === selectedId)
        if (m && o) {
          m.position.set(o.position.x, o.position.y, o.position.z)
          m.rotation.set(o.rotation.x, o.rotation.y, o.rotation.z)
          m.scale.set(o.scale.x, o.scale.y, o.scale.z)
          m.updateMatrixWorld(true)
        }
        refitBondResize(bondSnap)
      }
      if ((updates.position || updates.rotation) && !bondSnap) {
        const mesh = objectManager.getMesh(selectedId)
        const live = mesh && !objectManager.attachedObjects.has(selectedId)
        const cur  = objects.find(o => o.id === selectedId)
        // The untouched half of the pose comes from what's rendered (a bonded
        // part follows its parent on screen), never an older store copy.
        const pos  = updates.position ?? (live ? { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z } : cur?.position)
        const rot  = updates.rotation ?? (live ? { x: mesh.rotation.x, y: mesh.rotation.y, z: mesh.rotation.z } : cur?.rotation)
        // Keep bond relativeMatrix in sync when the bonded child is repositioned
        const childBond = Object.values(bonds).find(b => b.childId === selectedId)
        if (childBond && pos && rot) {
          const relMat = objectManager.computeChildRelativeMatrix(childBond.parentId, pos, rot)
          if (relMat) updateBond(childBond.id, { relativeMatrix: relMat })
        }
        // …and carry everything bonded below it (mesh + store together).
        if (live && pos && rot) {
          mesh.position.set(pos.x, pos.y, pos.z)
          mesh.rotation.set(rot.x, rot.y, rot.z)
          if (!updates.position || !updates.rotation) updateObject(selectedId, { position: pos, rotation: rot })
          for (const [cid, r] of objectManager.cascadeBondDescendants(selectedId, bonds)) updateObject(cid, r)
        }
      }
      // Typed position / turn / size can't put the part under the grid.
      if (updates.position || updates.rotation || updates.scale) keepAboveFloor(selectedId)
    },
    [selectedId, updateObject, bonds, objects, updateBond]
  )

  const handleRotate90OnSurface = (bond, deg = 90) => {
    if (!obj) return
    const result = objectManager.rotateBondedObjectOnSurface(obj.id, bond, deg)
    if (!result) return
    updateObject(obj.id, { position: result.position, rotation: result.rotation })
    updateBond(bond.id, { relativeMatrix: result.relativeMatrix })
    // Move any children bonded to obj so they follow it after rotation
    cascadeBonds(obj.id, bonds)
    snapshot()
  }

  const handleDelete = () => {
    removeObject(selectedId)
    snapshot()
  }

  const handleDuplicate = () => {
    duplicateObject(selectedId)
    snapshot()
  }

  const handleDetach = () => {
    if (!selectedId) return
    const worldPos = objectManager.detachMeshFromRotor(selectedId)
    detachFromMotor(selectedId)
    markStandalone(selectedId)   // prevent this object from re-joining the drive group
    if (worldPos) {
      updateObject(selectedId, {
        position: { x: worldPos.x, y: worldPos.y, z: worldPos.z },
        rotation: { x: 0, y: 0, z: 0 },
      })
    }
  }

  const handleAttachToMotor = (motorId) => {
    if (!selectedId || !motorId) return
    const snapX = SHAFT_PRESETS[attachPreset]
    const success = objectManager.attachMeshToRotor(selectedId, motorId, snapX, alignX)
    if (success) {
      attachToMotor(selectedId, motorId)
      // Read back actual position (bbox alignment may have shifted it)
      const pos = objectManager.getAttachedLocalPosition(selectedId)
      setShaftPos(pos ? { x: r3(pos.x), y: r3(pos.y), z: r3(pos.z) } : { x: snapX, y: 0, z: 0 })
      snapshot()
    }
  }

  // ── Surface patch panel (shown whenever patches are selected, regardless of object) ──
  if (!obj && selectedPatches.length === 0) {
    return (
      <Placeholder title="Nothing selected">Click a shape or part in the scene to change its size, colour and position here.</Placeholder>
    )
  }

  const handleRemovePatch = (id) => { removePatch(id); snapshot() }

  if (!obj && selectedPatches.length > 0) {
    return <SurfacePatchPanel patches={selectedPatches} canAttach={canRigidAttach} onAttach={handleRigidAttach} onRemove={handleRemovePatch} onUpdatePatch={updatePatch} objects={objects} />
  }

  const rotDeg = {
    x: radToDeg(obj.rotation.x),
    y: radToDeg(obj.rotation.y),
    z: radToDeg(obj.rotation.z),
  }

  return (
    <div className="flex flex-col">
      {/* Servo mounts — fix any number of servos/motors onto this part */}
      {!isPart && canCarryMounts(obj) && (() => {
        const bondList   = Object.values(bonds)
        const candidates = mountCandidates(obj, objects, bondList, attachments)
        const mounted    = mountedOn(obj.id, objects, bondList)
        return (
          <div className="m-3 ui-card p-2.5" data-tour="servo-mounts">
            <div className="text-[10px] text-orange-400 uppercase tracking-wider font-semibold mb-1">
              ⚙ Mount servos here {mounted.length > 0 && <span className="text-gray-400 normal-case">· {mounted.length} mounted</span>}
            </div>
            <div className="text-[9px] text-gray-500 mb-1.5">
              Place a servo where it should sit, then mount it: it stays fixed to {obj.name} and moves with it. A part can carry any number of servos.
            </div>
            {candidates.length === 0 ? (
              <div className="text-[9px] text-gray-500">{mounted.length ? 'Every servo in the scene is placed.' : 'Add a servo from Electronics first.'}</div>
            ) : (
              <div className="flex flex-col gap-1 max-h-48 overflow-y-auto">
                {candidates.map(({ servo, blocker }) => (
                  <button
                    key={servo.id}
                    disabled={!!blocker}
                    title={blocker ? `${servo.name}: ${MOUNT_BLOCKER_TEXT[blocker] ?? blocker}` : `Fix ${servo.name} to ${obj.name}`}
                    onClick={() => handleMountServo(servo.id)}
                    className="ui-btn w-full !justify-start text-left disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <span className="truncate">+ {servo.name}</span>
                    {blocker && <span className="ml-auto pl-2 shrink-0 text-[9px] text-gray-500">{MOUNT_BLOCKER_TEXT[blocker] ?? ''}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })()}

      {/* ════════ EDIT ════════ */}
      <DesignSection title={isPart ? 'Part settings' : 'Shape'}>
      {/* Transform — hidden while attached (position is managed by Three.js parenting).
          Electronics and wheels are not shapes: no rotation numbers / straighten. */}
      {!attachedMotor && !isPart && (
        <>
          <Vec3Input
            label="Rotation (°)"
            value={rotDeg}
            step={1}
            onBlurSnapshot={snapshot}
            onChange={(v) =>
              update({
                rotation: { x: degToRad(v.x), y: degToRad(v.y), z: degToRad(v.z) },
              })
            }
          />
          <div className="-mt-1 mb-3">
            <button
              onClick={() => {
                const snapped = snapRotationToAxes(obj.rotation)
                update({ rotation: snapped })
                const mesh = objectManager.getMesh(obj.id)
                if (mesh) mesh.rotation.set(snapped.x, snapped.y, snapped.z)
                snapshot()
              }}
              title="Round each rotation axis to the nearest 0°/90°/180°/270° so the shape is perfectly grid-aligned"
              className="ui-btn w-full"
            >
              Straighten rotation
            </button>
          </div>
        </>
      )}

      {/* Wheel / caster parameters (sizes live on the object; utils/wheels.js) */}
      {(obj.type === 'wheel' || obj.type === 'caster') && (
        <RoundPartControls obj={obj} objects={objects} attachedTo={objects.find(o => o.id === attachments[obj.id])} update={update} snapshot={snapshot} />
      )}
      <PartProperties obj={obj} update={update} snapshot={snapshot} />
      <ShapeParams obj={obj} update={update} snapshot={snapshot} />
      {obj.type === 'stepper' && <StepperControls obj={obj} objects={objects} snapshot={snapshot} />}
      {obj.type === 'pca9685' && <PcaControls obj={obj} objects={objects} update={update} snapshot={snapshot} />}
      {obj.type === 'gripper' && <GripperControls obj={obj} objects={objects} update={update} snapshot={snapshot} />}
      {!isElectronics && !attachedMotor && <LooseToggle obj={obj} update={update} snapshot={snapshot} />}
      {(obj.type === 'motor_bo' || obj.type === 'motor_enc') && <GearboxControls obj={obj} update={update} snapshot={snapshot} />}

      {/* Gear parameters — only for gear objects */}
      {obj.type === 'gear' && (() => {
        const teeth     = obj.teeth     ?? 12
        const gearMod   = obj.module    ?? 0.25
        const faceWidth = obj.faceWidth ?? 0.5
        const bore      = obj.bore      ?? 0
        const pitchR    = (teeth * gearMod) / 2
        const myPairs   = meshPairs.filter(p => p.gearAId === selectedId || p.gearBId === selectedId)
        const meshedIds = new Set(myPairs.map(p => p.gearAId === selectedId ? p.gearBId : p.gearAId))
        const otherGears = objects.filter(o => o.type === 'gear' && o.id !== selectedId && !meshedIds.has(o.id))

        const rebuild = (t, m, fw, b) => {
          objectManager.rebuildGear(selectedId, { teeth: t, module: m, faceWidth: fw, bore: b })
        }

        return (
          <div className="mb-3 p-2 bg-gray-800/40 rounded border border-orange-700/30">
            <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-2 font-semibold">Gear</div>

            {/* Teeth */}
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[9px] text-gray-400 w-14 shrink-0">Teeth</span>
              <input type="range" min={6} max={48} step={1}
                value={teeth}
                onChange={e => { const v = +e.target.value; updateObject(selectedId, { teeth: v }); rebuild(v, gearMod, faceWidth, bore) }}
                className="flex-1 accent-orange-500"
              />
              <span className="text-[10px] text-gray-100 w-6 text-right">{teeth}</span>
            </div>

            {/* Module */}
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[9px] text-gray-400 w-14 shrink-0">Module</span>
              <input type="range" min={0.1} max={0.6} step={0.05}
                value={gearMod}
                onChange={e => { const v = +e.target.value; updateObject(selectedId, { module: v }); rebuild(teeth, v, faceWidth, bore) }}
                className="flex-1 accent-orange-500"
              />
              <span className="text-[10px] text-gray-100 w-8 text-right">{gearMod.toFixed(2)}</span>
            </div>

            {/* Face width */}
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-[9px] text-gray-400 w-14 shrink-0">Width</span>
              <input type="range" min={0.1} max={2.0} step={0.1}
                value={faceWidth}
                onChange={e => { const v = +e.target.value; updateObject(selectedId, { faceWidth: v }); rebuild(teeth, gearMod, v, bore) }}
                className="flex-1 accent-orange-500"
              />
              <span className="text-[10px] text-gray-100 w-8 text-right">{faceWidth.toFixed(1)}</span>
            </div>

            {/* Bore hole — 0 = solid (no hole), >0 = shaft hole as fraction of root radius */}
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[9px] text-gray-400 w-14 shrink-0">Bore</span>
              <input type="range" min={0} max={0.8} step={0.05}
                value={bore}
                onChange={e => { const v = +e.target.value; updateObject(selectedId, { bore: v }); rebuild(teeth, gearMod, faceWidth, v) }}
                className="flex-1 accent-orange-500"
              />
              <span className="text-[10px] text-gray-100 w-8 text-right">{bore === 0 ? 'none' : bore.toFixed(2)}</span>
            </div>

            <div className="text-[9px] text-gray-600 mb-2">
              Pitch ⌀ {(pitchR * 2).toFixed(2)} u · {teeth} teeth
            </div>

            {/* Gear mesh pairs */}
            <div className="text-[9px] text-gray-400 mb-1">Meshed with</div>
            {myPairs.length === 0 && (
              <div className="text-[9px] text-gray-600 mb-1 italic">No connections</div>
            )}
            {myPairs.map(pair => {
              const otherId  = pair.gearAId === selectedId ? pair.gearBId : pair.gearAId
              const otherObj = objects.find(o => o.id === otherId)
              const ratio    = ((otherObj?.teeth ?? 12) / teeth).toFixed(2)
              return (
                <div key={pair.id}
                  className="flex items-center gap-1 mb-1 bg-gray-900/60 rounded px-2 py-1 text-[9px]"
                >
                  <span className="text-orange-700 flex-1 truncate">{otherObj?.name ?? 'Deleted'}</span>
                  <span className="text-gray-500">×{ratio}</span>
                  <button onClick={() => removeMeshPair(pair.id)}
                    className="text-red-500 hover:text-red-400 ml-1 text-[11px] leading-none"
                  >×</button>
                </div>
              )
            })}

            {otherGears.length > 0 && (
              <select
                onChange={e => { if (e.target.value) { addMeshPair(selectedId, e.target.value); e.target.value = '' } }}
                defaultValue=""
                className="w-full mt-1 bg-gray-900 border border-orange-700/40 rounded text-[9px] text-gray-300 px-2 py-1 focus:outline-none cursor-pointer"
              >
                <option value="">+ Mesh with…</option>
                {otherGears.map(g => (
                  <option key={g.id} value={g.id}>{g.name} ({g.teeth ?? 12}t)</option>
                ))}
              </select>
            )}
          </div>
        )
      })()}

      {/* ── Fillet / Chamfer — only for box and rectprism ───────────────────── */}
      {!isElectronics && (obj.type === 'box' || obj.type === 'rectprism') && (() => {
        const maxR = obj.type === 'rectprism' ? 0.70 : 0.95
        const curR = obj.fillet ?? 0
        const isChamfer = (obj.filletSegments ?? 3) === 1
        const isPartial = obj.filletMode === 'partial'
        const axis      = obj.filletAxis ?? 'z'
        const corners   = obj.filletCorners ?? [true, true, true, true]

        // Toggle one corner of the cross-section (an edge running along `axis`)
        const toggleCorner = (i) => {
          const next = corners.slice()
          next[i] = !next[i]
          update({ fillet: curR > 0 ? curR : 0.3, filletCorners: next })
          snapshot()
        }
        // 2×2 grid → corner index. mask order is [BL, BR, TR, TL].
        const gridOrder = [3, 2, 0, 1] // TL, TR, BL, BR (visual top-down)

        return (
          <div className="mb-3">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1.5">Edge Style</div>

            {/* Fillet vs Chamfer type selector */}
            <div className="flex gap-1 mb-2">
              {[
                { label: 'Fillet', segs: 3, active: !isChamfer },
                { label: 'Chamfer', segs: 1, active: isChamfer },
              ].map(({ label, segs, active }) => (
                <button
                  key={label}
                  onClick={() => { update({ filletSegments: segs }); snapshot() }}
                  className={`flex-1 py-1 rounded text-[10px] uppercase font-semibold border transition-colors ${
                    active
                      ? segs === 1
                        ? 'bg-orange-700/60 border-orange-500 text-white'
                        : 'bg-indigo-700/60 border-indigo-500 text-white'
                      : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700'
                  }`}
                >{label}</button>
              ))}
            </div>

            {/* All edges vs Selected edges */}
            <div className="flex gap-1 mb-2">
              {[
                { label: 'All Edges', partial: false },
                { label: 'Pick Edges', partial: true },
              ].map(({ label, partial }) => (
                <button
                  key={label}
                  onClick={() => { update({ filletMode: partial ? 'partial' : 'all' }); snapshot() }}
                  className={`flex-1 py-1 rounded text-[10px] font-semibold border transition-colors ${
                    isPartial === partial
                      ? 'bg-teal-700/60 border-teal-500 text-white'
                      : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700'
                  }`}
                >{label}</button>
              ))}
            </div>

            {/* Per-edge picker (partial mode) */}
            {isPartial && (
              <div className="mb-2 p-2 rounded bg-gray-800/50 border border-teal-700/30">
                <div className="text-[9px] text-gray-400 mb-1">Edges run along</div>
                <div className="flex gap-1 mb-2">
                  {['x', 'y', 'z'].map(a => (
                    <button
                      key={a}
                      onClick={() => { update({ filletAxis: a }); snapshot() }}
                      className={`flex-1 py-1 rounded text-[10px] uppercase font-semibold border transition-colors ${
                        axis === a
                          ? 'bg-teal-700/60 border-teal-500 text-white'
                          : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700'
                      }`}
                    >{a}</button>
                  ))}
                </div>
                <div className="text-[9px] text-gray-400 mb-1">Tap an edge to round it</div>
                {/* 2×2 corner grid — each cell is one of the 4 edges parallel to the axis */}
                <div className="grid grid-cols-2 gap-1 w-24 mx-auto mb-1">
                  {gridOrder.map(i => (
                    <button
                      key={i}
                      onClick={() => toggleCorner(i)}
                      className={`aspect-square rounded border-2 transition-colors flex items-center justify-center text-[14px] ${
                        corners[i]
                          ? 'bg-teal-600/50 border-teal-400 text-teal-700'
                          : 'bg-gray-900 border-gray-600 text-gray-600 hover:border-gray-400'
                      }`}
                      title={corners[i] ? 'Rounded — click to sharpen' : 'Sharp — click to round'}
                    >{corners[i] ? '◜' : '└'}</button>
                  ))}
                </div>
                <div className="flex gap-1">
                  <button
                    onClick={() => { update({ filletCorners: [true, true, true, true] }); snapshot() }}
                    className="flex-1 py-0.5 text-[9px] rounded bg-gray-800 border border-gray-600/50 text-gray-400 hover:text-slate-900"
                  >All 4</button>
                  <button
                    onClick={() => { update({ filletCorners: [false, false, false, false] }); snapshot() }}
                    className="flex-1 py-0.5 text-[9px] rounded bg-gray-800 border border-gray-600/50 text-gray-400 hover:text-slate-900"
                  >None</button>
                </div>
                <div className="text-[9px] text-gray-600 mt-1">
                  One cell = one edge · two adjacent = one side
                </div>
              </div>
            )}

            {/* Radius slider */}
            <input
              type="range"
              min={0}
              max={maxR}
              step={0.01}
              value={curR}
              onChange={e => update({ fillet: parseFloat(e.target.value) })}
              onMouseUp={snapshot}
              className="w-full mb-1.5 cursor-pointer accent-indigo-500"
              style={{ height: '4px' }}
            />

            {/* Numeric input + reset */}
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                max={maxR}
                step={0.01}
                value={curR}
                onChange={e => {
                  const v = parseFloat(e.target.value)
                  if (!isNaN(v)) update({ fillet: Math.max(0, Math.min(maxR, v)) })
                }}
                onBlur={snapshot}
                className="flex-1 bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1 focus:outline-none focus:border-indigo-500"
              />
              <span className="text-[9px] text-gray-500 shrink-0">r</span>
              {curR > 0 && (
                <button
                  onClick={() => { update({ fillet: 0 }); snapshot() }}
                  title="Remove fillet"
                  className="shrink-0 text-[9px] text-gray-500 hover:text-red-400 px-1.5 py-0.5 rounded hover:bg-red-900/30 transition-colors"
                >✕</button>
              )}
            </div>
            <div className="text-[9px] text-gray-600 mt-1">
              {isPartial
                ? (isChamfer ? 'Chamfer — only the picked edges are cut' : 'Fillet — only the picked edges are rounded')
                : (isChamfer ? 'Chamfer — flat angled cut on every edge' : 'Fillet — smooth round on every edge')}
            </div>
          </div>
        )
      })()}

      {/* Bend / Deform — only for primitive geometry */}
      {!isElectronics && !isPart && obj.type !== 'csg' && (
        <div className="mb-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1.5">Bend</div>
          {/* Axis selector */}
          <div className="flex gap-1 mb-2">
            {['x', 'y', 'z'].map(axis => (
              <button
                key={axis}
                onClick={() => {
                  const angle = obj.deform?.bend ?? 0
                  update({ deform: { bend: angle, bendAxis: axis } })
                  objectManager.setBend(obj.id, angle, axis)
                }}
                className={`flex-1 py-1 rounded text-[10px] uppercase font-semibold border transition-colors ${
                  (obj.deform?.bendAxis ?? 'y') === axis
                    ? 'bg-purple-700/60 border-purple-500 text-white'
                    : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700'
                }`}
              >
                {axis}
              </button>
            ))}
          </div>
          {/* Angle slider */}
          <input
            type="range"
            min={-180}
            max={180}
            step={1}
            value={obj.deform?.bend ?? 0}
            onChange={e => {
              const angle = parseFloat(e.target.value)
              const axis  = obj.deform?.bendAxis ?? 'y'
              update({ deform: { bend: angle, bendAxis: axis } })
              objectManager.setBend(obj.id, angle, axis)
            }}
            onMouseUp={snapshot}
            className="w-full mb-1.5 cursor-pointer accent-purple-500"
            style={{ height: '4px' }}
          />
          {/* Numeric input + reset */}
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min={-180}
              max={180}
              step={1}
              value={obj.deform?.bend ?? 0}
              onChange={e => {
                const angle = parseFloat(e.target.value)
                if (!isNaN(angle)) {
                  const axis = obj.deform?.bendAxis ?? 'y'
                  update({ deform: { bend: angle, bendAxis: axis } })
                  objectManager.setBend(obj.id, angle, axis)
                }
              }}
              onBlur={snapshot}
              className="flex-1 bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1 focus:outline-none focus:border-purple-500"
            />
            <span className="text-[9px] text-gray-500 shrink-0">°</span>
            {(obj.deform?.bend ?? 0) !== 0 && (
              <button
                onClick={() => {
                  const axis = obj.deform?.bendAxis ?? 'y'
                  update({ deform: { bend: 0, bendAxis: axis } })
                  objectManager.setBend(obj.id, 0, axis)
                  snapshot()
                }}
                title="Reset bend to straight"
                className="shrink-0 text-[9px] text-gray-500 hover:text-red-400 px-1.5 py-0.5 rounded hover:bg-red-900/30 transition-colors"
              >
                ✕
              </button>
            )}
          </div>
          <div className="text-[9px] text-gray-600 mt-1">
            Axis = which direction the object extends · angle = total arc
          </div>
        </div>
      )}

      {/* ── Robot front (which side drives forward / faces the enemy) ─────────── */}
      {(() => {
        // Whichever of its parts is picked, it is the whole robot's front.
        const asm = buildAssemblies().find(a => a.memberIds.includes(selectedId))
        if (!asm || (asm.memberIds.length < 2 && obj.front === undefined)) return null
        const { front, auto } = resolveFront(asm.rootId)
        return (
          <div className="mb-3" data-testid="robot-front">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1.5">Robot front{auto && <span className="normal-case tracking-normal text-gray-500"> · auto (from weapons) — click to set</span>}</div>
            <div className="flex gap-1">
              {FRONTS.map(f => (
                <button key={f} data-testid={`robot-front-${f}`}
                  onClick={() => { updateObject(asm.rootId, { front: f }); frontIndicator.flash(asm.rootId); snapshot() }}
                  title={`The robot's ${FRONT_LABEL[f]} side (its own axis) is the nose: it drives forward and faces the enemy in Battle`}
                  className={`flex-1 py-1 rounded text-[11px] font-semibold border transition-colors ${front === f ? 'bg-cyan-700/60 border-cyan-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900'}`}>
                  {FRONT_LABEL[f]}
                </button>
              ))}
            </div>
            <div className="text-[10px] text-gray-500 mt-1 leading-snug">The cyan arrow shows the nose. It follows the robot when you rotate it; weapons aim along their own barrels.</div>
          </div>
        )
      })()}

      {/* ── Battle: can this attached part be shot off? (author metadata) ─────── */}
      {Object.values(bonds).some(b => b.childId === selectedId) && (
        <label className="mb-3 flex items-center gap-2 text-[11px] text-gray-300 cursor-pointer select-none" data-testid="part-breakable"
          title="In Battle, an attached part whose mount takes enough damage breaks off and falls. Untick to make this part's mount unbreakable (it still takes marks and loses function).">
          <input type="checkbox" checked={obj.breakable !== false}
            onChange={(e) => { updateObject(selectedId, { breakable: e.target.checked ? undefined : false }); snapshot() }} />
          Breakable in battle
          <span className="text-[10px] text-gray-500">— can be shot off its mount</span>
        </label>
      )}

      {/* ── Battle: armour plating ───────────────────────────────────────────── */}
      {/* What a part is MADE OF decides both what it weighs and what it stops.
          The side is read from where the part actually sits on the robot, so
          bolting a plate on the nose protects the nose — override only when the
          geometry is genuinely ambiguous. */}
      {/* Imported weapons resize as one assembly, above the per-part controls
          so the whole-weapon action is found before the single-part one. */}
      <WeaponTestPanel selectedId={selectedId} />
      <WeaponScalePanel selectedId={selectedId} />

      {(() => {
        // What a part is MADE OF applies to EVERY structural part, not only to
        // plates on an assembly: it sets the part's weight, how much punishment
        // it takes and how well it stays bolted on. This used to be gated to
        // non-root parts of a 2+ part assembly and labelled "Armour plating",
        // which meant a single chassis could not be made of anything.
        // Components with a fixed physical definition are still excluded.
        if (!materialSelectable(obj.type)) return null
        const mat = armorMaterialOf(obj)
        // The armour SIDE only means something once the part is on a robot.
        const asm = buildAssemblies().find(a => a.memberIds.includes(selectedId))
        const plate = !!asm && asm.memberIds.length >= 2 && selectedId !== asm.rootId
        const auto = plate ? deriveSide(asm.rootId, selectedId) : null
        const chosen = SIDES.includes(obj.armorSide) ? obj.armorSide : null
        const setMat = (key) => {
          updateObject(selectedId, materialPatch(obj, key))
          comIndicator.update(); snapshot()
        }
        return (
          <div className="mb-3" data-testid="part-armor">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1.5">Made of</div>
            <div className="flex gap-1">
              <button onClick={() => setMat(null)} title="No material chosen — behaves as the default"
                className={`flex-1 py-1 rounded text-[11px] font-semibold border transition-colors ${!mat ? 'bg-gray-600 border-gray-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400'}`}>Default</button>
              {BUILD_MATERIAL_KEYS.map(k => (
                <button key={k} data-testid={`armor-mat-${k}`} onClick={() => setMat(k)}
                  title={`${BUILD_MATERIALS[k].label} — ${BUILD_MATERIALS[k].blurb}. ${BUILD_MATERIALS[k].hint}`}
                  className={`flex-1 py-1 rounded text-[11px] font-semibold border transition-colors ${mat === k ? 'bg-cyan-700/60 border-cyan-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400'}`}>
                  {BUILD_MATERIALS[k].label}
                </button>
              ))}
            </div>
            {mat && plate && (
              <>
                <div className="flex gap-1 mt-1.5">
                  <button onClick={() => { updateObject(selectedId, { armorSide: undefined }); snapshot() }}
                    title="Work the side out from where this part sits on the robot"
                    className={`flex-1 py-1 rounded text-[10px] font-semibold border ${!chosen ? 'bg-cyan-700/60 border-cyan-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400'}`}>
                    Auto{auto ? ` · ${SIDE_LABEL[auto]}` : ' · central'}
                  </button>
                  {SIDES.map(sd => (
                    <button key={sd} data-testid={`armor-side-${sd}`} onClick={() => { updateObject(selectedId, { armorSide: sd }); snapshot() }}
                      title={`Count this plate as ${SIDE_LABEL[sd].toLowerCase()} armour`}
                      className={`flex-1 py-1 rounded text-[10px] font-semibold border ${chosen === sd ? 'bg-cyan-700/60 border-cyan-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400'}`}>
                      {SIDE_LABEL[sd][0]}
                    </button>
                  ))}
                </div>
                <div className="text-[10px] text-gray-500 mt-1 leading-snug">
                  Stops {Math.round((1 - ARMOR_MATERIALS[mat].resist) * 100)}% of a hit on the {SIDE_LABEL[chosen || auto || 'front'].toLowerCase()} at full coverage.
                </div>
              </>
            )}
            {/* Plain-language consequence, no engineering figures (spec §6). */}
            {mat && !plate && (
              <div className="text-[10px] text-gray-500 mt-1 leading-snug">
                {BUILD_MATERIALS[mat].hint} Attach it to a robot to make it armour for the side it sits on.
              </div>
            )}
          </div>
        )
      })()}

      {/* ── Battle: critical system ──────────────────────────────────────────── */}
      {/* Boards and motors are recognised automatically. This is for robots
          built from plain shapes: tag the box that IS the battery, and losing
          it disables the robot the way losing a real one would. */}
      {(() => {
        const asm = buildAssemblies().find(a => a.memberIds.includes(selectedId))
        if (!asm || asm.memberIds.length < 2) return null
        const cur = CRITICAL_KINDS.includes(obj.critical) ? obj.critical : null
        const auto = AUTO_CONTROLLER.test(obj.type) ? 'controller' : AUTO_MOTOR.test(obj.type) ? 'motor' : null
        return (
          <div className="mb-3" data-testid="part-critical">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1.5">
              Critical system{auto && !cur && <span className="normal-case tracking-normal text-gray-500"> · auto · {auto}</span>}
            </div>
            <div className="flex gap-1">
              <button onClick={() => { updateObject(selectedId, { critical: undefined }); snapshot() }}
                title={auto ? `Leave it as the ${auto} it is recognised as` : 'Not a critical system'}
                className={`flex-1 py-1 rounded text-[10px] font-semibold border ${!cur ? 'bg-gray-600 border-gray-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400'}`}>
                {auto ? 'Auto' : 'None'}
              </button>
              {CRITICAL_KINDS.map(k => (
                <button key={k} data-testid={`critical-${k}`} onClick={() => { updateObject(selectedId, { critical: k }); snapshot() }}
                  title={k === 'battery' ? 'Destroy this and the robot loses power — disabled'
                    : k === 'controller' ? 'Destroy this and the robot loses its brain — disabled'
                    : k === 'driver' ? 'Destroy this and the motors get nothing: disabled'
                    : 'A drive unit: damage cuts speed and steering on its side'}
                  className={`flex-1 py-1 rounded text-[10px] font-semibold border capitalize ${cur === k ? 'bg-cyan-700/60 border-cyan-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400'}`}>
                  {k}
                </button>
              ))}
            </div>
          </div>
        )
      })()}

      {/* ── Battle: wheels and gearing ───────────────────────────────────────── */}
      {isDrivePart(obj) && (() => {
        const w = wheelOf(obj)
        const set = (patch) => { updateObject(selectedId, { wheel: { ...w, ...patch } }); snapshot() }
        const row = (label, table, key, title) => (
          <div className="flex items-center gap-1 mt-1">
            <span className="text-[10px] text-gray-500 w-11 shrink-0">{label}</span>
            {Object.values(table).map(o => (
              <button key={o.key} data-testid={`wheel-${key}-${o.key}`} onClick={() => set({ [key]: o.key })} title={title(o)}
                className={`flex-1 py-1 rounded text-[10px] font-semibold border transition-colors ${w[key] === o.key ? 'bg-cyan-700/60 border-cyan-400 text-white' : 'bg-gray-800 border-gray-600/50 text-gray-400'}`}>
                {o.label}
              </button>
            ))}
          </div>
        )
        return (
          <div className="mb-3" data-testid="part-wheel">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-0.5">Drivetrain</div>
            {row('Size', WHEEL_SIZES, 'size', (o) => `${o.label} wheel — top speed ×${o.speed}, acceleration ×${o.accel}`)}
            {row('Tread', WHEEL_TREADS, 'tread', (o) => `${o.label} — grip ×${o.grip}: how much push reaches the floor, and how hard you can turn without sliding`)}
            {row('Gear', WHEEL_GEARS, 'gear', (o) => `${o.label} — top speed ×${o.speed}, acceleration ×${o.accel}`)}
            <div className="text-[10px] text-gray-500 mt-1 leading-snug">
              Big wheels and a speed gear go faster; small wheels, grippy tread and a torque gear get there quicker and shove harder.
            </div>
          </div>
        )
      })()}

      {/* ── Fillet / Bevel (boxes use Edge style above instead; never parts) ─── */}
      {!isPart && obj.type !== 'box' && obj.type !== 'rectprism' && (
        <details className="mb-3 group">
          <summary className="text-[10px] text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-400 flex items-center gap-1 select-none">
            <span className="text-gray-600 group-open:text-indigo-400">▶</span>
            Fillet / Bevel
          </summary>
          <div className="mt-2">
            <FilletPanel obj={obj} />
          </div>
        </details>
      )}

      {/* ── Text shape content ────────────────────────────────────────────────── */}
      {obj.type === 'text' && <TextShapeEditor obj={obj} update={update} snapshot={snapshot} />}


      {/* De-union: a union remembers its members, so it can be reversed —
          split all, or extract one object from the union at a time. */}
      {Array.isArray(obj.unionMembers) && obj.unionMembers.length >= 2 && (
        <div className="mb-2 rounded-lg border border-purple-500/30 bg-purple-500/5 overflow-hidden">
          <button
            onClick={() => setShowDeunion((v) => !v)}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-semibold text-purple-200 hover:bg-purple-500/10 transition-colors"
          >
            ⊟ De-union ({obj.unionMembers.length})
            <span className="ml-auto text-[10px] text-purple-300/70">{showDeunion ? '▾' : '▸'}</span>
          </button>
          {showDeunion && (
            <div className="px-2 pb-2">
              <div className="text-[10px] text-gray-400 mb-1.5 px-0.5">Click an object to separate it from the union:</div>
              <div className="flex flex-col gap-1 max-h-40 overflow-y-auto">
                {obj.unionMembers.map((m, i) => (
                  <button
                    key={m.def?.id ?? i}
                    onClick={() => { if (deUnionMember(obj.id, m.def?.id)) snapshot() }}
                    title={`Separate ${m.def?.name ?? 'this object'} from the union`}
                    className="group flex items-center gap-2 px-2 py-1.5 rounded bg-gray-800/70 hover:bg-purple-500/15 border border-transparent hover:border-purple-500/40 transition-colors text-left"
                  >
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: m.def?.color ?? '#888' }} />
                    <span className="text-[11px] text-gray-200 truncate flex-1">{m.def?.name ?? `Object ${i + 1}`}</span>
                    <span className="text-[10px] text-purple-300 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">De-union →</span>
                  </button>
                ))}
              </div>
              <button
                onClick={() => { if (deUnionAll(obj.id)) snapshot() }}
                className="w-full mt-2 py-1.5 rounded text-[11px] font-semibold bg-gray-700 hover:bg-gray-600 text-gray-100 transition-colors"
              >
                ⊟ Split all ({obj.unionMembers.length})
              </button>
            </div>
          )}
        </div>
      )}

      </DesignSection>

    </div>
  )
}

// ── Text shape editor: live string + size + thickness ─────────────────────────
function TextShapeEditor({ obj, update, snapshot }) {
  return (
    <div className="mb-3">
      <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Text</div>
      <input
        type="text"
        value={obj.textContent ?? ''}
        placeholder="Type text…"
        onChange={(e) => update({ textContent: e.target.value })}
        onBlur={snapshot}
        className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1.5 mb-2 focus:outline-none focus:border-amber-500"
      />
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[9px] text-gray-500">
          Size
          <input
            type="number" step={0.1} min={0.1}
            value={r3(obj.textSize ?? 1)}
            onChange={(e) => { const v = parseFloat(e.target.value); if (!isNaN(v)) update({ textSize: v }) }}
            onBlur={snapshot}
            className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1 focus:outline-none focus:border-amber-500"
          />
        </label>
        <label className="text-[9px] text-gray-500">
          Thickness
          <input
            type="number" step={0.1} min={0.05}
            value={r3(obj.textHeight ?? 0.4)}
            onChange={(e) => { const v = parseFloat(e.target.value); if (!isNaN(v)) update({ textHeight: v }) }}
            onBlur={snapshot}
            className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1 focus:outline-none focus:border-amber-500"
          />
        </label>
      </div>
    </div>
  )
}
