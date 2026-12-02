// One way to start and stop the simulation, shared by the header's Simulate
// button and SIMULATE → Run. Starting waits for the lazily loaded physics engine
// (Rapier) instead of silently falling back to kinematic physics.
import { useState, useCallback } from 'react'
import { useUiStore } from '../stores/uiStore.js'
import { physicsManager } from './physics/PhysicsManager.js'
import { preparePhysics } from './DriveManager.js'
import { trackEvent } from '../utils/utmTracking.js'
import { simulationManager } from './SimulationManager.js'
import { objectManager } from './ObjectManager.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'

let starting = null   // in-flight start, so two quick clicks don't start twice

export async function startSimulation() {
  const ui = useUiStore.getState()
  if (ui.simActive) return
  if (!starting) {
    trackEvent('sim_started')
    starting = preparePhysics().finally(() => { starting = null })
  }
  await starting
  useUiStore.getState().setSimActive(true)
}

/** Stop the simulation (and its sketch). Returns true if one was running. */
export function stopSimulation() {
  const was = useUiStore.getState().simActive
  // Stopping the simulation stops the sketch too: otherwise it keeps running
  // unseen and the next project's Simulate drives with the OLD code and wiring.
  if (simulationManager.isRunning()) {
    simulationManager.stop()
    objectManager.resetAllLeds?.()
    useElectronicsStore.getState().stopSimulation()
  }
  useUiStore.getState().setSimActive(false)
  return was
}

/**
 * Put the robot back where it started (the centre of the grid for the starter projects) and keep the
 * simulator on. Leaving and re-entering the simulation does it: leaving restores the start pose (App.jsx).
 */
let noAutoRunUntil = 0
/** True while the simulator is being re-entered just to reset the robot (the program must not auto-run then). */
export const autoRunSuppressed = () => Date.now() < noAutoRunUntil

export async function resetRobotToStart() {
  if (!useUiStore.getState().simActive) return
  noAutoRunUntil = Date.now() + 1500
  useUiStore.getState().setSimActive(false)
  await new Promise((r) => setTimeout(r, 60))
  useUiStore.getState().setSimActive(true)
}

/** { simActive, preparing, toggle } for any Simulate / Stop button. */
export function useSimToggle() {
  const simActive = useUiStore((s) => s.simActive)
  const [preparing, setPreparing] = useState(false)
  const toggle = useCallback(async () => {
    if (useUiStore.getState().simActive) { stopSimulation(); return }
    if (!physicsManager.ready) setPreparing(true)
    try { await startSimulation() } finally { setPreparing(false) }
  }, [])
  return { simActive, preparing, toggle }
}
