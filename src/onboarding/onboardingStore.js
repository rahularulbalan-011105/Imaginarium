import { create } from 'zustand'
import { guestBlocked } from '../utils/access.js'

// ─────────────────────────────────────────────────────────────────────────────
// Onboarding store — 100% UI/presentation state. It is INTENTIONALLY separate
// from every application store (scene, electronics, physics, joints, …) and
// never imports a manager. Nothing here touches simulation, physics, Arduino,
// Blockly, serialization, or save/load. It only tracks which onboarding UI is
// open and what the user has already seen (persisted to localStorage, which is
// independent of the IndexedDB project save system).
// ─────────────────────────────────────────────────────────────────────────────

const LS = {
  welcome: 'tinkerbot.welcomeSeen.v1',
  hints:   'tinkerbot.panelHints.v1',
}

const safeGet = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const safeSet = (k, v) => { try { localStorage.setItem(k, v) } catch { /* ignore */ } }

// The start screen opens by itself once, on a first visit to the plain editor —
// never over a shared/cloud project link, a starter-robot link (?preset=) or the
// Claude (MCP) bridge.
const firstVisit = () => {
  if (typeof window === 'undefined' || safeGet(LS.welcome)) return false
  const q = window.location.search + window.location.hash
  return !/[?&#](project|share|mcp|preset)\b/.test(q)
}

const loadHints = () => {
  try { return JSON.parse(safeGet(LS.hints) || '{}') } catch { return {} }
}

export const useOnboardingStore = create((set) => ({
  // Start screen (WelcomeOverlay): opens on a first visit and from File → New project.
  welcomeOpen: firstVisit(),

  // Product tour
  tourActive: false,
  tourStep: 0,

  // Learn-by-doing missions (legacy passive checklist — kept, unused by default)
  missionsActive: false,
  missionIndex: 0,
  missionFlash: null,   // transient "✓ done!" feedback text

  // Guided interactive coach (the active "teacher" tutorial)
  coachActive: false,
  coachStep: 0,
  coachSuccess: false,  // current step's action has been detected
  coachMission: 'build', // which mission's steps run: 'build' | 'debug'

  // Robot tutorial (RobotTutorial): opened by a landing-page robot card
  // (?preset=), and from Learn → Replay. Steps: src/onboarding/robotTutorialSteps.js.
  robotTutorialActive: false,
  robotTutorialStep: 0,
  robotTutorialRobot: '',   // name of the robot on screen, for the step text

  // Reference modals
  shortcutsOpen: false,
  guideOpen: false,

  // Contextual per-panel hints already dismissed
  dismissedHints: loadHints(),

  // ── Welcome ────────────────────────────────────────────────────────────────
  openWelcome:  () => { if (!guestBlocked('build')) set({ welcomeOpen: true }) },
  closeWelcome: () => { safeSet(LS.welcome, '1'); set({ welcomeOpen: false }) },

  // ── Guided interactive coach ─────────────────────────────────────────────
  startCoach:       () => guestBlocked('build') || set({ coachActive: true, coachMission: 'build', coachStep: 0, coachSuccess: false, welcomeOpen: false, tourActive: false, missionsActive: false, robotTutorialActive: false }),
  restartCoach:     () => guestBlocked('build') || set({ coachActive: true, coachMission: 'build', coachStep: 0, coachSuccess: false, welcomeOpen: false, tourActive: false, missionsActive: false, robotTutorialActive: false }),
  // Debug mission: load the buggy PUPPY ROBOT, then run the debug walkthrough.
  startDebugMission: async () => {
    if (guestBlocked('build')) return
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}projects/puppy-robot.json`)
      const data = await res.json()
      window.dispatchEvent(new CustomEvent('constructa:load-project', { detail: data }))
    } catch (e) { console.error('[debug mission] could not load PUPPY ROBOT:', e) }
    set({ coachActive: true, coachMission: 'debug', coachStep: 0, coachSuccess: false, welcomeOpen: false, tourActive: false, missionsActive: false, robotTutorialActive: false })
  },
  markCoachSuccess: () => set({ coachSuccess: true }),
  nextCoachStep:    () => set((s) => ({ coachStep: s.coachStep + 1, coachSuccess: false })),
  prevCoachStep:    () => set((s) => ({ coachStep: Math.max(0, s.coachStep - 1), coachSuccess: false })),
  goCoachStep:      (i) => set({ coachStep: Math.max(0, i), coachSuccess: false }),
  endCoach:         () => set({ coachActive: false, coachSuccess: false }),

  // ── Robot tutorial ─────────────────────────────────────────────────────────
  startRobotTutorial: (robot) => set((s) => ({
    robotTutorialActive: true, robotTutorialStep: 0, robotTutorialRobot: robot ?? s.robotTutorialRobot,
    welcomeOpen: false, tourActive: false, coachActive: false, missionsActive: false,
  })),
  goRobotTutorialStep: (i) => set({ robotTutorialStep: Math.max(0, i) }),
  setRobotTutorialRobot: (robot) => set({ robotTutorialRobot: robot }),
  endRobotTutorial: () => set({ robotTutorialActive: false }),

  // ── Product tour ─────────────────────────────────────────────────────────
  startTour:     () => guestBlocked('build') || set({ tourActive: true, tourStep: 0, welcomeOpen: false, missionsActive: false, coachActive: false, robotTutorialActive: false }),
  nextTourStep:  () => set((s) => ({ tourStep: s.tourStep + 1 })),
  prevTourStep:  () => set((s) => ({ tourStep: Math.max(0, s.tourStep - 1) })),
  goToTourStep:  (i) => set({ tourStep: i }),
  endTour:       () => set({ tourActive: false }),

  // ── Missions ─────────────────────────────────────────────────────────────
  startMissions:   () => guestBlocked('build') || set({ missionsActive: true, missionIndex: 0, missionFlash: null, welcomeOpen: false, tourActive: false }),
  restartMissions: () => guestBlocked('build') || set({ missionsActive: true, missionIndex: 0, missionFlash: null, welcomeOpen: false, tourActive: false }),
  advanceMission:  (flash) => set((s) => ({ missionIndex: s.missionIndex + 1, missionFlash: flash || null })),
  clearMissionFlash: () => set({ missionFlash: null }),
  endMissions:     () => set({ missionsActive: false, missionFlash: null }),

  // ── Reference modals ─────────────────────────────────────────────────────
  openShortcuts:  () => set({ shortcutsOpen: true }),
  closeShortcuts: () => set({ shortcutsOpen: false }),
  openGuide:      () => set({ guideOpen: true }),
  closeGuide:     () => set({ guideOpen: false }),

  // ── Contextual hints ─────────────────────────────────────────────────────
  dismissHint: (key) => set((s) => {
    const next = { ...s.dismissedHints, [key]: true }
    safeSet(LS.hints, JSON.stringify(next))
    return { dismissedHints: next }
  }),
  // "Hide all tips" — one click instead of dismissing a banner in every tab.
  dismissAllHints: () => set((s) => {
    const next = { ...s.dismissedHints, __all: true }
    safeSet(LS.hints, JSON.stringify(next))
    return { dismissedHints: next }
  }),
}))
