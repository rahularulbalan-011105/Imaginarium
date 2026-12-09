import { create } from 'zustand'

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

  activePanel: 'properties',
  sidebarCollapsed: false,
  statusMessage: 'Ready',
  transformMode: 'translate',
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

  // Extrude tool
  extrudeToolActive: false,
  // { sourceObjectId, extrudeObjectId, faceCenterWorld:{x,y,z}, faceNormalWorld:{x,y,z} }
  extrudeState: null,

  // Opening any panel also opens the context panel (it can be closed from its header).
  setActivePanel: (panel) => set({ activePanel: panel, panelOpen: true }),
  panelOpen: true,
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
  setSidebarCollapsed: (value) => set({ sidebarCollapsed: value }),
  setStatusMessage: (msg) => set({ statusMessage: msg }),
  setTransformMode: (mode) => set({ transformMode: mode }),
  setShowProjectDialog: (v) => set({ showProjectDialog: v }),
  setSurfaceTool: (v) => set({ surfaceToolActive: v }),
  setSimActive: (v) => set({ simActive: v }),
  setShowBuilderStats: (v) => set({ showBuilderStats: !!v }),

  // Project hydration progress (NOT app startup): { done, total } while a
  // project's models are being fetched before its objects are created.
  projectLoading: null,
  setProjectLoading: (v) => set({ projectLoading: v }),
  setExtrudeTool: (v) => set({ extrudeToolActive: v, ...(v ? {} : { extrudeState: null }) }),
  setSliceTool: (v) => set({ sliceToolActive: v }),
  setExtrudeState: (s) => set({ extrudeState: s }),
  setSnapTranslate: (v) => set({ snapTranslate: v }),
  setSnapRotateDeg: (v) => set({ snapRotateDeg: v }),
  setPrintBedVisible: (v) => set({ printBedVisible: v }),
  setPrintBedSizeMm: (v) => set({ printBedSizeMm: v }),
  setSmartGuides: (v) => set({ smartGuides: v }),
  setShowFront: (v) => { try { localStorage.setItem('constructa.showFront', v ? '1' : '0') } catch { /* private mode */ } set({ showFront: !!v }) },
  setSnapObject:  (v) => set({ snapObject: v }),
  setSnapSurface: (v) => set({ snapSurface: v }),
}))
