// Pictures for the Battle Robots cards (public/thumbs/preset_battle-robot-<slug>.webp).
// Each project is opened in the real editor, and its own 3D parts are photographed on a
// stand in that robot's colours, so the picture is always the robot you get.
//
//   npm run dev                                        (must be running)
//   node tools/thumbs/render-battle-robots.cjs [slug]
// After new pictures, raise the ?v= number in presetThumb (src/utils/presets.js).
const { chromium } = require('playwright')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const base = process.env.DEV_URL ?? 'http://localhost:5173/Imaginarium/'
// Backdrop (middle, edge), stand and rim light; `from` = where the camera stands (robots face -z).
const LOOK = {
  wedge: { mid: '#475569', edge: '#0f172a', stand: '#1e293b', rim: '#fb923c', from: [1, 0.62, -1.15] },
  'vertical-spinner': { mid: '#c4b5fd', edge: '#5b21b6', stand: '#ddd6fe', rim: '#ffffff', from: [-1.25, 0.55, -1] },
  'horizontal-spinner': { mid: '#e0f2fe', edge: '#38bdf8', stand: '#f0f9ff', rim: '#1d4ed8', from: [0.8, 0.85, -1.3] },
  lifter: { mid: '#57534e', edge: '#1c1917', stand: '#292524', rim: '#fde047', from: [1.35, 0.5, -0.9] },
  flipper: { mid: '#fef3c7', edge: '#f59e0b', stand: '#fffbeb', rim: '#0891b2', from: [-1, 0.6, -1.25] },
  drum: { mid: '#a8a29e', edge: '#292524', stand: '#44403c', rim: '#ef4444', from: [1, 0.55, -1.35] },
  tracked: { mid: '#d6c7a1', edge: '#7c6a3c', stand: '#b8a574', rim: '#fff7d6', from: [-1.35, 0.55, -1] },
  'four-wheel': { mid: '#f5d0fe', edge: '#a21caf', stand: '#fae8ff', rim: '#bef264', from: [1.2, 0.5, -1.1] },
}

;(async () => {
  let browser
  for (const ch of ['msedge', 'chrome', 'chromium']) {
    try { browser = await chromium.launch(ch === 'chromium' ? {} : { channel: ch }); break } catch { /* next */ }
  }
  if (!browser) throw new Error('No Chromium-based browser found')
  const shoot = async (slug) => {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
    await page.goto(base, { waitUntil: 'networkidle' })
    await page.waitForTimeout(1500)
    const webp = await page.evaluate(async ({ base, slug, look }) => {
      const data = await (await fetch(`${base}presets/battle-robot-${slug}.json`, { cache: 'no-cache' })).json()
      window.dispatchEvent(new CustomEvent('constructa:load-project', { detail: data }))
      await new Promise((r) => setTimeout(r, 4500))
      // the SAME module instances the app runs (see render-preset-thumbs.cjs)
      const urls = performance.getEntriesByType('resource').map((e) => e.name)
      const mod = (path) => import(urls.find((u) => u.includes(path)) ?? base + path)
      const THREE = await mod('node_modules/.vite/deps/three.js')
      const { objectManager } = await mod('src/managers/ObjectManager.js')
      const { useSceneStore } = await mod('src/stores/sceneStore.js')
      useSceneStore.getState().selectObject?.(null)
      await new Promise((r) => setTimeout(r, 300))

      const missing = data.objects.filter((o) => !objectManager.getMesh(o.id)).map((o) => o.name)
      if (missing.length) throw new Error(`not built: ${missing.join(', ')}`)
      const robot = new THREE.Group(), all = new Set(objectManager.getAllMeshes())
      for (const m of all) {
        let p = m.parent, inside = false
        while (p) { if (all.has(p)) inside = true; p = p.parent }
        if (inside) continue                                  // a wheel comes along with its motor
        m.updateWorldMatrix(true, true)
        const c = m.clone(true)
        m.matrixWorld.decompose(c.position, c.quaternion, c.scale)
        robot.add(c)
      }
      const drop = []
      robot.traverse((c) => {
        if (c.isSprite || c.isLine || c.isLineSegments || c.userData.isPinSphere || c.userData.isPinLabel) drop.push(c)
        else if (c.isMesh) { c.castShadow = true; c.receiveShadow = true }
      })
      drop.forEach((c) => c.removeFromParent())

      const scene = new THREE.Scene()
      const bg = document.createElement('canvas'); bg.width = 1280; bg.height = 960
      const g2 = bg.getContext('2d'), grad = g2.createRadialGradient(640, 430, 60, 640, 480, 820)
      grad.addColorStop(0, look.mid); grad.addColorStop(1, look.edge)
      g2.fillStyle = grad; g2.fillRect(0, 0, 1280, 960)
      scene.background = new THREE.CanvasTexture(bg); scene.background.colorSpace = THREE.SRGBColorSpace
      scene.add(robot)
      const box = new THREE.Box3().setFromObject(robot), mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3())
      const R = Math.hypot(size.x, size.z) / 2
      const stand = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.12, R * 1.18, 0.8, 96), new THREE.MeshStandardMaterial({ color: look.stand, roughness: 0.85 }))
      stand.position.set(mid.x, -0.42, mid.z); stand.receiveShadow = true; scene.add(stand)
      const ring = new THREE.Mesh(new THREE.TorusGeometry(R * 1.13, 0.1, 12, 128), new THREE.MeshBasicMaterial({ color: look.rim }))
      ring.rotation.x = Math.PI / 2; ring.position.set(mid.x, 0, mid.z); scene.add(ring)

      const from = new THREE.Vector3(...look.from).normalize()
      scene.add(new THREE.HemisphereLight('#ffffff', look.stand, 1.0))
      const key = new THREE.DirectionalLight('#ffffff', 2.1)
      key.position.copy(mid).add(new THREE.Vector3(from.x * 14 - from.z * 14, 30, from.z * 14 + from.x * 8)); key.target.position.copy(mid)
      key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03
      Object.assign(key.shadow.camera, { left: -R * 1.4, right: R * 1.4, top: R * 1.4, bottom: -R * 1.4, near: 1, far: 90 })
      const rim = new THREE.DirectionalLight(look.rim, 1.6)
      rim.position.copy(mid).addScaledVector(from, -30).add(new THREE.Vector3(0, 14, 0)); rim.target.position.copy(mid)
      scene.add(key, key.target, rim, rim.target)

      // Closest camera that keeps all of the robot in the picture.
      const cam = new THREE.PerspectiveCamera(28, 4 / 3, 0.5, 400), pts = []
      robot.updateMatrixWorld(true)
      robot.traverse((c) => { const a = c.isMesh && c.geometry.attributes.position; if (a) for (let i = 0; i < a.count; i += 7) pts.push(new THREE.Vector3().fromBufferAttribute(a, i).applyMatrix4(c.matrixWorld)) })
      const aim = mid.clone(), q = new THREE.Vector3()
      for (let d = 20; d < 200; d += 0.5) {
        cam.position.copy(aim).addScaledVector(from, d); cam.lookAt(aim); cam.updateMatrixWorld()
        const lo = [9, 9], hi = [-9, -9]
        for (const p of pts) { q.copy(p).project(cam); lo[0] = Math.min(lo[0], q.x); hi[0] = Math.max(hi[0], q.x); lo[1] = Math.min(lo[1], q.y); hi[1] = Math.max(hi[1], q.y) }
        if (hi[0] - lo[0] > 1.8 || hi[1] - lo[1] > 1.72) continue
        cam.setViewOffset(1280, 960, ((lo[0] + hi[0]) / 2) * 640, -((lo[1] + hi[1]) / 2) * 480, 1280, 960)   // robot in the middle
        break
      }
      const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
      renderer.setSize(1280, 960); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap
      renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.88
      // something bright for the metal parts to reflect
      const room = new THREE.Scene(); room.background = new THREE.Color('#9aa3ad')
      for (const [x, y, z, s, k] of [[0, 9, 0, 9, 6], [9, 3, -5, 6, 4], [-9, 3, 5, 6, 3]]) {
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(s, 0.3, s), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k) }))
        lamp.position.set(x, y, z); lamp.lookAt(0, 0, 0); if (!x) lamp.rotation.set(0, 0, 0); room.add(lamp)
      }
      scene.environment = new THREE.PMREMGenerator(renderer).fromScene(room, 0.03).texture
      scene.environmentIntensity = 0.75
      renderer.render(scene, cam)
      const out = document.createElement('canvas'); out.width = 640; out.height = 480
      const ctx = out.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(renderer.domElement, 0, 0, 640, 480)
      return out.toDataURL('image/webp', 0.88).split(',')[1]
    }, { base, slug, look: LOOK[slug] })
    const bytes = Buffer.from(webp, 'base64')
    writeFileSync(join(__dirname, '..', '..', 'public', 'thumbs', `preset_battle-robot-${slug}.webp`), bytes)
    console.log(`preset_battle-robot-${slug}.webp`, `${(bytes.length / 1024).toFixed(0)} KB`)
    await page.close()
  }
  const todo = Object.keys(LOOK).filter((s) => !process.argv[2] || s === process.argv[2])
  await Promise.all([0, 1, 2].map(async () => { while (todo.length) await shoot(todo.shift()) }))
  await browser.close()
})().catch((e) => { console.error(e.message ?? e); process.exit(1) })
