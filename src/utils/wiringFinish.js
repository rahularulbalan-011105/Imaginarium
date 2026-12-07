// Wiring-view-only touches on a copied CAD part. The CAD mesh is never changed:
// materials are cloned before anything on them is swapped.
import * as THREE from 'three'

// HC-SR04: the model's printed face is a 256×128 photo, which blurs when zoomed.
// This redraws the same layout (same coordinates, 8×) so text and pads stay crisp.
let sonarFace = null
function drawSonarFace() {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null
  const g = canvas?.getContext?.('2d')
  if (!g) return null
  canvas.width = 2048; canvas.height = 1024
  g.scale(8, 8)                                   // draw in the photo's 256×128 units
  const disc = (x, y, r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill() }

  g.fillStyle = '#14508f'; g.fillRect(0, 0, 256, 128)

  g.strokeStyle = '#0d3d72'; g.lineWidth = 2.4; g.lineJoin = 'round'     // copper traces
  for (const path of [
    [[113, 52], [113, 84], [106, 92]], [[126, 52], [126, 84], [121, 92]],
    [[140, 52], [140, 80], [135, 88]], [[168, 112], [180, 100], [180, 52], [192, 40]],
  ]) { g.beginPath(); path.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke() }
  for (const [x, y] of [[162, 65], [168, 118], [95, 112], [160, 92]]) { disc(x, y, 3, '#0d3d72'); disc(x, y, 1.2, '#9fb7d4') }

  for (const x of [52.8, 199.5]) disc(x, 65, 44, '#1b1f26')   // under the two transducers
  for (const [x, y] of [[7, 7], [249, 7], [7, 119], [249, 119]]) { disc(x, y, 5.8, '#e8edf2'); disc(x, y, 3.6, '#ffffff') }

  const can = g.createLinearGradient(0, 3, 0, 24)  // crystal can
  can.addColorStop(0, '#e4e2dd'); can.addColorStop(0.5, '#b9b6b0'); can.addColorStop(1, '#8d8a84')
  g.fillStyle = can
  g.beginPath(); g.roundRect(97, 2, 61, 22, 10); g.fill()
  g.strokeStyle = '#6f6c67'; g.lineWidth = 0.8; g.stroke()

  g.fillStyle = '#ffffff'; g.textBaseline = 'middle'; g.textAlign = 'center'
  g.font = '600 14px Arial, sans-serif'; g.fillText('HC-SR04', 128, 42, 56)
  g.font = '500 15px Arial, sans-serif'; g.fillText('T', 21, 115); g.fillText('R', 235, 115)

  g.textAlign = 'left'; g.font = '600 9px Arial, sans-serif'
  for (const [name, x] of [['Vcc', 104.5], ['Trig', 119], ['Echo', 133.5], ['Gnd', 148]]) {
    g.save(); g.translate(x, 108); g.rotate(-Math.PI / 2); g.fillStyle = '#ffffff'; g.fillText(name, 0, 0); g.restore()
    disc(x, 118, 5, '#c3c9d1'); disc(x, 118, 2.4, '#4b525c')
  }
  return canvas
}

function sharpSonarFace(mesh) {
  mesh.traverse(n => {
    if (!n.isMesh || n.material?.name !== 'hc-sr04_fort' || !n.material.map) return
    if (!sonarFace) {
      const canvas = drawSonarFace()
      if (!canvas) return
      sonarFace = n.material.map.clone()          // keeps the photo's UV set-up
      sonarFace.source = new THREE.Source(canvas)
      sonarFace.anisotropy = 16
      sonarFace.needsUpdate = true
    }
    n.material = n.material.clone()
    n.material.map = sonarFace
  })
}

// The black dot at the centre of each transducer is a disc plugging a hole in its
// cone (hiding it would only show the dark board behind). It is painted to carry
// the cone's shine straight across: colours sampled just outside it, every 22.5°
// clockwise from the top. The discs are the only round meshes of their material.
const CONE_SHINE = ['#757372', '#676564', '#595856', '#51504e', '#514f4d', '#5e5c5a', '#6c6a67', '#7e7b78',
  '#9f9a95', '#d2cbc2', '#f2eadf', '#f1e9df', '#c7c1b8', '#94908a', '#807d7a', '#7c7a78']
let dotPaint = null

function paintDot(dot, mesh) {
  const toPart = mesh.matrixWorld.clone().invert().multiply(dot.matrixWorld)   // x right, y up on the face
  const pos = dot.geometry.attributes.position
  const pts = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(toPart))
  const centre = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3())
  const mean = new THREE.Color(0, 0, 0), shine = CONE_SHINE.map(c => new THREE.Color(c))
  for (const c of shine) { mean.r += c.r / shine.length; mean.g += c.g / shine.length; mean.b += c.b / shine.length }
  const radius = Math.max(...pts.map(p => Math.hypot(p.x - centre.x, p.y - centre.y)))
  const colors = new Float32Array(pos.count * 3)
  pts.forEach((p, i) => {
    const dx = p.x - centre.x, dy = p.y - centre.y
    const turn = ((Math.atan2(dx, dy) / (Math.PI * 2)) + 1) % 1 * shine.length
    const k = Math.floor(turn) % shine.length
    const c = Math.hypot(dx, dy) < radius * 0.2 ? mean : shine[k].clone().lerp(shine[(k + 1) % shine.length], turn % 1)
    c.toArray(colors, i * 3)
  })
  dot.geometry = dot.geometry.clone()            // the CAD view keeps its black dot
  dot.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  dotPaint ??= new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide })
  dot.material = dotPaint
}

function plugSonarDots(mesh) {
  const dots = []
  mesh.traverse(n => {
    if (n.isMesh && n.material?.name === 'Material.004' && n.geometry.attributes.position.count > 100) dots.push(n)
  })
  mesh.updateMatrixWorld(true)
  for (const dot of dots) paintDot(dot, mesh)
}

export function finishWiringPart(type, mesh) {
  if (type !== 'ultrasonic') return
  plugSonarDots(mesh)
  sharpSonarFace(mesh)
}
