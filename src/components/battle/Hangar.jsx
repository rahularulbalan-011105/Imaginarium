import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { useGameStore } from '../../stores/gameStore.js'
import { copyRobot, frontMarker, buildSent } from './RobotPreview.jsx'
import { build } from './OpponentPreview.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// The pre-match stage: a plain dark floor with the player's own robot on a disc
// and the rival waiting in the back corner (or, in `duel`, both robots face to
// face on discs of their own). Drag to turn the robot. One renderer, all shapes.
// ─────────────────────────────────────────────────────────────────────────────

// who waits in the corner for each match type, unless the lobby names a rival
const RIVALS = { bot: 'vertical-spinner', friend: 'hammer' }
const KINDS = ['hammer', 'vertical-spinner', 'hammer-saw']

// Every battle screen stands on the same stage: a glassy dark floor over the
// lobby's orange / teal backdrop, and an eight-sided pedestal under each robot
// with a band in its side's colour (orange = you, teal = the opponent).
const DISC = 0.62, APART = 4.7, RADIUS = 3.0
const YOU = 0xf97316, FOE = 0x2dd4bf
const SHOW = { radius: 3.6, height: 0.36 }   // the single, larger disc of the showroom (first screen, friend sign-in)
const RIVAL_SPOT = [7.4, 0, -4.2]            // where the rival waits in the showroom
const SIDE = 345   // px kept clear on each side of the stage for the cards
// how much to scale a robot of this size so it fits its disc and stays below the page title
const duelFit = (size) => Math.min(4.4 / Math.max(size.x, size.z, 0.001), 2.7 / Math.max(size.y, 0.001))
function buildStage(own, duel) {
  const stage = new THREE.Group()
  const keep = (x) => { own.push(x); return x }
  // a dark, half see-through floor: the backdrop's colours glow through it
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(140, 140)), keep(new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.35, metalness: 0.2, transparent: true, opacity: 0.72 })))
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true
  stage.add(floor)
  const top = keep(new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.55, metalness: 0.25 }))
  const side = keep(new THREE.MeshStandardMaterial({ color: 0x23272b, roughness: 0.6, metalness: 0.2 }))
  const discs = duel ? [[-APART, YOU], [APART, FOE]] : [[0, YOU]]
  for (const [x, color] of discs) {
    const r = duel ? RADIUS : SHOW.radius
    const band = keep(new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.55, roughness: 0.4 }))
    // eight-sided: a top slab, the coloured band, a dark base
    const parts = [[r, DISC * 0.55, DISC * 0.72, top], [r * 1.005, DISC * 0.16, DISC * 0.37, band], [r * 0.97, DISC * 0.3, DISC * 0.15, side]]
    for (const [rr, h, y, m] of parts) {
      const p = new THREE.Mesh(keep(new THREE.CylinderGeometry(rr, rr, h, 8)), m)
      p.rotation.y = Math.PI / 8; p.position.set(x, y, 0); p.receiveShadow = true
      stage.add(p)
    }
  }
  return stage
}

// A faint white line drawing of a robot, side on, high up behind its pedestal
// (the blueprint over each side of the lobby).
function blueprint(src, own, x) {
  src.updateMatrixWorld(true)
  const lines = new THREE.Group(), mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false })
  own.push(mat)
  const inv = new THREE.Matrix4().copy(src.matrixWorld).invert()
  src.traverse((o) => {
    if (!o.isMesh || !o.geometry?.attributes?.position || o.geometry.attributes.position.count > 60000) return
    const g = new THREE.EdgesGeometry(o.geometry, 28); own.push(g)
    const l = new THREE.LineSegments(g, mat)
    l.matrixAutoUpdate = false; l.matrix.multiplyMatrices(inv, o.matrixWorld)
    lines.add(l)
  })
  lines.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(lines), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3())
  const holder = new THREE.Group()
  lines.position.set(-c.x, -c.y, -c.z)
  holder.add(lines)
  holder.scale.setScalar(5.4 / Math.max(size.x, size.z, size.y, 0.001))
  holder.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2
  holder.position.set(x * 0.8, 7.4, -11)
  holder.renderOrder = -1
  return holder
}

const shadows = (root) => root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true } })

/**
 * `rival` = the opponent to show (else the one for `mode`); `front` set = mark the way the robot drives;
 * `duel` = the match stage: both robots the same size, face to face;
 * `other` = a friend's robot as their browser sent it, stood where the rival would be (`otherKey` changes when it does);
 * `rival={false}` = nobody there yet.
 */
export default function Hangar({ robotId, revision, mode = 'bot', rival = null, front = null, duel = false, other = null, otherKey = '', between = null }) {
  const host = useRef(null), showing = useRef(null), angle = useRef(0.6)
  showing.current = { mode, kind: other || rival === false ? null : KINDS.includes(rival) ? rival : RIVALS[mode] }

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }) } catch { return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    renderer.setClearColor(0x000000, 0)   // the lobby's backdrop shows through
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
    el.appendChild(renderer.domElement)
    Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block', cursor: 'grab', touchAction: 'none' })

    const own = [], scene = new THREE.Scene()
    // The editor lights metal with a room reflection (SceneManager). Without one a metallic part is
    // black, and every weapon is metal, so it vanished into the dark stage.
    { const pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(new RoomEnvironment(), 0.04); scene.environment = env.texture; scene.environmentIntensity = 0.35; own.push(env); pm.dispose() }
    scene.add(buildStage(own, duel))

    // the player's robot, scaled to fill the turntable. No robot = an empty disc:
    // a sample robot standing there would look like one the player already has.
    const inner = new THREE.Group(), box = new THREE.Box3(), turn = new THREE.Group()
    if (robotId) copyRobot(robotId, inner, box)
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1))
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3())
    const fit = duel ? duelFit(size) : 5 / Math.max(size.x, size.z, size.y * 1.4, 0.001)
    inner.position.set(-mid.x, -box.min.y, -mid.z)
    turn.add(inner); turn.scale.setScalar(fit); turn.position.set(duel ? -APART : 0, duel ? DISC : SHOW.height, 0)
    const mark = front && robotId && frontMarker(robotId, size.length() / 2, '#F97316', own)
    if (mark) { mark.position.set(-mid.x, -box.min.y, -mid.z); turn.add(mark) }
    shadows(turn); scene.add(turn)
    if (duel && robotId && !box.isEmpty() && inner.children.length) scene.add(blueprint(turn, own, -APART))

    // every rival, parked in the back corner; only the current one is shown
    const rivals = KINDS.map((kind) => {
      const r = build(kind, own)
      if (duel) { r.robot.position.set(APART, DISC, 0); r.robot.scale.setScalar(1.3) }
      else { r.robot.position.set(...RIVAL_SPOT); r.robot.scale.setScalar(1.15) }
      r.robot.rotation.y = -0.85
      shadows(r.robot); scene.add(r.robot)
      const plan = duel ? blueprint(r.robot, own, APART) : null
      if (plan) scene.add(plan)
      return { kind, plan, ...r }
    })

    // a friend's robot, built from what they sent
    let dead = false, guest = null
    if (other) buildSent(other).then(({ g, own: made }) => {
      if (dead) { made.forEach((x) => x.dispose()); return }
      own.push(...made)
      const b = new THREE.Box3().setFromObject(g), sz = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3())
      g.position.set(-c.x, -b.min.y, -c.z)
      guest = new THREE.Group(); guest.add(g)
      guest.scale.setScalar(duel ? duelFit(sz) : 3.4 / Math.max(sz.x, sz.z, sz.y * 1.4, 0.001))
      if (duel) guest.position.set(APART, DISC, 0); else guest.position.set(...RIVAL_SPOT)
      guest.rotation.y = -0.6
      shadows(guest); scene.add(guest)
      if (duel) scene.add(blueprint(guest, own, APART))
    })

    // plain, even light on every screen: one key with a soft shadow, a cool fill
    const key = new THREE.DirectionalLight(0xffffff, 3)
    key.position.set(5, 14, 10); key.castShadow = true
    key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.radius = 6
    Object.assign(key.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 40 })
    const fill = new THREE.DirectionalLight(0xdfe6f0, 0.6)
    fill.position.set(-8, 6, 4)
    scene.add(key, fill, new THREE.HemisphereLight(0xe6e9ee, 0x2a2b2d, 1.1))

    const cam = new THREE.PerspectiveCamera(36, 1, 0.1, 80)
    const fitView = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight)
      renderer.setSize(w, h, false)
      cam.aspect = w / h
      const back = Math.max(1, 1.5 / cam.aspect)   // narrow screens step back
      if (duel) {
        // step back until both discs fit between the two text columns, so no text ever lies over a robot
        const clear = Math.min(SIDE, w * 0.36), across = 2 * (APART + RADIUS) * w / (w - 2 * clear)
        const k = Math.max(1, across / (2 * Math.tan((cam.fov * Math.PI) / 360) * cam.aspect) / 16.35)
        cam.position.set(0, 5.4 * k, 16.5 * k); cam.lookAt(0, 2.4, 0)   // robots stand in the middle, the blueprints above them
      } else {
        // `between` = [left, right] selectors of the text beside the stage: centre the disc in the gap and step back until it fits
        const [a, b] = (between || []).map((q) => el.closest('.pm')?.querySelector(q))
        let k = back, mid = 0.5
        if (a && b) {
          const box = el.getBoundingClientRect(), L = a.getBoundingClientRect().right - box.left, R = b.getBoundingClientRect().left - box.left
          const gap = Math.max(120, R - L - 48)
          const need = (w * 2.3 * SHOW.radius) / (gap * 2 * Math.tan((cam.fov * Math.PI) / 360) * cam.aspect)
          k = Math.max(back, need / 14.2); mid = (L + R) / 2 / w
        }
        cam.position.set(0, 4.1 * k, 13.6 * k); cam.lookAt(0, 1.05, 0)
        if (mid !== 0.5) cam.setViewOffset(w, h, (0.5 - mid) * w, 0, w, h); else cam.clearViewOffset()
      }
      cam.updateProjectionMatrix()
    }
    fitView()
    const ro = new ResizeObserver(fitView); ro.observe(el)
    ;(between || []).forEach((q) => { const t = el.closest('.pm')?.querySelector(q); if (t) ro.observe(t) })

    let dragging = null
    const down = (e) => { dragging = e.clientX; renderer.domElement.setPointerCapture(e.pointerId) }
    const move = (e) => { if (dragging !== null) { angle.current += (e.clientX - dragging) * 0.01; dragging = e.clientX } }
    const up = () => { dragging = null }
    const events = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up]]
    events.forEach(([n, f]) => renderer.domElement.addEventListener(n, f))

    const still = useGameStore.getState().fx?.reducedMotion
    let raf = 0, last = performance.now()
    const tick = (t) => {
      raf = requestAnimationFrame(tick)
      const dt = Math.min(0.05, Math.max(0, t - last) / 1000); last = t
      if (!still && dragging === null) angle.current += dt * 0.12
      turn.rotation.y = angle.current
      if (guest && !still) guest.rotation.y -= dt * 0.12
      for (const r of rivals) {
        r.robot.visible = showing.current.kind === r.kind
        if (r.plan) r.plan.visible = r.robot.visible
        if (still || !r.robot.visible) continue
        if (duel) r.robot.rotation.y = -0.95 + Math.sin(t / 1000 * 0.5) * 0.3   // sways toward you
        for (const [o, axis, rate] of r.spin) o.rotation[axis] += dt * rate
        if (r.swing) r.swing.rotation.x = -0.9 + (Math.sin(t / 1000 * 1.6) * 0.5 + 0.5) * 0.95
      }
      renderer.render(scene, cam)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      dead = true
      cancelAnimationFrame(raf); ro.disconnect()
      events.forEach(([n, f]) => renderer.domElement.removeEventListener(n, f))
      own.forEach((x) => x.dispose())
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()
    }
  }, [robotId, revision, front, duel, otherKey, between?.join()])   // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={host} className="pm-scene" role="img" aria-label="Your robot in the hangar. Drag to turn it." />
}
