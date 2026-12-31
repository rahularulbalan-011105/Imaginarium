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
import { requestRun, runEnded } from '../utils/access.js'

let starting = null   // in-flight start, so two quick clicks don't start twice

export async function startSimulation() {
  const ui = useUiStore.getState()
  if (ui.simActive) return
  if (!starting) {
    if (!requestRun('sim')) return   // a visitor without an account has had their run
    trackEvent('sim_started')
    starting = preparePhysics().catch((e) => { runEnded(); throw e }).finally(() => { starting = null })
  }
  await starting
  useUiStore.getState().setSimActive(true)
}

// However a run ends (Stop, the simulator's own exit, the code editors' Stop), it
// is over once neither the simulation nor a sketch is on.
const checkEnded = () => {
  if (!starting && !useUiStore.getState().simActive && !useElectronicsStore.getState().simulation.running) runEnded()
}
useUiStore.subscribe((s, p) => { if (p.simActive && !s.simActive) checkEnded() })
useElectronicsStore.subscribe((s, p) => { if (p.simulation.running && !s.simulation.running) checkEnded() })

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
