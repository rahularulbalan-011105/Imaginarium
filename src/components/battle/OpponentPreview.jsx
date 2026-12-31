import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three-stdlib'
import { useGameStore } from '../../stores/gameStore.js'
import { B } from './battleTheme.js'
import { makePlatform } from './stageFx.js'
import { BOT_BODIES, wheelsOf, standOf } from '../../combat/botBodies.js'

// ─────────────────────────────────────────────────────────────────────────────
// The opponent, drawn as a proper little fighting robot on the same kind of
// pedestal as the player's. Shapes only (no files to load); its weapon moves.
// Nose points along +Z. Sizes are scene-ish units, ~5 wide, the camera fits it.
// ─────────────────────────────────────────────────────────────────────────────

const LOOKS = {
  hammer:             { trim: 0x1b242c, accent: 0x2dd4bf, steel: 0x9aa7b3 },
  'vertical-spinner': { trim: 0x1b242c, accent: 0xfb923c, steel: 0xc9d1d9 },
  'hammer-saw':       { trim: 0x15191e, accent: 0xff5a4f, steel: 0xe5e7eb },
}

function stripes(a, b) {
  const c = document.createElement('canvas'); c.width = c.height = 128
  const x = c.getContext('2d')
  x.fillStyle = b; x.fillRect(0, 0, 128, 128)
  x.fillStyle = a
  for (let i = -128; i < 256; i += 32) { x.beginPath(); x.moveTo(i, 128); x.lineTo(i + 16, 128); x.lineTo(i + 144, 0); x.lineTo(i + 128, 0); x.fill() }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace
  return t
}

export function build(kind, own) {
  const L = LOOKS[kind] || LOOKS.hammer
  const mat = (color, o = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.45, ...o }); own.push(m); return m }
  const rbox = (w, h, d, r = 0.1) => { const g = new RoundedBoxGeometry(w, h, d, 3, r); own.push(g); return g }
  const cyl = (rt, rb, h, seg = 32) => { const g = new THREE.CylinderGeometry(rt, rb, h, seg); own.push(g); return g }
  const mesh = (g, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o }
  const trim = mat(L.trim, { metalness: 0.6, roughness: 0.5 })
  const steel = mat(L.steel, { metalness: 0.85, roughness: 0.25 }), glow = mat(L.accent, { emissive: L.accent, emissiveIntensity: 1.4 })
  const tex = stripes('#f5b53d', '#14181d'); own.push(tex)
  const hazard = mat(0xffffff, { map: tex, metalness: 0.2, roughness: 0.6 })
  const blade = mat(0x0f7a55, { metalness: 0.7, roughness: 0.35 })
  const robot = new THREE.Group()

  // The body the fight builds, at the lobby's size.
  const D = BOT_BODIES[kind] || BOT_BODIES.hammer, K = 0.56, C = D.chassis, stand = standOf(D)
  const hull = new THREE.Group(); hull.scale.setScalar(K); hull.position.y = stand * K; robot.add(hull)
  const paint = {}, tone = (c) => (paint[c] ||= mat(c))
  const shapes = {
    box: ([x, y, z]) => rbox(x * 2, y * 2, z * 2, Math.min(x, y, z) * 0.4),
    cylinder: ([x, y]) => cyl(x, x, y * 2), cone: ([x, y]) => cyl(0, x, y * 2),
    sphere: ([x, y, z]) => { const g = new THREE.SphereGeometry(1, 24, 16).scale(x, y, z); own.push(g); return g },
  }
  hull.add(mesh(rbox(C.x * 2, C.y * 2, C.z * 2, 0.16), tone(D.color)))
  for (const p of D.parts) { const m = mesh(shapes[p.shape](p.size), tone(p.color), ...p.at); if (p.rot) m.rotation.set(...p.rot); hull.add(m) }
  const tyre = mat(D.tyre, { roughness: 0.9, metalness: 0.05 })
  for (const w of wheelsOf(D)) {
    const g = new THREE.Group(); g.position.set(w.x, w.y, w.z); g.rotation.z = Math.PI / 2
    g.add(mesh(cyl(w.r, w.r, w.t * 2), tyre), mesh(cyl(w.r * 0.52, w.r * 0.52, w.t * 2.12, 20), tone(D.hub)), mesh(cyl(w.r * 0.2, w.r * 0.2, w.t * 2.3, 12), trim))
    hull.add(g)
  }
  // Weapons stand on this body's deck and at its nose.
  const top = (stand + C.y) * K - 0.93, nose = C.z * K - 1.35
  const arms = new THREE.Group(); arms.position.y = top; robot.add(arms)

  const spin = []   // [object, axis, rate]
  let swing = null  // hammer pivot
  const addHammer = () => {
    const pivot = new THREE.Group(); pivot.position.set(0, 1.05, -0.9 - nose * 0.6)
    pivot.add(mesh(rbox(0.5, 0.5, 0.4, 0.08), trim, 0, 0, 0))
    const arm = mesh(rbox(0.22, 0.22, 2.1, 0.06), steel, 0, 0, 1.05)
    const headG = new THREE.Group(); headG.position.set(0, 0, 2.15)
    headG.add(mesh(rbox(1.1, 0.78, 0.8, 0.1), steel))
    headG.add(mesh(rbox(1.14, 0.2, 0.84, 0.04), hazard, 0, 0.0, 0))
    headG.add(mesh(rbox(0.28, 0.3, 0.1, 0.03), glow, 0, 0.0, 0.43))
    pivot.add(arm, headG); arms.add(pivot); swing = pivot
  }
  if (kind === 'hammer') addHammer()
  if (kind === 'hammer-saw') {      // one saw on the end of a swinging arm
    const pivot = new THREE.Group(); pivot.position.set(0, 1.05, -0.2)
    pivot.add(mesh(rbox(0.5, 0.5, 0.4, 0.08), trim), mesh(rbox(0.22, 0.22, 1.9, 0.06), trim, 0, 0, 0.95))
    const saw = new THREE.Group(); saw.position.set(0.2, 0, 1.9)
    const plate = mesh(cyl(0.7, 0.7, 0.09, 48), blade), hub = mesh(cyl(0.16, 0.16, 0.5, 16), steel)
    plate.rotation.z = hub.rotation.z = Math.PI / 2; saw.add(plate, hub)
    for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2, t = mesh(rbox(0.09, 0.2, 0.13, 0.01), blade, 0, Math.sin(a) * 0.74, Math.cos(a) * 0.74); t.rotation.x = 0.6 - a; saw.add(t) }
    pivot.add(saw); arms.add(pivot); swing = pivot; spin.push([saw, 'x', 14])
  }
  if (kind === 'vertical-spinner') {
    for (const s of [-1, 1]) arms.add(mesh(rbox(0.16, 0.7, 0.5, 0.05), trim, s * 0.62, 0.88, 1.5 + nose))
    const disc = new THREE.Group(); disc.position.set(0, 1.05, 1.75 + nose)
    const d = mesh(cyl(1.05, 1.05, 0.26, 56), steel); d.rotation.z = Math.PI / 2; disc.add(d)
    const hub = mesh(cyl(0.3, 0.3, 0.56, 20), glow); hub.rotation.z = Math.PI / 2; disc.add(hub)
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2
      const tooth = mesh(rbox(0.3, 0.42, 0.34, 0.05), hazard, 0, Math.sin(a) * 1.08, Math.cos(a) * 1.08)
      tooth.rotation.x = -a; disc.add(tooth)
    }
    arms.add(disc); spin.push([disc, 'x', 12])
  }
  return { robot, spin, swing }
}

export default function OpponentPreview({ kind, color = B.teal, label = 'Opponent' }) {
  const host = useRef(null)
  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }) } catch { return }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
    el.appendChild(renderer.domElement)
    Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block' })

    const own = [], scene = new THREE.Scene()
    const { robot, spin, swing } = build(kind, own)
    robot.position.y = 0
    const r = 2.9
    const turn = new THREE.Group(); turn.add(robot)
    const stage = makePlatform(r, new THREE.Color(color).getHex(), own)
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 6, 4)
    const fill = new THREE.DirectionalLight(0xffffff, 0.8); fill.position.set(-5, 3, -3)
    scene.add(turn, stage.group, key, fill, new THREE.HemisphereLight(0xffffff, 0x8a8880, 1.3))

    const cam = new THREE.PerspectiveCamera(34, 1, 0.1, r * 30)
    const size = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight)
      renderer.setSize(w, h, false)
      cam.aspect = w / h
      const d = (r * 1.35) / Math.sin((cam.fov * Math.PI) / 360) / Math.min(1, cam.aspect)
      cam.position.set(0, r * 0.4 + d * 0.36, d * 0.9)
      cam.lookAt(0, r * 0.3, 0)
      cam.updateProjectionMatrix()
    }
    size()
    const ro = new ResizeObserver(size); ro.observe(el)
    const still = useGameStore.getState().fx?.reducedMotion
    let raf = 0, t0 = performance.now(), last = t0
    const tick = (t) => {
      raf = requestAnimationFrame(tick)
      const dt = Math.min(0.05, Math.max(0, t - last) / 1000); last = t
      const s = (t - t0) / 1000
      // Stands facing the player (left); its weapon keeps working.
      turn.rotation.y = -0.9
      if (!still) {
        for (const [o, ax, rate] of spin) o.rotation[ax] += dt * rate
        if (swing) swing.rotation.x = -0.9 + (Math.sin(s * 1.6) * 0.5 + 0.5) * 0.95   // raised → down on the floor
      }
      renderer.render(scene, cam)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf); ro.disconnect()
      own.forEach(x => x.dispose())
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove()
    }
  }, [kind, color])
  return <div ref={host} style={{ position: 'absolute', inset: 0 }} aria-label={label} role="img" />
}
