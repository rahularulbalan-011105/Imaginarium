import { useRef, useState, useCallback, useEffect } from 'react'
import { modelKeysFor, isModelLoaded, ensureModels } from '../utils/modelLoader.js'
import { usePhysicsStore } from '../stores/physicsStore.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { useUiStore } from '../stores/uiStore.js'
import { useElectronicsStore, DEFAULT_CODE } from '../stores/electronicsStore.js'
import { buildShareUrl, readShareFromHash, clearShareHash } from '../utils/share.js'
import { presetFromUrl, fetchPresetData, clearPresetParam } from '../utils/presets.js'
import { trackEvent } from '../utils/utmTracking.js'
import { exportSTL, analyzePrintability } from '../utils/printExport.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useJointStore } from '../stores/jointStore.js'
import { useRobotStore } from '../stores/robotStore.js'
import { storageManager } from '../managers/StorageManager.js'
import { backToDashboard } from '../managers/CloudProjectManager.js'
import { clear as clearHistory } from '../managers/history/editorDispatch.js'
import { saveJSONToFile, readJSONFile } from '../utils/export.js'
import { useGearStore } from '../stores/gearStore.js'
import { buildProjectSnapshot } from '../utils/helpers.js'
import HelpMenu from './onboarding/HelpMenu.jsx'
import { useOnboardingStore } from '../onboarding/onboardingStore.js'
import { getTheme, toggleTheme } from '../theme/theme.js'
import Icon from './ui/Icon.jsx'
import TrixIcon from './ui/TrixIcon.jsx'
import FieldMenu, { FIELD_NAMES } from './FieldMenu.jsx'
import { useFieldStore, showField, senseFloorSensors, pickField } from '../managers/testField.js'
import { useHistoryStore } from '../stores/historyStore.js'
import { undo as historyUndo, redo as historyRedo } from '../managers/history/editorDispatch.js'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '')
// Cloud icon showing whether the project is safely saved in this browser.
function SaveStatus({ state, at }) {
  const ago = at ? Math.max(0, Math.round((Date.now() - at) / 1000)) : 0
  const when = ago < 10 ? 'just now' : ago < 60 ? `${ago} seconds ago` : `${Math.round(ago / 60)} min ago`
  // 'dirty' = something just changed in the workspace and is waiting to be written.
  const busy = state === 'saving' || state === 'dirty'
  const label = busy ? 'Saving…' : state === 'error' ? 'Couldn’t save in this browser' : `All changes saved · ${when}`
  const color = state === 'error' ? '#dc2626' : busy ? '#F97316' : '#16a34a'
  return (
    <span role="status" aria-label={label} title={label} className="flex items-center justify-center w-6 h-8 shrink-0" style={{ color }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
        className={busy ? 'animate-pulse' : undefined}>
        <path d="M17.5 19H8a5 5 0 1 1 1.1-9.88A6 6 0 0 1 20.5 11.5 3.75 3.75 0 0 1 17.5 19Z" />
        {busy && <path d="M12 9.5v5m0 0-2-2m2 2 2-2" />}
        {state === 'saved' && <path d="m9.5 13.5 2 2 3.5-4" />}
        {state === 'error' && <path d="M12 10v3.5M12 16.5h.01" />}
      </svg>
    </span>
  )
}

function HistoryButton({ kind }) {
  const stack = useHistoryStore((s) => s[kind])
  const label = stack.length ? stack[kind === 'undo' ? stack.length - 1 : 0] : null
  const keys = kind === 'undo' ? (isMac ? '⌘Z' : 'Ctrl+Z') : (isMac ? '⇧⌘Z' : 'Ctrl+Y')
  const name = kind === 'undo' ? 'Undo' : 'Redo'
  return (
    <button
      onClick={() => (kind === 'undo' ? historyUndo() : historyRedo())}
      disabled={!label}
      title={label ? `${name} ${label} (${keys})` : `Nothing to ${name.toLowerCase()} (${keys})`}
      aria-label={name}
      className="w-8 h-8 rounded-full flex items-center justify-center transition-transform hover:scale-110 disabled:opacity-35 disabled:grayscale disabled:pointer-events-none"
    >
      <TrixIcon name={kind} size={26} mono />
    </button>
  )
}
import { useOverlay } from './ui/overlay.js'
import { useSimToggle, stopSimulation } from '../managers/simControl.js'
import { v4 as uuidv4 } from 'uuid'
import { sceneManager } from '../managers/SceneManager.js'
import { objectManager } from '../managers/ObjectManager.js'
import { askConfirm, tellUser } from './ui/dialog.jsx'

// Reopen-last-project runs once per page load (not per Header mount).
let restoreStarted = false

// A freshly opened project is framed from the standard ¾ view, not left at the
// last project's zoom (which could put the camera inside a wheel). Meshes are
// created a little after the store changes (models load on demand), so wait for them.
function frameWhenBuilt(objects, tries = 40) {
  const ids = objects.map((o) => o.id)
  const built = ids.every((id) => objectManager.getMesh(id))
  if (!built && tries > 0) { setTimeout(() => frameWhenBuilt(objects, tries - 1), 100); return }
  sceneManager.resetCamera?.()
  if (ids.length) sceneManager.fitAll()
}

export default function Header() {
  const projectName    = useSceneStore((s) => s.projectName)
  const setProjectName = useSceneStore((s) => s.setProjectName)
  const projectId      = useSceneStore((s) => s.projectId)
  const setProjectId   = useSceneStore((s) => s.setProjectId)
  // Read at click time — subscribing re-rendered the header on every edit/drag.
  const partCount = () => useSceneStore.getState().objects.length
  const gridVisible    = useSceneStore((s) => s.gridVisible)
  const axesVisible    = useSceneStore((s) => s.axesVisible)
  const setObjects     = useSceneStore((s) => s.setObjects)
  const clearScene     = useSceneStore((s) => s.clearScene)

  const clearAttachments = useElectronicsStore((s) => s.clearAttachments)
  const setConnections   = useElectronicsStore((s) => s.setConnections)
  const setAttachments   = useElectronicsStore((s) => s.setAttachments)
  const setCode          = useElectronicsStore((s) => s.setCode)
  const setPatches       = useSurfaceStore((s) => s.setPatches)
  const setBonds         = useRigidStore((s) => s.setBonds)
  const setJoints        = useJointStore((s) => s.setJoints)
  const setBlueprints    = useRobotStore((s) => s.setBlueprints)

  const [saving, setSaving]           = useState(false)
  const [saveFlash, setSaveFlash]     = useState(false)
  const [showMenu, setShowMenu]       = useState(false)
  const [showOpenDlg, setShowOpenDlg] = useState(false)
  const [savedProjects, setSavedProjects] = useState([])
  const [theme, setTheme]             = useState(getTheme)
  const [shareMsg, setShareMsg] = useState(null)
  const [autosave, setAutosave] = useState(null)   // { state:'saving'|'saved'|'error', at } from constructa:autosave
  const relAgo = (ts) => {
    if (!ts) return ''
    const s = Math.round((Date.now() - ts) / 1000)
    if (s < 5) return 'just now'
    if (s < 60) return s + 's ago'
    const m = Math.round(s / 60)
    return m < 60 ? m + 'm ago' : Math.round(m / 60) + 'h ago'
  }
  const importRef = useRef(null)

  // Register the header's floating layers as overlays so the View Cube yields.
  useOverlay('file-menu', showMenu)
  useOverlay('open-dialog', showOpenDlg)

  const handleToggleTheme = () => setTheme(toggleTheme())

  // ── snapshot helper ───────────────────────────────────────────────────────
  const getSnapshot = useCallback(() =>
    buildProjectSnapshot(useSceneStore.getState(), useElectronicsStore.getState()),
  [])

  // ── apply loaded / imported data to all stores ────────────────────────────
  const applyProjectData = useCallback(async (data) => {
    // Never swap projects under a running simulation: stopping it later puts the
    // OLD robot's parts back into the scene (they'd linger as ghosts).
    // (the robot's meshes are restored on the next update, so give it a beat).
    if (stopSimulation()) await new Promise((r) => setTimeout(r, 100))
    // Models load on demand: fetch exactly the GLBs this project uses before its
    // objects are created (pins anchor to real board geometry). The app shell is
    // already interactive; this shows its own project-loading progress.
    const keys = modelKeysFor(data?.objects)
    if (keys.some(k => !isModelLoaded(k))) {
      const ui = useUiStore.getState()
      ui.setProjectLoading({ done: 0, total: keys.length })
      try { await ensureModels(keys, (done, total) => ui.setProjectLoading({ done, total })) }
      finally { ui.setProjectLoading(null) }
    }
    setProjectName(data.name || 'Untitled Project')
    setProjectId(data.projectId || uuidv4())
    setObjects(data.objects || [])
    clearAttachments()
    if (data.electronics) {
      if (data.electronics.connections !== undefined) setConnections(data.electronics.connections)
      if (data.electronics.code       !== undefined) setCode(data.electronics.code)
      if (data.electronics.attachments !== undefined) setAttachments(data.electronics.attachments)
    }
    // Blocks belong to their project: load this one's, or none (never the last project's).
    useElectronicsStore.getState().loadBlocks(data.electronics?.blocksJson ?? null, data.electronics?.blocksCode ?? null)
    if (data.surface?.patches !== undefined) setPatches(data.surface.patches)
    if (data.rigid?.bonds     !== undefined) setBonds(data.rigid.bonds)
    if (data.joints?.joints   !== undefined) setJoints(data.joints.joints)
    setBlueprints(data.robots?.blueprints ?? {})   // absent in 1.0 files → cleared
    useGearStore.setState({ meshPairs: data.gears?.meshPairs ?? [] })
    useElectronicsStore.setState({ sensorValues: data.electronics?.sensorValues ?? {} })
    usePhysicsStore.getState().loadPhysics(data)    // absent in older files → defaults
    clearHistory()   // discard undo history; adopt the loaded/new doc as baseline
    frameWhenBuilt(data.objects || [])
  }, [setProjectName, setProjectId, setObjects, clearAttachments, setConnections, setCode, setAttachments, setPatches, setBonds, setJoints, setBlueprints])

  // ── on mount: open a #share=… link, else reopen the last autosaved project ──
  useEffect(() => {
    readShareFromHash().then(async (data) => {
      // A share link or a cloud project wins over ?preset= (never hold the boot
      // overlay for a preset that is not going to load).
      if (data) { useUiStore.getState().setPresetBoot(null); applyProjectData(data); clearShareHash(); return }
      // Cloud links (?project= / ?share=) are loaded by CloudProjectManager.
      const q = new URLSearchParams(window.location.search)
      if (q.has('project') || q.has('share')) { useUiStore.getState().setPresetBoot(null); return }
      if (restoreStarted) return          // StrictMode runs mount effects twice in dev
      restoreStarted = true
      // A robot card on the landing page links here with ?preset=<file>: open that
      // starter robot (models, wiring, code, joints, physics) instead of the last
      // project. The boot overlay stays up until it is in the scene (presetBoot).
      const preset = presetFromUrl()
      if (preset) {
        const ui = useUiStore.getState()
        try {
          const data = await fetchPresetData(preset)
          await applyProjectData(data)
          window.dispatchEvent(new CustomEvent('constructa:project-applied'))
          clearPresetParam()
          trackEvent('preset_opened', { preset: preset.file, from: 'link' })
          ui.setPresetBoot(null)
          // Robot card from the landing page → hands-on tutorial on this robot.
          useOnboardingStore.getState().startRobotTutorial(preset.label)
        } catch (e) {
          console.error('[preset] could not open', preset.file, e)
          ui.setPresetBoot({ label: preset.label, state: 'error', message: e?.message || String(e) })
        }
        return
      }
      const last = await storageManager.loadLastProject().catch(() => null)
      // Don't clobber anything the user (or the MCP bridge) built meanwhile.
      if (last && useSceneStore.getState().objects.length === 0) await applyProjectData(last)
    })
  }, [applyProjectData])

  // ── load a project on demand (used by the guided debug mission) ───────────
  // Someone dispatches constructa:load-project with the parsed project as detail.
  useEffect(() => {
    // `constructa:project-applied` tells listeners (cloud sync) the stores now hold
    // the loaded project — applyProjectData is async (it waits for GLBs first).
    const onLoad = async (e) => {
      if (!e.detail) return
      try { await applyProjectData(e.detail) }
      finally { window.dispatchEvent(new CustomEvent('constructa:project-applied')) }
    }
    window.addEventListener('constructa:load-project', onLoad)
    return () => window.removeEventListener('constructa:load-project', onLoad)
  }, [applyProjectData])

  // Autosave status: reflect StorageManager (auto) + manual Save events in the
  // header. The interval re-renders so the "Saved Ns ago" label stays current.
  useEffect(() => {
    const onStatus = (e) => setAutosave(e.detail)
    window.addEventListener('constructa:autosave', onStatus)
    const t = setInterval(() => setAutosave(a => (a && a.state === 'saved') ? { ...a } : a), 15000)
    return () => { window.removeEventListener('constructa:autosave', onStatus); clearInterval(t) }
  }, [])

  // ── save ──────────────────────────────────────────────────────────────────
  const handleSave = async () => {
    setSaving(true)
    window.dispatchEvent(new CustomEvent('constructa:autosave', { detail: { state: 'saving', at: Date.now() } }))
    try {
      await storageManager.saveProject(getSnapshot())
      setSaveFlash(true)
      setTimeout(() => setSaveFlash(false), 1200)
      trackEvent('project_saved', { parts: partCount() })
      window.dispatchEvent(new Event('constructa:saved'))   // → soft email capture
      window.dispatchEvent(new CustomEvent('constructa:autosave', { detail: { state: 'saved', at: Date.now() } }))
    } catch (e) {
      window.dispatchEvent(new CustomEvent('constructa:autosave', { detail: { state: 'error', message: `${e?.name}: ${e?.message}`, at: Date.now() } }))
      throw e
    } finally {
      setSaving(false)
    }
  }

  // ── new project ───────────────────────────────────────────────────────────
  const handleNewProject = async () => {
    setShowMenu(false)
    if (partCount() > 0 && !(await askConfirm({ title: 'Start a new project?', message: 'What is on screen now closes. It stays in File → Open if you saved it.', ok: 'New project' }))) return
    // See applyProjectData: no project swap under a running simulation.
    if (stopSimulation()) { setTimeout(handleNewProjectNow, 100); return }
    handleNewProjectNow()
  }
  const handleNewProjectNow = () => {
    clearScene()
    pickField(null)        // back to the plain green grid, not the last test track
    clearAttachments()
    // Everything else the old project owned, or it leaks into the new one
    // (dangling wires to deleted parts, the old sketch, bonds/joints/patches).
    setConnections([])
    setCode(DEFAULT_CODE)
    useElectronicsStore.getState().loadBlocks()
    setPatches({})
    setBonds({})
    setJoints({})
    setBlueprints({})
    usePhysicsStore.getState().loadPhysics({})       // new project → default world physics
    setProjectId(uuidv4())
    setProjectName('Untitled Project')
    clearHistory()   // discard undo history; adopt the loaded/new doc as baseline
    setShowMenu(false)
    useOnboardingStore.getState().openWelcome()   // → start screen: guided / starter / empty
  }

  // ── open saved projects dialog ────────────────────────────────────────────
  const handleOpenDialog = async () => {
    setShowMenu(false)
    const projects = await storageManager.getAllProjects()
    setSavedProjects(projects.sort((a, b) => new Date(b.modified) - new Date(a.modified)))
    setShowOpenDlg(true)
  }
  // ⌘S / Ctrl+S saves the project and ⌘O / Ctrl+O opens one (before this the
  // browser's own "Save page as…" fired). Refs keep the latest handlers.
  const saveRef = useRef(null); saveRef.current = handleSave
  const openRef = useRef(null); openRef.current = handleOpenDialog
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 's') { e.preventDefault(); saveRef.current?.() }
      else if (k === 'o') { e.preventDefault(); openRef.current?.() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])


  const handleLoadProject = async (id) => {
    const data = await storageManager.loadProject(id)
    if (!data) return
    applyProjectData(data)
    setShowOpenDlg(false)
  }

  const handleDeleteSaved = async (id, e) => {
    e.stopPropagation()
    if (!(await askConfirm({ title: 'Delete this saved project?', message: 'This cannot be undone.', ok: 'Delete', danger: true }))) return
    await storageManager.deleteProject(id)
    setSavedProjects((p) => p.filter((proj) => proj.projectId !== id))
  }

  // ── export / import ───────────────────────────────────────────────────────
  const handleExportJSON = async () => {
    setShowMenu(false)
    trackEvent('export_json', { parts: partCount() })
    await saveJSONToFile(getSnapshot(), `${projectName || 'project'}.json`)
  }

  // ── share link (full project packed into the URL hash) ────────────────────
  const handleShareLink = async () => {
    setShowMenu(false)
    try {
      const { url } = await buildShareUrl(getSnapshot())
      try { await navigator.clipboard.writeText(url) } catch { /* clipboard may be blocked */ }
      trackEvent('share_link_created', { parts: partCount() })
      history.replaceState(null, '', url)   // reflect the shareable URL in the address bar
      setShareMsg(url.length > 12000
        ? "Link copied. It's long — for big projects, Export JSON is more reliable."
        : 'Share link copied to clipboard!')
      setTimeout(() => setShareMsg(null), 4500)
    } catch (e) {
      console.error('[share]', e)
      tellUser({ title: 'Could not create a share link', message: String(e?.message ?? e) })
    }
  }

  // ── export STL with a printability pre-check ──────────────────────────────
  const handleExportSTL = async () => {
    setShowMenu(false)
    const objs = useSceneStore.getState().objects
    const report = analyzePrintability(objs, useUiStore.getState().printBedSizeMm)
    if (report.empty) { tellUser({ title: 'Nothing to export yet', message: 'Add some shapes first.' }); return }
    // Only the parts with a problem are listed; a big robot has 100+ parts.
    const bad = report.items.filter((i) => i.watertight === false || !i.fits)
    const SHOWN = 8
    const message = (
      <>
        <p style={{ marginTop: 0 }}>
          {report.items.length} {report.items.length === 1 ? 'part' : 'parts'} checked.{' '}
          {bad.length === 0 ? 'Everything looks ready to print.' : `${bad.length} may not print cleanly:`}
        </p>
        {bad.length > 0 && (
          <ul className="app-dialog-list">
            {bad.slice(0, SHOWN).map((i, k) => (
              <li key={k}>
                <span>{i.name}</span>
                {i.watertight === false && <span className="app-dialog-warn">{i.boundaryEdges} open edges</span>}
                {!i.fits && <span className="app-dialog-warn">{i.sizeMm.x} × {i.sizeMm.y} × {i.sizeMm.z} mm, bigger than the plate</span>}
              </li>
            ))}
            {bad.length > SHOWN && <li><span>and {bad.length - SHOWN} more</span></li>}
          </ul>
        )}
      </>
    )
    if (!(await askConfirm({ title: `Print check (${report.bedMm} mm plate)`, message, ok: 'Download STL' }))) return
    await exportSTL(objs, `${projectName || 'model'}.stl`)
  }

  const handleImportClick = () => {
    importRef.current?.click()
    setShowMenu(false)
  }

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const data = await readJSONFile(file)
      if (!data || !Array.isArray(data.objects)) throw new Error('Not a project file')
      await applyProjectData(data)
      window.dispatchEvent(new CustomEvent('constructa:project-applied'))
    } catch {
      tellUser({ title: 'Could not open that file', message: 'It is not a Constructa project file (.json).' })
    }
    e.target.value = ''
  }

  return (
    <>
      <header data-tour="header" className="flex items-center gap-2 pl-4 pr-3 h-12 shrink-0 relative z-40"
        style={{ background: 'rgb(var(--g-900))', borderBottom: '1px solid rgb(var(--g-700))' }}>
        {/* Logo: saves and goes back to My robots (the dashboard on the landing site). */}
        <button onClick={backToDashboard} title="My robots" aria-label="Back to My robots"
          className="brand-home mr-2">
          <img src={`${import.meta.env.BASE_URL}constructa-mark.png`} alt="" draggable={false} />
        </button>

        {/* Project name — looks like text until you hover or click it */}
        <input
          type="text"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Project name"
          title="Rename project"
          className="bg-transparent text-[13px] font-medium px-2 h-8 rounded-md w-48 min-w-0 border border-transparent hover:border-gray-600 focus:border-gray-500 focus:outline-none"
        />

        {/* Autosave status, right next to the name: cloud + tick when saved, a spinner
            while saving, a red cloud when the browser refused the save. */}
        {autosave && <SaveStatus state={autosave.state} at={autosave.at} />}

        {/* Global undo / redo — the one editor history (editorDispatch). Ctrl/Cmd+Z,
            Ctrl/Cmd+Y and Shift+Ctrl/Cmd+Z keep working via App's key handler. */}
        <div className="flex items-center gap-1 ml-1" role="group" aria-label="History">
          <HistoryButton kind="undo" />
          <HistoryButton kind="redo" />
        </div>

        <div className="flex-1" />

        {/* Autosave runs quietly; only a failure is shown (so work is never lost silently). */}
        {autosave?.state === 'error' && (
          <span title={`Your project could not be saved in this browser. ${autosave.message ?? ''}`} className="text-[12px] whitespace-nowrap mr-1" style={{ color: '#dc2626' }}>
            Couldn’t save
          </span>
        )}

        {/* Help menu — tutorials, product tour, shortcuts, beginner guide */}
        <HelpMenu />

        {/* Theme toggle — light / dark palette switch */}
        <button
          onClick={handleToggleTheme}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label="Toggle colour theme"
          className="w-8 h-8 flex items-center justify-center ui-icon-btn"
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
        </button>

        {/* File menu */}
        <div className="relative">
          <button
            onClick={() => setShowMenu((v) => !v)}
            aria-expanded={showMenu}
            className="ui-btn ui-btn-quiet"
          >
            File <Icon name="chevronDown" size={13} />
          </button>
          {showMenu && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setShowMenu(false)} />
              <div className="menu absolute right-0 top-full mt-1.5 w-56 z-20"
                >
                <MenuItem onClick={handleNewProject}  label="New project" />
                <MenuItem onClick={() => { setShowMenu(false); handleSave() }} label="Save" keys={isMac ? '⌘S' : 'Ctrl+S'} />
                <MenuItem onClick={handleOpenDialog}  label="Open…" keys={isMac ? '⌘O' : 'Ctrl+O'} />
                <div className="my-1" style={{ borderTop: '1px solid rgb(var(--g-700))' }} />
                <MenuItem onClick={handleExportJSON}  label="Export project (.json)" />
                <MenuItem onClick={handleImportClick} label="Import project (.json)" />
                <MenuItem onClick={handleExportSTL}   label="Download STL for 3D printing" />
              </div>
            </>
          )}
        </div>


        <span className="w-px h-6 mx-1" style={{ background: 'rgb(var(--g-700))' }} aria-hidden="true" />

        {/* Simulate — THE primary action: always one click away, from any section */}
        <SimulateButton />

        <input
          ref={importRef}
          type="file"
          accept=".json"
          className="hidden"
          onChange={handleImportFile}
        />
      </header>

      {/* Share-link confirmation toast */}
      {shareMsg && (
        <div className="hud fixed top-14 right-4 z-50 max-w-xs">
          {shareMsg}
        </div>
      )}

      {/* ── Open Saved Projects dialog ─────────────────────────────────────── */}
      {showOpenDlg && (
        <>
          <div
            className="sheet-dim fixed inset-0 z-50"
            onClick={() => setShowOpenDlg(false)}
          />
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
            <div className="sheet w-full max-w-md pointer-events-auto"
              style={{ background: 'rgb(var(--g-900))', border: '1px solid rgb(var(--g-700))' }}>

              {/* Dialog header */}
              <div className="flex items-center justify-between px-5 py-3.5"
                style={{ borderBottom: '1px solid rgb(var(--g-700))' }}>
                <h2 className="text-sm font-semibold text-gray-50">Open Saved Project</h2>
                <button
                  onClick={() => setShowOpenDlg(false)}
                  className="text-gray-500 hover:text-gray-50 text-lg leading-none"
                >
                  ✕
                </button>
              </div>

              {/* Project list */}
              <div className="max-h-96 overflow-y-auto">
                {savedProjects.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-12 text-gray-500">
                    <span className="text-sm">No saved projects yet</span>
                    <span className="text-xs text-gray-600">Press Save to keep your work here.</span>
                  </div>
                ) : (
                  savedProjects.map((proj) => (
                    <div
                      key={proj.projectId}
                      onClick={() => handleLoadProject(proj.projectId)}
                      className="flex items-center gap-3 px-5 py-3.5 cursor-pointer last:border-0 group transition-colors"
                      style={{ borderBottom: '1px solid rgb(var(--g-700))' }}
                      onMouseEnter={e => e.currentTarget.style.background='rgb(var(--g-800))'}
                      onMouseLeave={e => e.currentTarget.style.background='transparent'}
                    >
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-gray-50 truncate  transition-colors">
                          {proj.name || 'Untitled Project'}
                        </div>
                        <div className="text-xs text-gray-500 mt-0.5">
                          {new Date(proj.modified).toLocaleString()} · {proj.objects?.length ?? 0} object{proj.objects?.length !== 1 ? 's' : ''}
                        </div>
                      </div>
                      <button
                        onClick={(e) => handleDeleteSaved(proj.projectId, e)}
                        className="shrink-0 opacity-0 group-hover:opacity-100 text-gray-500 hover:text-red-400 text-sm px-2 py-1 rounded hover:bg-red-900/20 transition-all"
                        title="Delete project"
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Dialog footer */}
              {savedProjects.length > 0 && (
                <div className="px-5 py-3 border-t border-gray-700 text-xs text-gray-500">
                  {savedProjects.length} saved project{savedProjects.length !== 1 ? 's' : ''} · click a project to open it
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  )
}

function SimulateButton() {
  const { simActive, preparing, toggle } = useSimToggle()
  const open = useUiStore((s) => s.simMenuOpen)
  const tab = useUiStore((s) => s.simMenuTab)
  const setOpen = useUiStore((s) => s.setSimMenuOpen)
  const ref = useRef(null)
  // Simulate starts at once; pressing it again stops. The arrow picks the test field.
  const field = useFieldStore((s) => s.kind)
  useEffect(() => {
    const wait = setInterval(() => { if (showField()) clearInterval(wait) }, 200)
    const sense = setInterval(senseFloorSensors, 20)
    return () => { clearInterval(wait); clearInterval(sense) }
  }, [])
  useEffect(() => { if (simActive && open) setOpen(false) }, [simActive, open, setOpen])
  useOverlay('sim-menu', open)
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const off = (e) => { if (!ref.current?.contains(e.target)) close() }
    const esc = (e) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', off); window.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); window.removeEventListener('keydown', esc) }
  }, [open, setOpen])
  const onMain = () => { setOpen(false); toggle() }
  const primary = !simActive
  return (
    <div className="relative flex items-center" ref={ref}>
      {simActive && field && <span className="field-chip">{FIELD_NAMES[field]}</span>}
      <button
        data-tour="simulate-header"
        onClick={onMain}
        disabled={preparing}
        title={simActive ? 'Stop the simulation and go back to editing' : 'Run your robot with real physics'}
        className={primary ? 'ui-btn ui-btn-primary sim-split' : 'ui-btn'}
        style={{ minWidth: 112, fontWeight: 700, ...(simActive ? { borderColor: 'var(--trix-ink)', borderWidth: 2 } : null) }}
      >
        {/* White on the orange primary button; follows the text colour while running. */}
        <TrixIcon glyph={simActive ? 'stop' : 'play'} size={18} mono style={simActive ? undefined : { color: '#fff' }} />
        {preparing ? 'Starting…' : simActive ? 'Stop' : 'Simulate'}
      </button>
      {!simActive && (
        <button data-tour="field-menu" className="ui-btn ui-btn-primary sim-more" onClick={() => setOpen(!open)} disabled={preparing}
          title="Choose a test field" aria-label="Choose a test field" aria-expanded={open}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" /></svg>
        </button>
      )}
      {open && !simActive && <FieldMenu />}
    </div>
  )
}

function MenuItem({ onClick, label, keys }) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-4 text-left px-3 py-1.5 text-[13px] text-gray-300 hover:bg-gray-800 hover:text-gray-50 transition-colors"
    >
      <span className="flex-1">{label}</span>
      {keys && <kbd className="text-[11px] font-sans" style={{ color: 'rgb(var(--g-500))' }}>{keys}</kbd>}
    </button>
  )
}
