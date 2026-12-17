import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { useGameStore } from '../../stores/gameStore.js'
import { copyRobot, frontMarker, buildSent } from './RobotPreview.jsx'
import { build } from './OpponentPreview.jsx'

// ─────────────────────────────────────────────────────────────────────────────
// The pre-match hangar: a lit workshop bay with the player's own robot on a
// turntable and the rival waiting in the back corner. Drag to turn the robot.
// One renderer, everything built from shapes and canvas textures.
// ─────────────────────────────────────────────────────────────────────────────

// who waits in the corner for each match type, unless the lobby names a rival
const RIVALS = { bot: 'vertical-spinner', friend: 'hammer' }
const KINDS = ['hammer', 'vertical-spinner', 'hammer-saw']

function canvasTexture(w, h, draw, repeat = [1, 1]) {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  draw(c.getContext('2d'), w, h)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat)
  return t
}

// Bolted steel deck plates, worn unevenly.
const deck = (x, w, h) => {
  x.fillStyle = '#4a4f55'; x.fillRect(0, 0, w, h)
  for (let i = 0; i < 2600; i++) {
    x.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.06})`
    x.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 14, 1 + Math.random() * 3)
  }
  x.strokeStyle = '#24272b'; x.lineWidth = 6; x.strokeRect(0, 0, w, h)
  x.fillStyle = '#2c3035'
  for (const [bx, by] of [[18, 18], [w - 18, 18], [18, h - 18], [w - 18, h - 18]]) { x.beginPath(); x.arc(bx, by, 6, 0, 7); x.fill() }
}
const hazard = (x, w, h) => {
  x.fillStyle = '#e8ad17'; x.fillRect(0, 0, w, h)
  x.fillStyle = '#17181a'
  for (let i = -h; i < w + h; i += 64) { x.beginPath(); x.moveTo(i, h); x.lineTo(i + 32, h); x.lineTo(i + 32 + h, 0); x.lineTo(i + h, 0); x.fill() }
}

function buildHangar(own) {
  const hall = new THREE.Group()
  const keep = (x) => { own.push(x); return x }
  const std = (o) => keep(new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.35, ...o }))
  const add = (geo, mat, x = 0, y = 0, z = 0, cast = false) => {
    const m = new THREE.Mesh(keep(geo), mat)
    m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true
    hall.add(m)
    return m
  }
  const steel = std({ color: 0x3a4047, metalness: 0.6, roughness: 0.55 })
  const dark = std({ color: 0x1d2025 })
  const stripes = keep(canvasTexture(256, 64, hazard, [6, 1]))

  add(new THREE.PlaneGeometry(60, 60), std({ map: keep(canvasTexture(256, 256, deck, [16, 16])) })).rotation.x = -Math.PI / 2

  // turntable with a painted safety edge
  add(new THREE.CylinderGeometry(3.5, 3.7, 0.35, 64), steel, 0, 0.175)
  add(new THREE.CylinderGeometry(3.71, 3.71, 0.16, 64, 1, true), std({ map: keep(canvasTexture(256, 64, hazard, [24, 1])) }), 0, 0.09)
  const ring = add(new THREE.RingGeometry(3.0, 3.12, 96), std({ color: 0xe8ad17 }), 0, 0.356)
  ring.rotation.x = -Math.PI / 2

  // back wall: panels, I-beams, a shutter door and a striped rail
  add(new THREE.BoxGeometry(60, 16, 0.4), std({ color: 0x262b31 }), 0, 8, -11)
  for (let x = -24; x <= 24; x += 6) {
    add(new THREE.BoxGeometry(0.55, 14, 0.5), steel, x, 7, -10.6, true)
    add(new THREE.BoxGeometry(1.1, 0.3, 0.8), dark, x, 0.15, -10.5)
  }
  for (let y = 0.45; y < 6.4; y += 0.45) add(new THREE.BoxGeometry(9.4, 0.36, 0.25), steel, 0, y, -10.65)
  add(new THREE.BoxGeometry(10.6, 0.8, 0.6), std({ map: stripes }), 0, 6.9, -10.5)
  add(new THREE.BoxGeometry(60, 0.5, 0.6), steel, 0, 9, -10.5)

  // lamp bars over the bay
  const lamp = keep(new THREE.MeshBasicMaterial({ color: 0xfff2d6 }))
  for (const x of [-12, -6, 6, 12]) add(new THREE.BoxGeometry(2.6, 0.18, 0.18), lamp, x, 8.2, -10.2)

  // crates and drums at the sides
  const crate = std({ color: 0x5b6169 })
  for (const [x, z, s, r] of [[-10.5, -7, 2, 0.3], [-9.6, -4.6, 1.3, -0.2], [-12.4, -5.4, 1.6, 0.1], [11.8, -8, 2.2, -0.4]]) add(new THREE.BoxGeometry(s, s, s), crate, x, s / 2, z, true).rotation.y = r
  const drum = std({ color: 0x9c3426, metalness: 0.5 })
  for (const [x, z] of [[9.6, -8.6], [10.6, -7.4], [-7.6, -8.8]]) add(new THREE.CylinderGeometry(0.6, 0.6, 1.7, 24), drum, x, 0.85, z, true)
  return hall
}

// The match stage: a plain dark floor with one low disc per robot, yours ringed
// in orange and the opponent's in teal. No set dressing.
const STAGE = 0x1b1d20, DISC = 0.14, APART = 3.9, RADIUS = 3.1
const SIDE = 285   // px kept clear on each side of the stage for the text
// how much to scale a robot of this size so it fits its disc and stays below the page title
const duelFit = (size) => Math.min(4.4 / Math.max(size.x, size.z, 0.001), 2.7 / Math.max(size.y, 0.001))
function buildStage(own) {
  const stage = new THREE.Group()
  const keep = (x) => { own.push(x); return x }
  const matte = (color) => keep(new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0 }))
  const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(140, 140)), matte(0x2a2d31))
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true
  const grid = new THREE.GridHelper(140, 28, 0x383c41, 0x383c41)
  grid.position.y = 0.005; keep(grid.geometry); keep(grid.material)
  stage.add(floor, grid)
  const discGeo = keep(new THREE.CylinderGeometry(RADIUS, RADIUS, DISC, 96)), ringGeo = keep(new THREE.RingGeometry(RADIUS - 0.3, RADIUS - 0.23, 128)), top = matte(0x3a3e43)
  for (const [x, color] of [[-APART, 0xf97316], [APART, 0x2dd4bf]]) {
    const disc = new THREE.Mesh(discGeo, top)
    disc.position.set(x, DISC / 2, 0); disc.receiveShadow = true
    const ring = new THREE.Mesh(ringGeo, keep(new THREE.MeshBasicMaterial({ color })))
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, DISC + 0.004, 0)
    stage.add(disc, ring)
  }
  return stage
}

const shadows = (root) => root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true } })

/**
 * `rival` = the opponent to show (else the one for `mode`); `front` set = mark the way the robot drives;
 * `duel` = the match stage: both robots the same size, face to face;
 * `other` = a friend's robot as their browser sent it, stood where the rival would be (`otherKey` changes when it does);
 * `rival={false}` = nobody there yet.
 */
export default function Hangar({ robotId, revision, mode = 'bot', rival = null, front = null, duel = false, other = null, otherKey = '' }) {
  const host = useRef(null), showing = useRef(null), angle = useRef(0.6)
  showing.current = { mode, kind: other || rival === false ? null : KINDS.includes(rival) ? rival : RIVALS[mode] }

  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true }) } catch { return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
    el.appendChild(renderer.domElement)
    Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block', cursor: 'grab', touchAction: 'none' })

    const own = [], scene = new THREE.Scene()
    const backdrop = duel ? STAGE : 0x15181c
    scene.background = new THREE.Color(backdrop)
    scene.fog = new THREE.Fog(backdrop, 24, 46)
    scene.add(duel ? buildStage(own) : buildHangar(own))

    // the player's robot, scaled to fill the turntable (a stock one if there is none)
    const inner = new THREE.Group(), box = new THREE.Box3(), turn = new THREE.Group()
    if (robotId) copyRobot(robotId, inner, box)
    if (box.isEmpty()) { inner.add(build('hammer', own).robot); box.setFromObject(inner) }
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3())
    const fit = duel ? duelFit(size) : 5 / Math.max(size.x, size.z, size.y * 1.4, 0.001)
    inner.position.set(-mid.x, -box.min.y, -mid.z)
    turn.add(inner); turn.scale.setScalar(fit); turn.position.set(duel ? -APART : 0, duel ? DISC : 0.36, 0)
    const mark = front && robotId && frontMarker(robotId, size.length() / 2, '#F97316', own)
    if (mark) { mark.position.set(-mid.x, -box.min.y, -mid.z); turn.add(mark) }
    shadows(turn); scene.add(turn)

    // every rival, parked in the back corner; only the current one is shown
    const rivals = KINDS.map((kind) => {
      const r = build(kind, own)
      if (duel) { r.robot.position.set(APART, DISC, 0); r.robot.scale.setScalar(1.3) }
      else { r.robot.position.set(7.4, 0, -4.2); r.robot.scale.setScalar(1.15) }
      r.robot.rotation.y = -0.85
      shadows(r.robot); scene.add(r.robot)
      return { kind, ...r }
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
      if (duel) guest.position.set(APART, DISC, 0); else guest.position.set(7.4, 0, -4.2)
      guest.rotation.y = -0.6
      shadows(guest); scene.add(guest)
    })

    const spot = (color, power, x, y, z, angleR, cast) => {
      const l = new THREE.SpotLight(color, power, 0, angleR, 0.55, 1.4)
      l.position.set(x, y, z); l.castShadow = cast
      if (cast) { l.shadow.mapSize.set(1024, 1024); l.shadow.bias = -0.0004 }
      scene.add(l, l.target)
      return l
    }
    let rivalLight = null
    if (duel) {
      // plain, even light: one key with a soft shadow, a cool fill
      const key = new THREE.DirectionalLight(0xffffff, 3)
      key.position.set(5, 14, 10); key.castShadow = true
      key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.radius = 6
      Object.assign(key.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 40 })
      const fill = new THREE.DirectionalLight(0xdfe6f0, 0.6)
      fill.position.set(-8, 6, 4)
      scene.add(key, fill, new THREE.HemisphereLight(0xe6e9ee, 0x2a2b2d, 1.1))
    } else {
      spot(0xfff0d8, 320, 3, 11, 6, 0.55, true)
      // washes the back wall so the door and beams read
      for (const x of [-7, 7]) spot(0xffd9a0, 260, x, 9, -4, 0.85, false).target.position.set(x * 0.6, 2.5, -11)
      spot(0x9fc4ff, 220, -9, 7, -3, 0.6, false)
      rivalLight = spot(0xff6a4a, 160, 9, 8, -1, 0.45, true)
      rivalLight.target.position.set(7.4, 0, -4.2)
      scene.add(new THREE.HemisphereLight(0xc4d2e8, 0x23211f, 0.9))
    }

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
        cam.position.set(0, 5.2 * k, 15.5 * k); cam.lookAt(0, -1.1 * k, 0)   // robots sit above the middle, clear of the choices
        scene.fog.near = 16 * k + 8; scene.fog.far = 16 * k + 30
      } else { cam.position.set(0, 4.1 * back, 13.6 * back); cam.lookAt(0, 1.05, 0) }
      cam.updateProjectionMatrix()
    }
    fitView()
    const ro = new ResizeObserver(fitView); ro.observe(el)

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
        if (still || !r.robot.visible) continue
        if (duel) r.robot.rotation.y = -0.95 + Math.sin(t / 1000 * 0.5) * 0.3   // sways toward you
        for (const [o, axis, rate] of r.spin) o.rotation[axis] += dt * rate
        if (r.swing) r.swing.rotation.x = -0.9 + (Math.sin(t / 1000 * 1.6) * 0.5 + 0.5) * 0.95
      }
      rivalLight?.color.setHex(showing.current.mode === 'friend' ? 0x3f8cff : 0xff6a4a)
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
  }, [robotId, revision, front, duel, otherKey])   // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={host} className="pm-scene" role="img" aria-label="Your robot in the hangar. Drag to turn it." />
}
