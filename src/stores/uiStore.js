import { create } from 'zustand'
import { presetFromUrl } from '../utils/presets.js'
import { useGameStore } from './gameStore.js'

// Performance preferences (small, per-device) — localStorage, never the project.
const PERF_KEY = 'constructa.performance.v1'
const loadPerf = () => {
  try { return { profile: 'auto', overrides: {}, overlay: false, ...JSON.parse(localStorage.getItem(PERF_KEY) || '{}') } }
  catch { return { profile: 'auto', overrides: {}, overlay: false } }
}
const savePerf = (p) => { try { localStorage.setItem(PERF_KEY, JSON.stringify(p)) } catch { /* private mode */ } }

// The material new structural parts are built from. A TOOL setting, like snap
// step — it belongs to the person, not the project, so it lives in
// localStorage and is never written into a saved file. What each PART is made
// of is stored on the part itself (`obj.physics.material`).
const MAT_KEY = 'constructa.buildMaterial'
const loadBuildMaterial = () => {
  try { return localStorage.getItem(MAT_KEY) || 'plastic' } catch { return 'plastic' }
}
// Tool names under the toolbar tiles (per-device; ON by default — icons alone are
// hard to guess for beginners, NN/g "Icon Usability"; experts can turn it off).
const LABELS_KEY = 'constructa.toolLabels'
const loadToolLabels = () => { try { return localStorage.getItem(LABELS_KEY) !== '0' } catch { return true } }
// Drop-to-attach (managers/attach.js): parts stick to what they're dropped on.
// OFF by default — parts attach only when the user presses Stick / Mount.
const STICK_KEY = 'constructa.autoStick'
const loadAutoStick = () => { try { return localStorage.getItem(STICK_KEY) === '1' } catch { return false } }

// Center axes of the selected part (managers/CenterLines.js); on by default.
const CENTER_KEY = 'constructa.centerLines'
const loadCenterLines = () => { try { return localStorage.getItem(CENTER_KEY) !== '0' } catch { return true } }

export const useUiStore = create((set, get) => ({
  buildMaterial: loadBuildMaterial(),
  setBuildMaterial: (key) => {
    try { localStorage.setItem(MAT_KEY, key) } catch { /* private mode */ }
    set({ buildMaterial: key })
  },

  // Performance: 'auto' | 'low' | 'medium' | 'high' + advanced overrides
  // { renderScale, shadows, antialias, physicsQuality, effects, telemetryHz }.
  perf: loadPerf(),
  setPerf: (patch) => {
    const perf = { ...get().perf, ...patch, overrides: { ...get().perf.overrides, ...(patch.overrides ?? {}) } }
    for (const [k, v] of Object.entries(perf.overrides)) if (v === null || v === undefined || v === '') delete perf.overrides[k]
    savePerf(perf)
    set({ perf })
  },

  activePanel: 'library',   // open on the shape picker (Tinkercad); selecting shows the inspector
  sidebarCollapsed: false,
  statusMessage: 'Ready',
  transformMode: 'translate',   // Move / Turn / Size ('handles') in the top bar
  showProjectDialog: false,

  // Snap-to-grid: 0 = free (off). Value is grid step in scene units; rotation in degrees.
  snapTranslate: 0,
  snapRotateDeg: 0,

  // 3D-printer build plate
  printBedVisible: false,
  printBedSizeMm: 220,

  // Smart alignment guides (Phase 5). `smartGuides` is the master toggle; the
  // two snap modes can be enabled independently (grid snap is `snapTranslate`).
  smartGuides: true,
  // The robot's FRONT arrow in the editor. Remembered across visits.
  showFront: (() => { try { return localStorage.getItem('constructa.showFront') !== '0' } catch { return true } })(),
  centerLines: loadCenterLines(),
  toolLabels: loadToolLabels(),
  autoStick: loadAutoStick(),
  snapObject: true,    // center + edge alignment to other objects
  snapSurface: true,   // face / stacking (one object's face onto another's)

  surfaceToolActive: false,
  simActive: false,
  // Builder aids: the live stats card and the centre-of-mass dot. On by
  // default — they are how a builder sees a trade happen — but this editor is
  // also used for robots that never fight, so they can be turned off.
  showBuilderStats: true,

  // Slice tool — draw an editable polyline, then cut the selected shape in two
  sliceToolActive: false,

  // Hole tool (managers/holeTool.js): the model being cut, and what a new hole
  // gets. holeDepth null = right through.
  holeToolActive: false,
  holeTargetId: null,
  holeShape: 'round',
  holeWidth: 0.8,
  holeDepth: null,

  // Extrude tool
  extrudeToolActive: false,
  // { sourceObjectId, extrudeObjectId, faceCenterWorld:{x,y,z}, faceNormalWorld:{x,y,z} }
  extrudeState: null,

  // Opening any panel also opens the context panel (it can be closed from its header).
  // Design → Edit / Joints no longer have a tab: their settings live in the
  // selection card next to the part. Old callers that open them expand the card.
  setActivePanel: (panel) => {
    if (panel === 'properties' || panel === 'joints') {
      const cur = get().activePanel
      return set({ inspectorMore: true, inspectorJoints: panel === 'joints', panelOpen: true,
        activePanel: cur === 'library' || cur === 'mechanical' ? cur : 'library' })
    }
    // Simulate has no side section: its settings drop down from the Simulate button.
    if (panel === 'sim' || panel === 'physics' || panel === 'robot' || panel === 'simhome') {
      return set({ simMenuOpen: true, simMenuTab: panel === 'robot' ? 'robot' : 'controls', activePanel: panel, panelOpen: false })
    }
    // Battle is a full-screen setup on top of the editor. The section underneath
    // stays as it is, so leaving battle returns to it.
    if (panel === 'battle') { useGameStore.getState().sync({ lobbyOpen: true }); return }
    // Wiring is the Workbench only (the Pin list was removed).
    set({ activePanel: panel === 'wiring' ? 'workbench' : panel, panelOpen: true })
  },
  inspectorMore: false,
  // The detailed settings card, opened with the top bar's ⋯ button.
  cardOpen: false,
  // Picking the spot that goes on a servo shaft: { motorId, partId, hit } or null.
  shaftPick: null,
  setShaftPick: (v) => set({ shaftPick: v }),
  // Id of a text whose words should open for editing (double-click in the 3D view).
  textEditId: null,
  setTextEditId: (id) => set({ textEditId: id }),
  setCardOpen: (v) => set({ cardOpen: v }),
  simMenuOpen: false,
  simMenuTab: 'controls',
  setSimMenuOpen: (v, tab) => set({ simMenuOpen: v, ...(tab ? { simMenuTab: tab } : {}) }),
  inspectorJoints: false,
  setInspectorMore: (v) => set({ inspectorMore: v, ...(v ? {} : { inspectorJoints: false }) }),
  panelOpen: true,
  // The right icon rail can be tucked away, leaving a small floating pill.
  railHidden: false,
  setRailHidden: (v) => set({ railHidden: v }),
  // Tab: clear the right side completely, and bring it back as it was.
  toggleClean: () => set((s) => (s.railHidden
    ? { railHidden: false, panelOpen: s.panelBeforeClean ?? true }
    : { railHidden: true, panelBeforeClean: s.panelOpen, panelOpen: false })),
  setPanelOpen: (v) => set({ panelOpen: v }),

  // Floating Quick Tools: position (px from the viewport's top-left) + minimized.
  // Session-scoped: survives panel switches and reloads in the same tab.
  quickTools: (() => {
    try { return { x: 12, y: 12, minimized: false, ...JSON.parse(sessionStorage.getItem('constructa.quickTools') || '{}') } }
    catch { return { x: 12, y: 12, minimized: false } }
  })(),
  setQuickTools: (patch) => {
    const quickTools = { ...get().quickTools, ...patch }
    try { sessionStorage.setItem('constructa.quickTools', JSON.stringify(quickTools)) } catch { /* private mode */ }
    set({ quickTools })
  },
  // C++ editor workspace: 'full' covers the 3D view, 'split' keeps it visible beside the code.
  codeLayout: 'full',
  setCodeLayout: (v) => set({ codeLayout: v }),
  // Code workspace pane: collapsed to an edge strip (full 3D view) + its width
  // in split mode (% of the workspace). Session-scoped like quickTools.
  codePane: (() => {
    try { return { collapsed: false, splitPct: 55, ...JSON.parse(sessionStorage.getItem('constructa.codePane') || '{}') } }
    catch { return { collapsed: false, splitPct: 55 } }
  })(),
  setCodePane: (patch) => {
    const codePane = { ...get().codePane, ...patch }
    try { sessionStorage.setItem('constructa.codePane', JSON.stringify(codePane)) } catch { /* private mode */ }
    set({ codePane })
  },
  // The simulation bar under the 3D view: minimised to its title row, or dragged
  // to a height in px (null = as tall as its controls). Session-scoped.
  simPane: (() => {
    try { return { minimized: false, height: null, ...JSON.parse(sessionStorage.getItem('constructa.simPane') || '{}') } }
    catch { return { minimized: false, height: null } }
  })(),
  setSimPane: (patch) => {
    const simPane = { ...get().simPane, ...patch }
    try { sessionStorage.setItem('constructa.simPane', JSON.stringify(simPane)) } catch { /* private mode */ }
    set({ simPane })
  },
  setSidebarCollapsed: (value) => set({ sidebarCollapsed: value }),
  setStatusMessage: (msg) => set({ statusMessage: msg }),
  setTransformMode: (mode) => set({ transformMode: mode }),
  // Adding a part leaves Move / Rotate / Scale and goes back to Select.
  resetTransformMode: () => set({ transformMode: 'translate' }),
  setShowProjectDialog: (v) => set({ showProjectDialog: v }),
  setSurfaceTool: (v) => set({ surfaceToolActive: v, ...(v ? { holeToolActive: false } : {}) }),
  // One tool at a time: opening the hole tool closes the others, and vice versa.
  setHoleTool: (v, targetId = null) => set({
    holeToolActive: v, holeTargetId: v ? targetId : null,
    ...(v ? { surfaceToolActive: false, sliceToolActive: false, extrudeToolActive: false, extrudeState: null } : {}),
  }),
  setHoleSettings: (patch) => set(patch),
  setSimActive: (v) => set({ simActive: v, ...(v ? { holeToolActive: false, holeTargetId: null } : {}) }),
  setShowBuilderStats: (v) => set({ showBuilderStats: !!v }),

  // Project hydration progress (NOT app startup): { done, total } while a
  // project's models are being fetched before its objects are created.
  projectLoading: null,
  setProjectLoading: (v) => set({ projectLoading: v }),

  // Starter robot opened by a ?preset=<file> deep link (landing-page robot cards).
  // Set from the URL at startup so the boot overlay stays up until the robot is
  // in the scene: { label, state: 'loading' | 'error', message? } | null.
  presetBoot: (() => { const p = presetFromUrl(); return p ? { label: p.label, state: 'loading' } : null })(),
  setPresetBoot: (v) => set({ presetBoot: v }),
  setExtrudeTool: (v) => set({ extrudeToolActive: v, ...(v ? { holeToolActive: false } : { extrudeState: null }) }),
  setSliceTool: (v) => set({ sliceToolActive: v, ...(v ? { holeToolActive: false } : {}) }),
  setExtrudeState: (s) => set({ extrudeState: s }),
  setSnapTranslate: (v) => set({ snapTranslate: v }),
  setSnapRotateDeg: (v) => set({ snapRotateDeg: v }),
  setPrintBedVisible: (v) => set({ printBedVisible: v }),
  setPrintBedSizeMm: (v) => set({ printBedSizeMm: v }),
  setSmartGuides: (v) => set({ smartGuides: v }),
  setShowFront: (v) => { try { localStorage.setItem('constructa.showFront', v ? '1' : '0') } catch { /* private mode */ } set({ showFront: !!v }) },
  setCenterLines: (v) => { try { localStorage.setItem(CENTER_KEY, v ? '1' : '0') } catch { /* private mode */ } set({ centerLines: v }) },
  setAutoStick: (v) => { try { localStorage.setItem(STICK_KEY, v ? '1' : '0') } catch { /* private mode */ } set({ autoStick: v }) },
  setToolLabels: (v) => { try { localStorage.setItem(LABELS_KEY, v ? '1' : '0') } catch { /* private mode */ } set({ toolLabels: v }) },
  setSnapObject:  (v) => set({ snapObject: v }),
  setSnapSurface: (v) => set({ snapSurface: v }),
}))
