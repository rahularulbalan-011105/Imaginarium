// The store slices that end up in a saved project (see buildProjectSnapshot).
// Both autosaves (this browser and cloud) watch this one list, so an edit can't
// be saved by one and missed by the other. Selection, simulation state etc. are
// deliberately absent: they never dirty a project.
import { useSceneStore } from '../stores/sceneStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useJointStore } from '../stores/jointStore.js'
import { useSurfaceStore } from '../stores/surfaceStore.js'
import { useRobotStore } from '../stores/robotStore.js'
import { usePhysicsStore } from '../stores/physicsStore.js'

const slices = (store, ...keys) => keys.map((k) => [store, (s) => s[k]])

export const PERSISTENT_SLICES = [
  ...slices(useSceneStore, 'objects', 'projectName', 'gridVisible', 'axesVisible'),
  ...slices(useElectronicsStore, 'connections', 'code', 'attachments', 'blocksJson', 'blocksCode'),
  ...slices(useRigidStore, 'bonds'),
  ...slices(useJointStore, 'joints'),
  ...slices(useSurfaceStore, 'patches'),
  ...slices(useRobotStore, 'blueprints'),
  ...slices(usePhysicsStore, 'worldPhysics', 'environment', 'gravity', 'airDensity', 'groundFriction', 'rollingFriction', 'wind', 'groundType'),
]
