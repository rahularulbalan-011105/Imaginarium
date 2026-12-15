import { chassisDesc, fitChassis, GROUPS } from '../../combat/robotDynamics.js'
import { ENVIRONMENTS, SCENE_TO_M } from './EnvironmentConfig.js'

let _rapier = null

async function getRapier() {
  if (_rapier) return _rapier
  const R = await import('@dimforge/rapier3d-compat')
  await R.init()
  _rapier = R
  return R
}

// Collision groups ((memberships << 16) | filter). Everything defaults to "all";
// combat robots are group 0, loose combat debris is group 1. Debris collides with
// the floor, walls and other debris but NOT robots (a part knocked off a chassis
// top would otherwise land back on it and ride along, reading as still attached),
// and raycast() ignores debris — wreckage never blocks shots, AI line of sight or
// the chase camera.
const DEBRIS_GROUPS = (0x0002 << 16) | 0xFFFE

class PhysicsManager {
  constructor() {
    this.world   = null
    this._R      = null
    this._bodies = new Map()
    this._idByHandle = new Map()   // rigidBody.handle -> id (for contact-event lookup)
    this._views = new Map()        // id -> the body as drawn (rememberPoses / viewOf)
    this.viewAlpha = 1             // how far the picture is between the last two steps
    this._eventQueue = null        // Rapier collision-event queue (combat)
    this.ready   = false
    this._initPromise = null
  }

  init() {
    if (this._initPromise) return this._initPromise
    this._initPromise = getRapier().then(R => {
      this._R = R
      const earth = ENVIRONMENTS.earth
      // Use scene-unit gravity (1 scene unit = 1 cm → g = 9.81/0.01 ≈ 981 su/s²).
      // Dynamic bodies need this to fall at the correct visual speed.
      // Kinematic bodies (wheeled robot) ignore gravity entirely, so this is safe.
      this.world  = new R.World({ x: 0.0, y: earth.gravity / SCENE_TO_M, z: 0.0 })
      // Static ground plane
      // Large flat cuboid centred at y = -0.5 → top face flush with y = 0.
      // ColliderDesc.halfSpace was removed in newer Rapier builds; cuboid is equivalent
      // for robot-scale scenes (500×500 units, larger than any scene the user builds).
      // Ground plane: thick cuboid (2 units tall) so fast-moving objects don't
      // tunnel through. Top face flush at y=0. 200×200 su covers any scene
      // while keeping Rapier's broad-phase numerically reliable.
      const gDesc = R.RigidBodyDesc.fixed().setTranslation(0, -1.0, 0)
      const gBody = this.world.createRigidBody(gDesc)
      const gCol  = R.ColliderDesc
        .cuboid(200, 1.0, 200)
        .setFriction(earth.groundFriction)
        .setRestitution(0.0)
      // Kept so the robotics runtime can give the ground a physical material
      // (and disable it for gap terrain).
      this.groundCollider = this.world.createCollider(gCol, gBody)
      this._eventQueue = new R.EventQueue(true)   // for combat contact events
      this.ready = true
    }).catch(err => {
      console.error('[PhysicsManager] Rapier init failed:', err)
    })
    return this._initPromise
  }

  /** Update world gravity. Pass m/s² (e.g. -9.81); converts to scene units internally. */
  setGravity(y_m_s2) {
    if (!this.world) return
    if (!Number.isFinite(y_m_s2)) return   // guard against NaN/undefined → frozen physics
    try {
      this.world.gravity = { x: 0, y: y_m_s2 / SCENE_TO_M, z: 0 }
    } catch {
      // Some Rapier builds expose gravity as read-only; silently ignore.
    }
  }

  /**
   * Create a dynamic (free-falling, fully physics-driven) rigid body.
   * Position and halfExtents are in scene units.
   * rotation is a quaternion { x, y, z, w }.
   */
  createDynamicBody(id, position, rotation, halfExtents) {
    if (!this.ready) return null
    this.removeBody(id)
    const R    = this._R
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation(rotation)
      .setLinearDamping(0.15)
      .setAngularDamping(2.0)
      .setCanSleep(false)   // never sleep — a mid-air body must keep falling and
                            // must respond to gravity/environment changes instantly
    const body = this.world.createRigidBody(desc)
    const col  = R.ColliderDesc
      .cuboid(
        Math.max(0.01, halfExtents.x),
        Math.max(0.01, halfExtents.y),
        Math.max(0.01, halfExtents.z),
      )
      .setFriction(0.7)
      .setRestitution(0.1)
    this.world.createCollider(col, body)
    this._bodies.set(id, body)
    return body
  }

  /**
   * Create ONE dynamic body with MULTIPLE box colliders — a compound rigid body,
   * for a welded/bonded assembly that should fall and tumble as a single object.
   * `parts`: [{ halfExtents:{x,y,z}, offset:{x,y,z}, rotation:{x,y,z,w} }] in body-local.
   * Rapier derives mass + centre-of-mass from the colliders automatically.
   */
  createCompoundBody(id, position, rotation, parts) {
    if (!this.ready) return null
    this.removeBody(id)
    const R    = this._R
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation(rotation)
      .setLinearDamping(0.12)
      .setAngularDamping(0.5)   // low enough to tumble to a stable resting face
      .setCanSleep(false)
    const body = this.world.createRigidBody(desc)
    for (const p of parts) {
      const col = R.ColliderDesc
        .cuboid(Math.max(0.02, p.halfExtents.x), Math.max(0.02, p.halfExtents.y), Math.max(0.02, p.halfExtents.z))
        .setTranslation(p.offset.x, p.offset.y, p.offset.z)
        .setFriction(0.8)
        .setRestitution(0.04)
      if (p.rotation) col.setRotation(p.rotation)
      this.world.createCollider(col, body)
    }
    this._bodies.set(id, body)
    return body
  }

  createRobotBody(id, position, halfExtents = { x: 0.5, y: 0.25, z: 0.75 }) {
    if (!this.ready) return null
    this.removeBody(id)
    const R    = this._R
    const desc = R.RigidBodyDesc.kinematicVelocityBased()
      .setTranslation(position.x, position.y ?? 0, position.z)
    const body = this.world.createRigidBody(desc)
    const col  = R.ColliderDesc
      .cuboid(
        Math.max(0.05, halfExtents.x),
        Math.max(0.05, halfExtents.y),
        Math.max(0.05, halfExtents.z),
      )
      .setFriction(ENVIRONMENTS.earth.groundFriction)
    this.world.createCollider(col, body)
    this._bodies.set(id, body)
    return body
  }

  /**
   * Create a DYNAMIC combat robot body: one box approximating the assembly, that
   * pushes/knocks other robots via real Rapier contacts. X/Z rotation is LOCKED so
   * the robot drives upright and can't topple (physical toppling arrives with the
   * Stability system in a later stage). Collision events are enabled so ram damage
   * can be resolved (see drainContactEvents).
   */
  /**
   * @param massProps optional real composite mass properties from the robot's
   *   parts (combat/massProperties.js): { mass, com:{x,y,z}, inertia:{x,y,z} }
   *   in the robot frame, origin = the collider's centre. When supplied the
   *   body gets the REAL centre of mass and principal moments, so where the
   *   weight sits decides how the robot corners and whether it tips. Without it
   *   the old uniform-box behaviour is kept exactly.
   * @param upright when true, pitch and roll are locked (the pre-tipping
   *   behaviour). Default false: all three rotations are free and CombatManager
   *   supplies an upright assist torque scaled by how top-heavy the robot is.
   */
  createCombatBody(id, position, rotation, halfExtents, mass = null, massProps = null, upright = false) {
    if (!this.ready) return null
    this.removeBody(id)
    const R    = this._R
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setLinearDamping(0.6)
      // Yaw-only damping of 4.0 was tuned when pitch/roll could not move at all.
      // With them free that same value fights every tip and recovery, so the
      // angular damping is lower and CombatManager's upright assist does the
      // standing-up instead — a force that can be reasoned about and tuned per
      // robot, rather than a blanket brake on all three axes.
      .setAngularDamping(upright ? 4.0 : 1.6)
      .setCanSleep(false)
      .enabledRotations(!upright, true, !upright)
    if (rotation) desc.setRotation(rotation)
    const body = this.world.createRigidBody(desc)
    const col  = chassisDesc(R, { x: Math.max(0.05, halfExtents.x), y: Math.max(0.05, halfExtents.y), z: Math.max(0.05, halfExtents.z) })
      .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS)
      .setCollisionGroups(GROUPS.chassis)
    const mp = massProps
    if (mp && mp.mass > 0 && mp.com && mp.inertia) {
      // Real mass distribution. The collider shape stays the bounding box (so
      // collisions match what is drawn); only its mass properties move.
      col.setMassProperties(
        mp.mass,
        { x: mp.com.x, y: mp.com.y, z: mp.com.z },
        { x: mp.inertia.x, y: mp.inertia.y, z: mp.inertia.z },
        { x: 0, y: 0, z: 0, w: 1 },
      )
    } else if (Number.isFinite(mass) && mass > 0) {
      // Set real robot mass (class-based) so heavy robots physically shove light ones.
      col.setMass(mass)
    }
    this.world.createCollider(col, body)
    this._bodies.set(id, body)
    this._idByHandle.set(body.handle, id)
    return body
  }

  /**
   * Give a robot its real solid shape: its base plus a box per visible part
   * (robotDynamics.fitChassis). Again, smaller, after parts come off.
   */
  fitCombatBody(robot, half, boxes, at) {
    if (this.ready) fitChassis(this._R, this.world, robot.body, robot, half, boxes, at)
  }

  // ── Drawing between steps ───────────────────────────────────────────────────
  // The arena steps 60 times a second whatever the screen does. Before each step
  // it remembers where everything was; viewOf() is the body as it should be DRAWN,
  // `viewAlpha` of the way from there to where it is now. Physics never reads it.
  rememberPoses() {
    for (const [id, b] of this._bodies) {
      if (!b.isDynamic()) continue
      let v = this._views.get(id)
      if (!v || v.body !== b) this._views.set(id, v = makeView(this, b))
      const p = b.translation(), q = b.rotation()
      v.px = p.x; v.py = p.y; v.pz = p.z
      v.qx = q.x; v.qy = q.y; v.qz = q.z; v.qw = q.w
    }
  }

  /** A body to draw from (translation/rotation between steps, velocities as they are), or null. */
  viewOf(id) {
    const b = this._bodies.get(id), v = this._views.get(id)
    return b && v && v.body === b && this.viewAlpha < 1 ? v : b || null
  }

  /** Forget the drawn poses: the arena is closing, or something else moves the bodies. */
  clearViews() { this._views.clear(); this.viewAlpha = 1 }

  /**
   * A loose combat part (a component torn off a robot): a free dynamic box that
   * tumbles, lands on the floor and is stopped by the arena walls. It never
   * passes through robots, and is invisible to raycast() — wreckage must not block
   * shots, AI line of sight or the chase camera. `mass` = the part's own share of
   * its robot's mass, so a heavy wheel and a small board move differently.
   */
  createDebrisBody(id, position, halfExtents, mass = 0.35) {
    if (!this.ready) return null
    this.removeBody(id)
    const R    = this._R
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setLinearDamping(0.2)
      .setAngularDamping(1.2)
      .setCcdEnabled(true)
    const body = this.world.createRigidBody(desc)
    const col  = R.ColliderDesc
      .cuboid(Math.max(0.05, halfExtents.x), Math.max(0.05, halfExtents.y), Math.max(0.05, halfExtents.z))
      .setFriction(0.8)
      .setRestitution(0.3)
      .setMass(mass)
      .setCollisionGroups(DEBRIS_GROUPS)
    this.world.createCollider(col, body)
    this._bodies.set(id, body)
    return body
  }

  /** Change a body's mass (its first collider), e.g. a robot that lost a part. */
  setBodyMass(id, mass) {
    const b = this._bodies.get(id)
    if (!b || !(mass > 0)) return false
    const c = b.collider(0)
    if (!c?.setMass) return false
    c.setMass(mass)
    b.recomputeMassPropertiesFromColliders?.()   // the body keeps its old mass until recomputed
    return true
  }

  /** Apply a linear impulse (scene-unit·mass) at the body's centre of mass. */
  applyImpulse(id, imp) {
    const b = this._bodies.get(id)
    if (b) b.applyImpulse({ x: imp.x, y: imp.y, z: imp.z }, true)
  }

  /** Apply an angular impulse about the given axis (used for turning / spin). */
  applyTorqueImpulse(id, t) {
    const b = this._bodies.get(id)
    if (b) b.applyTorqueImpulse({ x: t.x, y: t.y, z: t.z }, true)
  }

  /**
   * Cast a ray; returns { id, toi, point } of the first body hit, or null.
   * `excludeId` skips a body (e.g. the shooter). Used by weapons/AI later.
   */
  raycast(origin, dir, maxToi = 1000, excludeId = null) {
    if (!this.ready) return null
    const R   = this._R
    const ray = new R.Ray(origin, dir)
    // excludeId: one id, or a list (a shot that passed THROUGH a robot's box
    // without meeting its geometry continues, excluding shooter + that robot).
    const list = Array.isArray(excludeId) ? excludeId.filter(x => x != null) : null
    const excl = !list && excludeId != null ? this._bodies.get(excludeId) : (list && list.length === 1 ? this._bodies.get(list[0]) : null)
    let pred
    if (list && list.length > 1) {
      const handles = new Set(list.map(id => this._bodies.get(id)?.handle).filter(h => h != null))
      pred = (collider) => { const rb = collider.parent?.(); return !(rb && handles.has(rb.handle)) }
    }
    const hit = this.world.castRay(ray, maxToi, true, undefined, GROUPS.query, undefined, excl || undefined, pred)
    if (!hit) return null
    const collider = hit.collider
    const rb = collider?.parent?.() ?? collider?.parent
    const id = rb ? this._idByHandle.get(rb.handle) ?? null : null
    const toi = hit.toi ?? hit.timeOfImpact
    return { id, toi, point: { x: origin.x + dir.x * toi, y: origin.y + dir.y * toi, z: origin.z + dir.z * toi } }
  }

  /**
   * Drain this frame's collision-start events. `cb(idA, idB, started)` is called
   * for each pair where BOTH colliders belong to registered bodies. Call once
   * right after step().
   */
  drainContactEvents(cb) {
    if (!this._eventQueue) return
    this._eventQueue.drainCollisionEvents((h1, h2, started) => {
      const c1 = this.world.getCollider(h1)
      const c2 = this.world.getCollider(h2)
      if (!c1 || !c2) return
      const rb1 = c1.parent?.() ?? c1.parent
      const rb2 = c2.parent?.() ?? c2.parent
      if (!rb1 || !rb2) return
      const idA = this._idByHandle.get(rb1.handle)
      const idB = this._idByHandle.get(rb2.handle)
      if (idA != null && idB != null) cb(idA, idB, started, h1, h2)
    })
  }

  /** Linear velocity of a body as {x,y,z} in scene-units/s, or null. */
  getLinvel(id) {
    const b = this._bodies.get(id)
    return b ? b.linvel() : null
  }

  /** Create a static (fixed) collider for a world obstacle. */
  /**
   * Take the shared ground plane in or out of play.
   *
   * The 200x200 floor built in init() is used by EVERY mode — the editor's drive
   * sim, the legged robotics runtime, falling debris. The arena needs a floor
   * with holes in it, which it builds from its own slabs, so for the length of a
   * match the shared one is switched off and switched straight back on after.
   * Disabling the collider (rather than destroying it) means `groundCollider`
   * stays the same object the robotics runtime already holds a reference to.
   */
  setGroundEnabled(on) {
    if (!this.groundCollider) return false
    try { this.groundCollider.setEnabled(!!on); return true }
    catch { return false }
  }

  /** Is the shared ground currently colliding? */
  groundEnabled() {
    try { return this.groundCollider ? this.groundCollider.isEnabled() : false } catch { return false }
  }

  createStaticObstacle(id, center, halfExtents, groups = null) {
    if (!this.ready) return null
    this.removeBody(id)
    const R    = this._R
    const desc = R.RigidBodyDesc.fixed()
      .setTranslation(center.x, center.y, center.z)
    const body = this.world.createRigidBody(desc)
    const col  = R.ColliderDesc
      .cuboid(
        Math.max(0.05, halfExtents.x),
        Math.max(0.05, halfExtents.y),
        Math.max(0.05, halfExtents.z),
      )
      .setFriction(ENVIRONMENTS.earth.groundFriction)
      .setRestitution(0.2)
    if (groups != null) col.setCollisionGroups(groups)
    this.world.createCollider(col, body)
    this._bodies.set(id, body)
    return body
  }

  getBody(id)    { return this._bodies.get(id) ?? null }

  /** Rapier module (after init) — for systems that build their own bodies/joints. */
  get R() { return this._R }

  removeBody(id) {
    const body = this._bodies.get(id)
    if (body) {
      this._idByHandle.delete(body.handle)
      if (this.world) this.world.removeRigidBody(body)
    }
    this._bodies.delete(id)
  }

  step(dt) {
    if (!this.ready) return
    this.world.timestep = Math.min(Math.max(dt, 0.001), 0.05)
    // Pass the event queue so combat contact events are collected; harmless for
    // the drive path (which never drains it).
    this.world.step(this._eventQueue || undefined)
  }

  dispose() {
    this.groundCollider = null
    if (this.world) { this.world.free(); this.world = null }
    this._bodies.clear()
    this.clearViews()
    this.ready   = false
    this._initPromise = null
  }
}

// One body, as drawn: see rememberPoses. The returned vectors are reused.
function makeView(mgr, body) {
  const P = { x: 0, y: 0, z: 0 }, Q = { x: 0, y: 0, z: 0, w: 1 }
  const v = {
    body, px: 0, py: 0, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1,
    translation() {
      const p = body.translation(), k = mgr.viewAlpha
      P.x = v.px + (p.x - v.px) * k; P.y = v.py + (p.y - v.py) * k; P.z = v.pz + (p.z - v.pz) * k
      return P
    },
    rotation() {
      // One step apart the two are close: normalised lerp, the short way round.
      const q = body.rotation(), s = q.x * v.qx + q.y * v.qy + q.z * v.qz + q.w * v.qw < 0 ? -1 : 1, k = mgr.viewAlpha * s, j = 1 - mgr.viewAlpha
      const x = v.qx * j + q.x * k, y = v.qy * j + q.y * k, z = v.qz * j + q.z * k, w = v.qw * j + q.w * k, n = Math.hypot(x, y, z, w) || 1
      Q.x = x / n; Q.y = y / n; Q.z = z / n; Q.w = w / n
      return Q
    },
    linvel: () => body.linvel(), angvel: () => body.angvel(), mass: () => body.mass(),
  }
  return v
}

export const physicsManager = new PhysicsManager()
