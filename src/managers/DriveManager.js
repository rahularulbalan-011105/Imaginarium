import * as THREE from 'three'
import { simulationManager } from './SimulationManager.js'
import { physicsManager } from './physics/PhysicsManager.js'
import { fieldWallBoxes } from './testField.js'
import { DifferentialDrive, DEFAULT_DRIVE_RADIUS } from './robot/DifferentialDrive.js'
import { isMecanum, groundRollerAxis, slipFactor, solveTwist, layoutCheck } from '../utils/mecanum.js'
import { sideDriveRadius, wheelWorldRadius, driveRadiusFor } from '../utils/wheels.js'
import { LeggedSystem } from './robot/LeggedSystem.js'
import { stepTraction } from './robot/legTraction.js'
import { useSceneStore } from '../stores/sceneStore.js'
import { usePhysicsStore } from '../stores/physicsStore.js'
import { useElectronicsStore } from '../stores/electronicsStore.js'
import { totalMass, totalMomentOfInertia, maxFrontalArea } from './physics/MassCalculator.js'
import { PhysicsIntegrator } from './physics/PhysicsIntegrator.js'
import { SCENE_TO_M } from './physics/EnvironmentConfig.js'
import { robotRuntime } from '../robot/RobotRuntime.js'
import { buildAssemblies } from '../utils/robotAssembly.js'
import { ModuleHost } from '../robot/ModuleHost.js'
import { aiRuntime } from '../robot/ai/AIRuntime.js'
import { execPathFor } from '../robot/RobotBlueprint.js'
import { autoBlueprintForObjects } from '../robot/autoBlueprint.js'
import { resolveRobotConfig } from './physics/robotics/config.js'
import { frontFromView, inferForward } from './physics/robotics/forwardAxis.js'
import { servoWiring, servoWiringIssues, engineIssue, makeIssue } from './physics/robotics/diagnosis.js'
import { sideSpeedScale, rollingLoadNm, loadFactor, driveRating, hasGearbox, DEFAULT_WHEEL_RADIUS_M } from '../utils/gearMotor.js'
import { CONTINUOUS_MOTOR_TYPES, gaitPace, motorSpeedMul } from '../utils/motors.js'
import { reportIssue, clearIssues } from './simIssues.js'
import { sceneManager } from './SceneManager.js'
import { getCurrentQuality } from '../utils/devicePerformance.js'
import { useRigidStore } from '../stores/rigidStore.js'
import { useJointStore } from '../stores/jointStore.js'

// The articulated engine (robotics runtime, IK, gait, contacts, debug draw) is
// loaded on demand together with Rapier — not on the startup path.
const FOOT_PLANTED   = 0.08  // su — a foot this close to the lowest one is on the floor too
const MAX_FOOT_DRIVE = 12    // su/s — cap on body speed from foot push
const BURIED_Y = -1     // su — a part whose top is below this is under the floor
let _ArticulatedSession = null
let _roboticsPromise = null
export function loadRobotics() {
  if (!_roboticsPromise) {
    // Drop a failed promise so the next Start can retry (see csgLib for why).
    _roboticsPromise = import('./physics/robotics/ArticulatedSession.js')
      .then(m => { _ArticulatedSession = m.ArticulatedSession; return m })
      .catch(e => { _roboticsPromise = null; throw e })
  }
  return _roboticsPromise
}
/** Everything a simulation needs: Rapier WASM + the articulated engine. */
export function preparePhysics() { return Promise.all([physicsManager.init(), loadRobotics()]) }

// servo_cr = continuous-rotation servo: a drive motor that speaks Servo.write (utils/continuousServo.js)
const MOTOR_TYPES    = CONTINUOUS_MOTOR_TYPES
const DRIVE_BODY_ID  = 'robot_drive'
const MAX_V          = 200  // max vertical fall speed (scene units/s) — clamps gravity accumulation

class DriveManager {
  constructor() {
    this.simStats    = { realtime: 1, physicsMs: null, _req: 0, _sim: 0 }   // physicsMs: articulated path only (measured)
    this.scene       = null
    this.objectMgr   = null
    this.rootGroup   = null
    this._leftIds    = []
    this._rightIds   = []
    this._lastTime   = null
    this.wheelbase   = 3.0
    this._yawOffset  = 0

    // Motor model — wheelbase is updated in enter() once motor positions are known
    this._drive       = new DifferentialDrive()
    // Physics state
    this._integrator  = null
    this._totalMass   = 1.0
    this._momentOfI   = 0.1
    this._frontalArea = 0.01

    // Legged robot state
    this._isLegged     = false
    this._leggedSystem = null

    // Vertical / gravity state
    this._vy          = 0   // vertical velocity (scene units/s), gravity-driven
    this._robotMinY   = 0   // lowest world-Y of any robot mesh when rootGroup.y = 0
    this._obstacleIds = []  // Rapier body IDs for static obstacle colliders

    // Pitch / tipping state — robot tips over wheel axle when COM is offset in Z
    this._pitch          = 0          // current pitch angle (rotation.x, radians)
    this._pitchVel       = 0          // pitch angular velocity (rad/s)
    this._roll           = 0          // current roll angle (rotation.z, radians)
    this._rollVel        = 0          // roll angular velocity (rad/s)
    this._comLocalZ      = 0          // local-Z of COM from axle (neg=forward, pos=backward)
    this._comLocalX      = 0          // local-X of COM from pivot (drives roll tipping)
    this._comLocalY      = 1.0        // local-Y of COM above axle (height)
    this._pitchExtent    = 0          // max |Z| extent of robot body from axle (scene units)
    this._maxPitch       = Math.PI * 0.4  // recomputed in enter() from geometry
    this._maxRoll        = Math.PI * 0.4  // recomputed in enter() from geometry
    this._robotMinLocalZ = -3         // min local-Z of robot bounding box (set in enter)
    this._robotMaxLocalZ =  3         // max local-Z of robot bounding box (set in enter)
    this._robotMinLocalX = -3         // min local-X of robot bounding box (set in enter)
    this._robotMaxLocalX =  3         // max local-X of robot bounding box (set in enter)

    // Stage 4 — executable physics modules (blueprint-driven). Null = legacy path.
    this._moduleHost  = null
    this._blueprint   = null
    this._forcedPath  = null
    this._hostTried   = false

    // Rapier freefall mode — non-wheeled, non-legged objects
    this._rapierBodies      = new Map()   // rootId → { body, mesh, halfY, lCtr, compound }
    this._savedPositions    = new Map()   // obj.id → { position, quaternion } at enter()
    this._freefallSkip      = new Set()   // bonded child ids that follow a compound body
    this._useRapierFreefall = false

    // Quaternion reuse objects (avoid allocation every frame)
    this._q     = new THREE.Quaternion()
    this._euler = new THREE.Euler()
  }

  init(scene, objectMgr) {
    this.scene     = scene
    this.objectMgr = objectMgr
    // Rapier (~0.8 MB gzip + WASM compile) is only needed for simulation, so it
    // is NOT loaded on the startup path: fetch it once the browser is idle after
    // boot (usually ready long before the user presses Sim; SimulationPanel
    // awaits it otherwise).
    const idle = typeof requestIdleCallback === 'function' ? requestIdleCallback : (fn) => setTimeout(fn, 3000)
    idle(() => { preparePhysics() }, { timeout: 8000 })
  }

  get isActive() { return !!this.rootGroup || this._useRapierFreefall }

  /**
   * Compute Rapier body parameters for a mesh.
   *
   * Returns { worldCtr, lCtr, wq, hx, hy, hz } where:
   *   worldCtr — world-space center of the Rapier collider (local bbox rotated to world)
   *   lCtr     — local offset of the collider center from the mesh's world origin
   *              (needed in step() to recover mesh.position from Rapier translation)
   *   wq       — world quaternion for the Rapier body
   *   hx/hy/hz — LOCAL bbox half-extents (geometry-space × mesh scale, before rotation)
   *
   * Using local bbox for both position AND half-extents is critical:
   *   • AABB center is wrong for rotated meshes (AABB grows with rotation).
   *   • AABB half-extents inflate the collider for rotated / bent meshes, causing
   *     objects to float or collide at wrong heights.
   */
  _bodyParamsForMesh(mesh) {
    mesh.updateMatrixWorld(true)
    const wq = new THREE.Quaternion(); mesh.getWorldQuaternion(wq)
    const wp = new THREE.Vector3();    mesh.getWorldPosition(wp)
    let hx, hy, hz, lCtr, worldCtr

    if (mesh.geometry) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      const lb = mesh.geometry.boundingBox
      hx = (lb.max.x - lb.min.x) * 0.5 * Math.abs(mesh.scale.x)
      hy = (lb.max.y - lb.min.y) * 0.5 * Math.abs(mesh.scale.y)
      hz = (lb.max.z - lb.min.z) * 0.5 * Math.abs(mesh.scale.z)
      // Center of local bbox in geometry-scale space (mesh origin = 0,0,0)
      lCtr = new THREE.Vector3(
        (lb.min.x + lb.max.x) * 0.5 * mesh.scale.x,
        (lb.min.y + lb.max.y) * 0.5 * mesh.scale.y,
        (lb.min.z + lb.max.z) * 0.5 * mesh.scale.z
      )
      // Rotate local center into world space, then offset from mesh world origin
      worldCtr = lCtr.clone().applyQuaternion(wq).add(wp)
    } else {
      // Group / GLTF model: fall back to AABB with identity rotation so the
      // axis-aligned extents are used directly (no double-rotation).
      const bb = new THREE.Box3().setFromObject(mesh)
      if (bb.isEmpty()) return null
      const sz = new THREE.Vector3(); bb.getSize(sz)
      hx = sz.x * 0.5; hy = sz.y * 0.5; hz = sz.z * 0.5
      worldCtr = new THREE.Vector3(); bb.getCenter(worldCtr)
      lCtr     = worldCtr.clone().sub(wp)   // offset from mesh origin
      wq.set(0, 0, 0, 1)                    // identity — no double-rotation
    }
    return { worldCtr, lCtr, wq, hx: Math.max(0.01, hx), hy: Math.max(0.01, hy), hz: Math.max(0.01, hz) }
  }

  // Build compound-body parts for a bonded assembly: one box collider per member,
  // expressed in the ROOT's local frame. The body is created at the root's world
  // pose, so the root mesh follows the body directly and bonded children follow the
  // root via the normal bond propagation.
  _assemblyCompound(rootMesh, memberMeshes) {
    rootMesh.updateMatrixWorld(true)
    const rootPos  = rootMesh.getWorldPosition(new THREE.Vector3())
    const rootQuat = rootMesh.getWorldQuaternion(new THREE.Quaternion())
    const rootInv  = new THREE.Matrix4().compose(rootPos, rootQuat, new THREE.Vector3(1, 1, 1)).invert()
    const parts = []
    for (const m of memberMeshes) {
      const p = this._bodyParamsForMesh(m)
      if (!p) continue
      const cLocal = p.worldCtr.clone().applyMatrix4(rootInv)            // collider centre in root frame
      const relQ   = rootQuat.clone().invert().multiply(p.wq)            // collider rotation rel to root
      parts.push({
        halfExtents: { x: p.hx, y: p.hy, z: p.hz },
        offset:      { x: cLocal.x, y: cLocal.y, z: cLocal.z },
        rotation:    { x: relQ.x, y: relQ.y, z: relQ.z, w: relQ.w },
      })
    }
    return { rootPos, rootQuat, parts }
  }

  // Sync one freefall body → its mesh. Compound (welded-group) bodies map straight
  // to the root mesh; single bodies recover the mesh origin from the collider centre
  // and get a hard floor guard against numerical drift.
  _syncFreefallBody(entry) {
    const { body, mesh, halfY, lCtr, compound } = entry
    const pos = body.translation()
    const rot = body.rotation()
    const q   = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w)
    if (compound) {
      mesh.position.set(pos.x, pos.y, pos.z)
      mesh.quaternion.copy(q)
      return
    }
    const safeY = Math.max(pos.y, halfY)
    if (safeY !== pos.y) {
      body.setTranslation({ x: pos.x, y: safeY, z: pos.z }, true)
      const vel = body.linvel()
      if (vel.y < 0) body.setLinvel({ x: vel.x, y: 0, z: vel.z }, true)
      pos.y = safeY
    }
    const rc = lCtr.clone().applyQuaternion(q)
    mesh.position.set(pos.x - rc.x, pos.y - rc.y, pos.z - rc.z)
    mesh.quaternion.copy(q)
  }


  enter(objects) {
    if (!this.scene || this.rootGroup || this._useRapierFreefall || this._articulated) return
    this.simStats = { realtime: 1, physicsMs: null, _req: 0, _sim: 0 }   // physicsMs: articulated path only (measured)

    // Split scene objects into robot parts (go into rootGroup) and standalone
    // obstacles (stay fixed; get static Rapier colliders so the robot stops on contact).
    // Only objects the user explicitly detached (standaloneIds) are treated as obstacles.
    // Everything else — including geometric bodies like wheels that may not have direct
    // electronic connections — moves with the robot.
    const standaloneSet = new Set(useSceneStore.getState().standaloneIds)
    const topLevel = []
    const standaloneObjects = []
    for (const obj of objects) {
      if (obj.type === 'plane' || obj.type === 'note') continue
      const mesh = this.objectMgr.getMesh(obj.id)
      if (!mesh || mesh.parent !== this.scene) continue
      // obj.loose = a pick-up part (gripper target): not part of the robot either
      if (standaloneSet.has(obj.id) || obj.loose) standaloneObjects.push(obj)
      else                            topLevel.push(obj)
    }
    if (topLevel.length === 0) return

    // Parts lying ENTIRELY below the floor (a lost/misplaced copy hundreds of
    // units underground) can't belong to a working robot: they'd drag the
    // "lowest point" down so no foot is found and the body floats. Flag them
    // for this run only (sceneGraph + _lowestVisibleY skip them); exit clears it.
    this._buried = []
    for (const obj of objects) {
      const m = this.objectMgr.getMesh(obj.id)
      if (!m || standaloneSet.has(obj.id) || obj.loose) continue
      m.updateMatrixWorld(true)
      const bb = new THREE.Box3().setFromObject(m)
      if (!bb.isEmpty() && bb.max.y < BURIED_Y) {
        m.userData.simBuried = true
        this._buried.push(m)
        console.warn(`[Drive] "${obj.name}" is buried ${(-bb.max.y).toFixed(0)} units below the floor — ignored by the simulation (delete or move it)`)
      }
    }

    // ── Metadata-driven path selection ───────────────────────────────────────
    // If these objects belong to a Robot Blueprint, its locomotion type SELECTS
    // the execution path ('wheeled' | 'legged' | 'freefall') — geometry is NOT
    // inspected to decide. No blueprint → forcedPath is null → legacy auto-detect
    // (so every existing project keeps working unchanged).
    // Stage 8: the blueprint is the UNIVERSAL source of truth. Use the explicit
    // blueprint if one exists, otherwise AUTO-BUILD an ephemeral one from the
    // scene (same locomotion heuristic, now expressed as a blueprint). So the
    // execution path is ALWAYS chosen by blueprint locomotion — geometry only
    // supplies mechanical parameters (motor positions), never the type decision.
    const ids = topLevel.map(o => o.id)
    this._blueprint  = robotRuntime.blueprintForObjects(ids) ?? autoBlueprintForObjects(topLevel)
    const forcedPath = this._isBenchServo(topLevel) ? 'freefall' : execPathFor(this._blueprint)
    this._forcedPath = forcedPath
    this._hostTried  = false
    if (this._moduleHost) { this._moduleHost.exit(); this._moduleHost = null }
    console.log('[Drive] locomotion →', forcedPath, this._blueprint?.metadata?.auto ? '(auto-blueprint)' : '(blueprint)')

    // ── Articulated physics (capability-driven) ─────────────────────────────
    // A 'legs' blueprint runs on the articulated engine: one Rapier body per
    // link, servo torque actuators, contact physics. Anything it can't model
    // (no actuated joints, Rapier not ready, user chose 'kinematic') falls
    // through to the legacy kinematic path below, unchanged.
    clearIssues()
    usePhysicsStore.getState().setSimMode(null)
    this._leggedBlocked = false
    if (forcedPath === 'legged') {
      if (this._startArticulated(topLevel, standaloneObjects)) {
        usePhysicsStore.getState().setSimMode('real')
        return
      }
      // STRICT physics: the simplified (kinematic) walk runs only when the user
      // chose it (Physics → Robot → Physics model). Otherwise a robot the real
      // engine can't model doesn't walk — and the user is told why.
      if (this._articulatedFail) {
        this._leggedBlocked = true
        // Only a robot with LEGS can fail to be built: servos with nothing on
        // their horns are a bench test (servo tester, PCA9685 sweep) — their
        // horns still turn, there is just no robot to walk.
        const servoIds = new Set(topLevel.filter(o => o.type === 'servo').map(o => o.id))
        const hasLegs = Object.values(useElectronicsStore.getState().attachments ?? {}).some(host => servoIds.has(host))
        if (hasLegs) reportIssue(engineIssue(this._articulatedFail))
      }
    }

    // ── Wheeled robots on real physics ───────────────────────────────────────
    // Motors spin their wheel joints and the wheels' grip on the ground moves
    // the robot (no kinematic "slide the chassis"). Servos keep following their
    // angles. Mecanum wheels need rollers the engine doesn't model yet, so a
    // robot with them (or a user who chose 'kinematic') keeps the drive model below.
    if (forcedPath === 'wheeled') {
      const all = useSceneStore.getState().objects
      const mecanum = all.some(o => isMecanum(o))
      if (!mecanum && this._startArticulated(topLevel, standaloneObjects)) {
        usePhysicsStore.getState().setSimMode('real')
        return
      }
      if (this._articulatedFail) console.warn('[Drive] real-physics drive unavailable:', this._articulatedFail, '→ drive model')
    }

    // Bonded (surface-welded) parts fall as ONE rigid body — a Rapier COMPOUND
    // body (a collider per part) so the weld tumbles and lands on a real face,
    // not as independent bodies (which let welded pieces dip below the floor).

    // ── Step 1: identify motors in world space and compute axle midpoint ──────
    //
    // The rootGroup pivot MUST be the midpoint of the wheel axle, not the
    // centroid of all objects.  Using the centroid shifts the rotation axis
    // away from the axle and makes spin-in-place look like a planetary orbit.
    const motors = topLevel.filter(o => MOTOR_TYPES.has(o.type))
    let pivotX = 0, pivotZ = 0

    if (motors.length >= 2 && forcedPath !== 'legged' && forcedPath !== 'freefall') {
      const motorWorldPos = motors.map(o => {
        const mesh = this.objectMgr.getMesh(o.id)
        mesh?.updateMatrixWorld(true)
        const p = new THREE.Vector3()
        mesh?.getWorldPosition(p)
        return { id: o.id, x: p.x, z: p.z }
      })

      const xs = motorWorldPos.map(m => m.x)
      const zs = motorWorldPos.map(m => m.z)
      const xSpread = Math.max(...xs) - Math.min(...xs)
      const zSpread = Math.max(...zs) - Math.min(...zs)

      // Preferred: the same frame the physics engine uses — wheels roll at right
      // angles to their motor shafts, the distance sensor marks the front, and
      // left/right are the robot's own sides. (The wheelbase-shape rule below
      // put "forward" along the axles of a robot wider than it is long: a
      // mecanum rover crabbed sideways with its sensor looking at nothing.)
      const frame = this._wheelFrame(motors, motorWorldPos)
      if (frame) {
        this._leftIds = frame.leftIds
        this._rightIds = frame.rightIds
        pivotX = frame.pivotX; pivotZ = frame.pivotZ
        this.wheelbase = frame.wheelbase
        this._yawOffset = Math.atan2(frame.f.x, frame.f.z)   // heading (sin, cos) = forward
        this._drive.wheelbase = this.wheelbase
      } else {

      // Split left/right along the SHORTER axis (a vehicle's track is narrower
      // than its wheelbase), so "forward" runs along the LONGER axis — the way
      // the chassis actually points. Splitting along the longer axis (the old
      // behaviour) put forward perpendicular, so a robot longer than it is wide
      // drove sideways.
      const splitByX = zSpread >= xSpread   // long axis is Z → separate left/right by X
      const sorted = [...motorWorldPos].sort(
        splitByX ? (a, b) => a.x - b.x : (a, b) => a.z - b.z
      )
      const half = Math.max(1, Math.floor(sorted.length / 2))
      this._leftIds  = sorted.slice(0, half).map(m => m.id)
      this._rightIds = sorted.slice(-half).map(m => m.id)

      // Use the CENTROID of each side (not a single corner motor) so the axle
      // vector — and the forward heading derived from it — stays correct even
      // when the chassis is rotated off-grid or the layout is nearly square.
      const centroid = (ids) => {
        const ps = motorWorldPos.filter(m => ids.includes(m.id))
        if (!ps.length) return null
        return {
          x: ps.reduce((s, m) => s + m.x, 0) / ps.length,
          z: ps.reduce((s, m) => s + m.z, 0) / ps.length,
        }
      }
      const lPos = centroid(this._leftIds)
      const rPos = centroid(this._rightIds)

      if (lPos && rPos) {
        pivotX = (lPos.x + rPos.x) / 2
        pivotZ = (lPos.z + rPos.z) / 2

        const dx = rPos.x - lPos.x
        const dz = rPos.z - lPos.z
        this.wheelbase  = Math.max(0.5, Math.sqrt(dx * dx + dz * dz))
        this._yawOffset = Math.atan2(-dz, dx)

        // Tell the motor model the real axle width
        this._drive.wheelbase = this.wheelbase
      }
      }
    } else {
      this.wheelbase  = 3.0
      this._yawOffset = 0
      this._drive.wheelbase = 3.0

      if (motors.length === 1) {
        // Single-motor robot: assign the motor as both left and right so the
        // robot moves straight when code writes to it.  This also keeps
        // _leftIds non-empty, which prevents the non-wheeled tipping block
        // from running and causing the robot to flip over.
        this._leftIds  = [motors[0].id]
        this._rightIds = [motors[0].id]
        const m0 = this.objectMgr.getMesh(motors[0].id)
        if (m0) {
          m0.updateMatrixWorld(true)
          const mp = new THREE.Vector3()
          m0.getWorldPosition(mp)
          pivotX = mp.x
          pivotZ = mp.z
        }
      } else {
        this._leftIds  = []
        this._rightIds = []

        // Pivot = centroid of objects in the lowest-Y layer (the physical support/fulcrum).
        // For a seesaw (platform resting on a cube), this anchors the pivot at the
        // cube so _comLocalX is measured from the real support point, not the
        // centroid of all centers (which would make the seesaw appear balanced).
        let lowestBottomY = Infinity
        for (const obj of topLevel) {
          const mesh = this.objectMgr.getMesh(obj.id)
          if (!mesh) continue
          mesh.updateMatrixWorld(true)
          const bb = new THREE.Box3().setFromObject(mesh)
          if (!bb.isEmpty()) lowestBottomY = Math.min(lowestBottomY, bb.min.y)
        }
        let n = 0
        for (const obj of topLevel) {
          const mesh = this.objectMgr.getMesh(obj.id)
          if (!mesh) continue
          const bb = new THREE.Box3().setFromObject(mesh)
          if (bb.isEmpty()) continue
          if (bb.min.y <= lowestBottomY + 0.05) {
            const ctr = bb.getCenter(new THREE.Vector3())
            pivotX += ctr.x; pivotZ += ctr.z; n++
          }
        }
        if (n > 0) { pivotX /= n; pivotZ /= n }

        // A legged robot turns about its own middle. The lowest-layer rule above
        // picks whichever foot sits a hair lower — a duck's pivot landed under
        // ONE foot, so turning toward that side cancelled the forward step
        // (↑+← spun on the spot) while the other side swept wide (↑+→ arced).
        if (forcedPath === 'legged') {
          const all = new THREE.Box3()
          for (const obj of topLevel) {
            const mesh = this.objectMgr.getMesh(obj.id)
            if (mesh) all.union(new THREE.Box3().setFromObject(mesh))
          }
          if (!all.isEmpty()) {
            const c = all.getCenter(new THREE.Vector3())
            pivotX = c.x; pivotZ = c.z
          }
        }
      }
    }

    // ── Step 1a: wheel size → drive speed ────────────────────────────────────
    // Each side's speed uses the real size of the Wheel parts on its motors
    // (utils/wheels.js); motors without a Wheel part keep the old default radius.
    // Measured from the mesh's WORLD scale so a resized motor's wheel counts too.
    this._setWheelRadii(objects)
    // Mecanum wheels on the drive motors → the robot can also move sideways
    // (utils/mecanum.js). Without them nothing changes: the differential model.
    this._setupMecanum(objects, pivotX, pivotZ)

    // ── Step 1b: detect legged robot ─────────────────────────────────────────
    // If there are no drive motors but servos have attached arm objects → legged robot
    const { attachments } = useElectronicsStore.getState()
    if (forcedPath === 'legged' || (forcedPath == null && motors.length < 2)) {
      const legSys = new LeggedSystem()
      if (legSys.build(topLevel, this.objectMgr, attachments)) {
        this._leggedSystem = legSys
        this._isLegged     = true
        // Walk the way the robot FACES (↑ = its forward, ← = its left), not
        // world −Z: a duck built facing ±X otherwise walked sideways.
        this._yawOffset    = this._leggedYawOffset(legSys)
        this._turnWarned   = null
        this._legPace      = gaitPace(topLevel.filter(o => o.type === 'servo').map(motorSpeedMul), legSys.legs.length)
        usePhysicsStore.getState().setLeggedCaps(legSys.caps)
        usePhysicsStore.getState().setIsLeggedRobot(true)
        usePhysicsStore.getState().setSimMode(this._leggedBlocked ? 'blocked' : 'simplified')
      }
    }

    // ── Step 1c: compute robot physics properties ────────────────────────────
    const robotMass = Math.max(0.1, totalMass(topLevel))
    const robotI    = Math.max(0.001, totalMomentOfInertia(topLevel, pivotX, pivotZ))
    const robotA    = maxFrontalArea(topLevel)
    this._totalMass   = robotMass
    this._momentOfI   = robotI
    this._frontalArea = robotA
    this._integrator  = new PhysicsIntegrator({
      mass:            robotMass,
      momentOfInertia: robotI,
      frontalArea:     robotA,
    })
    // Gearboxes + load (utils/gearMotor.js): needs the mass, so it runs here.
    this._setGearScales(objects, robotMass)
    console.log(
      `[Physics] mass=${robotMass.toFixed(3)} kg  I=${robotI.toFixed(4)} kg·m²  A=${robotA.toFixed(4)} m²`
    )
    // Apply environment gravity to Rapier world
    const { gravity, groundFriction: gf } = usePhysicsStore.getState()
    physicsManager.init().then(() => physicsManager.setGravity(gravity))

    // ── Rapier freefall — objects with no motor (no wheels) ──────────────────
    // Each object gets its own Rapier dynamic body. Rapier handles gravity,
    // tipping, stacking and object-to-object collisions — no hand-written
    // physics needed. Falls back to the rootGroup path only if Rapier isn't
    // ready yet (first ~1 s of app startup).
    // Robots with ≥1 motor always use the rootGroup path so the wheel and
    // chassis stay as one unified rigid body (no Rapier contact explosions).
    // Freefall runs ONLY when the blueprint's locomotion maps to it (passive
    // 'none', or rotors/marine until their modules land). A robot that doesn't
    // engage wheeled/legged simply sits — it must NOT be dumped into per-object
    // dynamic bodies, or its overlapping wheel/motor colliders get ejected apart.
    if (forcedPath === 'freefall' && physicsManager.ready) {
      physicsManager.setGravity(gravity)   // ensure correct environment gravity

      // Snapshot design-time positions so exit() can restore them.
      // Without this, stop→start runs simulation from the already-settled state
      // and nothing appears to move on the second (and later) runs.
      this._savedPositions.clear()
      for (const obj of topLevel) {
        const mesh = this.objectMgr.getMesh(obj.id)
        if (mesh) {
          this._savedPositions.set(obj.id, {
            position:   mesh.position.clone(),
            quaternion: mesh.quaternion.clone(),
          })
        }
      }

      // Enroll one body per ASSEMBLY: a welded group → a single compound body;
      // a loose object → its own simple body. Bonded child members get no body
      // (they follow the root via bonds).
      this._freefallSkip = new Set()
      const wired = new Set(Object.values(useElectronicsStore.getState().connections).flatMap(c => [c.fromPinId, c.toPinId]).map(id => id.split(':')[0]))
      const topIdSet = new Set(topLevel.map(o => o.id))
      for (const a of buildAssemblies()) {
        const memberIds = a.memberIds.filter(id => topIdSet.has(id))
        if (!memberIds.length) continue
        // A part on its own that is wired up is a circuit on the table: it stays put.
        if (memberIds.length === 1 && wired.has(memberIds[0])) { this._freefallSkip.add(memberIds[0]); continue }
        const rootId   = memberIds.includes(a.rootId) ? a.rootId : memberIds[0]
        const rootMesh = this.objectMgr.getMesh(rootId)
        if (!rootMesh || rootMesh.parent !== this.scene) continue
        const memberMeshes = memberIds.map(id => this.objectMgr.getMesh(id)).filter(Boolean)

        if (memberMeshes.length <= 1) {
          const p = this._bodyParamsForMesh(rootMesh)
          if (!p) continue
          const { worldCtr, lCtr, wq, hx, hy, hz } = p
          worldCtr.y += 0.05
          const body = physicsManager.createDynamicBody(
            'free_' + rootId,
            { x: worldCtr.x, y: worldCtr.y, z: worldCtr.z },
            { x: wq.x, y: wq.y, z: wq.z, w: wq.w },
            { x: hx, y: hy, z: hz }
          )
          if (body) this._rapierBodies.set(rootId, { body, mesh: rootMesh, halfY: hy, lCtr, compound: false })
        } else {
          const c = this._assemblyCompound(rootMesh, memberMeshes)
          if (!c.parts.length) continue
          const body = physicsManager.createCompoundBody(
            'free_' + rootId,
            { x: c.rootPos.x, y: c.rootPos.y + 0.05, z: c.rootPos.z },
            { x: c.rootQuat.x, y: c.rootQuat.y, z: c.rootQuat.z, w: c.rootQuat.w },
            c.parts
          )
          if (body) this._rapierBodies.set(rootId, { body, mesh: rootMesh, halfY: 0, lCtr: new THREE.Vector3(), compound: true })
          for (const id of memberIds) if (id !== rootId) this._freefallSkip.add(id)
        }
      }

      // Static colliders for standalone obstacles
      for (const obj of standaloneObjects) {
        const mesh = this.objectMgr.getMesh(obj.id)
        if (!mesh || obj.loose) continue        // loose parts are gripper targets, not walls
        mesh.updateMatrixWorld(true)
        const box  = new THREE.Box3().setFromObject(mesh)
        const ctr2 = new THREE.Vector3(); box.getCenter(ctr2)
        const half = new THREE.Vector3(); box.getSize(half).multiplyScalar(0.5)
        physicsManager.createStaticObstacle(
          'obs_' + obj.id, ctr2,
          { x: Math.max(0.1, half.x), y: Math.max(0.1, half.y), z: Math.max(0.1, half.z) }
        )
        this._obstacleIds.push('obs_' + obj.id)
      }
      this._addFieldWalls()

      this._useRapierFreefall = true

      // Pre-warm: run 15 Rapier steps at 1 ms with zero gravity so any initial
      // contact violations (overlapping stacked objects, corner penetrations) are
      // resolved with small position corrections rather than large velocity
      // impulses.  After pre-warm, sync mesh positions to the clean start state.
      physicsManager.setGravity(0)
      for (let i = 0; i < 15; i++) physicsManager.step(0.001)
      physicsManager.setGravity(gravity)
      for (const [, { body, mesh: m, halfY: hy2, lCtr: lc }] of this._rapierBodies) {
        const pos = body.translation()
        const rot = body.rotation()
        const q   = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w)
        const safeY = Math.max(pos.y, hy2)
        if (safeY !== pos.y) body.setTranslation({ x: pos.x, y: safeY, z: pos.z }, true)
        const rc = lc.clone().applyQuaternion(q)
        m.position.set(pos.x - rc.x, safeY - rc.y, pos.z - rc.z)
        m.quaternion.copy(q)
      }
      for (const [, entry] of this._rapierBodies) this._syncFreefallBody(entry)

      this._lastTime = null
      return   // skip rootGroup creation entirely
    }

    // ── Step 2: create rootGroup at the axle midpoint and re-parent meshes ───
    this.rootGroup = new THREE.Group()
    this.rootGroup.userData.isDriveRoot = true
    this.rootGroup.position.set(pivotX, 0, pivotZ)
    this.scene.add(this.rootGroup)
    if (typeof window !== 'undefined') window.__driveDump = () => this._dumpGrounding()
    // Force matrixWorld update immediately — Three.js only refreshes it during
    // the render cycle, so the re-parenting math would use a stale identity
    // matrix and displace every mesh by (pivotX, 0, pivotZ).
    this.rootGroup.updateMatrixWorld(true)

    // Every part's pose before the run: Stop puts the robot back where it was
    // designed (like the articulated and free-fall paths), not where it drove to.
    this._startPoses = new Map()
    for (const obj of topLevel) {
      const mesh = this.objectMgr.getMesh(obj.id)
      if (!mesh || mesh.parent !== this.scene) continue
      mesh.updateMatrixWorld(true)
      const wm = mesh.matrixWorld.clone()
      this._startPoses.set(obj.id, wm.clone())
      mesh.removeFromParent()
      this.rootGroup.add(mesh)
      const localMat = new THREE.Matrix4()
        .copy(this.rootGroup.matrixWorld)
        .invert()
        .multiply(wm)
      const p = new THREE.Vector3()
      const q = new THREE.Quaternion()
      const s = new THREE.Vector3()
      localMat.decompose(p, q, s)
      mesh.position.copy(p)
      mesh.quaternion.copy(q)
      mesh.scale.copy(s)
    }

    // ── Legged: store knee-servo rest transforms relative to their arms ─────────
    // Knee servos are siblings of arms in rootGroup, but must follow the arm tip
    // when the hip servo rotates. We capture the design-time relative matrix here
    // so _stepLegged() can re-apply it every frame after hip animation.
    if (this._isLegged && this._leggedSystem) {
      for (const leg of this._leggedSystem.legs) {
        if (!leg.kneeServoId) continue
        const armMesh  = this.objectMgr.getMesh(leg.armId)
        const kneeMesh = this.objectMgr.getMesh(leg.kneeServoId)
        if (armMesh && kneeMesh) {
          armMesh.updateMatrixWorld(true)
          kneeMesh.updateMatrixWorld(true)
          // Knee's world transform expressed in arm-local space
          leg._kneeRestMatrix = armMesh.matrixWorld.clone().invert().multiply(kneeMesh.matrixWorld)
        }
      }
    }

    // ── Step 3: create Rapier kinematic body at the pivot ────────────────────
    // Compute actual bounding box of the robot so the collider matches visuals.
    const robotBox = new THREE.Box3()
    for (const obj of topLevel) {
      const mesh = this.objectMgr.getMesh(obj.id)
      if (mesh) { mesh.updateMatrixWorld(true); robotBox.expandByObject(mesh) }
    }
    // Store lowest world-Y (with rootGroup at 0) so gravity lands the mesh at y=0
    this._robotMinY = robotBox.isEmpty() ? 0 : robotBox.min.y

    // ── Pitch / tipping setup ────────────────────────────────────────────────
    // Use VOLUME-WEIGHTED COM so the simulation automatically determines which
    // side is heavier — no manual configuration needed.  A large wheel counts
    // more than a thin platform; a heavy motor body more than a light board.
    // Without weighting, equal-sized mesh pivots cancel out even when one side
    // visually/physically dominates.
    {
      let wSumZ = 0, wSumY = 0, totalVol = 0
      let minLZ = Infinity, maxLZ = -Infinity
      let wSumX = 0

      for (const obj of topLevel) {
        const mesh = this.objectMgr.getMesh(obj.id)
        if (!mesh || mesh.parent !== this.rootGroup) continue
        mesh.updateMatrixWorld(true)

        // Bounding box in world space (rootGroup has no rotation yet, so
        // world Z − pivotZ = local Z relative to the axle pivot)
        const bb   = new THREE.Box3().setFromObject(mesh)
        if (bb.isEmpty()) continue
        const sz   = bb.getSize(new THREE.Vector3())
        const vol  = Math.max(0.001, sz.x * sz.y * sz.z)   // volume proxy for mass
        const ctr  = bb.getCenter(new THREE.Vector3())

        const ctrZ = ctr.z - pivotZ   // local Z
        const ctrY = ctr.y            // local Y
        const ctrX = ctr.x - pivotX   // local X

        wSumZ += ctrZ * vol
        wSumY += ctrY * vol
        wSumX += ctrX * vol
        totalVol += vol

        minLZ = Math.min(minLZ, bb.min.z - pivotZ)
        maxLZ = Math.max(maxLZ, bb.max.z - pivotZ)
      }

      this._comLocalZ   = totalVol > 0 ? wSumZ / totalVol : 0
      this._comLocalX   = totalVol > 0 ? wSumX / totalVol : 0
      this._comLocalY   = totalVol > 0 ? Math.max(0.1, wSumY / totalVol) : 1.0
      this._pitchExtent = Math.max(0.5,
        Math.abs(minLZ === Infinity ? 0 : minLZ),
        Math.abs(maxLZ === -Infinity ? 0 : maxLZ)
      )
      const bodyH = Math.max(0.1, this._comLocalY - this._robotMinY)
      this._maxPitch = Math.min(
        Math.PI * 0.47,
        Math.atan2(bodyH, Math.max(0.1, this._pitchExtent * 0.5))
      )
      // Roll: allow up to ~85° — ground clamp handles the actual floor contact,
      // this cap just prevents rotating past vertical into an upside-down state.
      this._maxRoll  = Math.PI * 0.47
      this._pitch    = 0
      this._pitchVel = 0

      // XZ extent of bounding box in rootGroup local space.
      // Used by the pitch+roll-aware ground clamp.
      this._robotMinLocalZ = robotBox.isEmpty() ? -3 : robotBox.min.z - pivotZ
      this._robotMaxLocalZ = robotBox.isEmpty() ?  3 : robotBox.max.z - pivotZ
      this._robotMinLocalX = robotBox.isEmpty() ? -3 : robotBox.min.x - pivotX
      this._robotMaxLocalX = robotBox.isEmpty() ?  3 : robotBox.max.x - pivotX
    }

    // ── Non-wheeled: extract design-time tilt into rootGroup rotation ─────────
    // When a standalone object is placed at an angle, one corner touches the
    // floor while the rest floats.  Lifting the tilt into rootGroup.rotation
    // lets the settling physics in step() pivot the object flat under gravity,
    // exactly as a real dropped rigid body would.
    // Skip for 1-motor robots: the wheel's 90° design rotation would be extracted
    // into rootGroup, immediately tilting the whole robot 90° sideways.
    if (motors.length === 0 && !this._isLegged) {
      let dominantMesh = null, maxVol = 0
      for (const obj of topLevel) {
        const mesh = this.objectMgr.getMesh(obj.id)
        if (!mesh || mesh.parent !== this.rootGroup) continue
        const bb = new THREE.Box3().setFromObject(mesh)
        if (bb.isEmpty()) continue
        const sz = bb.getSize(new THREE.Vector3())
        if (sz.x * sz.y * sz.z > maxVol) { maxVol = sz.x * sz.y * sz.z; dominantMesh = mesh }
      }
      if (dominantMesh) {
        // XYZ Euler is consistent with how Three.js applies rootGroup.rotation
        const e = new THREE.Euler().setFromQuaternion(dominantMesh.quaternion, 'XYZ')
        const tiltX = e.x, tiltZ = e.z
        if (Math.abs(tiltX) > 0.01 || Math.abs(tiltZ) > 0.01) {
          this.rootGroup.rotation.x = tiltX
          this.rootGroup.rotation.z = tiltZ
          this.rootGroup.updateMatrixWorld(true)

          // Re-express every mesh's local position and quaternion in the now-tilted
          // rootGroup frame so the world transforms remain EXACTLY the same.
          const rqInv = this.rootGroup.quaternion.clone().invert()
          for (const obj of topLevel) {
            const mesh = this.objectMgr.getMesh(obj.id)
            if (!mesh || mesh.parent !== this.rootGroup) continue
            const pL = mesh.position.clone()
            const qL = mesh.quaternion.clone()
            mesh.position.copy(pL.applyQuaternion(rqInv))
            mesh.quaternion.copy(rqInv.clone().multiply(qL))
          }

          this._pitch    = tiltX
          this._roll     = tiltZ
          this._pitchVel = 0
          this._rollVel  = 0
        }
      }
    }

    const robotSize = new THREE.Vector3()
    robotBox.getSize(robotSize)
    const robotHalf = {
      x: Math.max(0.3, robotSize.x * 0.5),
      y: Math.max(0.2, robotSize.y * 0.5),
      z: Math.max(0.3, robotSize.z * 0.5),
    }

    if (physicsManager.ready) {
      physicsManager.createRobotBody(DRIVE_BODY_ID, { x: pivotX, y: 0, z: pivotZ }, robotHalf)
    }
    // If Rapier isn't ready yet, the first few step() calls fall back to
    // direct kinematic integration — the body is created lazily in step().

    // Create static Rapier colliders for standalone obstacles (deferred so Rapier is ready)
    physicsManager.init().then(() => {
      for (const obj of standaloneObjects) {
        const mesh = this.objectMgr.getMesh(obj.id)
        if (!mesh || obj.loose) continue        // loose parts are gripper targets, not walls
        mesh.updateMatrixWorld(true)
        const box    = new THREE.Box3().setFromObject(mesh)
        const center = new THREE.Vector3(); box.getCenter(center)
        const half   = new THREE.Vector3(); box.getSize(half).multiplyScalar(0.5)
        physicsManager.createStaticObstacle(
          'obs_' + obj.id, center,
          { x: Math.max(0.1, half.x), y: Math.max(0.1, half.y), z: Math.max(0.1, half.z) },
        )
        this._obstacleIds.push('obs_' + obj.id)
      }
      this._addFieldWalls()
    })

    this._lastTime = null
  }

  /** The test field's walls stop the robot too. */
  _addFieldWalls() {
    for (const { id, center, half } of fieldWallBoxes()) {
      physicsManager.createStaticObstacle(id, center, half)
      this._obstacleIds.push(id)
    }
  }

  /**
   * Heading of a kinematic legged robot as a yaw offset (the legged step moves
   * along (−sin yaw, −cos yaw), so 0 = world −Z). Sources, in order:
   *   1. Physics → Robot → Forward axis, when the author set one.
   *   2. The leg layout: a biped faces perpendicular to the line between its
   *      feet; 4+ legs face along the longer spread (a body is longer than wide).
   *      The front is the side carrying a distance sensor (the robot's "eyes");
   *      with none, the side facing away from the camera (↑ = into the screen).
   */
  _leggedYawOffset(legSys) {
    const all = useSceneStore.getState().objects
    const rootObj = all.find(o => o.physics?.robot?.forward) ?? null
    const toOffset = (fx, fz) => Math.atan2(-fx, -fz)
    if (rootObj) {
      const f = resolveRobotConfig(rootObj, this._blueprint).forwardVector
      if (f) return toOffset(f.x, f.z)
    }
    const legs = legSys.legs
    if (legs.length < 2) return 0
    const cx = legs.reduce((s, l) => s + l.mountX, 0) / legs.length
    const cz = legs.reduce((s, l) => s + l.mountZ, 0) / legs.length

    // 1st choice — the same rule as the physics engine (forwardAxis.js): legs
    // swing at right angles to their servo hinges, so the hinge axes give the
    // walking axis; the eyes then pick the front end, else the camera does.
    // (A head turned sideways must not make the robot crab-walk.)
    {
      const q = new THREE.Quaternion(), hinges = []
      // HIP hinges only: the hip makes the stride. A knee hinge says which way
      // the foot LIFTS (a spider's knees), not which way the robot walks.
      for (const l of legs) for (const sid of [l.servoId]) {
        const m = sid && this.objectMgr.getMesh(sid)
        if (!m) continue
        m.updateMatrixWorld(true); m.getWorldQuaternion(q)
        const n = m.userData?.rotorAxis ?? 'y'
        const a = new THREE.Vector3(n === 'x' ? 1 : 0, n === 'y' ? 1 : 0, n === 'z' ? 1 : 0).applyQuaternion(q)
        hinges.push({ type: 'revolute', axis: { x: a.x, y: a.y, z: a.z } })
      }
      const f = inferForward(hinges, { x: cx, z: cz }, this._eyePositions(), this._viewDir())
      if (f) return toOffset(f.x, f.z)
    }

    // Fallback (every hinge vertical, e.g. yaw-only hips): the leg layout.
    // Principal direction of the leg mounts (2×2 covariance, XZ plane).
    let sxx = 0, szz = 0, sxz = 0
    for (const l of legs) { const dx = l.mountX - cx, dz = l.mountZ - cz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz)
    let ax = Math.cos(ang), az = Math.sin(ang)          // along the spread
    if (legs.length < 4) { const t = ax; ax = -az; az = t }   // biped: across it
    // The robot's "eyes" (a distance sensor) mark its front. Offset from the
    // middle of the legs they give a direction; with 4+ legs that direction
    // also picks the AXIS — the leg layout alone can't tell a wide robot from
    // a long one (a guard bot wider than it is long walked sideways).
    const EYES = new Set(['ultrasonic', 'ir_sensor'])
    const standalone = new Set(useSceneStore.getState().standaloneIds)
    const p = new THREE.Vector3()
    let eye = null
    for (const o of all) {
      if (!EYES.has(o.type) || standalone.has(o.id)) continue
      const m = this.objectMgr.getMesh(o.id)
      if (!m) continue
      m.updateMatrixWorld(true); m.getWorldPosition(p)
      const ex = p.x - cx, ez = p.z - cz
      if (Math.hypot(ex, ez) > 0.5) { eye = { x: ex, z: ez }; break }
    }
    const swap = () => { const t = ax; ax = -az; az = t }
    if (legs.length >= 4) {
      if (eye) {
        if (Math.abs(-az * eye.x + ax * eye.z) > Math.abs(ax * eye.x + az * eye.z)) swap()
      } else {
        // No eyes and a square-ish layout (spider legs in a diamond): either
        // body axis is as good as the other — take the one nearer the camera.
        const half = (sxx + szz) / 2, rad = Math.hypot((sxx - szz) / 2, sxz)
        const view = this._viewDir()
        if (view && half - rad > 0.6 * (half + rad)) {
          if (Math.abs(-az * view.x + ax * view.z) > Math.abs(ax * view.x + az * view.z)) swap()
        }
      }
    }
    let sign = 0
    if (eye) { const d = eye.x * ax + eye.z * az; if (Math.abs(d) > 0.2) sign = Math.sign(d) }
    if (!sign) sign = frontFromView(ax, az, this._viewDir())   // no eyes → away from the camera
    return toOffset(ax * sign, az * sign)
  }

  /**
   * The drive frame of a wheeled robot, chosen like the physics engine does
   * (forwardAxis.js / ArticulatedRobot._motorForwardSigns): a wheel rolls at
   * right angles to its motor shaft, so the shafts give the side axis; the
   * distance sensor picks the front (else the author's Forward axis, else the
   * camera). Left = the robot's own left (up × forward), so a faster right
   * side turns it left, as on the real robot.
   * @returns {{ f:{x,z}, leftIds, rightIds, pivotX, pivotZ, wheelbase } | null}
   *          null when the shafts give no clue (then the wheelbase-shape rule).
   */
  _wheelFrame(motors, motorWorldPos) {
    const q = new THREE.Quaternion(), axles = []
    for (const o of motors) {
      const m = this.objectMgr.getMesh(o.id)
      if (!m) return null
      m.updateMatrixWorld(true); m.getWorldQuaternion(q)
      const n = m.userData?.rotorAxis ?? 'y'
      const a = new THREE.Vector3(n === 'x' ? 1 : 0, n === 'y' ? 1 : 0, n === 'z' ? 1 : 0).applyQuaternion(q)
      if (Math.hypot(a.x, a.z) < 0.7) return null           // a vertical shaft can't drive a wheel along the ground
      axles.push({ type: 'revolute', axis: { x: a.x, y: a.y, z: a.z } })
    }
    const cx = motorWorldPos.reduce((s, m) => s + m.x, 0) / motorWorldPos.length
    const cz = motorWorldPos.reduce((s, m) => s + m.z, 0) / motorWorldPos.length
    let f = inferForward(axles, { x: cx, z: cz }, this._eyePositions(), this._viewDir())
    if (!f) return null
    // The author's Forward axis wins when the wheels can roll that way.
    const cfgObj = useSceneStore.getState().objects.find(o => o.physics?.robot?.forward)
    if (cfgObj) {
      const v = resolveRobotConfig(cfgObj).forwardVector
      const d = v.x * f.x + v.z * f.z
      if (Math.abs(d) > 0.7) f = { x: f.x * Math.sign(d), y: 0, z: f.z * Math.sign(d) }
    }
    const lx = f.z, lz = -f.x                                 // up × forward = the robot's left
    const side = (m) => (m.x - cx) * lx + (m.z - cz) * lz
    const leftIds = motorWorldPos.filter(m => side(m) > 1e-3).map(m => m.id)
    const rightIds = motorWorldPos.filter(m => side(m) < -1e-3).map(m => m.id)
    if (!leftIds.length || !rightIds.length) return null
    const cen = (ids) => {
      const ps = motorWorldPos.filter(m => ids.includes(m.id))
      return { x: ps.reduce((s, m) => s + m.x, 0) / ps.length, z: ps.reduce((s, m) => s + m.z, 0) / ps.length }
    }
    const L = cen(leftIds), R = cen(rightIds)
    return {
      f, leftIds, rightIds,
      pivotX: (L.x + R.x) / 2, pivotZ: (L.z + R.z) / 2,
      wheelbase: Math.max(0.5, Math.abs((L.x - R.x) * lx + (L.z - R.z) * lz)),
    }
  }

  /** World XZ positions of the robot's distance sensors ("eyes"). */
  _eyePositions() {
    const standalone = new Set(useSceneStore.getState().standaloneIds)
    const out = [], p = new THREE.Vector3()
    for (const o of useSceneStore.getState().objects) {
      if ((o.type !== 'ultrasonic' && o.type !== 'ir_sensor') || standalone.has(o.id)) continue
      const m = this.objectMgr.getMesh(o.id)
      if (m) { m.updateMatrixWorld(true); m.getWorldPosition(p); out.push({ x: p.x, z: p.z }) }
    }
    return out
  }

  /** Servos with nothing attached to them are a circuit on the table, not a walking robot. */
  _isBenchServo(topLevel) {
    if (!this._blueprint?.metadata?.auto || this._blueprint.locomotion?.type !== 'legs') return false
    const servos = new Set(topLevel.filter(o => o.type === 'servo').map(o => o.id))
    if (topLevel.some(o => o.type !== 'servo' && (MOTOR_TYPES.has(o.type) || o.type === 'servo_cr'))) return false
    if (Object.values(useElectronicsStore.getState().attachments ?? {}).some(host => servos.has(host))) return false
    return !buildAssemblies().some(a => a.memberIds.length > 1 && a.memberIds.some(id => servos.has(id)))
  }

  /** Horizontal direction the editor camera looks (null if unknown). */
  _viewDir() {
    const cam = sceneManager?.camera
    if (!cam) return null
    const d = cam.getWorldDirection(new THREE.Vector3())
    return Math.hypot(d.x, d.z) > 1e-3 ? { x: d.x, z: d.z } : null
  }

  _startArticulated(topLevel, standaloneObjects) {
    const all = useSceneStore.getState().objects
    const rootObj = all.find(o => o.physics?.robot) ?? all.find(o => o.id === this._blueprint?.rootId) ?? null
    const robotConfig = resolveRobotConfig(rootObj, this._blueprint)
    this._articulatedFail = null
    if (robotConfig.model === 'kinematic') return false            // user chose the simplified walk
    if (!_ArticulatedSession) {                                     // not loaded yet → can't simulate this run
      loadRobotics(); this._articulatedFail = 'the physics engine is still loading. Exit and start again'; return false
    }
    const ps = usePhysicsStore.getState()
    const session = new _ArticulatedSession({ scene: this.scene, objectMgr: this.objectMgr, physicsManager, simulation: simulationManager })
    const ok = session.start({
      objects: topLevel, allObjects: all, standalone: standaloneObjects,
      blueprint: this._blueprint,
      attachments: useElectronicsStore.getState().attachments,
      bonds: Object.values(useRigidStore.getState().bonds || {}),
      joints: Object.values(useJointStore.getState().joints || {}),
      rootId: rootObj?.id ?? this._blueprint?.rootId ?? null,
      robotConfig,
      // The device profile may floor the robotics step (Low: 120 Hz, verified
      // stable in tests); it never changes servo/contact correctness.
      worldConfig: (() => {
        const wc = ps.worldPhysicsConfig(), q = getCurrentQuality()
        return q ? { ...wc, timestep: Math.max(wc.timestep, q.physicsMinTimestep ?? 0), telemetryHz: q.telemetryHz } : wc
      })(),
      debugLayers: ps.debugLayers,
      viewDir: this._viewDir(),
      // Electronics: which servo is wired to which pin, and powered — a running
      // sketch can only drive servos it is actually connected to.
      ...(() => {
        const ids = new Set(topLevel.map(o => o.id))
        const servos = all.filter(o => o.type === 'servo' && ids.has(o.id))
        const wiring = servoWiring(servos, useElectronicsStore.getState().connections)
        return { wiring, wiringIssues: servoWiringIssues(servos, wiring) }
      })(),
      onIssue: reportIssue,
      onResolve: clearIssues,
    })
    if (!ok) { this._articulatedFail = session.failReason || 'unknown reason'; return false }
    this._articulated = session
    this._lastTime = null
    ps.setIsLeggedRobot(session.walks && (session.robot?.legs?.length ?? 0) > 0)   // the walk D-pad is for legs only
    return true
  }

  /** Live access for the Physics panel (debug toggles). */
  get articulated() { return this._articulated ?? null }

  exit(updateObject) {
    // Un-flag buried parts first (every exit path below returns early somewhere).
    for (const m of this._buried ?? []) delete m.userData.simBuried
    this._buried = []
    this._footPrev = null; this._legWalkSpeed = 0     // planted-foot drive state
    // Tear down the executable module host (Stage 4) regardless of path.
    if (this._moduleHost) { this._moduleHost.exit(); this._moduleHost = null }
    this._hostTried = false
    this._blueprint = null

    if (this._articulated) {
      this._articulated.stop()
      this._articulated = null
      this._lastTime = null
      usePhysicsStore.getState().setIsLeggedRobot(false)
      usePhysicsStore.getState().setLeggedCaps(null)
      usePhysicsStore.getState().setLeggedControl(0, 0)
      usePhysicsStore.getState().setSimMode(null)
      clearIssues()
      return
    }

    if (!this.rootGroup && !this._useRapierFreefall) return

    // ── Rapier freefall cleanup ───────────────────────────────────────────────
    if (this._useRapierFreefall) {
      for (const [objId] of this._rapierBodies) physicsManager.removeBody('free_' + objId)
      // Restore EVERY object (incl. bonded children that had no body of their own)
      // to its design-time pose so the next run starts from the authored state.
      for (const [objId, saved] of this._savedPositions) {
        const mesh = this.objectMgr.getMesh(objId)
        if (!saved || !mesh) continue
        mesh.position.copy(saved.position)
        mesh.quaternion.copy(saved.quaternion)
        if (updateObject) {
          const e = new THREE.Euler().setFromQuaternion(saved.quaternion)
          updateObject(objId, {
            position: { x: saved.position.x, y: saved.position.y, z: saved.position.z },
            rotation: { x: e.x, y: e.y, z: e.z },
          })
        }
      }
      for (const id of this._obstacleIds) physicsManager.removeBody(id)
      this._obstacleIds = []
      this._rapierBodies.clear()
      this._savedPositions.clear()
      this._freefallSkip = new Set()
      this._useRapierFreefall = false
      this._lastTime = null
      return
    }

    // Reset pitch rotation and gravity Y-offset before extracting child world
    // transforms.  Without this, each mesh gets its tilted/lowered simulation
    // end-state baked into its world position, causing wrong COM and motor
    // detection on the next simulation run.
    this.rootGroup.rotation.x = 0
    this.rootGroup.rotation.z = 0
    this.rootGroup.position.y = 0
    this.rootGroup.updateMatrixWorld(true)

    const children = [...this.rootGroup.children]
    for (const mesh of children) {
      const id = mesh.userData.id
      mesh.updateMatrixWorld(true)
      const p = new THREE.Vector3()
      const q = new THREE.Quaternion()
      const s = new THREE.Vector3()
      const start = id ? this._startPoses?.get(id) : null
      ;(start ?? mesh.matrixWorld).decompose(p, q, s)
      this.rootGroup.remove(mesh)
      this.scene.add(mesh)
      mesh.position.copy(p); mesh.quaternion.copy(q); mesh.scale.copy(s)
      if (id && updateObject) {
        const e = new THREE.Euler().setFromQuaternion(q)
        updateObject(id, {
          position: { x: p.x, y: p.y, z: p.z },
          rotation: { x: e.x, y: e.y, z: e.z },
        })
      }
    }
    this.scene.remove(this.rootGroup)
    this.rootGroup  = null
    this._startPoses = null
    this._leftIds   = []
    this._rightIds  = []
    this._lastTime  = null
    this._yawOffset = 0

    physicsManager.removeBody(DRIVE_BODY_ID)
    for (const id of this._obstacleIds) physicsManager.removeBody(id)
    this._obstacleIds = []
    this._vy = 0
    this._legVel = null      // traction state (legTraction.js)
    this._groundY = null     // smoothed resting Y (re-snaps on next sim)
    this._robotMinY = 0
    this._pitch     = 0
    this._pitchVel  = 0
    this._roll      = 0
    this._rollVel   = 0
    if (this._integrator) { this._integrator.reset(); this._integrator = null }
    this._mecanum = null
    simulationManager.motorLoad = {}            // encoders: no robot load once out of the simulator
    if (this._leggedSystem) { this._leggedSystem.reset(); this._leggedSystem = null }
    this._isLegged = false
    this._turnWarned = null
    this._leggedBlocked = false
    usePhysicsStore.getState().setSimMode(null)
    clearIssues()
    usePhysicsStore.getState().setIsLeggedRobot(false)
    usePhysicsStore.getState().setLeggedCaps(null)
    usePhysicsStore.getState().setLeggedControl(0, 0)
  }

  // The left/right drive-motor split, exposed so the AI runtime can command
  // the same motors the wheeled path reads.
  getDriveGroups() { return { leftIds: this._leftIds, rightIds: this._rightIds } }

  /** Per-side drive radius from the Wheel parts on each side's motors (see utils/wheels.js). */
  _setWheelRadii(objects) {
    const byId = new Map(objects.map(o => [o.id, o]))
    const attachments = useElectronicsStore.getState().attachments
    const ws = new THREE.Vector3()
    const radiusOf = (wheel) => {
      const mesh = this.objectMgr.getMesh(wheel.id)
      if (!mesh) return wheelWorldRadius(wheel)
      mesh.updateWorldMatrix(true, false)
      return wheelWorldRadius(wheel, mesh.getWorldScale(ws))
    }
    this._drive.radiusLeft  = sideDriveRadius(this._leftIds,  attachments, byId, radiusOf)
    this._drive.radiusRight = sideDriveRadius(this._rightIds, attachments, byId, radiusOf)
  }

  /**
   * Mecanum drive: each drive motor's wheel, where it sits on the robot (x
   * forward, y left of the axle midpoint) and which way its ground roller
   * points — read from the wheel's real orientation, so a wrongly placed A/B
   * wheel behaves wrongly, as on a real robot. Null when no motor carries a
   * mecanum wheel (then the differential model drives, unchanged).
   */
  _setupMecanum(objects, pivotX, pivotZ) {
    this._mecanum = null
    clearIssues('cad:mecanum')
    const ids = [...new Set([...this._leftIds, ...this._rightIds])]
    if (ids.length < 2) return
    const byId = new Map(objects.map(o => [o.id, o]))
    const wheelOf = new Map()
    for (const [partId, motorId] of Object.entries(useElectronicsStore.getState().attachments)) {
      const part = byId.get(partId)
      if (part?.type === 'wheel' && ids.includes(motorId)) wheelOf.set(motorId, part)
    }
    if (![...wheelOf.values()].some(isMecanum)) return
    // the robot's frame as it starts (body yaw 0 → heading = _yawOffset)
    const yaw0 = this._yawOffset
    const f = [Math.sin(yaw0), 0, Math.cos(yaw0)], l = [Math.cos(yaw0), 0, -Math.sin(yaw0)]
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), ws = new THREE.Vector3(), ax = new THREE.Vector3()
    const wheels = ids.map((id) => {
      const wheel = wheelOf.get(id)
      const mesh = this.objectMgr.getMesh(wheel?.id ?? id)
      mesh?.updateMatrixWorld(true)
      mesh?.getWorldPosition(p)
      const rx = p.x - pivotX, rz = p.z - pivotZ
      let s = null, radius = DEFAULT_DRIVE_RADIUS
      if (wheel && mesh) {
        radius = driveRadiusFor(wheelWorldRadius(wheel, mesh.getWorldScale(ws)))
        if (isMecanum(wheel)) {
          // the ground roller's slant from the axle's world direction (the wheel's
          // local X) — independent of how far the shaft has turned it
          mesh.getWorldQuaternion(q)
          ax.set(1, 0, 0).applyQuaternion(q)
          s = slipFactor(groundRollerAxis([ax.x, ax.y, ax.z], wheel.rollerHand ?? 'A'), f, l)
        }
      }
      return { id, x: rx * f[0] + rz * f[2], y: rx * l[0] + rz * l[2], s, radius, left: this._leftIds.includes(id) }
    })
    this._mecanum = { wheels, vy: 0 }
    const chk = layoutCheck(wheels)
    console.log('[Drive] mecanum', chk.pattern, wheels.map(w => `${byId.get(wheelOf.get(w.id)?.id)?.name ?? '-'} x${w.x.toFixed(1)} y${w.y.toFixed(1)} s${w.s == null ? '—' : w.s.toFixed(2)}`).join(' | '))
    const plain = wheels.filter(w => w.s == null).length
    if (plain) reportIssue(makeIssue('cad', 'cad:mecanum-mixed',
      `${plain} drive motor${plain > 1 ? 's have' : ' has'} a plain wheel among the mecanum wheels`,
      'A plain tyre grips sideways, so it stops the robot sliding across: it can drive and turn but barely strafe.',
      'Put a mecanum wheel on every drive motor (Mechanical → Mecanum Wheel A / B).', 'warning'))
    else if (chk.pattern === 'O') reportIssue(makeIssue('cad', 'cad:mecanum-o',
      'The mecanum wheels are in an O pattern: swap A and B',
      'Every wheel has the other hand from the standard X layout. The robot still moves, but sideways and turning come out reversed compared with normal mecanum code, and it barely holds its heading.',
      'Swap each wheel’s rollers (select it → Properties → Rollers A/B): A on front-left and rear-right, B on front-right and rear-left.', 'warning'))
    else if (!chk.canStrafe) reportIssue(makeIssue('cad', 'cad:mecanum-pattern',
      'These mecanum wheels can’t drive sideways',
      'The rollers have to form an X (two A and two B, diagonally opposite). With this mix the sideways pushes of the wheels cancel out.',
      'A on front-left and rear-right, B on front-right and rear-left (select a wheel → Properties → Rollers).', 'warning'))
  }

  // Per-side speed scale from each BO motor's gearbox and its share of the robot's
  // rolling load (utils/gearMotor.js). A motor whose load reaches its stall
  // torque can't turn — reported so the user knows to pick a stronger gearbox.
  _setGearScales(objects, massKg) {
    const byId = new Map(objects.map(o => [o.id, o]))
    const attachments = useElectronicsStore.getState().attachments
    const { gravity, rollingFriction } = usePhysicsStore.getState()
    const driveMotors = new Set([...this._leftIds, ...this._rightIds]).size || 1
    const ws = new THREE.Vector3()
    const wheelRadiusM = (motor) => {      // the motor's wheel (cm-scale scene units → m)
      let r = null
      for (const [partId, motorId] of Object.entries(attachments)) {
        const part = motorId === motor.id ? byId.get(partId) : null
        if (part?.type !== 'wheel') continue
        const mesh = this.objectMgr.getMesh(part.id)
        if (mesh) mesh.updateWorldMatrix(true, false)
        r = Math.max(r ?? 0, wheelWorldRadius(part, mesh ? mesh.getWorldScale(ws) : part.scale) / 100)
      }
      return r ?? DEFAULT_WHEEL_RADIUS_M
    }
    const loadOf = (motor) => rollingLoadNm({ massKg, gravity, rollingFriction, wheelRadiusM: wheelRadiusM(motor), driveMotors })
    const L = sideSpeedScale(this._leftIds, byId, loadOf)
    const R = sideSpeedScale(this._rightIds, byId, loadOf)
    // Each motor's own load factor feeds encoder counts and the rendered shaft speed.
    simulationManager.motorLoad = {}
    for (const id of new Set([...this._leftIds, ...this._rightIds])) {
      const m = byId.get(id)
      simulationManager.motorLoad[id] = loadFactor(driveRating(m).stallNm, loadOf(m))
    }
    this._drive.speedScaleLeft  = L.scale
    this._drive.speedScaleRight = R.scale
    // Mecanum drives every wheel on its own, so it needs each motor's own scale.
    this._motorScale = Object.fromEntries([...new Set([...this._leftIds, ...this._rightIds])]
      .map(id => [id, sideSpeedScale([id], byId, loadOf).scale]))
    const worst = Math.min(L.worst, R.worst)
    clearIssues('cad:gear')
    if (worst <= 0) {
      reportIssue(makeIssue('cad', 'cad:gear-stall', 'The drive motors are too weak for this robot and stall',
        `The robot weighs ${massKg.toFixed(2)} kg. Its rolling load needs more torque than these gearboxes give, so the wheels can't turn.`,
        'Select a motor → pick a stronger Motor (High-torque / Geared turbo) or, for a BO motor, a higher Gearbox ratio (1:120 / 1:220) — or make the robot lighter.'))
    } else if (worst < 0.5) {
      reportIssue(makeIssue('cad', 'cad:gear-slow', 'The drive motors are struggling with this robot’s weight',
        `Under a ${massKg.toFixed(2)} kg robot they run at only ${Math.round(worst * 100)} % of their no-load speed.`,
        'Select a BO motor → Properties → Gearbox: a higher ratio (1:120 / 1:220) trades speed for torque.', 'warning'))
    }
  }

  // Called every animation frame.
  // Real-time honesty: per ~1 s window, simulated seconds ÷ wall seconds. Below 1
  // the simulation is running in slow motion because this computer can't keep up
  // (both paths cap per-frame catch-up instead of spiralling). DrivePanel warns.
  _trackRealtime(wallDt, simulated) {
    const s = this.simStats
    if (!(wallDt > 0) || wallDt > 0.5) return          // first frame / tab was hidden
    s._req += wallDt; s._sim += simulated
    if (s._req >= 1) { s.realtime = Math.min(1, s._sim / s._req); s._req = 0; s._sim = 0 }
  }

  step() {
    if (this._articulated) {
      const now = performance.now() / 1000
      const raw = this._lastTime !== null ? now - this._lastTime : 0
      const dt = Math.min(raw, 0.1)
      this._lastTime = now
      const lc = usePhysicsStore.getState().leggedControl
      // DrivePanel speeds (±8 su/s, ±1.8 rad/s) → normalised gait command.
      this._articulated.frame(dt, { forward: (lc?.speed || 0) / 8, turn: (lc?.turn || 0) / 1.8 })
      const st = this._articulated.runtime?.stats
      if (st) { this.simStats.physicsMs = st.physicsMsLastFrame; this._trackRealtime(raw, st.simulatedLastFrame) }
      return
    }
    if (!this.rootGroup && !this._useRapierFreefall) return

    const now = performance.now() / 1000
    const raw = this._lastTime !== null ? now - this._lastTime : 0
    const dt  = Math.min(raw, 0.05)
    this._lastTime = now
    if (dt === 0) return
    this._trackRealtime(raw, dt)

    // AI behaviors (if any) write drive commands into simulationManager.motorSpeeds
    // BEFORE the wheeled path reads them, so an AI robot drives via the same channel.
    aiRuntime.tick(dt, this.getDriveGroups())

    // ── Rapier freefall path ──────────────────────────────────────────────────
    // Each object is a Rapier dynamic body — gravity, tipping, stacking and
    // object-to-object collisions are all handled by the physics engine.
    if (this._useRapierFreefall) {
      const gravity = usePhysicsStore.getState().gravity
      physicsManager.setGravity(gravity)

      // Dynamically enroll loose objects added to the scene since sim started.
      // Bonded child members (followed via bonds inside a compound body) are skipped.
      for (const obj of useSceneStore.getState().objects) {
        if (this._rapierBodies.has(obj.id) || this._freefallSkip?.has(obj.id) || obj.visible === false) continue
        const mesh = this.objectMgr.getMesh(obj.id)
        if (!mesh) continue
        const p = this._bodyParamsForMesh(mesh)
        if (!p) continue
        const { worldCtr, lCtr, wq, hx, hy, hz } = p
        const halfY = hy
        worldCtr.y += 0.05
        const body = physicsManager.createDynamicBody(
          'free_' + obj.id,
          { x: worldCtr.x, y: worldCtr.y, z: worldCtr.z },
          { x: wq.x, y: wq.y, z: wq.z, w: wq.w },
          { x: hx, y: hy, z: hz }
        )
        if (body) this._rapierBodies.set(obj.id, { body, mesh, halfY: hy, lCtr, compound: false })
      }

      physicsManager.step(dt)

      for (const [, { body, mesh, halfY, lCtr }] of this._rapierBodies) {
        const pos = body.translation()
        const rot = body.rotation()
        const q   = new THREE.Quaternion(rot.x, rot.y, rot.z, rot.w)
        // Hard floor clamp: Rapier's ground collider handles this, but we guard
        // against numerical drift so the mesh never visually clips through y=0.
        const safeY = Math.max(pos.y, halfY)
        if (safeY !== pos.y) {
          body.setTranslation({ x: pos.x, y: safeY, z: pos.z }, true)
          const vel = body.linvel()
          if (vel.y < 0) body.setLinvel({ x: vel.x, y: 0, z: vel.z }, true)
          pos.y = safeY
        }
        // Rapier drives the collider centre.  Recover the mesh origin by
        // un-applying the local centre offset in the body's current orientation.
        const rc = lCtr.clone().applyQuaternion(q)
        mesh.position.set(pos.x - rc.x, pos.y - rc.y, pos.z - rc.z)
        mesh.quaternion.copy(q)
      }
      for (const [, entry] of this._rapierBodies) this._syncFreefallBody(entry)
      return
    }

    // ── Legged robot path (always active in sim mode) ────────────────────────
    if (this._isLegged && this._leggedSystem) {
      this._stepLegged(dt)
      return
    }

    // ── Read environment once per frame ──────────────────────────────────────
    const physState  = usePhysicsStore.getState()
    const physEnv = {
      gravity:         physState.gravity,
      airDensity:      physState.airDensity,
      rollingFriction: physState.rollingFriction,
      wind:            physState.wind,
    }

    // ── Gravity always active — robot falls as soon as sim mode is entered ───
    const gravAccel = physEnv.gravity / SCENE_TO_M  // m/s² → scene_u/s²
    this._vy = Math.max(this._vy + gravAccel * dt, -MAX_V)
    this.rootGroup.position.y += this._vy * dt

    // TEMP DIAGNOSTIC (remove after debugging the spin) — ~once/sec
    if ((this._dbg = (this._dbg || 0) + 1) % 45 === 1) {
      const ms = simulationManager.motorSpeeds
      console.log('[drive dbg]',
        'L', JSON.stringify(this._leftIds), 'R', JSON.stringify(this._rightIds),
        'yawOff', +this._yawOffset.toFixed(2),
        'yaw', +this.rootGroup.rotation.y.toFixed(2),
        'pitch', +this._pitch.toFixed(2), 'roll', +this._roll.toFixed(2),
        'host', !!this._moduleHost,
        'speeds', JSON.stringify(ms))
    }

    // ── Pitch / tipping physics ───────────────────────────────────────────────
    // Only applies when the COM is meaningfully offset from the axle in Z
    // (asymmetric robot — one end unsupported).  Symmetric differential-drive
    // robots have |_comLocalZ| ≈ 0 and skip this block entirely.
    //
    // NOTE: we intentionally use ONLY the _comLocalZ·cos(θ) term.  Adding a
    // _comLocalY·sin(θ) term would model an inverted pendulum and cause
    // runaway tipping for every robot regardless of balance.
    if (this._leftIds.length === 0) {
      // Dynamic COM: recalculate every frame so objects added after simulation
      // starts are immediately reflected. Uses equal-weight averaging (each
      // object counts once regardless of volume) so a small cube placed
      // asymmetrically on a large platform has its full gravitational effect.
      {
        const allObjs = useSceneStore.getState().objects
        let sumX = 0, sumZ = 0, n = 0
        for (const obj of allObjs) {
          if (obj.visible === false) continue
          const mesh = this.objectMgr.getMesh(obj.id)
          if (!mesh) continue
          let lx, lz
          if (mesh.parent === this.rootGroup) {
            lx = mesh.position.x
            lz = mesh.position.z
          } else {
            const lp = this.rootGroup.worldToLocal(
              mesh.getWorldPosition(new THREE.Vector3())
            )
            lx = lp.x; lz = lp.z
          }
          sumX += lx; sumZ += lz; n++
        }
        if (n > 0) {
          this._comLocalX = sumX / n
          this._comLocalZ = sumZ / n
        }
      }

      // Non-wheeled physics: two independent torque sources are combined.
      //
      // 1. COM-tipping: COM is offset from the pivot in X or Z → gravity tips
      //    the object toward the heavy side (seesaw, asymmetric assembly).
      //
      // 2. Settling: restoring spring torque (−g·arm·sin θ) brings a tilted
      //    object back to flat. Blended away when COM offset is large.
      //
      // tipRatio ≈ 0  → symmetric → settling wins → lands flat
      // tipRatio ≈ 1  → lopsided  → tipping wins  → heavy side falls
      const gScene = Math.abs(physEnv.gravity) / SCENE_TO_M
      const armP   = Math.max(0.5, this._pitchExtent)
      const armR   = Math.max(0.5,
        Math.max(Math.abs(this._robotMinLocalX), Math.abs(this._robotMaxLocalX)))
      const pitchI = Math.max(1.0, armP * armP * 0.3)
      const rollI  = Math.max(1.0, armR * armR * 0.3)

      // Blend: 0 = pure settling, 1 = pure COM tipping
      const tipP = Math.min(1, Math.abs(this._comLocalZ) / Math.max(0.1, armP * 0.15))
      const tipR = Math.min(1, Math.abs(this._comLocalX) / Math.max(0.1, armR * 0.15))

      // COM tipping torques (same formula as wheeled-robot pitch, applied here)
      const pitchTorque_tip =  gScene * this._comLocalZ * Math.cos(this._pitch) * tipP
      const rollTorque_tip  = -gScene * this._comLocalX * Math.cos(this._roll)  * tipR

      // Settling torques (restoring spring toward θ = 0), suppressed in tipping mode
      const pitchTorque_settle = -gScene * armP * Math.sin(this._pitch) * (1 - tipP)
      const rollTorque_settle  = -gScene * armR * Math.sin(this._roll)  * (1 - tipR)

      const sinP = Math.sin(this._pitch)
      const cosP = Math.cos(this._pitch)
      const sinR = Math.sin(this._roll)
      const cosR = Math.cos(this._roll)
      const lxC  = sinR >= 0 ? this._robotMinLocalX : this._robotMaxLocalX
      const lzC  = sinP * cosR >= 0 ? this._robotMaxLocalZ : this._robotMinLocalZ
      const lowestY = this.rootGroup.position.y
        + lxC * sinR
        + (this._robotMinY * cosP - lzC * sinP) * cosR
      const isGrounded = lowestY <= 0.05   // tipping only once nearly touching the floor

      // Physics only activates when grounded, or when COM-tipping is in play
      const active = isGrounded && (
        Math.abs(this._pitch) > 0.003 || Math.abs(this._roll) > 0.003 ||
        tipP > 0.01 || tipR > 0.01
      )

      if (active) {
        this._pitchVel += ((pitchTorque_tip + pitchTorque_settle) / pitchI) * dt
        this._rollVel  += ((rollTorque_tip  + rollTorque_settle)  / rollI)  * dt
        this._pitchVel *= Math.exp(-4.0 * dt)
        this._rollVel  *= Math.exp(-4.0 * dt)

        // Cap tipping mode at ~85° (prevents upside-down state)
        if (tipP > 0.5 && Math.abs(this._pitch) >= this._maxPitch) {
          this._pitch = Math.sign(this._pitch || this._pitchVel) * this._maxPitch
          if (Math.sign(this._pitchVel) === Math.sign(this._pitch)) this._pitchVel = 0
        }
        if (tipR > 0.5 && Math.abs(this._roll) >= this._maxRoll) {
          this._roll = Math.sign(this._roll || this._rollVel) * this._maxRoll
          if (Math.sign(this._rollVel) === Math.sign(this._roll)) this._rollVel = 0
        }

        this._pitch += this._pitchVel * dt
        this._roll  += this._rollVel  * dt

        // Snap to flat only in settling mode (symmetric, no COM offset)
        if (tipP < 0.1 && Math.abs(this._pitch) < 0.003 && Math.abs(this._pitchVel) < 0.01) { this._pitch = 0; this._pitchVel = 0 }
        if (tipR < 0.1 && Math.abs(this._roll)  < 0.003 && Math.abs(this._rollVel)  < 0.01) { this._roll  = 0; this._rollVel  = 0 }
      }

      this.rootGroup.rotation.x = this._pitch
      this.rootGroup.rotation.z = this._roll
    }
    // ── Ground clamp ─────────────────────────────────────────────────────────
    if (this._leftIds.length > 0) {
      // Plant the robot's REAL, live lowest point (wheel bottoms / chassis) on the
      // grid every frame. The old clamp used a fixed axis-aligned box captured once
      // at sim start (_robotMinY), so a robot that was built leaning, whose wheels
      // load late (async GLB), or whose lowest corner isn't its wheels could hover
      // with a visible gap. Recomputing the true bbox each frame kills the float.
      const minY = this._lowestVisibleY()
      if (isFinite(minY)) {
        // SMOOTHED grounding: the resting Y that puts the lowest point on the grid.
        // Snapping to it every frame made the robot BOUNCE — a spinning wheel (esp.
        // with an off-centre attach point) wobbles its lowest point, and the body
        // chased it. So: snap on a big jump (initial float fix), ignore tiny wobble
        // inside a deadzone (rock-steady on flat ground), ease moderate changes.
        const target = this.rootGroup.position.y - minY
        const gap = this._groundY == null ? Infinity : Math.abs(target - this._groundY)
        if (this._groundY == null || gap > 0.6)      this._groundY = target
        else if (gap > 0.15)                          this._groundY += (target - this._groundY) * 0.2
        this.rootGroup.position.y = this._groundY
        if (this._vy < 0) this._vy = 0
      }
      if (window.__DRIVE_DEBUG && ((this._dbgN = (this._dbgN || 0) + 1) % 60 === 0)) console.log('[Drive] wheeled minY', +minY.toFixed(3), 'posY', +this.rootGroup.position.y.toFixed(3))
    } else {
      // Non-wheeled / bonded rigid group: drop straight down until the ACTUAL
      // lowest point of the assembly rests on the grid. Using the real bounding box
      // (not a full-box corner estimate) stops an L-shaped or tilted weld from
      // hovering above — or sinking below — the floor.
      const box = new THREE.Box3().setFromObject(this.rootGroup)
      if (!box.isEmpty() && box.min.y < 0) {
        this.rootGroup.position.y -= box.min.y   // lift so lowest point sits at y = 0
        if (this._vy < 0) this._vy = 0
        // Settle: bleed off tipping velocity once it's resting on the floor.
        this._pitchVel *= 0.5
        this._rollVel  *= 0.5
      }
    }

    // ── Wheeled path (driven by Arduino firmware OR an AI behavior) ──────────
    if (!simulationManager.isRunning() && !aiRuntime.isActive()) return
    if (!this._leftIds.length || !this._rightIds.length) return

    // ── Compute velocities from motor PWM via the differential-drive model ───
    const mSpeeds = simulationManager.motorSpeeds
    const avg = (ids) =>
      ids.reduce((s, id) => s + (mSpeeds[id] ?? 0), 0) / ids.length

    const leftPWM  = avg(this._leftIds)
    const rightPWM = avg(this._rightIds)
    // (Do NOT early-return on zero PWM — PhysicsIntegrator needs to apply rolling friction)

    // Stage 4: if this robot has a blueprint, run its locomotion through the
    // executable ModuleHost (the DifferentialDrivePhysics module). It uses the
    // same control law, so motion is unchanged — the difference is the decision
    // now lives in a module. No blueprint → the built-in model, byte-identical.
    if (!this._mecanum && !this._moduleHost && !this._hostTried && this._blueprint && this._forcedPath === 'wheeled') {
      this._hostTried = true
      const host = new ModuleHost()
      host.enter(this._blueprint, { wheelbase: this.wheelbase, radiusLeft: this._drive.radiusLeft, radiusRight: this._drive.radiusRight, speedScaleLeft: this._drive.speedScaleLeft, speedScaleRight: this._drive.speedScaleRight })
      // Use the host for drive if ANY of its modules produce a drive velocity
      // (wheels → DifferentialDrivePhysics, tracks → TrackPhysics, …). Probe with
      // zero input so a sensor-only blueprint cleanly falls back to the legacy model.
      if (host.computeDrive(0, 0, 0) != null) this._moduleHost = host
      else host.exit()
    }
    let v, omega, vy = 0
    const driveOut = this._moduleHost ? this._moduleHost.computeDrive(leftPWM, rightPWM, dt) : null
    if (this._mecanum) {
      // every wheel on its own (not a side average): the four speeds set
      // forward, sideways and turning together (utils/mecanum.js)
      const d = this._drive
      const t = solveTwist(this._mecanum.wheels.map(w => ({
        ...w, v: d.pwmToVelocity(mSpeeds[w.id] ?? 0, w.radius) * (this._motorScale?.[w.id] ?? 1),
      })))
      v = t.vx; omega = t.omega
      // sideways: the same mass lag as forward (PhysicsIntegrator: τ = 0.12 s/kg)
      const m = this._mecanum
      m.vy += (t.vy - m.vy) * (1 - Math.exp(-dt / Math.max(0.001, (this._totalMass ?? 1) * 0.12)))
      vy = m.vy
    }
    else if (driveOut) { v = driveOut.v; omega = driveOut.omega }
    else { const r = this._drive.compute(leftPWM, rightPWM); v = r.v; omega = r.omega }

    // ── Physics path — Rapier kinematic body ─────────────────────────────────
    let body = physicsManager.getBody(DRIVE_BODY_ID)

    // Lazy body creation if Rapier became ready after enter()
    if (!body && physicsManager.ready) {
      body = physicsManager.createRobotBody(DRIVE_BODY_ID, {
        x: this.rootGroup.position.x,
        y: 0,
        z: this.rootGroup.position.z,
      })
      // Sync body rotation to current rootGroup yaw
      if (body) {
        this._q.setFromEuler(new THREE.Euler(0, this.rootGroup.rotation.y, 0))
        body.setRotation({ x: this._q.x, y: this._q.y, z: this._q.z, w: this._q.w }, false)
      }
    }

    if (body) {
      // Read the body's current yaw so linvel is always world-aligned
      const rq  = body.rotation()
      this._q.set(rq.x, rq.y, rq.z, rq.w)
      this._euler.setFromQuaternion(this._q, 'YXZ')
      const yaw = this._euler.y + this._yawOffset

      // ── Physics integration ─────────────────────────────────────────────
      const integrator = this._integrator
      const { v: pV, omega: pOmega } = integrator
        ? integrator.step(v, omega, dt, yaw, physEnv)
        : { v, omega }

      // Y linvel is 0 in the Rapier body — vertical movement is handled manually
      // above so the kinematic body stays at a fixed Y for correct XZ collision.
      // Body moves the SAME way the wheels roll (positive PWM → drive forward).
      // + sideways (mecanum only; 0 otherwise): robot-left = (cos yaw, −sin yaw)
      body.setLinvel({ x: pV * Math.sin(yaw) + vy * Math.cos(yaw), y: 0, z: pV * Math.cos(yaw) - vy * Math.sin(yaw) }, true)
      body.setAngvel({ x: 0, y: pOmega, z: 0 }, true)

      physicsManager.step(dt)

      // Read XZ position + yaw back from Rapier (obstacle contacts already applied)
      const pos  = body.translation()
      const rot  = body.rotation()
      this._q.set(rot.x, rot.y, rot.z, rot.w)
      this._euler.setFromQuaternion(this._q, 'YXZ')

      this.rootGroup.position.set(pos.x, this.rootGroup.position.y, pos.z)
      this.rootGroup.rotation.y = this._euler.y
    } else {
      // ── Fallback: direct kinematic integration (Rapier not ready) ────────
      const yaw = this.rootGroup.rotation.y + this._yawOffset
      const integrator = this._integrator
      const { v: pV, omega: pOmega } = integrator
        ? integrator.step(v, omega, dt, yaw, physEnv)
        : { v, omega }
      this.rootGroup.position.x += (pV * Math.sin(yaw) + vy * Math.cos(yaw)) * dt
      this.rootGroup.position.z += (pV * Math.cos(yaw) - vy * Math.sin(yaw)) * dt
      this.rootGroup.rotation.y += pOmega * dt
    }
  }
  // True lowest world-Y of the robot's VISIBLE solid meshes only. Deliberately
  // ignores hidden pin spheres / label sprites / selection outlines / wire tubes,
  // which THREE.Box3.setFromObject would otherwise include (they don't touch the
  // floor but can extend the box and make the grounding think a phantom point is
  // the lowest). Uses each geometry's own bbox transformed by a FRESH world matrix.
  _lowestVisibleY() {
    this.rootGroup.updateMatrixWorld(true)
    const v = new THREE.Vector3()
    const isVisible = (o) => { for (let n = o; n; n = n.parent) if (n.visible === false) return false; return true }
    const meshes = []
    let gMin = Infinity, gMax = -Infinity
    this.rootGroup.traverse((o) => {
      if (!o.isMesh || !o.geometry) return
      const ud = o.userData || {}
      if (ud.isSelectionOutline || ud.isPin || ud.isPinLabel) return
      if (!isVisible(o)) return
      for (let n = o; n; n = n.parent) if (n.userData?.simBuried) return
      const g = o.geometry
      if (!g.boundingBox) g.computeBoundingBox()
      const bb = g.boundingBox
      if (!bb || !isFinite(bb.min.y)) return
      let mnY = Infinity, mxY = -Infinity
      // A part spinning on a motor shaft (a wheel): its box corners swing as it
      // turns and poke ~40 % of the radius below the tyre at 45°, so the robot
      // bounced up and down while driving. Use the spin-proof bound instead.
      const sb = this._spinBound(o)
      if (sb) { mnY = sb.min; mxY = sb.max }
      else for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(o.matrixWorld)
        if (v.y < mnY) mnY = v.y
        if (v.y > mxY) mxY = v.y
      }
      meshes.push({ mnY, span: mxY - mnY })
      if (mnY < gMin) gMin = mnY
      if (mxY > gMax) gMax = mxY
    })
    if (!meshes.length) return Infinity
    // Skip DEGENERATE meshes that individually span most of the assembly's height.
    // A real robot part never spans the whole robot, but some GLB sub-meshes have a
    // stray far-off vertex (e.g. subo.glb's SUBO_Mesh_2/13/19 span ~79 units) whose
    // huge bbox would otherwise define a phantom lowest point and float the robot.
    const totalSpan = Math.max(0.001, gMax - gMin)
    let minY = Infinity
    for (const m of meshes) {
      if (m.span > 0.5 * totalSpan) continue   // assembly-spanning outlier → ignore
      if (m.mnY < minY) minY = m.mnY
    }
    return isFinite(minY) ? minY : gMin   // all filtered → fall back to raw min
  }

  /**
   * World-Y extent of a mesh that spins on a motor shaft, the same at every
   * shaft angle: the shaft line ± the mesh's largest distance from it
   * (measured once from its vertices, in the shaft's frame — which the spin
   * doesn't change). Null when the mesh isn't on a spinning shaft.
   */
  _spinBound(o) {
    let G = null
    for (let n = o.parent; n && n !== this.rootGroup; n = n.parent) {
      if (n.parent?.userData?.rotorGroup === n) { G = n; break }
    }
    if (!G) return null
    const axisName = G.parent.userData.rotorAxis ?? 'y'
    const k = new THREE.Vector3(axisName === 'x' ? 1 : 0, axisName === 'y' ? 1 : 0, axisName === 'z' ? 1 : 0)
    let c = o.userData.__spinBound
    if (!c || c.g !== G || c.geo !== o.geometry || c.m !== o.matrix.elements.join()) {
      const pos = o.geometry.attributes?.position
      if (!pos) return null
      const M = new THREE.Matrix4().copy(G.matrixWorld).invert().multiply(o.matrixWorld)   // mesh → shaft frame
      const p = new THREE.Vector3()
      let tMin = Infinity, tMax = -Infinity, rMax = 0
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(M)
        const t = p.dot(k)
        tMin = Math.min(tMin, t); tMax = Math.max(tMax, t)
        rMax = Math.max(rMax, Math.sqrt(Math.max(0, p.lengthSq() - t * t)))
      }
      c = o.userData.__spinBound = { g: G, geo: o.geometry, m: o.matrix.elements.join(), tMin, tMax, rMax }
    }
    const a = G.localToWorld(k.clone().multiplyScalar(c.tMin))
    const b = G.localToWorld(k.clone().multiplyScalar(c.tMax))
    const ky = k.clone().transformDirection(G.matrixWorld).y      // shaft direction in the world (spin-invariant)
    const s = G.getWorldScale(new THREE.Vector3()).x
    const reach = c.rMax * s * Math.sqrt(Math.max(0, 1 - ky * ky))
    return { min: Math.min(a.y, b.y) - reach, max: Math.max(a.y, b.y) + reach }
  }

  // DEBUG: dump every visible mesh in the drive group sorted by world lowest-Y,
  // so a stray outlier that's dragging the grounding down is obvious. Call
  // window.__driveDump() from the console while a simulation is running.
  _dumpGrounding() {
    if (!this.rootGroup) { console.log('[Drive] no active sim'); return }
    this.rootGroup.updateMatrixWorld(true)
    const rows = []
    const v = new THREE.Vector3()
    this.rootGroup.traverse((o) => {
      if (!o.isMesh || !o.geometry) return
      const ud = o.userData || {}
      const g = o.geometry
      if (!g.boundingBox) g.computeBoundingBox()
      const bb = g.boundingBox; if (!bb) return
      let mnY = Infinity, mxY = -Infinity
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(o.matrixWorld)
        mnY = Math.min(mnY, v.y); mxY = Math.max(mxY, v.y)
      }
      rows.push({ name: o.name || o.type || '?', id: (o.userData?.objectId || o.uuid || '').slice(0, 8),
        visible: o.visible, minY: +mnY.toFixed(2), maxY: +mxY.toFixed(2),
        outline: !!ud.isSelectionOutline, pin: !!(ud.isPin || ud.isPinLabel) })
    })
    rows.sort((a, b) => a.minY - b.minY)
    console.log('[Drive] rootGroup.position.y =', +this.rootGroup.position.y.toFixed(2), '· meshes sorted by lowest world-Y:')
    console.table(rows)
  }

  // Estimate a forward body speed from the leg servos the code is driving.
  // A stepping gait writes new servo angles periodically (often with delay()s in
  // between), so instead of an instantaneous rate we detect *recent stepping
  // activity*: as long as the code keeps commanding the legs to new positions, the
  // body walks forward; when the legs go idle it stops. Works for both continuous
  // sweeps and discrete step-with-delay gaits.
  // Forward body speed for a robot walked by raw Servo.write() code.
  //
  // Ideal case (legs that LIFT — 2-DOF / knee servo): real walking, where a planted
  // foot is dragged backward and the body advances by that much. We read each foot's
  // motion in the BODY-LOCAL frame, weight it by how planted the foot is (a foot
  // below its own stance midline carries the robot; a lifted swing foot doesn't), and
  // the net backward drag of the planted feet becomes forward body speed — correct
  // direction + real stepping fall out for free.
  //
  // Flat case (1-DOF legs that only SWING, no lift — e.g. this duck): there's no
  // planted/lifted distinction, so the forward- and backward-swinging feet cancel and
  // give no propulsion signal. We can't derive real traction, so we fall back to a
  // WALK whose SPEED tracks the leg cadence (so it steps with the code instead of
  // gliding) in the model's forward direction.
  _footDriveForward(dt) {
    // Raw Servo.write() walking: the body moves the way the PLANTED foot pushes.
    // A foot on the floor doesn't slip, so the body travels forward exactly as
    // fast as the lowest foot sweeps backward beneath it (measured in the
    // robot's own frame). Real stepping → its true stride speed and direction;
    // legs that wiggle in sync or never lift a foot → the body rocks in place.
    // (The old rule — "legs are moving, so walk forward at 3% of servo speed" —
    // made any wiggle walk and hid gaits that couldn't work.)
    if (!(dt > 0)) return 0
    const legs = this._leggedSystem?.legs || []
    if (legs.length < 2) return 0
    this.rootGroup.updateMatrixWorld(true)
    const rootInv = this.rootGroup.matrixWorld.clone().invert()
    const bx = Math.sin(this._yawOffset), bz = Math.cos(this._yawOffset)   // robot's backward axis (local)
    if (!this._footPrev) this._footPrev = {}
    const feet = []
    for (const leg of legs) {
      const mesh = this.objectMgr.getMesh(leg.kneeServoId || leg.armId || leg.id)
      const c = mesh && this._footContact(mesh, rootInv)
      if (!c) continue
      const back = c.x * bx + c.z * bz
      const prev = this._footPrev[leg.id]
      this._footPrev[leg.id] = back
      feet.push({ y: c.y, vel: prev == null ? null : (back - prev) / dt })
    }
    let target = 0
    if (feet.length) {
      const low = Math.min(...feet.map(f => f.y))
      const planted = feet.filter(f => f.y <= low + FOOT_PLANTED && f.vel != null)
      if (planted.length) target = planted.reduce((s, f) => s + f.vel, 0) / planted.length
    }
    target = Math.max(-MAX_FOOT_DRIVE, Math.min(MAX_FOOT_DRIVE, target))
    // Light smoothing: a servo that jumps (delay()-style gaits) slams the foot in
    // one frame; spread that shove over ~0.1 s instead of a single-frame teleport.
    this._legWalkSpeed = (this._legWalkSpeed || 0) + (target - (this._legWalkSpeed || 0)) * (1 - Math.exp(-dt / 0.1))
    return Math.abs(this._legWalkSpeed) < 0.05 ? 0 : this._legWalkSpeed
  }

  /** Contact point of a leg (its lowest part) in rootGroup space: { x, y, z }. */
  _footContact(mesh, rootInv) {
    const boxes = this._footBoxes ?? (this._footBoxes = [])
    let n = 0, low = Infinity
    mesh.updateMatrixWorld(true)
    mesh.traverse((o) => {
      if (!o.isMesh || !o.geometry || o.visible === false) return
      const ud = o.userData || {}
      if (ud.isSelectionOutline || ud.isPin || ud.isPinLabel || ud.simBuried) return
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox()
      const bb = boxes[n] ?? (boxes[n] = new THREE.Box3())
      bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld)
      if (bb.isEmpty()) return
      low = Math.min(low, bb.min.y); n++
    })
    if (!n) return null
    // The foot = the part(s) at the bottom; its centre is where it meets the floor.
    let x = 0, z = 0, k = 0
    for (let i = 0; i < n; i++) if (boxes[i].min.y <= low + 0.15) { x += (boxes[i].min.x + boxes[i].max.x) / 2; z += (boxes[i].min.z + boxes[i].max.z) / 2; k++ }
    return new THREE.Vector3(x / k, low, z / k).applyMatrix4(rootInv)
  }

  _stepLegged(dt) {
    const physState = usePhysicsStore.getState()
    let { speed, turn } = physState.leggedControl ?? { speed: 0, turn: 0 }
    const physEnv = {
      gravity:         physState.gravity,
      airDensity:      physState.airDensity,
      rollingFriction: physState.rollingFriction,
      wind:            physState.wind,
    }

    // Two ways to walk a legged robot:
    //  • Drive controls (arrow keys / D-pad) → physState.leggedControl (below).
    //  • CODE: the sketch calls walk()/turn(), which set simulationManager.leggedDrive
    //    and flip _leggedCmd. When that happened we drive the gait engine from the
    //    code's intent so the BODY actually moves (not just the leg servos).
    // If code is running but never called walk()/turn() (raw Servo.write only), we
    // keep the old behaviour: skip the gait so the code hand-animates the legs.
    const codeRunning = simulationManager.isRunning()
    const codeDriving = codeRunning && simulationManager._leggedCmd
    // Raw Servo.write() gait: the sketch hand-animates the leg servos with no
    // walk() call. Skip the gait engine (don't fight the code) and derive the
    // body motion from what the FEET actually do (below).
    const rawCodeWalk = codeRunning && !codeDriving
    if (codeDriving) {
      speed = simulationManager.leggedDrive.speed
      turn  = simulationManager.leggedDrive.turn
    }
    // Strict physics: the real engine couldn't model this robot (issue already
    // reported) and the user didn't choose the simplified walk → it stays put.
    if (this._leggedBlocked) { speed = 0; turn = 0 }
    // A robot whose joints can't turn it doesn't turn — whoever asks (D-pad,
    // arrow keys or turn() in code). Tell the sketch once instead of silently
    // ignoring it.
    const caps = this._leggedSystem.caps
    if (caps && !caps.canTurn && turn !== 0) {
      // Once per sketch run (each run gets a fresh leggedDrive object).
      if (codeDriving && this._turnWarned !== simulationManager.leggedDrive) {
        this._turnWarned = simulationManager.leggedDrive
        simulationManager._onSerialOut?.(`[sim] turn() ignored: ${caps.reason}\n`)
      }
      turn = 0
    }
    speed *= this._legPace ?? 1        // the servos' motor choice sets the walking pace
    turn  *= this._legPace ?? 1
    // Keep the gait engine off whenever the code is animating legs itself (so we
    // never fight the sketch's Servo.write), but still let the body translate.
    const skipGait = rawCodeWalk || (speed === 0 && turn === 0)

    let { v: targetV, omega: targetOmega } =
      this._leggedSystem.step(dt, speed, turn, skipGait, physEnv, this.objectMgr)

    // walk()/turn() from code: honor the commanded speed directly. Heavy robots
    // (this duck is ~20 kg) otherwise stall in the light-robot-tuned inertia +
    // rolling-friction integrator (it outputs v≈0) even while the legs cycle.
    if (codeDriving) {
      if (speed !== 0) targetV = speed
      if (turn  !== 0) targetOmega = turn
    }
    // Raw Servo.write() walking: move the body from the ACTUAL foot motion, so it
    // goes the way the legs push (correct direction + real stepping) instead of a
    // faked constant slide. Planted feet dragging backward → body moves forward.
    if (rawCodeWalk) {
      targetV     = this._leggedBlocked ? 0 : this._footDriveForward(dt)
      targetOmega = 0
    }

    // Sync knee servo positions to follow their arm tips.
    // Hip servo animation (above) rotated each arm inside its rotorGroup.
    // The knee servo is a rootGroup sibling — it must be repositioned every frame
    // so it stays welded to the arm tip and the foot rotates around the right point.
    {
      this.rootGroup.updateMatrixWorld(true)
      const _rootInv = this.rootGroup.matrixWorld.clone().invert()
      const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3()
      for (const leg of this._leggedSystem.legs) {
        if (!leg.kneeServoId || !leg._kneeRestMatrix) continue
        const armMesh  = this.objectMgr.getMesh(leg.armId)
        const kneeMesh = this.objectMgr.getMesh(leg.kneeServoId)
        if (!armMesh || !kneeMesh) continue
        armMesh.updateMatrixWorld(true)
        // arm's current world × design-time knee offset → knee's desired world transform
        const worldKnee = armMesh.matrixWorld.clone().multiply(leg._kneeRestMatrix)
        // Convert to rootGroup-local so setting kneeMesh.position is correct
        worldKnee.premultiply(_rootInv).decompose(_p, _q, _s)
        kneeMesh.position.copy(_p)
        kneeMesh.quaternion.copy(_q)
      }
    }

    let body = physicsManager.getBody(DRIVE_BODY_ID)
    if (!body && physicsManager.ready) {
      body = physicsManager.createRobotBody(DRIVE_BODY_ID, {
        x: this.rootGroup.position.x,
        y: 0,
        z: this.rootGroup.position.z,
      })
      if (body) {
        this._q.setFromEuler(new THREE.Euler(0, this.rootGroup.rotation.y, 0))
        body.setRotation({ x: this._q.x, y: this._q.y, z: this._q.z, w: this._q.w }, false)
      }
    }

    // ── Gravity + ground ─────────────────────────────────────────────────────
    // Fall under gravity, then plant the robot's REAL, live lowest point (feet /
    // chassis) on the grid. The old clamp used -_robotMinY, an axis-aligned box
    // captured once at sim-start BEFORE the gait positioned the legs — so a tall
    // or rest-tucked legged robot hovered above the floor. Recomputing the true
    // bbox each frame lands the feet on the grid (stance feet are the lowest point,
    // so the body height stays stable while walking; swing legs lift above it).
    const gravAccel = physEnv.gravity / SCENE_TO_M
    this._vy = Math.max(this._vy + gravAccel * dt, -MAX_V)
    this.rootGroup.position.y += this._vy * dt
    const minY = this._lowestVisibleY()
    // Airborne = moving away from the floor (zero-G push-off) or clearly above
    // it. Gravity — not a clamp — is what brings it back, so in zero-G a robot
    // that kicked off keeps floating. Under gravity _vy is never > 0, so the
    // grounded branch below is exactly the old behaviour.
    const airborne = isFinite(minY) && minY > -0.02 && (this._vy > 0 || minY > 0.3)
    if (isFinite(minY) && !airborne) {
      // Smoothed grounding (same as the wheeled path): snap a big jump, ignore
      // small wobble (swing feet lifting), ease moderate changes — so the body
      // doesn't bounce as the gait cycles.
      const target = this.rootGroup.position.y - minY
      const gap = this._groundY == null ? Infinity : Math.abs(target - this._groundY)
      if (this._groundY == null || gap > 0.6)      this._groundY = target
      else if (gap > 0.15)                          this._groundY += (target - this._groundY) * 0.2
      this.rootGroup.position.y = this._groundY
      if (this._vy < 0) this._vy = 0
    } else if (airborne) {
      this._groundY = null
    }
    if (window.__DRIVE_DEBUG && ((this._dbgN = (this._dbgN || 0) + 1) % 60 === 0)) console.log('[Drive] legged minY', +minY.toFixed(3), 'posY', +this.rootGroup.position.y.toFixed(3))

    // Feet can only push as hard as gravity presses them down (legTraction.js):
    // grip limits acceleration/turning, √g limits walking speed, zero-G gives
    // no grip at all (momentum is kept, kicking legs push off the floor).
    const yawNow = (body ? (() => { const rq = body.rotation(); this._q.set(rq.x, rq.y, rq.z, rq.w); return this._euler.setFromQuaternion(this._q, 'YXZ').y })() : this.rootGroup.rotation.y) + this._yawOffset
    if (!this._legVel) this._legVel = { vx: 0, vz: 0, omega: 0 }
    const tr = stepTraction(this._legVel,
      { vx: -targetV * Math.sin(yawNow), vz: -targetV * Math.cos(yawNow), omega: targetOmega },
      { gravity: physEnv.gravity, grounded: !airborne, dt, walking: targetV !== 0 || targetOmega !== 0 })
    if (tr.pushOff) this._vy = Math.max(this._vy, tr.pushOff)

    if (body) {
      this._leggedSystem.setBodyYaw(yawNow)
      body.setLinvel({ x: tr.vx, y: 0, z: tr.vz }, true)
      body.setAngvel({ x: 0, y: tr.omega, z: 0 }, true)
      physicsManager.step(dt)

      const pos = body.translation()
      const rot = body.rotation()
      this._q.set(rot.x, rot.y, rot.z, rot.w)
      this._euler.setFromQuaternion(this._q, 'YXZ')
      this.rootGroup.position.set(pos.x, this.rootGroup.position.y, pos.z)
      this.rootGroup.rotation.y = this._euler.y
    } else {
      this._leggedSystem.setBodyYaw(yawNow)
      this.rootGroup.position.x += tr.vx * dt
      this.rootGroup.position.z += tr.vz * dt
      this.rootGroup.rotation.y += tr.omega * dt
    }
  }
}

export const driveManager = new DriveManager()
