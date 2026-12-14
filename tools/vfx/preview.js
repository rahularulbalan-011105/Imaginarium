import * as THREE from 'three'
import { OrbitControls } from 'three-stdlib'
import { SheetEffects } from '../../src/managers/arena/SheetEffects.js'
import { SHEETS, cellRect, frameAt, sheetUrl, sheetCache } from '../../src/managers/arena/SpriteSheets.js'

// Dev only. Same effect classes as the battle; only the buttons are new.
const $ = (id) => document.getElementById(id), num = (id) => parseFloat($(id).value)
const view = $('view')
const renderer = new THREE.WebGLRenderer({ antialias: true })
view.append(renderer.domElement)
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500)
camera.position.set(0, 7, 18)
const orbit = new OrbitControls(camera, renderer.domElement)
orbit.target.set(0, 2, 0); orbit.update()
scene.add(new THREE.HemisphereLight(0xffffff, 0x999999, 2))
const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xffffff }))
const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x3b6ea8 }))
scene.add(floor, box, new THREE.GridHelper(60, 60, 0x999999, 0xcccccc))

const fx = new SheetEffects().configure(scene)
let time = 0, playing = true, paused = false, dust = null, gap = 0
fx.clock = () => time
fx.setQuality('high')
for (const k of Object.keys(SHEETS)) $('key').append(new Option(k, k))

const images = {}
async function drawSheet(key) {
  const S = SHEETS[key]
  images[key] ||= await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = sheetUrl(S) })
  const img = images[key], cv = $('sheet'), z = 540 / img.width, g = cv.getContext('2d')
  cv.width = 540; cv.height = img.height * z
  g.drawImage(img, 0, 0, cv.width, cv.height)
  for (let i = 0; i < S.columns * S.rows - S.firstFrame; i++) {
    const c = cellRect(S, i, img.width, img.height), used = i < S.frameCount
    g.strokeStyle = used ? '#0a0' : '#c00'; g.strokeRect(c.x * z, c.y * z, c.w * z, c.h * z)
    g.fillStyle = used ? '#fff' : '#c00'; g.font = '9px sans-serif'; g.fillText(i, c.x * z + 2, c.y * z + 9)
    if (used && i === current()) { g.strokeStyle = '#f80'; g.lineWidth = 3; g.strokeRect(c.x * z, c.y * z, c.w * z, c.h * z); g.lineWidth = 1 }
  }
  $('info').textContent = `${S.texturePath}\n${img.width}×${img.height} px · ${S.columns}×${S.rows} · cell ${Math.floor(img.width / S.columns)}×${Math.floor(img.height / S.rows)}\nframes ${S.firstFrame}…${S.firstFrame + S.frameCount - 1} · ${S.fps} fps · ${S.loop ? 'loop' : 'once'}\nmax texture ${renderer.capabilities.maxTextureSize}, layers ${renderer.capabilities.maxArrayTextureLayers ?? renderer.getContext().getParameter(0x88FF)}`
}
const key = () => $('key').value
const inst = () => fx.sheets._layers[key()].live[0]
function current() { const i = inst(); return i ? frameAt(SHEETS[key()], i.t).a : -1 }

$('play').onclick = () => { playing = true; gap = 0; fx.sheets.hush() }
$('stop').onclick = () => { playing = false }
$('pause').onclick = () => { paused = !paused; $('pause').textContent = paused ? 'Resume' : 'Pause' }
$('key').onchange = () => { fx.sheets.hush(); dust = null; gap = 0; drawSheet(key()) }
$('bg').onchange = () => { scene.background = new THREE.Color($('bg').value); floor.material.color.set($('bg').value) }
$('bg').onchange()

const p = new THREE.Vector3()
let last = performance.now(), redraw = 0
function tick(dt) {
  const K = key(), r = num('r'), k = num('k'), S = SHEETS[K]
  const step = paused ? 0 : dt * num('s')
  time += step
  p.set(num('x'), num('y'), 0)
  box.scale.set(r * 1.4, r * 0.7, r * 1.6); box.position.set(p.x + (K === 'sparks' ? r * 0.75 : 0), p.y + r * 0.35, K === 'dust' ? -r * 1.2 : 0)
  if (playing && K === 'overheat') fx.burn('preview', _t.set(p.x, p.y + r * 0.7, 0), Math.max(r * 1.1, r * (0.8 + 1.4 * k)))
  if (playing && K === 'sparks') { const a = num('a') * Math.PI / 180; fx.scrape('preview', p, { x: Math.cos(a), z: Math.sin(a) }, Math.max(0.05, k), r) }
  if (playing && K === 'dust' && !dust?.alive && (gap -= step) <= 0) {
    dust = fx.dust(p, k < 0.25 ? 'normal' : k < 0.6 ? 'heavy' : k < 0.85 ? 'critical' : 'landing', r, { gated: false })
    gap = 0.3
    if (!$('loop').checked) playing = false
  }
  fx.step(step)
  const i = inst(), f = num('f')
  if (i) {
    if (f >= 0) i.t = Math.min(f, S.frameCount - 1) / S.fps
    i.shown *= num('o')
    fx.sheets._layers[K].write(999)
  }
  for (const id of ['k', 'r', 's', 'o', 'y', 'x', 'a', 'f']) $(`${id}V`).textContent = $(id).value
  if ((redraw -= dt) <= 0) { redraw = 0.15; drawSheet(K) }
  const w = view.clientWidth, h = view.clientHeight
  if (renderer.domElement.width !== Math.floor(w * renderer.getPixelRatio()) || renderer.domElement.height !== Math.floor(h * renderer.getPixelRatio())) { renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix() }
  renderer.render(scene, camera)
}
const _t = new THREE.Vector3()
renderer.setAnimationLoop(() => { const n = performance.now(); tick(Math.min(0.05, (n - last) / 1000)); last = n })
window.__vfx = { fx, SHEETS, sheetCache, renderer, camera, orbit, ready: () => fx.sheets.ready() }
