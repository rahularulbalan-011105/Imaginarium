import { requestRun } from '../utils/access.js'
import { useState, useEffect, useCallback, useRef } from 'react'
import { onSketchOutput, getSketchOutput, isSketchStarting } from '../managers/sketchRunner.js'
import { simulationManager } from '../managers/SimulationManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { useUiStore } from '../stores/uiStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore, SENSOR_TYPES } from '../stores/electronicsStore.js'
import { recordSnapshot } from '../managers/history/editorDispatch.js'
import { usePhysicsStore } from '../stores/physicsStore.js'
import { driveManager } from '../managers/DriveManager.js'
import { ENVIRONMENTS } from '../managers/physics/EnvironmentConfig.js'
import SimIssues, { SimModeBadge } from './SimIssues.jsx'
import { PartSimControls, hasSimControls } from './PartControls.jsx'
import Icon from './ui/IconClassic.jsx'
import ClearAllButton from './ClearAllButton.jsx'

const LEGGED_SPEED = 8     // scene units/s
const LEGGED_TURN  = 1.8   // rad/s
const TITLE_H = 44         // px, the title row: all that shows when minimised
const MIN_BELOW = 72       // dragging the top edge lower than this minimises
const VIEW_LEFT = 56       // px of the 3D view that always stays visible

export default function DrivePanel() {
  const setSimActive  = useUiStore(s => s.setSimActive)
  const objects       = useSceneStore(s => s.objects)
  const code          = useElectronicsStore(s => s.code)
  const connections   = useElectronicsStore(s => s.connections)
  const startSim      = useElectronicsStore(s => s.startSimulation)
  const stopSim       = useElectronicsStore(s => s.stopSimulation)
  const setMotorSpeed = useElectronicsStore(s => s.setMotorSpeed)
  const sensorValues  = useElectronicsStore(s => s.sensorValues)
  const setSensorValue = useElectronicsStore(s => s.setSensorValue)
  const autoSense     = useElectronicsStore(s => s.autoSense)
  const setAutoSense  = useElectronicsStore(s => s.setAutoSense)

  const environment     = usePhysicsStore(s => s.environment)
  const setEnvironment  = usePhysicsStore(s => s.setEnvironment)
  const wind            = usePhysicsStore(s => s.wind)
  const airDensity      = usePhysicsStore(s => s.airDensity)
  const gravity         = usePhysicsStore(s => s.gravity)
  const isLeggedRobot   = usePhysicsStore(s => s.isLeggedRobot)
  const leggedCaps      = usePhysicsStore(s => s.leggedCaps)
  const canTurn         = leggedCaps?.canTurn !== false
  const setLeggedControl = usePhysicsStore(s => s.setLeggedControl)

  const [running,   setRunning]   = useState(false)
  const [error,     setError]     = useState(null)
  const [serialLog, setSerialLog] = useState('')
  const [robotMass, setRobotMass] = useState(null)
  const [oledText,  setOledText]  = useState('')
  const [buzzFreq,  setBuzzFreq]  = useState(0)

  const keysHeld   = useRef(new Set())
  const btnsHeld   = useRef(new Set())   // button IDs held via mouse

  // Poll running state
  useEffect(() => {
    const id = setInterval(() => setRunning(simulationManager.isRunning()), 100)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const id = setInterval(() => {
      setRobotMass(driveManager.isActive ? driveManager._totalMass : null)
    }, 500)
    return () => clearInterval(id)
  }, [])


  // ── Legged robot: arrow key controls ────────────────────────────────────────
  const applyLeggedControl = useCallback(() => {
    const k = keysHeld.current
    const b = btnsHeld.current
    const fwd  = k.has('ArrowUp')    || b.has('fwd')
    const back = k.has('ArrowDown')  || b.has('back')
    const left = k.has('ArrowLeft')  || b.has('left')
    const right= k.has('ArrowRight') || b.has('right')
    const speed = (fwd ? LEGGED_SPEED : 0) + (back ? -LEGGED_SPEED : 0)
    // A robot that can't turn (no twist joint) ignores ←/→ — DriveManager
    // enforces it too; this just keeps the UI honest.
    let turn    = canTurn ? (left ? LEGGED_TURN : 0) + (right ? -LEGGED_TURN : 0) : 0
    // Steer like a car: reversing with → swings the robot's back to ITS right
    // (facing north: ↓ + → heads south-east), so the spin flips in reverse.
    // Turning on the spot (no ↑/↓) is unchanged: → still turns clockwise.
    if (speed < 0) turn = -turn
    setLeggedControl(speed, turn)
  }, [setLeggedControl, canTurn])

  useEffect(() => {
    if (!isLeggedRobot) return
    const onKeyDown = (e) => {
      if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) {
        e.preventDefault()
        keysHeld.current.add(e.key)
        applyLeggedControl()
      }
    }
    const onKeyUp = (e) => {
      keysHeld.current.delete(e.key)
      applyLeggedControl()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup',   onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup',   onKeyUp)
      keysHeld.current.clear()
      setLeggedControl(0, 0)
    }
  }, [isLeggedRobot, applyLeggedControl, setLeggedControl])

  const btnDown = (id) => { btnsHeld.current.add(id);    applyLeggedControl() }
  const btnUp   = (id) => { btnsHeld.current.delete(id); applyLeggedControl() }

  // A program started from Blocks or C++ prints here too.
  useEffect(() => {
    const show = ({ serial, runtimeError }) => { setSerialLog(serial.slice(-2000)); setError(runtimeError) }
    if (simulationManager.isRunning() || isSketchStarting()) show(getSketchOutput())
    return onSketchOutput(show)
  }, [])

  // ── Wheeled: code run/stop ───────────────────────────────────────────────────
  const handleRun = useCallback((auto = false) => {
    if (!requestRun('code')) return
    setError(null)
    setSerialLog('')
    window.dispatchEvent(new CustomEvent('constructa:code-run', { detail: { auto } }))   // count in-sim ▶ Run Code (App listener)
    setOledText('')
    setBuzzFreq(0)
    simulationManager.configure(
      connections,
      objects,
      setMotorSpeed,
      (msg) => { setError(msg); stopSim() },
      (out) => setSerialLog(p => {
        const next = p + out
        return next.length > 2000 ? next.slice(next.length - 2000) : next
      }),
      (ledId, brightness) => objectManager.animateLed(ledId, brightness),
      undefined,                              // onServoAngle (servoAngles read in the render loop)
      (text) => setOledText(text),            // onOled  → OLED screen readout
      (id, freq) => setBuzzFreq(freq),        // onBuzzer → buzzer indicator
    )
    const err = simulationManager.start(code)
    if (err) setError(err.error)
    else     startSim()
  }, [code, connections, objects, startSim, stopSim, setMotorSpeed])

  const handleStop = useCallback(() => {
    simulationManager.stop()
    objectManager.resetAllLeds?.()
    stopSim()
    setError(null)
    setOledText('')
    setBuzzFreq(0)
  }, [stopSim])

  const handleExit = useCallback(() => {
    if (simulationManager.isRunning()) { simulationManager.stop(); stopSim() }
    setSimActive(false)
  }, [setSimActive, stopSim])

  // Let the guided coach leave the simulation programmatically (final tutorial beat).
  useEffect(() => {
    const onExit = () => handleExit()
    window.addEventListener('constructa:exit-sim', onExit)
    return () => window.removeEventListener('constructa:exit-sim', onExit)
  }, [handleExit])

  const hasConnections = Object.keys(connections).length > 0
  const hasMotors = objects.some(o =>
    o.type === 'motor' || o.type === 'motor_bo' || o.type === 'motor_dc' || o.type === 'motor_enc' || o.type === 'servo_cr')

  // Simulate runs the robot's program too: one click from editing to a moving
  // robot, instead of Simulate → Run code. Only when a board is wired up and no
  // program is already running (Code → Run starts its own).
  const autoRan = useRef(false)
  useEffect(() => {
    const t = setTimeout(() => {
      if (autoRan.current || simulationManager.isRunning() || isSketchStarting()) return
      const hasBoard = objects.some(o => o.type === 'arduino' || o.type === 'subo' || o.type === 'esp32')
      if (!hasBoard || !hasConnections || !code?.trim()) return
      autoRan.current = true
      handleRun(true)
    }, 400)
    return () => clearTimeout(t)
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  // Legged robot info from driveManager
  const legCount  = isLeggedRobot ? (driveManager._leggedSystem?.numLegs ?? 0)  : 0
  const gaitLabel = isLeggedRobot ? (driveManager._leggedSystem?.gaitType ?? '') : ''

  // Peripherals present in the scene
  const sensors   = objects.filter(o => SENSOR_TYPES.has(o.type))
  const hasOled   = objects.some(o => o.type === 'oled')
  const hasBuzzer = objects.some(o => o.type === 'buzzer')
  const hasSubo   = objects.some(o => o.type === 'subo')
  const partCtl   = objects.filter(hasSimControls)     // catalogue parts: buttons, knobs, meters

  // ── Size: drag the top edge to extend / shrink, or minimise to the title row ──
  const pane       = useUiStore(s => s.simPane)
  const setSimPane = useUiStore(s => s.setSimPane)
  const paneRef    = useRef(null)
  const stopResize = useRef(null)
  const toggleMin  = () => setSimPane({ minimized: !pane.minimized })

  // Styled directly while dragging (no re-render per pointer move); saved on release.
  const startResize = (e) => {
    const el = paneRef.current
    if (e.button !== 0 || !el?.parentElement) return
    e.preventDefault()
    const bottom = el.getBoundingClientRect().bottom
    const max = el.parentElement.clientHeight - VIEW_LEFT
    const startY = e.clientY
    let next = null
    const move = (ev) => {
      if (!next && Math.abs(ev.clientY - startY) < 3) return
      const wanted = bottom - ev.clientY
      const minimized = wanted < MIN_BELOW
      next = minimized ? { minimized } : { minimized, height: Math.round(Math.min(max, wanted)) }
      el.style.height = minimized ? `${TITLE_H}px` : `${next.height}px`
      el.dataset.minimized = minimized
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      document.body.style.cursor = ''
      if (!next) return
      delete el.dataset.minimized
      el.style.height = next.minimized ? '' : `${next.height}px`
      setSimPane(next)
    }
    document.body.style.cursor = 'ns-resize'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    stopResize.current = up
  }
  useEffect(() => () => stopResize.current?.(), [])

  const extended = !pane.minimized && pane.height != null
  // Clear of the tucked-away code's strip on the left edge (CenterWorkspace COLLAPSED_W).
  const codeStrip = useUiStore(s => s.codePane.collapsed && (s.activePanel === 'code' || s.activePanel === 'blocks'))

  return (
    <div ref={paneRef} className="sim-pane absolute bottom-0 left-0 right-0 z-20 flex flex-col"
      style={{ left: codeStrip ? 40 : 0, height: extended ? pane.height : '', maxHeight: `calc(100% - ${VIEW_LEFT}px)`, background: 'rgb(var(--g-900))', borderTop: '1px solid rgb(var(--g-700))', boxShadow: '0 -4px 16px rgb(0 0 0 / 0.06)' }}>

      {/* Bottom-right of the 3D view, riding on the pane's top edge. */}
      <ClearAllButton position="bottom-full mb-2" />

      {/* Top edge: drag to resize, double-click to go back to the normal size. */}
      <div role="separator" aria-orientation="horizontal" aria-label="Resize the simulation panel"
        onPointerDown={startResize} onDoubleClick={() => setSimPane({ minimized: false, height: null })}
        title="Drag to resize. Double-click for the normal size."
        className="group absolute left-0 right-0 flex items-center justify-center cursor-ns-resize"
        style={{ top: -6, height: 12, zIndex: 1, touchAction: 'none' }}>
        <span className="w-12 h-1 rounded-full bg-gray-600 group-hover:bg-orange-500 transition-colors" />
      </div>

      {/* Title bar */}
      <div className="shrink-0 flex items-center gap-3 px-4 h-11" style={{ borderBottom: '1px solid rgb(var(--g-700))' }}>
        <span className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: 'rgb(var(--g-50))' }}>
          <span className="w-2 h-2 rounded-full bg-orange-500 animate-pulse" aria-hidden="true" />
          {isLeggedRobot ? 'Simulating: walking robot' : 'Simulating'}
        </span>
        {running && !isLeggedRobot && (
          <span className="text-[12px]" style={{ color: 'rgb(var(--g-500))' }}>· code running</span>
        )}
        <SimModeBadge />
        <RealtimeBadge />
        <button
          onClick={toggleMin}
          className="ml-auto w-7 h-7 flex items-center justify-center ui-icon-btn"
          aria-expanded={!pane.minimized}
          aria-label={pane.minimized ? 'Show the simulation panel' : 'Minimise the simulation panel'}
          title={pane.minimized ? 'Show the panel' : 'Minimise the panel'}
        >
          <Icon name="chevronDown" size={16} style={{ transform: pane.minimized ? 'rotate(180deg)' : 'none' }} />
        </button>
        <button
          data-tour="sim-exit"
          onClick={handleExit}
          className="sim-stop"
        >
          Stop simulation
        </button>
      </div>

      {/* Everything below the title stays mounted while minimised. */}
      <div className="sim-pane-body flex-1 min-h-0 flex-col overflow-y-auto" style={{ display: pane.minimized ? 'none' : 'flex' }}>

      {/* Physics status bar */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-4 py-2 text-[12px]" style={{ borderBottom: '1px solid rgb(var(--g-700))' }}>
        <div className="flex items-center gap-1.5">
          <span className="text-gray-500">Environment</span>
          <select
            value={environment}
            onChange={e => { setEnvironment(e.target.value); recordSnapshot('Environment') }}
            className="bg-gray-800 text-gray-200 border border-gray-700/60 rounded-lg px-2 py-1 text-[12px] focus:outline-none cursor-pointer"
          >
            {Object.entries(ENVIRONMENTS).map(([key, env]) => (
              <option key={key} value={key}>{env.label}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1">
          <span className="text-gray-500">Gravity</span>
          <span className="text-gray-200">{Math.abs(gravity).toFixed(2)} m/s²</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="text-gray-500">Air</span>
          <span className="text-gray-200">{airDensity.toFixed(3)} kg/m³</span>
        </div>
        {robotMass !== null && (
          <div className="flex items-center gap-1">
            <span className="text-gray-500">Mass</span>
            <span className="text-gray-200">{robotMass.toFixed(3)} kg</span>
          </div>
        )}
        {wind.speed > 0 && (
          <div className="flex items-center gap-1">
            <span className="text-gray-500">Wind</span>
            <span className="text-teal-400 font-mono">{wind.speed.toFixed(1)} m/s</span>
          </div>
        )}
      </div>

      {/* ── Peripherals: live sensor inputs + OLED + buzzer + SUBO on-board ───── */}
      {(sensors.length > 0 || hasOled || hasBuzzer || hasSubo || partCtl.length > 0) && (
        <div className="flex flex-wrap items-end gap-4 px-4 py-2 bg-gray-950/60 border-b border-gray-800/60">
          {sensors.some(s => s.type === 'ir_sensor' || s.type === 'ultrasonic' || SCENE_DRIVEN.has(s.type)) && (
            <div className="flex flex-col">
              <div className="text-[9px] text-gray-500 mb-0.5">Detection</div>
              <button onClick={() => setAutoSense(a => !a)}
                title="Auto = sensors detect shapes you bring near them in the scene. Manual = set values by hand."
                className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors ${autoSense ? 'bg-cyan-700 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>
                {autoSense ? 'Auto (scene)' : 'Manual'}
              </button>
            </div>
          )}
          {sensors.map(s => (
            <SensorControl key={s.id} obj={s} value={sensorValues[s.id]} values={sensorValues} auto={autoSense}
              onChange={v => setSensorValue(s.id, v)} setValue={setSensorValue} />
          ))}
          {partCtl.map(o => <PartSimControls key={o.id} obj={o} />)}
          {hasOled && <OledScreen text={oledText} />}
          {hasBuzzer && (
            <div className="flex flex-col">
              <div className="text-[9px] text-gray-500 mb-0.5">Buzzer</div>
              <div className={`px-2 py-1 rounded text-[10px] font-mono ${buzzFreq > 0 ? 'bg-amber-700 text-white animate-pulse' : 'bg-gray-800 text-gray-500'}`}>
                {buzzFreq > 0 ? `♪ ${Math.round(buzzFreq)} Hz` : 'silent'}
              </div>
            </div>
          )}
          {hasSubo && (
            <div className="flex flex-col">
              <div className="text-[9px] text-gray-500 mb-0.5">SUBO buttons</div>
              <div className="flex gap-1.5">
                {[['SUBO_BTN_L', 'L (GPIO1)'], ['SUBO_BTN_R', 'R (GPIO47)']].map(([key, label]) => (
                  <button
                    key={key}
                    title={`Hold to press: digitalRead reads LOW while held (${label})`}
                    onMouseDown={() => setSensorValue(key, 1)}
                    onMouseUp={() => setSensorValue(key, 0)}
                    onMouseLeave={() => setSensorValue(key, 0)}
                    onTouchStart={() => setSensorValue(key, 1)}
                    onTouchEnd={() => setSensorValue(key, 0)}
                    className={`px-2 py-1 rounded text-[10px] font-semibold select-none transition-colors ${sensorValues[key] ? 'bg-purple-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Why isn't it moving? — CAD / Electronics / Code issues */}
      <SimIssues />

      {/* ── Legged controls ─────────────────────────────────────────────────── */}
      {isLeggedRobot ? (
        <div className="flex items-center gap-5 px-4 py-2.5">
          {/* D-pad */}
          <div className="shrink-0 grid grid-cols-3 grid-rows-3 gap-1 w-[88px] h-[88px]">
            <div />
            <button
              onMouseDown={() => btnDown('fwd')}  onMouseUp={() => btnUp('fwd')}
              onMouseLeave={() => btnUp('fwd')}   onTouchStart={() => btnDown('fwd')} onTouchEnd={() => btnUp('fwd')}
              className="flex items-center justify-center bg-gray-700 hover:bg-orange-500 hover:text-white active:bg-orange-600 rounded-lg text-gray-100 text-[14px] select-none cursor-pointer transition-colors"
            >▲</button>
            <div />
            <button
              onMouseDown={() => btnDown('left')} onMouseUp={() => btnUp('left')}
              onMouseLeave={() => btnUp('left')}  onTouchStart={() => btnDown('left')} onTouchEnd={() => btnUp('left')}
              disabled={!canTurn} title={canTurn ? undefined : leggedCaps.reason}
              className="flex items-center justify-center bg-gray-700 hover:bg-orange-500 hover:text-white active:bg-orange-600 disabled:opacity-30 disabled:hover:bg-gray-700 disabled:cursor-not-allowed rounded-lg text-gray-100 text-[14px] select-none cursor-pointer transition-colors"
            >◄</button>
            <div className="flex items-center justify-center bg-gray-800/60 rounded text-[9px] text-gray-600">●</div>
            <button
              onMouseDown={() => btnDown('right')} onMouseUp={() => btnUp('right')}
              onMouseLeave={() => btnUp('right')}  onTouchStart={() => btnDown('right')} onTouchEnd={() => btnUp('right')}
              disabled={!canTurn} title={canTurn ? undefined : leggedCaps.reason}
              className="flex items-center justify-center bg-gray-700 hover:bg-orange-500 hover:text-white active:bg-orange-600 disabled:opacity-30 disabled:hover:bg-gray-700 disabled:cursor-not-allowed rounded-lg text-gray-100 text-[14px] select-none cursor-pointer transition-colors"
            >►</button>
            <div />
            <button
              onMouseDown={() => btnDown('back')} onMouseUp={() => btnUp('back')}
              onMouseLeave={() => btnUp('back')}  onTouchStart={() => btnDown('back')} onTouchEnd={() => btnUp('back')}
              className="flex items-center justify-center bg-gray-700 hover:bg-orange-500 hover:text-white active:bg-orange-600 rounded-lg text-gray-100 text-[14px] select-none cursor-pointer transition-colors"
            >▼</button>
            <div />
          </div>

          {/* Info / hints */}
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-semibold text-gray-100">
                {legCount > 0 ? `${legCount}-legged robot` : 'Legged robot'}
              </span>
              {gaitLabel && (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-800/50 border border-purple-700/50 text-purple-300 uppercase tracking-wider">
                  {gaitLabel}
                </span>
              )}
            </div>
            <div className="text-[10px] text-gray-400 space-y-0.5">
              <div>Hold <kbd className="px-1 py-0.5 text-[9px] bg-gray-700 rounded">{canTurn ? '↑↓←→' : '↑↓'}</kbd> arrow keys to walk · buttons above work too</div>
              {!canTurn && <div className="text-amber-400">Forward / back only: {leggedCaps.reason.replace(/^Can't turn: /, '')}</div>}
              <div className="text-gray-500">Gait runs automatically when the legs can step. No code needed</div>
              {running && (
                <div className="text-indigo-400">Code running · servos may override gait</div>
              )}
            </div>
          </div>

          {/* Optional: also allow running code for custom gait algorithms */}
          <div className="shrink-0 flex flex-col gap-1.5">
            <button
              data-tour="sim-run-code"
              onClick={running ? handleStop : () => handleRun()}
              disabled={!running && !hasConnections}
              className={`${running ? 'ui-btn' : 'ui-btn ui-btn-primary'} disabled:opacity-40 disabled:cursor-not-allowed`}
              style={running ? { color: '#b91c1c', borderColor: 'rgb(220 38 38 / 0.45)' } : undefined}
              title={hasConnections ? 'Run your servo code' : 'Wire a servo to the board first'}
            >
              {running ? 'Stop code' : 'Run code'}
            </button>
            {error && <div className="text-red-400 text-[9px] max-w-[140px] break-all">{error}</div>}
          </div>
        </div>

      ) : (
        /* ── Wheeled controls ─────────────────────────────────────────────── */
        <div className="flex items-center gap-5 px-4 py-2.5">
          <button
            data-tour="sim-run-code"
            onClick={running ? handleStop : () => handleRun()}
            disabled={!running && !hasConnections && !hasMotors}
            className={`shrink-0 ${running ? 'ui-btn' : 'ui-btn ui-btn-primary'} disabled:opacity-40 disabled:cursor-not-allowed`}
            style={{ height: 36, padding: '0 18px', ...(running ? { color: '#b91c1c', borderColor: 'rgb(220 38 38 / 0.45)' } : null) }}
          >
            {running ? 'Stop code' : 'Run code'}
          </button>

          <div className="flex-1 min-w-0">
            {error ? (
              <div className="text-red-400 text-[10px] font-mono break-all">{error}</div>
            ) : running ? (
              <div className="text-[10px] text-gray-400 space-y-0.5">
                {serialLog && (
                  <div className="font-mono text-cyan-400/80 truncate">{serialLog.slice(-120)}</div>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                {!hasMotors && <div className="sim-note">No motors yet. Add one from Electronics.</div>}
                {hasMotors && !hasConnections && <div className="sim-note">Motors are not wired to the board yet.</div>}
              </div>
            )}
          </div>

        </div>
      )}

      {/* Extending the panel opens up the serial output. */}
      {extended && <SerialMonitor text={serialLog} />}
      </div>
    </div>
  )
}

/** Everything the program printed, filling the extra height; follows the newest line. */
function SerialMonitor({ text }) {
  const ref = useRef(null)
  useEffect(() => { if (ref.current) ref.current.scrollTop = ref.current.scrollHeight }, [text])
  return (
    <div className="flex-1 flex flex-col px-4 pb-2" style={{ minHeight: 72 }}>
      <div className="text-[11px] text-gray-500 py-1">Serial output</div>
      <pre ref={ref} className="flex-1 min-h-0 overflow-auto rounded border border-gray-700 px-2 py-1 font-mono text-[11px] whitespace-pre-wrap text-gray-300">
        {text || 'Nothing printed yet. Serial.println() in your code shows up here.'}
      </pre>
    </div>
  )
}

// Live input control for a sensor — drives what digitalRead/analogRead/pulseIn return.
// In Auto mode IR/ultrasonic are read-only (driven by scene raycast); gas is always manual.
// Honest real-time indicator: appears only when this computer can't keep the
// simulation at real speed (frames too slow → physics catch-up is capped → slow
// motion). Polls DriveManager at 2 Hz; no per-frame React work.
function RealtimeBadge() {
  const [rt, setRt] = useState(1)
  useEffect(() => {
    const id = setInterval(() => setRt(Math.round((driveManager.simStats?.realtime ?? 1) * 100) / 100), 500)
    return () => clearInterval(id)
  }, [])
  if (rt >= 0.9) return null
  return (
    <span className="text-[10px] font-semibold px-2 py-0.5 rounded border"
      style={{ color: '#fbbf24', borderColor: 'rgba(251,191,36,0.4)', background: 'rgba(251,191,36,0.08)' }}
      title="This computer can't run the simulation at full speed, so it runs in slow motion (the physics stays correct, just slower). Closing other apps and browser tabs can help.">
      Slow motion · {Math.round(rt * 100)}% of real time
    </span>
  )
}

// New module / I²C sensors that also read the scene in Auto mode.
const SCENE_DRIVEN = new Set(['pir_sensor', 'bmp280', 'accelerometer', 'gyroscope'])

// A 0–100 % slider for the comparator modules (flame / soil / rain / sound),
// with the module's real output shown underneath so the polarity is clear.
function LevelSlider({ obj, value, def, label, accent, onChange, outputs }) {
  const v = value ?? def
  return (
    <div className="flex flex-col">
      <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="font-mono text-gray-300">{label} {v}%</span></div>
      <input type="range" min="0" max="100" value={v} onChange={e => onChange(+e.target.value)} className={`w-36 ${accent}`} />
      <div className="text-[9px] font-mono text-gray-600">{outputs(v)}</div>
    </div>
  )
}

// Live readout of a BMP280 / MPU6050 while Auto mode drives it from the scene.
function I2cLive({ id, fmt }) {
  const [r, setR] = useState(null)
  useEffect(() => {
    const t = setInterval(() => setR(simulationManager.i2cReadings?.[id] ?? null), 250)
    return () => clearInterval(t)
  }, [id])
  return <div className="px-2 py-1 rounded text-[10px] font-mono bg-gray-800 text-teal-300 min-w-[120px]">{r ? fmt(r) : 'not on the I²C bus'}</div>
}

function Toggle({ on, onLabel, offLabel, onClick, auto }) {
  return auto ? (
    <div className={`px-2 py-1 rounded text-[10px] font-semibold ${on ? 'bg-green-700 text-white' : 'bg-gray-800 text-gray-500'}`}>{on ? onLabel : offLabel}</div>
  ) : (
    <button onClick={onClick}
      className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors ${on ? 'bg-green-700 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>
      {on ? onLabel : offLabel}
    </button>
  )
}

function SensorControl({ obj, value, values = {}, onChange, setValue, auto }) {
  if (obj.type === 'pir_sensor') {
    const on = !!value
    return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="font-mono">OUT {on ? 'HIGH' : 'LOW'}</span></div>
        <Toggle auto={auto} on={on} onLabel="Motion detected" offLabel={auto ? 'No motion' : 'No motion (click)'} onClick={() => onChange(on ? 0 : 1)} />
      </div>
    )
  }
  if (obj.type === 'touch_sensor') {
    const on = !!value
    return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="font-mono">OUT {on ? 'HIGH' : 'LOW'}</span></div>
        <button onPointerDown={() => onChange(1)} onPointerUp={() => onChange(0)} onPointerLeave={() => on && onChange(0)}
          className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors select-none ${on ? 'bg-green-700 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>
          {on ? 'Touching' : 'Hold to touch'}
        </button>
      </div>
    )
  }
  if (obj.type === 'hall_sensor') {
    const on = !!value
    return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="font-mono">OUT {on ? 'LOW' : 'HIGH'}</span></div>
        <Toggle on={on} onLabel="Magnet near" offLabel="No magnet" onClick={() => onChange(on ? 0 : 1)} />
      </div>
    )
  }
  if (obj.type === 'flame_sensor') return (
    <LevelSlider obj={obj} value={value} def={0} label="flame" accent="accent-orange-500" onChange={onChange}
      outputs={v => `DO ${v >= 50 ? 'LOW (flame)' : 'HIGH'} · AO ≈${Math.round(1015 - v * 9.6)}`} />
  )
  if (obj.type === 'soil_moisture') return (
    <LevelSlider obj={obj} value={value} def={30} label="moisture" accent="accent-green-500" onChange={onChange}
      outputs={v => `DO ${v >= 40 ? 'LOW (wet)' : 'HIGH (dry)'} · AO ≈${Math.round(1015 - v * 7.65)}`} />
  )
  if (obj.type === 'rain_sensor') return (
    <LevelSlider obj={obj} value={value} def={0} label="wet" accent="accent-sky-500" onChange={onChange}
      outputs={v => `DO ${v >= 30 ? 'LOW (rain)' : 'HIGH (dry)'} · AO ≈${Math.round(1018 - v * 8.2)}`} />
  )
  if (obj.type === 'sound_sensor') return (
    <LevelSlider obj={obj} value={value} def={10} label="sound" accent="accent-pink-500" onChange={onChange}
      outputs={v => `DO ${v >= 50 ? 'HIGH (loud)' : 'LOW'} · AO 512±${Math.round(v * 5)}`} />
  )
  if (obj.type === 'bmp280') {
    const temp = values[`${obj.id}:temp`] ?? 25
    const alt  = values[`${obj.id}:alt`] ?? 0
    return (
      <div className="flex flex-col gap-1">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="font-mono text-gray-300">{(1013.25 * Math.pow(1 - alt / 44330, 5.255)).toFixed(1)} hPa</span></div>
        <label className="text-[9px] text-gray-500 flex items-center gap-1.5">
          <span className="w-8">Temp</span>
          <input type="range" min="-20" max="60" value={temp} onChange={e => setValue(`${obj.id}:temp`, +e.target.value)} className="w-28 accent-red-500" />
          <span className="text-red-300 font-mono w-10">{temp}°C</span>
        </label>
        <label className="text-[9px] text-gray-500 flex items-center gap-1.5" title={auto ? 'Auto: the part’s height in the scene is added on top' : undefined}>
          <span className="w-8">Alt</span>
          <input type="range" min="0" max="3000" step="10" value={alt} onChange={e => setValue(`${obj.id}:alt`, +e.target.value)} className="w-28 accent-sky-500" />
          <span className="text-sky-300 font-mono w-10">{alt} m</span>
        </label>
        {auto && <I2cLive id={obj.id} fmt={r => `${(r.pressure / 100).toFixed(2)} hPa · ${r.temp.toFixed(1)}°C`} />}
      </div>
    )
  }
  if (obj.type === 'accelerometer' || obj.type === 'gyroscope') {
    const acc = obj.type === 'accelerometer'
    if (auto) return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5" title="Auto: reads the part’s real tilt and movement in the scene">{obj.name} · scene motion</div>
        <I2cLive id={obj.id} fmt={r => acc
          ? `a ${r.ax.toFixed(2)} ${r.ay.toFixed(2)} ${r.az.toFixed(2)} g`
          : `ω ${r.gx.toFixed(0)} ${r.gy.toFixed(0)} ${r.gz.toFixed(0)} °/s`} />
      </div>
    )
    const axes = acc ? [['roll', 'Roll', -90, 90, '°'], ['pitch', 'Pitch', -90, 90, '°']]
      : [['gx', 'X', -250, 250, '°/s'], ['gy', 'Y', -250, 250, '°/s'], ['gz', 'Z', -250, 250, '°/s']]
    return (
      <div className="flex flex-col gap-1">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name}</div>
        {axes.map(([k, label, min, max, unit]) => {
          const v = values[`${obj.id}:${k}`] ?? 0
          return (
            <label key={k} className="text-[9px] text-gray-500 flex items-center gap-1.5">
              <span className="w-8">{label}</span>
              <input type="range" min={min} max={max} value={v} onChange={e => setValue(`${obj.id}:${k}`, +e.target.value)} className="w-28 accent-violet-500" />
              <span className="text-violet-300 font-mono w-12">{v}{unit}</span>
            </label>
          )
        })}
      </div>
    )
  }
  if (obj.type === 'ldr_sensor') {
    const raw = value ?? 512
    return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="text-yellow-300 font-mono">{raw}</span> <span className="text-gray-600">(0–1023)</span></div>
        <input type="range" min="0" max="1023" value={raw} onChange={e => onChange(+e.target.value)} className="w-36 accent-yellow-500" />
      </div>
    )
  }
  if (obj.type === 'dht11') {
    const temp = value ?? 25
    const hum  = values[`${obj.id}:hum`] ?? 50
    return (
      <div className="flex flex-col gap-1">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name}</div>
        <label className="text-[9px] text-gray-500 flex items-center gap-1.5">
          <span className="w-8">Temp</span>
          <input type="range" min="0" max="50" value={temp} onChange={e => onChange(+e.target.value)} className="w-28 accent-red-500" />
          <span className="text-red-300 font-mono w-8">{temp}°C</span>
        </label>
        <label className="text-[9px] text-gray-500 flex items-center gap-1.5">
          <span className="w-8">Hum</span>
          <input type="range" min="0" max="100" value={hum} onChange={e => setValue(`${obj.id}:hum`, +e.target.value)} className="w-28 accent-sky-500" />
          <span className="text-sky-300 font-mono w-8">{hum}%</span>
        </label>
      </div>
    )
  }
  if (obj.type === 'color_sensor') {
    const rgb = values[`${obj.id}:rgb`] ?? { r: 120, g: 90, b: 60 }
    const swatches = [
      ['Red', 220, 40, 40], ['Green', 40, 200, 80], ['Blue', 50, 90, 220],
      ['Yellow', 230, 210, 40], ['White', 235, 235, 235], ['Black', 20, 20, 20],
    ]
    return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="font-mono" style={{ color: `rgb(${rgb.r},${rgb.g},${rgb.b})` }}>■</span></div>
        <div className="flex gap-1 flex-wrap">
          {swatches.map(([name, r, g, b]) => (
            <button key={name} title={name} onClick={() => setValue(`${obj.id}:rgb`, { r, g, b })}
              className="w-5 h-5 rounded border border-gray-600 hover:scale-110 transition-transform" style={{ background: `rgb(${r},${g},${b})` }} />
          ))}
        </div>
      </div>
    )
  }
  if (obj.type === 'ir_sensor') {
    const on = !!value
    return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name}</div>
        {auto ? (
          <div className={`px-2 py-1 rounded text-[10px] font-semibold ${on ? 'bg-green-700 text-white' : 'bg-gray-800 text-gray-500'}`}>
            {on ? 'Object detected' : 'Clear'}
          </div>
        ) : (
          <button onClick={() => onChange(on ? 0 : 1)}
            className={`px-2 py-1 rounded text-[10px] font-semibold transition-colors ${on ? 'bg-green-700 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}>
            {on ? 'Object detected' : 'Clear (no object)'}
          </button>
        )}
      </div>
    )
  }
  if (obj.type === 'ultrasonic') {
    const cm = value ?? 100
    return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="text-teal-300 font-mono">{cm} cm</span></div>
        {auto ? (
          <div className="px-2 py-1 rounded text-[10px] font-mono bg-gray-800 text-teal-300 min-w-[80px]">{cm >= 400 ? 'no echo' : `${cm} cm`}</div>
        ) : (
          <input type="range" min="2" max="400" value={cm} onChange={e => onChange(+e.target.value)} className="w-36 accent-teal-500" />
        )}
      </div>
    )
  }
  if (obj.type === 'gas_sensor') {
    const g = value ?? 100
    return (
      <div className="flex flex-col">
        <div className="text-[9px] text-gray-500 mb-0.5">{obj.name} · <span className="text-orange-300 font-mono">{g}</span></div>
        <input type="range" min="0" max="1023" value={g} onChange={e => onChange(+e.target.value)} className="w-36 accent-orange-500" />
      </div>
    )
  }
  return null
}

// OLED screen readout — mirrors what display.print/println + display() pushed.
function OledScreen({ text }) {
  return (
    <div className="flex flex-col">
      <div className="text-[9px] text-gray-500 mb-0.5">OLED</div>
      <pre className="bg-black text-cyan-300 font-mono text-[9px] leading-tight rounded px-2 py-1 border border-cyan-900/60 min-w-[150px] min-h-[46px] max-h-[60px] whitespace-pre-wrap overflow-hidden">{text || ''}</pre>
    </div>
  )
}
