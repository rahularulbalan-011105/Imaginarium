// Damage marks painted on canvas: a colour picture plus a height picture. The
// height becomes a normal map, so a dent or a gouge catches the arena lights
// like a real hollow instead of looking like a flat black dot.

export const MARK_VARIANTS = 3

const rng = (seed) => () => (seed = (seed * 16807) % 2147483647) / 2147483647

function blob(g, x, y, r, fill) {
  g.fillStyle = fill
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill()
}

function soft(g, x, y, r0, r1, rgb, a) {
  const gr = g.createRadialGradient(x, y, r0, x, y, r1)
  gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`)
  g.fillStyle = gr; g.beginPath(); g.arc(x, y, r1, 0, Math.PI * 2); g.fill()
}

function path(g, pts) {
  g.beginPath(); pts.forEach(([x, y], i) => g[i ? 'lineTo' : 'moveTo'](x, y)); g.closePath()
}

// A ragged outline around (x, y).
function ragged(r, x, y, rad, rough, points = 18) {
  return Array.from({ length: points }, (_, i) => {
    const a = (i / points) * Math.PI * 2, d = rad * (1 - rough + r() * rough * 2)
    return [x + Math.cos(a) * d, y + Math.sin(a) * d]
  })
}

// Paint knocked off to bare metal: dark rim (the paint edge), bright metal inside.
function chip(g, h, r, x, y, rad) {
  const pts = ragged(r, x, y, rad, 0.45, 14)
  g.lineJoin = 'round'
  g.strokeStyle = 'rgba(22,20,20,0.85)'; g.lineWidth = Math.max(2, rad * 0.22); path(g, pts); g.stroke()
  const v = 150 + r() * 55 | 0
  const gr = g.createLinearGradient(x - rad, y - rad, x + rad, y + rad)
  gr.addColorStop(0, `rgb(${v - 45},${v - 42},${v - 34})`); gr.addColorStop(0.55, `rgb(${v},${v + 3},${v + 10})`); gr.addColorStop(1, `rgb(${v + 35},${v + 37},${v + 42})`)
  g.fillStyle = gr; path(g, pts); g.fill()
  h.fillStyle = 'rgb(96,96,96)'; path(h, pts); h.fill()
}

// A tapered scrape: shadowed groove, bright torn metal, a raised lip.
function gouge(g, h, r, x, y, angle, len, w) {
  const cx = Math.cos(angle), cy = Math.sin(angle), nx = -cy, ny = cx
  const bend = (r() - 0.5) * len * 0.12
  const spindle = (ctx, width, off, fill) => {
    const ax = x - cx * len / 2 + nx * off, ay = y - cy * len / 2 + ny * off
    const bx = x + cx * len / 2 + nx * off, by = y + cy * len / 2 + ny * off
    const mx = x + nx * (off + bend), my = y + ny * (off + bend)
    ctx.fillStyle = fill
    ctx.beginPath(); ctx.moveTo(ax, ay)
    ctx.quadraticCurveTo(mx + nx * width, my + ny * width, bx, by)
    ctx.quadraticCurveTo(mx - nx * width, my - ny * width, ax, ay)
    ctx.fill()
  }
  spindle(g, w * 1.7, w * 0.35, 'rgba(14,13,14,0.8)')
  const v = 165 + r() * 60 | 0
  spindle(g, w, 0, `rgb(${v},${v + 3},${v + 11})`)
  spindle(g, w * 0.25, -w * 0.35, 'rgba(255,255,255,0.9)')
  spindle(h, w * 2.6, -w * 0.8, 'rgba(175,175,175,0.9)')     // pushed-up lip
  spindle(h, w * 1.5, w * 0.2, 'rgb(45,45,45)')              // the groove
}

function crack(g, h, r, x, y, angle, len, w) {
  const pts = [[x, y]]
  for (let i = 0; i < 6; i++) {
    angle += (r() - 0.5) * 1.1
    x += Math.cos(angle) * len / 6; y += Math.sin(angle) * len / 6
    pts.push([x, y])
  }
  for (const [ctx, colour, k] of [[g, 'rgba(12,11,12,0.9)', 1], [h, 'rgb(50,50,50)', 1.8]]) {
    ctx.strokeStyle = colour; ctx.lineCap = 'round'
    for (let i = 1; i < pts.length; i++) {
      ctx.lineWidth = Math.max(1, w * k * (1 - i / pts.length))
      ctx.beginPath(); ctx.moveTo(...pts[i - 1]); ctx.lineTo(...pts[i]); ctx.stroke()
    }
  }
}

const PAINT = {
  // A punched hole: bright torn lip, chips thrown off, short cracks.
  bullet(g, h, n, r) {
    const c = n / 2
    soft(g, c, c, n * 0.1, n * 0.44, '20,18,18', 0.4)
    for (let i = 0; i < 5; i++) crack(g, h, r, c, c, r() * Math.PI * 2, n * (0.22 + r() * 0.18), n * 0.016)
    chip(g, h, r, c, c, n * 0.22)
    soft(h, c, c, 0, n * 0.17, '0,0,0', 1)
    blob(g, c, c, n * 0.1, 'rgb(6,6,8)')
    for (let i = 0; i < 5; i++) { const a = r() * Math.PI * 2, d = n * (0.28 + r() * 0.12); chip(g, h, r, c + Math.cos(a) * d, c + Math.sin(a) * d, n * (0.018 + r() * 0.025)) }
  },
  // A heavy blow: a real hollow, paint smashed off across it, gouges and cracks.
  dent(g, h, n, r) {
    const c = n / 2
    soft(h, c, c, n * 0.3, n * 0.46, '190,190,190', 0.6)        // raised rim
    soft(h, c, c, n * 0.02, n * 0.36, '0,0,0', 0.85)            // the hollow
    const shade = g.createLinearGradient(c - n * 0.3, c - n * 0.3, c + n * 0.3, c + n * 0.3)
    shade.addColorStop(0, 'rgba(0,0,0,0.5)'); shade.addColorStop(0.5, 'rgba(0,0,0,0.05)'); shade.addColorStop(1, 'rgba(255,255,255,0.28)')
    g.fillStyle = shade; path(g, ragged(r, c, c, n * 0.33, 0.12, 26)); g.fill()
    for (let i = 0; i < 4; i++) crack(g, h, r, c + (r() - 0.5) * n * 0.2, c + (r() - 0.5) * n * 0.2, r() * Math.PI * 2, n * (0.2 + r() * 0.2), n * 0.015)
    chip(g, h, r, c + (r() - 0.5) * n * 0.1, c + (r() - 0.5) * n * 0.1, n * (0.11 + r() * 0.05))
    for (let i = 0; i < 4; i++) chip(g, h, r, c + (r() - 0.5) * n * 0.52, c + (r() - 0.5) * n * 0.52, n * (0.025 + r() * 0.04))
    const lay = r() * Math.PI
    for (let i = 0; i < 4; i++) gouge(g, h, r, c + (r() - 0.5) * n * 0.3, c + (r() - 0.5) * n * 0.3, lay + (r() - 0.5) * 0.4, n * (0.3 + r() * 0.4), n * (0.012 + r() * 0.018))
  },
  // Scoured patch where many hits landed.
  wear(g, h, n, r) {
    const c = n / 2
    soft(g, c, c, 0, n * 0.46, '30,26,24', 0.45)
    for (let i = 0; i < 6; i++) chip(g, h, r, c + (r() - 0.5) * n * 0.45, c + (r() - 0.5) * n * 0.45, n * (0.04 + r() * 0.08))
    const lay = r() * Math.PI
    for (let i = 0; i < 16; i++) gouge(g, h, r, c + (r() - 0.5) * n * 0.55, c + (r() - 0.5) * n * 0.55, lay + (r() - 0.5) * 0.9, n * (0.12 + r() * 0.26), n * (0.005 + r() * 0.01))
    for (let i = 0; i < 4; i++) crack(g, h, r, c, c, r() * Math.PI * 2, n * (0.2 + r() * 0.2), n * 0.014)
  },
  // Blast: ragged char, streaks, blistered paint and embers' pale specks.
  scorch(g, h, n, r) {
    const c = n / 2
    soft(g, c, c, n * 0.05, n * 0.48, '10,8,8', 0.85)
    g.strokeStyle = 'rgba(8,6,6,0.55)'
    for (let i = 0; i < 40; i++) {
      const a = r() * Math.PI * 2, l = n * (0.25 + r() * 0.24)
      g.lineWidth = n * (0.006 + r() * 0.02)
      g.beginPath(); g.moveTo(c + Math.cos(a) * n * 0.08, c + Math.sin(a) * n * 0.08); g.lineTo(c + Math.cos(a) * l, c + Math.sin(a) * l); g.stroke()
    }
    for (let i = 0; i < 5; i++) chip(g, h, r, c + (r() - 0.5) * n * 0.4, c + (r() - 0.5) * n * 0.4, n * (0.025 + r() * 0.05))
    for (let i = 0; i < 40; i++) { const a = r() * Math.PI * 2, d = n * (0.08 + r() * 0.3); blob(g, c + Math.cos(a) * d, c + Math.sin(a) * d, n * (0.004 + r() * 0.01), r() < 0.5 ? 'rgba(255,150,60,0.9)' : 'rgba(150,140,130,0.7)') }
  },
  // Flame staining.
  soot(g, h, n, r) {
    const c = n / 2
    soft(g, c, c, 0, n * 0.48, '22,13,8', 0.6)
    for (let i = 0; i < 22; i++) { const a = r() * Math.PI * 2, d = n * r() * 0.3; soft(g, c + Math.cos(a) * d, c + Math.sin(a) * d, 0, n * (0.04 + r() * 0.1), '8,5,3', 0.3) }
  },
  // Where a part was ripped off: jagged metal petals round a dark socket.
  torn(g, h, n, r) {
    const c = n / 2
    soft(g, c, c, n * 0.1, n * 0.48, '12,10,10', 0.8)
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + r() * 0.3, d = n * (0.28 + r() * 0.17), s = 0.18 + r() * 0.18
      const tip = [c + Math.cos(a) * d, c + Math.sin(a) * d]
      const pts = [[c + Math.cos(a - s) * n * 0.16, c + Math.sin(a - s) * n * 0.16], tip, [c + Math.cos(a + s) * n * 0.16, c + Math.sin(a + s) * n * 0.16]]
      const v = 125 + r() * 80 | 0
      g.fillStyle = `rgb(${v},${v + 3},${v + 10})`; path(g, pts); g.fill()
      g.strokeStyle = 'rgba(245,247,255,0.9)'; g.lineWidth = n * 0.01
      g.beginPath(); g.moveTo(...pts[0]); g.lineTo(...tip); g.stroke()
      h.fillStyle = 'rgb(215,215,215)'; path(h, pts); h.fill()
    }
    soft(h, c, c, n * 0.1, n * 0.2, '0,0,0', 1)
    blob(g, c, c, n * 0.16, 'rgb(7,7,9)')
    for (let i = 0; i < 4; i++) { const a = r() * Math.PI * 2; blob(g, c + Math.cos(a) * n * 0.08, c + Math.sin(a) * n * 0.08, n * 0.028, 'rgb(86,90,100)') }
  },
}

function normalFromHeight(height, strength) {
  const n = height.width
  const src = height.getContext('2d').getImageData(0, 0, n, n).data
  const out = document.createElement('canvas')
  out.width = out.height = n
  const g = out.getContext('2d'), img = g.createImageData(n, n)
  const at = (x, y) => src[(Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))) * 4] / 255
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const nx = (at(x - 2, y) - at(x + 2, y)) * strength
    const ny = (at(x, y + 2) - at(x, y - 2)) * strength        // canvas rows run downward
    const l = Math.hypot(nx, ny, 1), i = (y * n + x) * 4
    img.data[i] = (nx / l * 0.5 + 0.5) * 255
    img.data[i + 1] = (ny / l * 0.5 + 0.5) * 255
    img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255
    img.data[i + 3] = 255
  }
  g.putImageData(img, 0, 0)
  return out
}

/** The pictures for one mark type and variant: { color, normal } canvases. */
export function paintMark(type, variant = 0, n = 256) {
  const color = document.createElement('canvas'), height = document.createElement('canvas')
  color.width = color.height = height.width = height.height = n
  const h = height.getContext('2d')
  h.fillStyle = 'rgb(128,128,128)'; h.fillRect(0, 0, n, n)
  const seed = [...type].reduce((s, ch) => s * 31 + ch.charCodeAt(0), 7) % 100000 + variant * 977 + 1
  const r = rng(seed)
  r(); r(); r()
  ;(PAINT[type] || PAINT.bullet)(color.getContext('2d'), h, n, r)
  return { color, normal: normalFromHeight(height, 3.2) }
}
