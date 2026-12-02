import Icon from './ui/Icon.jsx'
import { getTrixTheme } from '../blockly/trixTheme.js'
import TrixIcon from './ui/TrixIcon.jsx'
import { useEffect, useRef, useState } from 'react'
import * as Blockly from 'blockly'
import { useElectronicsStore, isHandWrittenCode } from '../stores/electronicsStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { simulationManager } from '../managers/SimulationManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { defineArduinoBlocks, ARDUINO_TOOLBOX } from '../blockly/arduinoBlocks.js'
import { arduinoGenerator } from '../blockly/arduinoGenerator.js'
import { analyzeArduino } from '../utils/arduinoDiagnostics.js'
import { enterSimForCode } from '../managers/simForCode.js'
import { resetRobotToStart } from '../managers/simControl.js'
import CompilerOutput from './CompilerOutput.jsx'
import { askConfirm } from './ui/dialog.jsx'

// A fresh workspace starts with a setup/loop container.
const STARTER = {
  blocks: {
    languageVersion: 0,
    blocks: [{ type: 'arduino_setup_loop', x: 40, y: 40 }],
  },
}

// Blocks open at the Trix size (shown as 100%).
const BASE_SCALE = 0.8
// Blocks in the palette (block list) are drawn at this size, independent of the program zoom.
const FLYOUT_SCALE = 0.85

// Frame a loaded program so it reads from the top: zoom out just enough to fit it
// (never below the minimum zoom, never above the Trix size), centre it sideways and
// put its first block just under the note bar. scrollCenter() alone centres a long
// program vertically, which cuts off its start (setup) and its end.
const FRAME_TOP = 90
function frameProgram(ws) {
  try {
    if (ws.getAllBlocks(false).length <= 3) { ws.scrollCenter(); return }
    const bb = ws.getBlocksBoundingBox(), m = ws.getMetrics()
    const w = bb.right - bb.left, h = bb.bottom - bb.top
    if (!(w > 0 && h > 0)) { ws.scrollCenter(); return }
    const fit = Math.min((m.viewWidth - 200) / (w + 48), (m.viewHeight - FRAME_TOP - 80) / h)
    const scale = Math.max(0.62, Math.min(BASE_SCALE, fit))
    ws.setScale(scale)
    ws.scrollCenter()
    ws.scroll(ws.scrollX, FRAME_TOP - bb.top * scale)
  } catch (_) { /* framing is cosmetic */ }
}

export default function BlocksPanel({ workspace = false }) {
  const hostRef    = useRef(null)
  const blocklyDiv = useRef(null)
  const wsRef      = useRef(null)
  const [code, setLocalCode] = useState('')
  const [error, setError]    = useState(null)
  const [blockCount, setBlockCount] = useState(0)
  const [zoom, setZoom] = useState(100)
  const [diag, setDiag]      = useState(null)   // same compiler diagnostics as the Code editor
  // Gate Blockly init behind a click — except in the main workspace, where opening
  // Code → Blocks is itself the deliberate action (Blockly is lazy-loaded).
  const [started, setStarted] = useState(workspace)
  const [maximized, setMaximized] = useState(false)
  // The "C++ is the active program" chip stays closed once dismissed.
  const [noteClosed, setNoteClosed] = useState(() => { try { return localStorage.getItem('constructa.blocksCppNote.closed') === '1' } catch (_) { return false } })
  const closeNote = () => { setNoteClosed(true); try { localStorage.setItem('constructa.blocksCppNote.closed', '1') } catch (_) { /* private mode */ } }

  const setCode       = useElectronicsStore(s => s.setCode)
  const setBlocksJson = useElectronicsStore(s => s.setBlocksJson)
  const setBlocksCode = useElectronicsStore(s => s.setBlocksCode)
  // A program written in C++ is never overwritten by the blocks unless the user says so.
  const handWritten   = useElectronicsStore(isHandWrittenCode)
  const simulation    = useElectronicsStore(s => s.simulation)
  const connections   = useElectronicsStore(s => s.connections)
  const startSimulation = useElectronicsStore(s => s.startSimulation)
  const stopSimulation  = useElectronicsStore(s => s.stopSimulation)
  const setMotorSpeed   = useElectronicsStore(s => s.setMotorSpeed)
  const setServoAngle   = useElectronicsStore(s => s.setServoAngle)

  // Initialise the workspace once the user opts in
  useEffect(() => {
    if (!started || !blocklyDiv.current) return
    // Hard-clean: dispose any prior workspace and clear the container so a
    // re-mount (StrictMode / tab switch) can never leave a ghost workspace
    // or duplicate scrollbar behind.
    if (wsRef.current) { try { wsRef.current.dispose() } catch (_) {} wsRef.current = null }
    blocklyDiv.current.innerHTML = ''

    defineArduinoBlocks()
    const ws = Blockly.inject(blocklyDiv.current, {
      toolbox: ARDUINO_TOOLBOX,
      trashcan: true,
      // Trix house style: palette theme + chunky rounded blocks.
      theme: getTrixTheme(),
      renderer: 'thrasos',
      // Trix canvas: light dots, no snapping.
      grid: { spacing: 26, length: 2, colour: '#D3D5DB', snap: false },
      // Blockly's zoom/trash sprites, served locally (the default CDN is blocked by the CSP).
      media: `${import.meta.env.BASE_URL}blockly-media/`,
      // Blockly's default sounds load from blockly-demo.appspot.com, which the
      // app's CSP (media-src 'self') blocks — a console error on every drag.
      sounds: false,
      // Scroll bars on (right + bottom) so a long program can be reached and edited end to end.
      // Also: drag empty canvas to pan, mouse wheel scrolls, Ctrl + wheel / the zoom buttons zoom.
      // The refit() below re-measures the bars whenever the panel is resized.
      move: { scrollbars: { horizontal: true, vertical: true }, drag: true, wheel: true },
      zoom: { controls: false, wheel: true, startScale: BASE_SCALE, maxScale: 1.8, minScale: 0.4, scaleSpeed: 1.15 },
    })
    wsRef.current = ws
    // The block list keeps a fixed, comfortable size no matter how far the program is zoomed out.
    // autoClose off: the block list stays open while you drag blocks out of it.
    try { const fl = ws.getFlyout(); if (fl) { fl.getFlyoutScale = () => FLYOUT_SCALE; fl.autoClose = false } } catch (_) { /* cosmetic */ }

    // Restore saved workspace, else load the starter
    const saved = useElectronicsStore.getState().blocksJson
    try {
      Blockly.serialization.workspaces.load(saved ?? STARTER, ws)
    } catch (_) {
      Blockly.serialization.workspaces.load(STARTER, ws)
    }

    // Recompute SVG size AND workspace metrics/scrollbars. svgResize alone can
    // leave the scrollbar track at a stale width, so also call ws.resize().
    let rafId = null
    const refit = () => {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        try { Blockly.svgResize(ws); ws.resize() } catch (_) {}
      })
    }

    const regen = () => {
      if (ws.isDragging()) return
      let gen = ''
      try { gen = arduinoGenerator.workspaceToCode(ws) } catch (e) { gen = '// ' + e.message }
      setLocalCode(gen)
      setBlockCount(ws.getAllBlocks(false).length)
      // Live: once you edit blocks, the C++ tab shows the code they make —
      // unless the program was written in C++ (then only "Use blocks" replaces it).
      if (edited && !isHandWrittenCode(useElectronicsStore.getState())) { setCode(gen); setBlocksCode(gen) }
      try { setBlocksJson(Blockly.serialization.workspaces.save(ws)) } catch (_) { /* ignore */ }
    }

    // Only react to meaningful edits — NOT UI events (clicks, scroll, viewport,
    // selection), which fire constantly. Debounced. Refit too: adding/removing
    // blocks changes content bounds and can leave the scrollbar mispositioned.
    let pending = null
    // Events from loading the saved blocks arrive a tick late — they are not
    // edits, so they never overwrite the C++ tab. Only real edits after that do.
    let ready = false, edited = false
    const onChange = (e) => {
      if (e.type === Blockly.Events.VIEWPORT_CHANGE) setZoom(Math.round((ws.scale / BASE_SCALE) * 100))
      if (e.isUiEvent || ws.isDragging()) return
      // Only the user's own edits count. Loading saved blocks and greying out
      // loose blocks fire events too, but with recordUndo off — those must
      // never write code (they used to wipe a project's C++ on a slow load).
      if (!ready || !e.recordUndo) return
      edited = true
      if (pending) clearTimeout(pending)
      pending = setTimeout(() => { regen(); refit() }, 200)
    }
    // Blocks not inside "Arduino setup / loop" are greyed out and skipped, so a
    // loose block never writes code outside a function into the C++ tab.
    ws.addChangeListener(Blockly.Events.disableOrphans)
    ws.addChangeListener(onChange)

    window.addEventListener('resize', refit)
    const ro = new ResizeObserver(refit)
    ro.observe(hostRef.current ?? blocklyDiv.current)

    // Layout for a freshly-shown panel settles over a few frames — refit a few
    // times so the canvas + scrollbars match the container.
    const timers = [0, 60, 160, 350, 600].map(ms => setTimeout(refit, ms))
    const t0 = setTimeout(() => { regen(); ws.scrollCenter(); setTimeout(() => { ready = true }, 250) }, 80)
    // Once the panel has its final size, frame the whole program (see frameProgram).
    const tFrame = setTimeout(() => frameProgram(ws), 700)

    return () => {
      clearTimeout(t0); clearTimeout(tFrame)
      timers.forEach(clearTimeout)
      if (pending) clearTimeout(pending)
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', refit)
      ro.disconnect()
      ws.dispose(); wsRef.current = null
    }
  }, [started]) // eslint-disable-line react-hooks/exhaustive-deps

  // Replace a C++ program with what these blocks make (the user asked for it).
  const useBlocksProgram = async () => {
    if (!(await askConfirm({ title: 'Use blocks for this program?', message: 'The C++ program is replaced by the program these blocks make. The C++ you wrote will be gone.', ok: 'Replace with blocks', danger: true }))) return
    setCode(code); setBlocksCode(code)
  }

  const handleRun = async () => {
    setError(null)
    // This button always runs the blocks on screen. The C++ tab is only updated when the blocks own
    // the program; a hand-written C++ program is left as it is (use "Use blocks" to replace it).
    let program = code
    try { program = arduinoGenerator.workspaceToCode(wsRef.current) } catch (_) { /* fall back to the last generated code */ }
    if (!isHandWrittenCode(useElectronicsStore.getState())) { setCode(program); setBlocksCode(program) }
    window.dispatchEvent(new Event('constructa:code-run'))   // → community popup (first run only)
    const objects = useSceneStore.getState().objects
    // Same compiler diagnostics as the text editor, run on the generated C++.
    const board = objects.some(o => o.type === 'subo') ? 'subo' : 'arduino'
    const report = analyzeArduino(program, { board })
    setDiag(report)
    if (!report.ok) return   // blocking errors — withhold execution
    await enterSimForCode()   // robot moves only under the simulator (no-op if on / no actuators)
    simulationManager.configure(
      connections, objects, setMotorSpeed,
      (errMsg) => { setError(errMsg); stopSimulation() },
      () => {},
      (ledId, brightness) => objectManager.animateLed(ledId, brightness),
      (servoId, angle) => setServoAngle(servoId, angle),
    )
    const err = simulationManager.start(program)
    if (err) setError(err.error)
    else startSimulation()
  }

  const handleStop = () => {
    simulationManager.stop()
    objectManager.resetAllLeds()
    stopSimulation()
    setError(null)
    resetRobotToStart()   // robot returns to its start pose
  }

  // Wipe the workspace back to a single clean starter (clears persisted junk).
  const resetBlocks = () => {
    const ws = wsRef.current
    setBlocksJson(null)
    if (ws) {
      try {
        Blockly.serialization.workspaces.load(STARTER, ws)
        ws.scrollCenter()
      } catch (_) { /* ignore */ }
    }
  }

  return (
    <div className={
      maximized
        ? 'flex flex-col bg-gray-950 fixed inset-3 z-50 rounded-xl border border-gray-700 shadow-2xl overflow-hidden'
        : 'flex flex-col h-full min-h-0 bg-gray-950 overflow-hidden'
    }>
      {/* Workspace — Blockly fills an absolutely-positioned box inside a sized,
          clipped host so its size is unambiguous and never overflows the panel */}
      {started ? (
        <div ref={hostRef} className="relative flex-1 min-h-0 overflow-hidden">
          <div ref={blocklyDiv} className="absolute inset-0" />
          {handWritten && !noteClosed && (
            <div className="blocks-cpp-note" role="status" title="This project's program is written in C++. The green play button here runs these blocks, but editing them does not change the C++ tab (other Run buttons run the C++).">
              <span>C++ tab keeps its own program</span>
              <button className="blocks-cpp-link" onClick={() => useUiStore.getState().setActivePanel('code')}>Open C++</button>
              <button className="blocks-cpp-link" onClick={useBlocksProgram}>Use blocks</button>
              <button className="blocks-cpp-x" onClick={closeNote} title="Hide this note" aria-label="Hide this note">&#x2715;</button>
            </div>
          )}
          {/* Upload / Stop — the main action, big and round (Trix) */}
          {simulation.running ? (
            <button onClick={handleStop} className="blocks-run" title="Stop" aria-label="Stop">
              <TrixIcon name="stop" size={54} flat />
            </button>
          ) : (
            <button onClick={handleRun} className="blocks-run" title="Upload blocks" aria-label="Upload blocks">
              <TrixIcon name="run" size={54} flat />
            </button>
          )}
          {/* Undo · redo · zoom · clear */}
          <div className="blocks-controls" role="toolbar" aria-label="Block editor controls">
            <button onClick={() => wsRef.current?.undo(false)} title="Undo" aria-label="Undo"><TrixIcon name="undo" size={24} flat /></button>
            <button onClick={() => wsRef.current?.undo(true)} title="Redo" aria-label="Redo"><TrixIcon name="redo" size={24} flat /></button>
            <span className="blocks-controls-sep" aria-hidden="true" />
            <button onClick={() => wsRef.current?.zoomCenter(1)} title="Zoom in" aria-label="Zoom in"><TrixIcon name="zoomIn" size={24} flat /></button>
            <span className="blocks-zoom" aria-live="polite">{zoom}%</span>
            <button onClick={() => wsRef.current?.zoomCenter(-1)} title="Zoom out" aria-label="Zoom out"><TrixIcon name="zoomOut" size={24} flat /></button>
            <span className="blocks-controls-sep" aria-hidden="true" />
            <button onClick={async () => { if (blockCount <= 1 || await askConfirm({ title: 'Delete all blocks?', ok: 'Delete all', danger: true })) resetBlocks() }} title="Delete all blocks" aria-label="Delete all blocks">
              <TrixIcon glyph="trash" shape="circle" color="#FF2C11" size={24} flat />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center gap-3 p-4 text-center">
          <div className="text-[13px] text-gray-400 max-w-[260px]">
            Program your robot by snapping blocks together. No typing needed.
          </div>
          <button onClick={() => setStarted(true)} className="ui-btn ui-btn-primary">
            Open the block editor
          </button>
        </div>
      )}

      {/* Compiler diagnostics on the generated C++ (line numbers match the C++ tab) */}
      <CompilerOutput result={diag} />

      {error && (
        <div className="mx-3 mb-2 px-2.5 py-2 bg-red-900/30 border border-red-700/50 rounded text-[11px] text-red-300 font-mono shrink-0 leading-snug">
          <div className="text-red-400 font-semibold text-[11px] mb-0.5">Error while running</div>
          {error}
        </div>
      )}

      {/* Status bar — matches the C++ editor's bottom bar */}
      <div className="blocks-statusbar">
        <span>{blockCount} {blockCount === 1 ? 'block' : 'blocks'}</span>
        <span className="opacity-80">{handWritten ? 'C++ program kept as written' : 'C++ updates as you edit'}</span>
        <div className="flex-1" />
        <span className="flex items-center gap-1.5">
          <span className={`w-2 h-2 rounded-full ${simulation.running ? 'animate-pulse' : ''}`} style={{ background: simulation.running ? '#7CFC9A' : 'rgb(255 255 255 / 0.45)' }} />
          {simulation.running ? 'Running' : 'Idle'}
        </span>
      </div>
    </div>
  )
}
