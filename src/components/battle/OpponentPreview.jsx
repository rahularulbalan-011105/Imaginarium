import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three-stdlib'
import { useGameStore } from '../../stores/gameStore.js'
import { B } from './battleTheme.js'
import { makePlatform } from './stageFx.js'

// ─────────────────────────────────────────────────────────────────────────────
// The opponent, drawn as a proper little fighting robot on the same kind of
// pedestal as the player's. Shapes only (no files to load); its weapon moves.
// Nose points along +Z. Sizes are scene-ish units, ~5 wide, the camera fits it.
// ─────────────────────────────────────────────────────────────────────────────

const LOOKS = {
  hammer:             { body: 0x0f6f69, trim: 0x1b242c, accent: 0x2dd4bf, steel: 0x9aa7b3 },
  'vertical-spinner': { body: 0xb4430f, trim: 0x1b242c, accent: 0xfb923c, steel: 0xc9d1d9 },
  'hammer-saw':       { body: 0x8f1d1d, trim: 0x15191e, accent: 0xff5a4f, steel: 0xe5e7eb },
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
  const body = mat(L.body, { metalness: 0.55, roughness: 0.38 }), trim = mat(L.trim, { metalness: 0.6, roughness: 0.5 })
  const steel = mat(L.steel, { metalness: 0.85, roughness: 0.25 }), glow = mat(L.accent, { emissive: L.accent, emissiveIntensity: 1.4 })
  const tex = stripes('#f5b53d', '#14181d'); own.push(tex)
  const hazard = mat(0xffffff, { map: tex, metalness: 0.2, roughness: 0.6 })
  const rubber = mat(0x0d0f12, { roughness: 0.9, metalness: 0.05 })
  const robot = new THREE.Group()

  // hull, skirts, wedge nose
  robot.add(mesh(rbox(2.0, 0.62, 2.7, 0.14), body, 0, 0.62, 0))
  for (const s of [-1, 1]) {
    robot.add(mesh(rbox(0.16, 0.5, 2.3, 0.06), trim, s * 1.08, 0.5, 0))
    robot.add(mesh(rbox(0.06, 0.2, 1.2, 0.02), glow, s * 1.17, 0.58, 0))
  }
  const wedge = mesh(rbox(2.0, 0.14, 0.9, 0.05), steel, 0, 0.42, 1.55); wedge.rotation.x = 0.28; robot.add(wedge)
  const deck = mesh(rbox(1.5, 0.08, 0.9, 0.03), hazard, 0, 0.97, -0.85); robot.add(deck)
  robot.add(mesh(rbox(1.3, 0.1, 1.1, 0.04), trim, 0, 0.98, 0.25))
  // eyes + antenna
  for (const s of [-1, 1]) robot.add(mesh(rbox(0.34, 0.1, 0.06, 0.02), glow, s * 0.42, 0.82, 1.37))
  robot.add(mesh(cyl(0.025, 0.025, 0.9, 8), steel, -0.8, 1.45, -1.1), mesh(cyl(0.06, 0.06, 0.08, 12), glow, -0.8, 1.92, -1.1))
  // bolts
  for (const x of [-0.55, 0.55]) for (const z of [-0.2, 0.7]) robot.add(mesh(cyl(0.05, 0.05, 0.06, 10), steel, x, 1.05, z))
  // wheels: tyre + hub + cap
  for (const x of [-1.2, 1.2]) for (const z of [-0.95, 0.95]) {
    const w = new THREE.Group(); w.position.set(x, 0.46, z)
    const t = mesh(cyl(0.46, 0.46, 0.4, 28), rubber); t.rotation.z = Math.PI / 2
    const h = mesh(cyl(0.26, 0.26, 0.44, 20), trim); h.rotation.z = Math.PI / 2
    const c = mesh(cyl(0.1, 0.1, 0.48, 12), glow); c.rotation.z = Math.PI / 2
    w.add(t, h, c); robot.add(w)
  }

  const spin = []   // [object, axis, rate]
  let swing = null  // hammer pivot
  const addHammer = () => {
    const pivot = new THREE.Group(); pivot.position.set(0, 1.05, -0.9)
    pivot.add(mesh(rbox(0.5, 0.5, 0.4, 0.08), trim, 0, 0, 0))
    const arm = mesh(rbox(0.22, 0.22, 2.1, 0.06), steel, 0, 0, 1.05)
    const headG = new THREE.Group(); headG.position.set(0, 0, 2.15)
    headG.add(mesh(rbox(1.1, 0.78, 0.8, 0.1), steel))
    headG.add(mesh(rbox(1.14, 0.2, 0.84, 0.04), hazard, 0, 0.0, 0))
    headG.add(mesh(rbox(0.28, 0.3, 0.1, 0.03), glow, 0, 0.0, 0.43))
    pivot.add(arm, headG); robot.add(pivot); swing = pivot
  }
  if (kind === 'hammer') addHammer()
  if (kind === 'hammer-saw') {
    addHammer()
    const arm = mesh(rbox(0.3, 0.2, 0.9, 0.05), trim, 0, 0.5, 1.9); robot.add(arm)
    const saw = new THREE.Group(); saw.position.set(0, 0.52, 2.3)
    saw.add(mesh(cyl(0.95, 0.95, 0.07, 48), steel))
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, t = mesh(rbox(0.16, 0.07, 0.22, 0.01), steel, Math.cos(a) * 1.0, 0, Math.sin(a) * 1.0); t.rotation.y = -a + 0.6; saw.add(t) }
    saw.add(mesh(cyl(0.2, 0.2, 0.16, 16), glow))
    robot.add(saw); spin.push([saw, 'y', 14])
  }
  if (kind === 'vertical-spinner') {
    for (const s of [-1, 1]) robot.add(mesh(rbox(0.16, 0.7, 0.5, 0.05), trim, s * 0.62, 0.88, 1.5))
    const disc = new THREE.Group(); disc.position.set(0, 1.05, 1.75)
    const d = mesh(cyl(1.05, 1.05, 0.26, 56), steel); d.rotation.z = Math.PI / 2; disc.add(d)
    const hub = mesh(cyl(0.3, 0.3, 0.56, 20), glow); hub.rotation.z = Math.PI / 2; disc.add(hub)
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2
      const tooth = mesh(rbox(0.3, 0.42, 0.34, 0.05), hazard, 0, Math.sin(a) * 1.08, Math.cos(a) * 1.08)
      tooth.rotation.x = -a; disc.add(tooth)
    }
    robot.add(disc); spin.push([disc, 'x', 12])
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
    const stage = makePlatform(r, new THREE.Color(color).getHex(), own, 0xf97316)
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(3, 6, 4)
    const warm = new THREE.DirectionalLight(0xf97316, 1.2); warm.position.set(5, 2, -3)
    const cool = new THREE.DirectionalLight(0x2dd4bf, 1.6); cool.position.set(-5, 2, -4)
    scene.add(turn, stage.group, key, warm, cool, new THREE.HemisphereLight(0xdfe8ff, 0x20242a, 1.1))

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
      // Faces the player (left) and sways a little; weapons keep working.
      turn.rotation.y = still ? -0.6 : -0.6 + Math.sin(s * 0.5) * 0.4
      if (!still) {
        for (const [o, ax, rate] of spin) o.rotation[ax] += dt * rate
        if (swing) swing.rotation.x = -0.9 + (Math.sin(s * 1.6) * 0.5 + 0.5) * 0.95   // raised → down on the floor
      }
      stage.update(dt, s, still)
      if (!still) robot.position.y = Math.sin(s * 2 + 1) * r * 0.025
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
