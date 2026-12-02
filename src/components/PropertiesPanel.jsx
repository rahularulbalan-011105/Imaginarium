import { useCallback, useEffect, useState } from 'react'
import * as THREE from 'three'
import { useSceneStore } from '../stores/sceneStore.js'
import { effectiveMass, totalMass } from '../managers/physics/MassCalculator.js'
import { usePhysicsStore } from '../stores/physicsStore.js'
import { GEAR_RATIOS, gearSpecs, ratioOf, rollingLoadNm, loadFactor, maxSlopeDeg, DEFAULT_WHEEL_RADIUS_M, GRIP_SLOPE_DEG } from '../utils/gearMotor.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useGearStore } from '../stores/gearStore.js'
import { useAssetStore } from '../stores/assetStore.js'
import { useHistory } from '../hooks/useHistory.js'
import { objectManager } from '../managers/ObjectManager.js'
import { r3, radToDeg, degToRad, snapRotationToAxes } from '../utils/helpers.js'
import DimensionEditorPanel from './DimensionEditorPanel.jsx'
import ExtrudePanel from './ExtrudePanel.jsx'
import FilletPanel from './FilletPanel.jsx'
import { loadCSG } from '../utils/csgLib.js'
import { useUiStore } from '../stores/uiStore.js'
import Icon from './ui/Icon.jsx'
import Placeholder from './ui/Placeholder.jsx'
import { WHEEL_DEFAULTS, CASTER_DEFAULTS, WHEEL_TYRE_COLOR, wheelWorldRadius, wheelSpeedFactor } from '../utils/wheels.js'
import { STEPPER_WIRES, STEPPER_PLUG, MAX_RPM, buildStepperWiring } from '../utils/stepper.js'
import { ENC_PPR, pulsesPerWheelTurn } from '../utils/encoderMotor.js'
import { GRIP, GRIPPER_SERVOS, servoOf, padForceN, holdCapacityN, maxPayloadKg, angleForGap, FULL_SQUEEZE_CM } from '../utils/gripper.js'
import { SERVO_PRESETS } from '../managers/physics/robotics/ServoActuator.js'
import { PCA_ADDRESSES, PCA_CHANNELS, hex, addrOf, plugWires, boardWires, pcaWiring } from '../utils/pca9685.js'
import { isSupplyPinName, isGroundPinName } from '../stores/electronicsStore.js'
import { v4 as uuidv4 } from 'uuid'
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
function DesignSection({ title, icon, children }) {
  return (
    <section className="rounded-2xl p-3" style={{ background: 'rgb(var(--g-950) / 0.6)', border: '1px solid rgb(var(--g-700) / 0.45)' }}>
      <div className="flex items-center gap-1.5 mb-2.5">
        <span style={{ color: 'rgb(var(--a-600))' }}><Icon name={icon} size={13} /></span>
        <span className="ui-section-title">{title}</span>
      </div>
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
          <span className="text-[9px] text-gray-500">rim = main Colour</span>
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

// IR module: how it's mounted decides what it senses (SimulationManager):
// facing the floor = a line sensor, facing forward = an obstacle sensor.
// Keeps the sensor's heading; only tips it down / up.
function IrMountControls({ obj, update, snapshot }) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(obj.rotation.x, obj.rotation.y, obj.rotation.z))
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q)
  const down = fwd.y < -0.7
  // heading: where it looks (forward), or — tipped down by +90° about X — where its top edge points
  const head = down ? new THREE.Vector3(0, 1, 0).applyQuaternion(q) : fwd
  const yaw = Math.atan2(head.x, head.z)
  const mount = (toDown) => {
    if (toDown === down) return
    const qq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
    if (toDown) qq.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2))
    const e = new THREE.Euler().setFromQuaternion(qq)
    update({ rotation: { x: e.x, y: e.y, z: e.z } }); snapshot()
  }
  return (
    <div className="mb-3 p-2 bg-gray-800/40 rounded border border-orange-700/30">
      <div className="text-[10px] text-orange-400 uppercase tracking-wider mb-2 font-semibold">IR sensor · mount</div>
      <div className="grid grid-cols-2 gap-1 mb-1.5">
        {[[false, 'Facing forward', 'obstacles'], [true, 'Facing down', 'line / edge']].map(([d, label, sub]) => (
          <button key={label} onClick={() => mount(d)}
            className={`py-1 rounded text-[11px] font-semibold leading-tight ${down === d ? 'bg-indigo-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>
            {label}<div className="text-[9px] font-normal opacity-80">{sub}</div>
          </button>
        ))}
      </div>
      <div className="text-[9px] text-gray-400">
        {down
          ? <>Line sensor (TCRT5000): OUT <span className="text-gray-100 font-semibold">HIGH over black</span>, LOW over white. Mount it within ~3 cm of the floor — higher, no light comes back and it always reads black.</>
          : <>Obstacle sensor (FC-51): OUT <span className="text-gray-100 font-semibold">LOW when something is close</span> (≈ 30 cm), HIGH when clear — active LOW, like the real module.</>}
      </div>
    </div>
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
// speed/torque trade-off and what it means for THIS robot (utils/gearMotor.js).
const DRIVE_TYPES = new Set(['motor', 'motor_bo', 'motor_dc', 'motor_enc', 'servo_cr'])
function GearboxControls({ obj, objects, update, snapshot }) {
  const attachments = useElectronicsStore((s) => s.attachments)
  const gravity = usePhysicsStore((s) => s.gravity)
  const rollingFriction = usePhysicsStore((s) => s.rollingFriction)
  const standalone = useSceneStore((s) => s.standaloneIds)
  const ratio = ratioOf(obj)
  const spec = gearSpecs(ratio)
  // This robot: everything not detached as an obstacle (as the simulator does).
  const robot = objects.filter((o) => !standalone.includes(o.id) && !o.loose && o.type !== 'field')
  const massKg = Math.max(0.1, totalMass(robot))
  const driveMotors = Math.max(1, robot.filter((o) => DRIVE_TYPES.has(o.type)).length)
  const wheel = objects.find((o) => o.type === 'wheel' && attachments[o.id] === obj.id)
  const wheelRadiusM = wheel ? ((wheel.wheelDiameter ?? 3.4) / 2) * Math.max(Math.abs(wheel.scale?.y ?? 1), Math.abs(wheel.scale?.z ?? 1)) / 100 : DEFAULT_WHEEL_RADIUS_M
  const env = { massKg, gravity, rollingFriction, wheelRadiusM, driveMotors }
  const lf = loadFactor(spec.stallNm, rollingLoadNm(env))
  const slope = maxSlopeDeg({ ...env, stallNm: spec.stallNm })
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
      <div className="text-[9px] text-gray-400 border-t border-gray-700/60 pt-1.5">
        On this robot ({massKg.toFixed(2)} kg, {driveMotors} drive motor{driveMotors === 1 ? '' : 's'}):
        <div className={lf <= 0 ? 'text-red-400 font-semibold' : lf < 0.5 ? 'text-yellow-500' : 'text-gray-200'}>
          {lf <= 0 ? '✕ Stalls — too weak to move it' : `runs at ${Math.round(lf * 100)} % of its no-load speed`}
        </div>
        <div className="text-gray-200">
          {slope >= GRIP_SLOPE_DEG
            ? `could climb about ${Math.round(GRIP_SLOPE_DEG)}° — then the tyres slip, not the motors`
            : `could climb a slope of about ${Math.round(slope)}° (motor torque is the limit)`}
        </div>
      </div>
      {obj.type === 'motor_enc' && (
        <div className="text-[9px] text-gray-400 border-t border-gray-700/60 pt-1.5 mt-1.5">
          Encoder: {ENC_PPR} pulses per motor turn × 1:{ratio} = <span className="text-gray-100 font-semibold">{pulsesPerWheelTurn(ratio)}</span> per wheel turn
          (A rising edges; {pulsesPerWheelTurn(ratio) * 4} with 4× counting / the Encoder library).
        </div>
      )}
      <div className="text-[9px] text-gray-500 mt-1">Higher ratio = slower but stronger. Typical TT-motor values; real ones vary ±20 %.</div>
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
  const ungroupSelected = useSceneStore((s) => s.ungroupSelected)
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
  const clearPatchSelection = useSurfaceStore((s) => s.clearPatchSelection)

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
    Object.values(currentBonds).forEach(bond => {
      if (bond.parentId !== parentId) return
      const r = objectManager.propagateBond(parentId, bond.relativeMatrix, true, bond.childId)
      if (r) { updateObject(bond.childId, r); cascadeBonds(bond.childId, currentBonds) }
    })
  }

  const handleRigidAttach = () => {
    let [pA, pB] = selectedPatches

    // Auto-swap: the object that is already a parent (has bonded children) should
    // stay fixed as pA. If pB is the host and pA is the new piece being placed,
    // moving pB would drag all its existing children along with it — making them
    // appear to detach. Swap so the host is always pA (fixed) and the new piece pB.
    const pBIsParent = Object.values(bonds).some(b => b.parentId === pB.objectId)
    const pAIsParent = Object.values(bonds).some(b => b.parentId === pA.objectId)
    if (pBIsParent && !pAIsParent) [pA, pB] = [pB, pA]

    const result = objectManager.attachBySurface(pA, pB)
    if (result) {
      updateObject(pB.objectId, { position: result.position, rotation: result.rotation })
      cascadeBonds(pB.objectId, bonds)
      addBond(pA.objectId, pB.objectId, result.relativeMatrix, pA.localNormal, pA.localCenter)
      // Remove both patches so their 3D meshes are destroyed and don't block future selection.
      removePatch(pA.id)
      removePatch(pB.id)
      clearPatchSelection()
      snapshot()
    }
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
      updateObject(selectedId, updates)
      // Keep bond relativeMatrix in sync when the bonded child is repositioned
      if (updates.position || updates.rotation) {
        const childBond = Object.values(bonds).find(b => b.childId === selectedId)
        if (childBond) {
          const cur  = objects.find(o => o.id === selectedId)
          const pos  = updates.position ?? cur?.position
          const rot  = updates.rotation ?? cur?.rotation
          if (pos && rot) {
            const relMat = objectManager.computeChildRelativeMatrix(childBond.parentId, pos, rot)
            if (relMat) updateBond(childBond.id, { relativeMatrix: relMat })
          }
        }
      }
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
      <Placeholder icon="sliders" title="Design">Select an object to modify or attach operations.</Placeholder>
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
    <div className="flex flex-col gap-3 p-3">
      {/* ════════ ATTACH ════════ */}
      <DesignSection title="Attach" icon="link">
        <div className="mb-3 flex flex-col gap-1.5">
          <button
            onClick={() => { const ui = useUiStore.getState(); if (!ui.surfaceToolActive) { ui.setExtrudeTool(false); ui.setSliceTool(false) } ui.setSurfaceTool(!ui.surfaceToolActive) }}
            className={`ui-btn w-full ${surfaceToolActive ? 'ui-btn-primary' : ''}`}
            title="Surface attach — click a face on each of two objects, then Align & Bond">
            {surfaceToolActive ? '✓ Surface attach on — click a face on each object' : '⊕ Surface attach'}
          </button>
        </div>
      {/* Surface patch panel — shown when patches are selected */}
      {selectedPatches.length > 0 && (
        <div className="mb-2 border border-cyan-700/40 rounded overflow-hidden">
          <SurfacePatchPanel
            patches={selectedPatches}
            canAttach={canRigidAttach}
            onAttach={handleRigidAttach}
            onRemove={handleRemovePatch}
            onUpdatePatch={updatePatch}
            objects={objects}
          />
        </div>
      )}

      {/* Attachment badge — shown when this object is riding a motor's rotor */}
      {attachedMotor && (
        <div className="mb-3 p-2.5 rounded-xl ui-card">
          <RelationCard kind={shaftLabel(attachedMotor)} parent={attachedMotor.name} child={obj.name} self="child" />

          {/* Shaft position — quick snap presets */}
          <div className="mb-2">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Snap to shaft</div>
            <div className="flex gap-1">
              {[['Tip', 3.0], ['Mid', 2.2], ['Base', 1.5]].map(([label, x]) => (
                <button
                  key={label}
                  onClick={() => handleShaftSnap(x)}
                  className={`flex-1 py-1 text-[9px] rounded border transition-colors ${
                    Math.abs(shaftPos.x - x) < 0.01 && shaftPos.y === 0 && shaftPos.z === 0
                      ? 'bg-green-700/50 border-green-500/60 text-green-700'
                      : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Fine-tune position along shaft and radial axes */}
          <div className="mb-2">
            <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Fine position</div>
            <div className="grid grid-cols-3 gap-1">
              {[['X', 'x'], ['Y', 'y'], ['Z', 'z']].map(([label, axis]) => (
                <div key={axis} className="relative" data-tour={axis === 'y' ? 'shaft-pos-y' : undefined}>
                  <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-gray-500 uppercase">
                    {label}
                  </span>
                  <input
                    type="number"
                    value={shaftPos[axis]}
                    step={0.1}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value)
                      if (!isNaN(v)) handleShaftPosChange(axis, v)
                    }}
                    className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 pl-4 pr-1 py-1.5 focus:outline-none focus:border-green-500"
                  />
                </div>
              ))}
            </div>
            <div className="text-[9px] text-gray-600 mt-1">X = along shaft · Y/Z = radial</div>
          </div>

          {/* Attachment alignment — corrects an awkward mount without detaching.
              Rotation is about the part's OWN mount frame, so it stays correct
              when the servo turns. */}
          <div className="mb-2">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] text-gray-400 uppercase tracking-wider">Alignment</span>
              <button
                onClick={handleResetAlign}
                title="Return this part to the mount it was given when attached"
                className="text-[9px] px-1.5 py-0.5 rounded border border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700"
              >
                Reset
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {[['X', 'x'], ['Y', 'y'], ['Z', 'z']].map(([label, axis]) => (
                <div key={axis} className="relative">
                  <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-gray-500 uppercase">
                    {label}
                  </span>
                  <input
                    type="number"
                    value={attachRot[axis]}
                    step={5}
                    title={`Rotate about the part's local ${label} axis`}
                    onChange={(e) => handleAttachRotChange(axis, parseFloat(e.target.value))}
                    onBlur={snapshot}
                    className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 pl-4 pr-1 py-1.5 focus:outline-none focus:border-green-500"
                  />
                </div>
              ))}
            </div>
            <div className="flex gap-1 mt-1">
              {[['+90°', 90], ['180°', 180], ['−90°', -90]].map(([label, deg]) => (
                <button
                  key={label}
                  onClick={() => handleAttachRotPreset(rotorSpinAxis, deg)}
                  title={`Turn the part ${label} in its mounting plane`}
                  className="flex-1 py-1 text-[9px] rounded border bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700"
                >
                  {label}
                </button>
              ))}
              <button
                onClick={() => handleAttachRotPreset(rotorSpinAxis === 'x' ? 'z' : 'x', 180)}
                title="Flip the part over on its mount"
                className="flex-1 py-1 text-[9px] rounded border bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700"
              >
                Flip
              </button>
            </div>
            <div className="text-[9px] text-gray-600 mt-1">Degrees, about the part’s own mount — survives the servo turning</div>
          </div>

          <button
            onClick={handleDetach}
            className="ui-btn ui-btn-danger w-full"
          >
            Detach from {shaftLabel(attachedMotor)}
          </button>
        </div>
      )}

      {/* Rigid bond badges */}
      {myBonds.map(bond => {
        const otherId  = bond.parentId === obj.id ? bond.childId : bond.parentId
        const otherObj = objects.find(o => o.id === otherId)
        const role     = bond.parentId === obj.id ? 'parent' : 'child'
        const canRotate = !!(bond.contactLocalNormal && bond.contactLocalCenter)
        return (
          <div key={bond.id} className="mb-3 p-2.5 rounded-xl ui-card">
            <RelationCard kind={bond.kind === 'mount' ? 'Servo mount' : 'Surface bond'}
              parent={role === 'parent' ? obj.name : (otherObj?.name ?? '(deleted)')}
              child={role === 'child' ? obj.name : (otherObj?.name ?? '(deleted)')}
              self={role} />

            {/* Fine position — X/Y/Z world-space inputs for the bond child */}
            {role === 'child' && (
              <div className="mb-2">
                <div className="text-[9px] text-gray-400 mb-1">Position (world)</div>
                <div className="grid grid-cols-3 gap-1">
                  {['x','y','z'].map(axis => {
                    const childObj = objects.find(o => o.id === bond.childId)
                    return (
                      <div key={axis} className="relative">
                        <span className="absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-gray-500 uppercase">{axis}</span>
                        <input
                          type="number"
                          step={0.1}
                          value={r3(childObj?.position?.[axis] ?? 0)}
                          onBlur={snapshot}
                          onChange={e => {
                            const v = parseFloat(e.target.value)
                            if (!isNaN(v)) update({ position: { ...childObj?.position, [axis]: v } })
                          }}
                          className="w-full bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 pl-4 pr-1 py-1.5 focus:outline-none focus:border-cyan-500"
                        />
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Rotate on surface */}
            {canRotate && (
              <div className="mb-2">
                <div className="text-[9px] text-gray-400 mb-1">Rotate on attached surface</div>
                <div className="flex gap-1">
                  {[
                    { label: '↻ +90°', deg:  90 },
                    { label: '↺ −90°', deg: -90 },
                    { label: '180°',   deg: 180 },
                  ].map(({ label, deg }) => (
                    <button
                      key={deg}
                      onClick={() => handleRotate90OnSurface(bond, deg)}
                      className="ui-btn flex-1 !px-1"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              onClick={() => { removeBond(bond.id); snapshot() }}
              className="ui-btn ui-btn-danger w-full"
            >
              {bond.kind === 'mount' ? 'Unmount' : 'Detach Bond'}
            </button>
          </div>
        )
      })}

      {/* Servo mounts — fix any number of servos/motors onto this part */}
      {canCarryMounts(obj) && (() => {
        const bondList   = Object.values(bonds)
        const candidates = mountCandidates(obj, objects, bondList, attachments)
        const mounted    = mountedOn(obj.id, objects, bondList)
        return (
          <div className="mb-3 ui-card p-2.5" data-tour="servo-mounts">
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

      {/* Attachment Point — pick a specific spot on the prop surface */}
      {isAttachable && !attachedMotor && (
        <div className="mb-3 ui-card p-2.5">
          <div className="text-[10px] text-orange-400 uppercase tracking-wider font-semibold mb-1">
            ◎ Attachment Point
          </div>
          {obj.attachmentOffset ? (
            <>
              <div className="text-[9px] text-gray-400 mb-1.5">
                Point set — orange dot shows where the shaft connects.
              </div>
              <button
                onClick={() => {
                  updateObject(selectedId, { attachmentOffset: null })
                  objectManager.clearAttachmentMarker(selectedId)
                }}
                className="w-full py-1.5 text-[10px] text-orange-700 bg-orange-900/30 hover:bg-orange-700/40 border border-orange-700/40 rounded transition-colors"
              >
                ✕ Clear Attachment Point
              </button>
            </>
          ) : (
            <>
              <div className="text-[9px] text-gray-500 mb-1.5">
                Click "Pick" then click the exact spot on the prop that should touch the motor shaft.
              </div>
              <button
                data-tour="pick-attach"
                onClick={() => attachPointEvents.dispatchEvent(new CustomEvent('startPick', { detail: { id: selectedId } }))}
                className="ui-btn ui-btn-primary w-full"
              >
                ◎ Pick Attachment Point
              </button>
            </>
          )}
        </div>
      )}

      {/* Direct attach: prop selected + shift-click on a motor/servo → one-click attach */}
      {isAttachable && secondaryShaft && (
        <div className="mb-3 p-2.5 rounded bg-indigo-900/20 border border-indigo-700/50">
          <div className="text-[10px] text-indigo-400 uppercase tracking-wider font-semibold mb-1">
            ⚙ Attach to {shaftLabel(secondaryShaft)}
          </div>
          <div className="text-[9px] text-gray-400 mb-2">
            Attach <span className="text-gray-100 font-medium">{obj.name}</span> to{' '}
            <span className="text-indigo-300 font-medium">{secondaryShaft.name}</span>'s rotating {secondaryShaft.type === 'servo' || secondaryShaft.type === 'servo_cr' ? 'horn' : 'shaft'}.
          </div>
          <button
            onClick={() => handleAttachToMotor(secondaryShaft.id)}
            className="ui-btn ui-btn-primary w-full"
          >
            ✓ Attach to {secondaryShaft.name}
          </button>
          <div className="text-[9px] text-gray-600 mt-1">Shift-click a different motor or servo to change target</div>
        </div>
      )}

      {/* Attach to Motor/Servo — shown for any non-electronics object that isn't already attached */}
      {canAttach && (
        <div className="mb-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Shaft Attachment</div>
          {/* Snap position picker */}
          <div className="mb-2">
            <div className="text-[9px] text-gray-500 mb-1">Snap to shaft/horn position:</div>
            <div className="flex gap-1">
              {[['Tip', 'tip'], ['Mid', 'mid'], ['Base', 'base']].map(([label, key]) => (
                <button
                  key={key}
                  onClick={() => setAttachPreset(key)}
                  className={`flex-1 py-1 text-[9px] rounded border transition-colors ${
                    attachPreset === key
                      ? 'bg-indigo-700/60 border-indigo-500 text-white'
                      : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Alignment: which part of the object lands at the snap point */}
          <div className="mb-2">
            <div className="text-[9px] text-gray-500 mb-1">Align at snap point:</div>
            <div className="flex gap-1">
              {[
                { key: 'center', label: 'Center',   hint: 'Object center at snap' },
                { key: 'front',  label: '→ Tip',    hint: 'Pointed/front end at snap (e.g. cone tip)' },
                { key: 'back',   label: 'Base ←',   hint: 'Flat/back end at snap' },
              ].map(({ key, label, hint }) => (
                <button
                  key={key}
                  title={hint}
                  onClick={() => setAlignX(key)}
                  className={`flex-1 py-1 text-[9px] rounded border transition-colors ${
                    alignX === key
                      ? 'bg-orange-700/60 border-orange-500 text-white'
                      : 'bg-gray-800 border-gray-600/50 text-gray-400 hover:text-slate-900 hover:bg-gray-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="text-[9px] text-gray-600 mt-0.5">
              {alignX === 'front' ? 'Pointed/+X end at snap · body hangs back'
               : alignX === 'back' ? 'Flat/-X end at snap · body extends forward'
               : 'Object center placed at snap position'}
            </div>
          </div>
          {shaftTargets.length === 1 ? (
            <button
              onClick={() => handleAttachToMotor(shaftTargets[0].id)}
              data-tour="attach-motor"
              className="ui-btn ui-btn-primary w-full"
            >
              ⚙ Attach to {shaftTargets[0].name} ({shaftLabel(shaftTargets[0])})
            </button>
          ) : (
            <div className="flex flex-col gap-1" data-tour="attach-motor">
              {shaftTargets.map(m => (
                <button
                  key={m.id}
                  onClick={() => handleAttachToMotor(m.id)}
                  className="ui-btn ui-btn-primary w-full"
                >
                  ⚙ Attach to {m.name} ({shaftLabel(m)})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Rotating Part picker — only for motor objects */}
      {isMotor && (
        <div className="mb-3 border border-gray-700/40 rounded p-2">
          <div className="text-[10px] text-green-500 uppercase tracking-wider font-semibold mb-1">
            ↻ Rotating Part
          </div>
          <div className="text-[9px] text-gray-500 mb-2">
            Click a part to set it as the spinning shaft when the simulation runs.
          </div>
          <div className="max-h-40 overflow-y-auto space-y-0.5">
            {objectManager.getMotorMeshNames(selectedId).map(name => (
              <button
                key={name}
                onClick={() => handleSetShaft(name)}
                className={`w-full text-left px-2 py-1 text-[10px] font-mono rounded transition-colors ${
                  currentShaftName === name
                    ? 'bg-green-700/60 text-green-700 border border-green-600/50'
                    : 'text-gray-400 hover:bg-gray-700/60 hover:text-slate-900'
                }`}
              >
                {currentShaftName === name ? '▶ ' : '   '}{name}
              </button>
            ))}
          </div>
          {currentShaftName && (
            <div className="text-[9px] text-green-500 mt-1.5">
              Shaft: <span className="font-mono">{currentShaftName}</span>
            </div>
          )}
        </div>
      )}

        {isElectronics && !attachedMotor && myBonds.length === 0 && (
          <div className="text-[10px] text-gray-500 mb-2">{SHAFT_TYPES.includes(obj.type)
            ? 'To fix this to a body or bracket, select that part and use “Mount servos here” — one part can carry several. Or bond it with Surface attach.'
            : 'Bond this part to a body with Surface attach. Shaft attachment is for props (wheels, arms) on a motor or servo.'}</div>
        )}
      </DesignSection>

      {/* ════════ EDIT ════════ */}
      <DesignSection title="Edit" icon="sliders">
      {/* Name */}
      <div className="mb-3">
        <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Name</div>
        <input
          type="text"
          value={obj.name}
          onChange={(e) => update({ name: e.target.value })}
          className="w-full bg-gray-800 border border-gray-600/50 rounded text-sm text-slate-800 px-2 py-1.5 focus:outline-none focus:border-indigo-500"
        />
      </div>

      {/* Transform — hidden while attached (position is managed by Three.js parenting) */}
      {!attachedMotor && (
        <>
          <Vec3Input
            label="Position"
            value={obj.position}
            onBlurSnapshot={snapshot}
            onChange={(v) => update({ position: v })}
          />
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
              className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded text-xs bg-indigo-600 hover:bg-indigo-700 text-white transition-colors"
            >
              <span>⊹</span>
              <span>Snap to Axes</span>
            </button>
          </div>
          {/* Electronics don't get the free XYZ scale gizmo (it would skew pins),
              but a UNIFORM size control lets you resize a BO motor / board / sensor
              by typing a value or dragging. Applies scale.x=y=z evenly. */}
          {isElectronics && (
            <div className="mb-1">
              <label className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">Size</label>
              <div className="flex items-center gap-2 mt-1">
                <input
                  type="range" min="0.3" max="3" step="0.05"
                  value={obj.scale?.x ?? 1}
                  onChange={(e) => { const v = parseFloat(e.target.value); update({ scale: { x: v, y: v, z: v } }) }}
                  onMouseUp={snapshot}
                  className="flex-1 accent-orange-500"
                />
                <input
                  type="number" min="0.1" max="5" step="0.1"
                  value={+(obj.scale?.x ?? 1).toFixed(2)}
                  onChange={(e) => { const v = Math.max(0.1, parseFloat(e.target.value) || 1); update({ scale: { x: v, y: v, z: v } }) }}
                  onBlur={snapshot}
                  className="w-16 bg-gray-800 border border-gray-700 rounded px-1.5 py-1 text-xs text-right"
                />
              </div>
              <div className="text-[10px] text-gray-500 mt-1">Uniform size — type a value or drag to resize this component.</div>
            </div>
          )}
        </>
      )}

      {/* ── Dimensions (editable W/H/D with one-sided scaling) ──────────────── */}
      {!isElectronics && (
        <div className="mb-3">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1.5">Dimensions</div>
          <DimensionEditorPanel obj={obj} />
        </div>
      )}

      {/* Color */}
      <div className="mb-3">
        <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Color</div>
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={obj.color}
            onChange={(e) => update({ color: e.target.value })}
            className="w-9 h-9 rounded cursor-pointer border border-gray-600/50 bg-transparent"
          />
          <input
            type="text"
            value={obj.color}
            onChange={(e) => {
              if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) update({ color: e.target.value })
            }}
            className="flex-1 bg-gray-800 border border-gray-600/50 rounded text-xs text-slate-800 px-2 py-1.5 focus:outline-none focus:border-indigo-500 font-mono"
          />
        </div>
      </div>

      {/* Material */}
      <div className="mb-3">
        <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1">Material</div>
        <div className="grid grid-cols-3 gap-1">
          {MATERIAL_TYPES.map((m) => (
            <button
              key={m}
              onClick={() => update({ material: m })}
              className={`py-1.5 rounded text-xs capitalize transition-colors ${
                obj.material === m
                  ? 'bg-indigo-600 text-white'
                  : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-slate-900 border border-gray-600/50'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {/* Wheel / caster parameters (sizes live on the object; utils/wheels.js) */}
      {(obj.type === 'wheel' || obj.type === 'caster') && (
        <RoundPartControls obj={obj} objects={objects} attachedTo={objects.find(o => o.id === attachments[obj.id])} update={update} snapshot={snapshot} />
      )}
      {obj.type === 'stepper' && <StepperControls obj={obj} objects={objects} snapshot={snapshot} />}
      {obj.type === 'pca9685' && <PcaControls obj={obj} objects={objects} update={update} snapshot={snapshot} />}
      {obj.type === 'gripper' && <GripperControls obj={obj} objects={objects} update={update} snapshot={snapshot} />}
      {obj.type === 'ir_sensor' && <IrMountControls obj={obj} update={update} snapshot={snapshot} />}
      {!isElectronics && !attachedMotor && <LooseToggle obj={obj} update={update} snapshot={snapshot} />}
      {(obj.type === 'motor_bo' || obj.type === 'motor_enc') && <GearboxControls obj={obj} objects={objects} update={update} snapshot={snapshot} />}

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
      {!isElectronics && obj.type !== 'csg' && (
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

      {/* ── Face Extrude ──────────────────────────────────────────────────────── */}
      {!isElectronics && (
        <details className="mb-3 group">
          <summary className="text-[10px] text-gray-400 uppercase tracking-wider cursor-pointer hover:text-indigo-400 flex items-center gap-1 select-none">
            <span className="text-gray-600 group-open:text-indigo-400">▶</span>
            Extrude Face
          </summary>
          <div className="mt-2">
            <ExtrudePanel obj={obj} />
          </div>
        </details>
      )}

      {/* ── Fillet / Bevel ────────────────────────────────────────────────────── */}
      {!isElectronics && (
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

      {/* ── Align (two-object) ────────────────────────────────────────────────── */}
      <AlignTools obj={obj} secondaryObj={secondaryObj} updateObject={updateObject} snapshot={snapshot} />

      {/* ── Pattern / Mirror ──────────────────────────────────────────────────── */}
      <PatternTools obj={obj} insertObject={insertObject} snapshot={snapshot} />

      {/* ── Hole / Solid + Group / Ungroup ────────────────────────────────────── */}
      {!isElectronics && (
        <div className="mb-2 flex items-center justify-between">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider">Type</div>
          <button
            onClick={() => { toggleHole(obj.id); snapshot() }}
            title="Holes carve out solids when grouped (Tinkercad-style)"
            className={`px-3 py-1 rounded text-xs transition-colors border ${
              obj.isHole
                ? 'bg-sky-800/40 text-sky-700 border-sky-700/50'
                : 'bg-gray-700 text-gray-300 border-gray-600/50'
            }`}
          >
            {obj.isHole ? '◌ Hole' : '◼ Solid'}
          </button>
        </div>
      )}
      {!isElectronics && secondaryObj && (
        <button
          onClick={async () => { await loadCSG(); if (groupSelected()) snapshot() }}
          className="w-full mb-2 py-1.5 rounded text-xs font-semibold bg-purple-700 hover:bg-purple-600 text-white transition-colors"
        >
          ⊕ Group selected (Ctrl+G)
        </button>
      )}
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
      {!obj.unionMembers && Array.isArray(obj.groupMembers) && obj.groupMembers.length > 0 && (
        <button
          onClick={async () => { await loadCSG(); if (ungroupSelected()) snapshot() }}
          className="w-full mb-2 py-1.5 rounded text-xs font-semibold bg-gray-700 hover:bg-gray-600 text-gray-100 transition-colors"
        >
          ⊟ Ungroup ({obj.groupMembers.length}) (Ctrl+Shift+G)
        </button>
      )}

      {/* Visibility */}
      <div className="mb-3 flex items-center justify-between">
        <div className="text-[10px] text-gray-400 uppercase tracking-wider">Visible</div>
        <button
          onClick={() => update({ visible: !obj.visible })}
          className={`px-3 py-1 rounded text-xs transition-colors ${
            obj.visible
              ? 'bg-green-700/50 text-green-700 border border-green-700/50'
              : 'bg-gray-700 text-gray-400 border border-gray-600/50'
          }`}
        >
          {obj.visible ? 'Shown' : 'Hidden'}
        </button>
      </div>

      {/* ── Inspect (measure / mass / size) ───────────────────────────────────── */}
      <InspectSection obj={obj} secondaryObj={objects.find(o => o.id === secondaryId) ?? null} />

      <div className="border-t border-gray-700/50 pt-3 flex gap-2">
        <button
          onClick={handleDuplicate}
          className="flex-1 bg-gray-700 hover:bg-gray-600 text-gray-200 text-xs py-1.5 rounded transition-colors"
        >
          Duplicate
        </button>
        <button
          onClick={handleDelete}
          className="flex-1 bg-red-800/60 hover:bg-red-700 text-red-700 text-xs py-1.5 rounded transition-colors"
        >
          Delete
        </button>
      </div>
      {!isElectronics && <SaveAssetButton obj={obj} />}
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

// ── Align: line up the primary + secondary selection along a world axis ────────
function AlignTools({ obj, secondaryObj, updateObject, snapshot }) {
  if (!secondaryObj) return null

  const apply = (axis, mode) => {
    const ma = objectManager.getMesh(obj.id)
    const mb = objectManager.getMesh(secondaryObj.id)
    if (!ma || !mb) return
    ma.updateMatrixWorld(true); mb.updateMatrixWorld(true)
    const ba = new THREE.Box3().setFromObject(ma)
    const bb = new THREE.Box3().setFromObject(mb)
    if (ba.isEmpty() || bb.isEmpty()) return

    // World-space target coordinate for the chosen reference edge/center.
    const lo = Math.min(ba.min[axis], bb.min[axis])
    const hi = Math.max(ba.max[axis], bb.max[axis])
    const target = mode === 'min' ? lo : mode === 'max' ? hi : (lo + hi) / 2

    ;[[obj, ba], [secondaryObj, bb]].forEach(([ob, box]) => {
      const cur = mode === 'min' ? box.min[axis] : mode === 'max' ? box.max[axis] : (box.min[axis] + box.max[axis]) / 2
      const pos = { ...ob.position }
      pos[axis] += target - cur
      updateObject(ob.id, { position: pos })
    })
    snapshot()
  }

  const Btn = ({ axis, mode, label }) => (
    <button
      onClick={() => apply(axis, mode)}
      className="flex-1 py-1 rounded text-[10px] bg-gray-700 hover:bg-amber-700 text-gray-200 hover:text-white transition-colors"
    >
      {label}
    </button>
  )

  return (
    <details className="mb-3 group">
      <summary className="text-[10px] text-gray-400 uppercase tracking-wider cursor-pointer hover:text-amber-400 flex items-center gap-1 select-none">
        <span className="text-gray-600 group-open:text-amber-400">▶</span>
        Align (2 objects)
      </summary>
      <div className="mt-2 flex flex-col gap-1.5">
        {['x', 'y', 'z'].map((axis) => (
          <div key={axis} className="flex items-center gap-1">
            <span className="w-3 text-[10px] font-bold text-gray-500 uppercase">{axis}</span>
            <Btn axis={axis} mode="min" label="Min" />
            <Btn axis={axis} mode="center" label="Center" />
            <Btn axis={axis} mode="max" label="Max" />
          </div>
        ))}
        <div className="text-[9px] text-gray-600">Lines up the two selected objects along each axis.</div>
      </div>
    </details>
  )
}

// ── Inspect: read-only mass / size / center, plus distance to a 2nd selection ──
function InspectRow({ label, value, accent }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-gray-500">{label}</span>
      <span className={`font-mono ${accent ? 'text-amber-700' : 'text-gray-300'}`}>{value}</span>
    </div>
  )
}

function InspectSection({ obj, secondaryObj }) {
  let mass = 0
  try { mass = effectiveMass(obj) } catch (_) {}

  // World-space bounding box (size + center) from the live mesh.
  let dims = null, center = null
  const mesh = objectManager.getMesh(obj.id)
  if (mesh) {
    mesh.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(mesh)
    if (!box.isEmpty()) {
      const s = box.getSize(new THREE.Vector3())
      const c = box.getCenter(new THREE.Vector3())
      dims   = { x: r3(s.x), y: r3(s.y), z: r3(s.z) }
      center = { x: r3(c.x), y: r3(c.y), z: r3(c.z) }
    }
  }

  // Distance between the two selected objects' centers (basic measure tool).
  let dist = null
  if (secondaryObj) {
    const a = obj.position, b = secondaryObj.position
    dist = r3(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z))
  }

  return (
    <details className="mb-3 group">
      <summary className="text-[10px] text-gray-400 uppercase tracking-wider cursor-pointer hover:text-amber-400 flex items-center gap-1 select-none">
        <span className="text-gray-600 group-open:text-amber-400">▶</span>
        Inspect
      </summary>
      <div className="mt-2 text-[11px] space-y-1">
        <InspectRow label="Mass" value={`${mass.toFixed(3)} kg`} />
        {dims   && <InspectRow label="Size W×H×D" value={`${dims.x} × ${dims.y} × ${dims.z}`} />}
        {center && <InspectRow label="Center" value={`${center.x}, ${center.y}, ${center.z}`} />}
        {dist != null
          ? <InspectRow label="↔ Distance to 2nd" value={`${dist} u`} accent />
          : <div className="text-[9px] text-gray-600 pt-0.5">Shift-select a second object to measure the distance between them.</div>}
      </div>
    </details>
  )
}

// ── Pattern / Mirror: clone the selected object in a linear/circular array or
//    mirror it across a world axis. All clones land in ONE undo step (one snapshot).
const PAT_AXES = ['x', 'y', 'z']

function PatternTools({ obj, insertObject, snapshot }) {
  const [tab, setTab]         = useState('linear')   // 'linear' | 'circular' | 'mirror'
  const [axis, setAxis]       = useState('x')
  const [count, setCount]     = useState(3)
  const [spacing, setSpacing] = useState(3)
  const [angle, setAngle]     = useState(360)

  const cloneWith = (overrides) => ({
    ...JSON.parse(JSON.stringify(obj)),
    id: crypto.randomUUID(),
    name: `${obj.name}_copy`,
    ...overrides,
    metadata: { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
  })

  const N = () => Math.max(2, Math.min(64, Math.round(count) || 2))

  const applyLinear = () => {
    const n = N()
    for (let i = 1; i < n; i++) {
      const p = { ...obj.position }; p[axis] += i * spacing
      insertObject(cloneWith({ position: p }))
    }
    snapshot()
  }

  const applyCircular = () => {
    const n = N()
    const axisVec = axis === 'x' ? new THREE.Vector3(1, 0, 0)
                  : axis === 'y' ? new THREE.Vector3(0, 1, 0)
                  : new THREE.Vector3(0, 0, 1)
    const full  = Math.abs(angle) >= 360
    const denom = full ? n : Math.max(1, n - 1)   // full circle leaves a gap; arc spans ends
    for (let i = 1; i < n; i++) {
      const rad = degToRad(angle) * (i / denom)
      const pos = new THREE.Vector3(obj.position.x, obj.position.y, obj.position.z).applyAxisAngle(axisVec, rad)
      const rot = { ...obj.rotation }; rot[axis] += rad
      insertObject(cloneWith({ position: { x: pos.x, y: pos.y, z: pos.z }, rotation: rot }))
    }
    snapshot()
  }

  const applyMirror = (ax) => {
    const position = { ...obj.position }; position[ax] = -position[ax]
    const scale    = { ...obj.scale };    scale[ax]    = -scale[ax]   // true reflection
    insertObject(cloneWith({ position, scale }))
    snapshot()
  }

  const tabBtn = (id, label) => (
    <button onClick={() => setTab(id)}
      className={`flex-1 py-1 rounded text-[10px] border transition-colors ${
        tab === id ? 'bg-amber-600/70 border-amber-500 text-white' : 'bg-gray-800 border-gray-600/40 text-gray-400 hover:text-slate-800'}`}>
      {label}
    </button>
  )
  const axisBtns = () => (
    <div className="flex gap-1">
      {PAT_AXES.map(a => (
        <button key={a} onClick={() => setAxis(a)}
          className={`flex-1 py-1 rounded text-[10px] uppercase border transition-colors ${
            axis === a ? 'bg-amber-600/70 border-amber-500 text-white' : 'bg-gray-800 border-gray-600/40 text-gray-400 hover:text-slate-800'}`}>{a}</button>
      ))}
    </div>
  )
  const numField = (label, value, set, step = 1) => (
    <label className="flex-1 text-[9px] text-gray-500">
      {label}
      <input type="number" step={step} value={value}
        onChange={e => set(parseFloat(e.target.value))}
        className="w-full mt-0.5 bg-gray-800 border border-gray-600/50 rounded text-[11px] text-slate-800 px-1.5 py-1 focus:outline-none focus:border-amber-500" />
    </label>
  )

  return (
    <details className="mb-3 group">
      <summary className="text-[10px] text-gray-400 uppercase tracking-wider cursor-pointer hover:text-amber-400 flex items-center gap-1 select-none">
        <span className="text-gray-600 group-open:text-amber-400">▶</span>
        Pattern / Mirror
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        <div className="flex gap-1">{tabBtn('linear', 'Linear')}{tabBtn('circular', 'Circular')}{tabBtn('mirror', 'Mirror')}</div>

        {tab === 'mirror' ? (
          <>
            <div className="text-[9px] text-gray-500">Mirror a copy across a world axis</div>
            <div className="flex gap-1">
              {PAT_AXES.map(a => (
                <button key={a} onClick={() => applyMirror(a)}
                  className="flex-1 py-1.5 rounded text-[10px] uppercase bg-gray-700 hover:bg-amber-700 text-gray-200 hover:text-white transition-colors">↔ {a}</button>
              ))}
            </div>
          </>
        ) : tab === 'linear' ? (
          <>
            {axisBtns()}
            <div className="flex gap-2">{numField('Count', count, setCount)}{numField('Spacing', spacing, setSpacing, 0.5)}</div>
            <button onClick={applyLinear}
              className="w-full py-1.5 rounded text-xs font-semibold bg-amber-700 hover:bg-amber-600 text-white transition-colors">Apply Linear Pattern</button>
          </>
        ) : (
          <>
            {axisBtns()}
            <div className="flex gap-2">{numField('Count', count, setCount)}{numField('Total °', angle, setAngle, 15)}</div>
            <div className="text-[9px] text-gray-600">Rotates copies around the world {axis.toUpperCase()}-axis through the origin.</div>
            <button onClick={applyCircular}
              className="w-full py-1.5 rounded text-xs font-semibold bg-amber-700 hover:bg-amber-600 text-white transition-colors">Apply Circular Pattern</button>
          </>
        )}
      </div>
    </details>
  )
}

function SaveAssetButton({ obj }) {
  const saveAsset = useAssetStore((s) => s.saveAsset)
  const [flash, setFlash] = useState(false)

  const handleSave = () => {
    saveAsset(obj)
    setFlash(true)
    setTimeout(() => setFlash(false), 1200)
  }

  return (
    <button
      onClick={handleSave}
      className={`mt-2 w-full py-1.5 text-xs rounded transition-all ${
        flash
          ? 'bg-indigo-700 text-indigo-100'
          : 'bg-gray-800 hover:bg-indigo-900/40 border border-gray-600/50 hover:border-indigo-700/50 text-gray-400 hover:text-indigo-300'
      }`}
    >
      {flash ? '✓ Saved to Library' : '📦 Save as Asset'}
    </button>
  )
}
