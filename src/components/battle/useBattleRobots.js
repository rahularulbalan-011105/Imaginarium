import { useMemo } from 'react'
import { useSceneStore } from '../../stores/sceneStore.js'
import { useRigidStore } from '../../stores/rigidStore.js'
import { useElectronicsStore } from '../../stores/electronicsStore.js'
import { robotOptions, assemblyMembers } from '../../utils/robotAssembly.js'

// Something counts as a robot only when it is built from more than one part: a
// loose part lying on the workspace is not a robot. Arena-only parts (the stock
// opponent) never show.
export function battleRobots(objects = useSceneStore.getState().objects) {
  return robotOptions().filter(o => !objects.find(x => x.id === o.id)?.transient && assemblyMembers(o.id).length > 1)
}

/** The robots that can fight, kept up to date as parts are bonded and attached. */
export function useBattleRobots() {
  const objects = useSceneStore(s => s.objects)
  const bonds = useRigidStore(s => s.bonds)
  const attachments = useElectronicsStore(s => s.attachments)
  return useMemo(() => battleRobots(objects), [objects, bonds, attachments])   // eslint-disable-line react-hooks/exhaustive-deps
}

/** The saved robot if it is still here, else the one with the most parts. */
export function defaultRobot(robots, saved) {
  return robots.find(r => r.id === saved)?.id
    || [...robots].sort((a, b) => assemblyMembers(b.id).length - assemblyMembers(a.id).length)[0]?.id || null
}

export const recall = (k, d) => { try { return localStorage.getItem(k) || d } catch { return d } }
export const keep = (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }
