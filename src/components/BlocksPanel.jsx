import Icon from './ui/IconClassic.jsx'
import { getTrixTheme } from '../blockly/trixTheme.js'
import TrixIcon from './ui/TrixTile.jsx'
import { useEffect, useRef, useState } from 'react'
import * as Blockly from 'blockly'
import { useElectronicsStore, isHandWrittenCode } from '../stores/electronicsStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { runSketch, stopSketch, onSketchOutput } from '../managers/sketchRunner.js'
import { stopSimulation } from '../managers/simControl.js'
import { defineArduinoBlocks, toolboxWithParts, variablesDrawer } from '../blockly/arduinoBlocks.js'
import { loadParts, partsLoaded } from '../parts/registry.js'
import { arduinoGenerator } from '../blockly/arduinoGenerator.js'
import CompilerOutput from './CompilerOutput.jsx'
import { askConfirm, askText, tellUser } from './ui/dialog.jsx'

// Naming a variable uses the app's own popup: browser popups are blocked in embedded views.
Blockly.dialog.setPrompt((message, value, done) => askText({ title: message.replace(/:\s*$/, ''), value }).then(done))
Blockly.dialog.setConfirm((message, done) => askConfirm({ title: message }).then(done))
Blockly.dialog.setAlert((message, done) => tellUser({ title: message }).then(() => done?.()))

// Something for the program to run on.
const BOARDS = new Set(['arduino', 'subo', 'esp32', 'attiny85', 'microbit'])

// A fresh workspace starts with a setup/loop container.
const STARTER = {
  blocks: {
    languageVersion: 0,
    blocks: [{ type: 'arduino_setup_loop', x: 40, y: 40 }],
  },
}

// Blocks open at the Trix size (shown as 100%).
const BASE_SCALE = 0.8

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

  const setCode       = useElectronicsStore(s => s.setCode)
  const setBlocksJson = useElectronicsStore(s => s.setBlocksJson)
  const setBlocksCode = useElectronicsStore(s => s.setBlocksCode)
  // A program written in C++ is never overwritten by the blocks unless the user says so.
  const handWritten   = useElectronicsStore(isHandWrittenCode)
  const simulation    = useElectronicsStore(s => s.simulation)
  const simActive     = useUiStore(s => s.simActive)
  const setCodePane   = useUiStore(s => s.setCodePane)

  // Catalogue parts bring blocks: wait for the catalogue before building the toolbox.
  const [partsReady, setPartsReady] = useState(partsLoaded())
  useEffect(() => { if (!partsReady) loadParts().then(() => setPartsReady(true)).catch(() => setPartsReady(true)) }, [partsReady])

  // Initialise the workspace once the user opts in
  useEffect(() => {
    if (!started || !blocklyDiv.current || !partsReady) return
    // Hard-clean: dispose any prior workspace and clear the container so a
    // re-mount (StrictMode / tab switch) can never leave a ghost workspace
    // or duplicate scrollbar behind.
    if (wsRef.current) { try { wsRef.current.dispose() } catch (_) {} wsRef.current = null }
    blocklyDiv.current.innerHTML = ''

    defineArduinoBlocks()
    const ws = Blockly.inject(blocklyDiv.current, {
      toolbox: toolboxWithParts(new Set(useSceneStore.getState().objects.map(o => o.type))),
      trashcan: true,
      // One program: a second "Arduino setup / loop" would not compile.
      maxInstances: { arduino_setup_loop: 1 },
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
      // Scrollbars OFF — pan by dragging empty canvas, zoom with wheel/controls.
      // (Their stale-track artifacts don't play well inside a resizable panel.)
      move: { scrollbars: false, drag: true, wheel: true },
      zoom: { controls: false, wheel: true, startScale: BASE_SCALE, maxScale: 1.8, minScale: 0.4, scaleSpeed: 1.15 },
    })
    wsRef.current = ws
    ws.registerToolboxCategoryCallback('VARIABLE', variablesDrawer)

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

    return () => {
      clearTimeout(t0)
      timers.forEach(clearTimeout)
      if (pending) clearTimeout(pending)
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', refit)
      ro.disconnect()
      ws.dispose(); wsRef.current = null
    }
  }, [started, partsReady]) // eslint-disable-line react-hooks/exhaustive-deps

  // Replace a C++ program with what these blocks make (the user asked for it).
  const useBlocksProgram = async () => {
    if (!(await askConfirm({ title: 'Switch to blocks?', message: 'The C++ code you wrote will be replaced by these blocks.', ok: 'Use blocks', danger: true }))) return false
    const program = freshCode()
    setCode(program); setBlocksCode(program)
    return true
  }

  // The program as the blocks stand right now (the C++ tab follows a moment later).
  const freshCode = () => {
    try { return arduinoGenerator.workspaceToCode(wsRef.current) } catch { return code }
  }

  // The code covers the 3D view, so a run tucks it away and Stop brings it back.
  const tucked = useRef(false)
  const untuck = () => { if (tucked.current) { tucked.current = false; setCodePane({ collapsed: false }) } }
  useEffect(() => { if (!simActive) untuck() }, [simActive])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => untuck, [])                                  // eslint-disable-line react-hooks/exhaustive-deps

  // Errors while the program runs.
  useEffect(() => onSketchOutput(({ runtimeError }) => { setError(runtimeError); if (runtimeError) untuck() }), [])   // eslint-disable-line react-hooks/exhaustive-deps

  const handleRun = async () => {
    setError(null)
    const hasBlocks = blockCount > 1
    let program
    if (isHandWrittenCode(useElectronicsStore.getState())) {
      // The project has a C++ program. Blocks were added: ask before they replace it.
      if (hasBlocks && !(await useBlocksProgram())) return
      program = useElectronicsStore.getState().code
    } else {
      if (!hasBlocks) { tellUser({ title: 'No blocks yet', message: 'Drag a block into "loop forever" first.' }); return }
      program = freshCode()
      setCode(program); setBlocksCode(program)
    }
    const watch = useSceneStore.getState().objects.some(o => BOARDS.has(o.type))
    const res = await runSketch(program, { watch })
    if (res.report) setDiag(res.report)
    if (res.error) setError(res.error)
    if (res.ok && useUiStore.getState().simActive) { tucked.current = true; setCodePane({ collapsed: true }) }
  }

  const handleStop = () => {
    stopSketch()
    stopSimulation()
    setError(null)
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
          {handWritten && (
            <div className="blocks-cpp-note" role="status">
              <span>This project's program is written in C++, so these blocks don't change it.</span>
              <button className="ui-btn" onClick={() => useUiStore.getState().setActivePanel('code')}>Open C++</button>
              <button className="ui-btn ui-btn-quiet" onClick={useBlocksProgram}>Use blocks instead</button>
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
