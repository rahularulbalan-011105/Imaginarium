// Where the on-canvas size labels (DimensionOverlay) go. All values are pixels
// relative to the 3D canvas. The lines hug the object but never leave the
// canvas, and a label never sits under a floating panel or another label.

export const LABEL_H = 20
const GAP = 32       // object box → dimension line (more while the resize dots are out)
const EDGE = 6       // closest a label or line may get to the canvas edge

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi))
const overlaps = (a, b) =>
  a.left < b.right && a.left + a.width > b.left && a.top < b.bottom && a.top + LABEL_H > b.top

// The free spot nearest to where the label wants to be.
function place(left, top, width, W, H, blocked) {
  const fit = (l, t) => ({
    left: clamp(l, EDGE, Math.max(EDGE, W - width - EDGE)),
    top: clamp(t, EDGE, Math.max(EDGE, H - LABEL_H - EDGE)),
    width,
  })
  const want = fit(left, top)
  // Every free spot nearest to `want` touches the edge of something in the way.
  const xs = [want.left, ...blocked.flatMap(r => [r.left - width - EDGE, r.right + EDGE])]
  const ys = [want.top, ...blocked.flatMap(r => [r.top - LABEL_H - EDGE, r.bottom + EDGE])]
  let best = null, bestDist = Infinity
  for (const x of xs) for (const y of ys) {
    const c = fit(x, y)
    const dist = (c.left - want.left) ** 2 + (c.top - want.top) ** 2
    if (dist < bestDist && !blocked.some(r => overlaps(c, r))) { best = c; bestDist = dist }
  }
  return best ?? want
}

/**
 * box: the object's on-screen rectangle { x0, x1, y0, y1 }
 * widths: label widths { x, y, z }
 * obstacles: floating panels [{ left, top, right, bottom }]
 */
export function layoutDimensions({ box, W, H, widths, obstacles = [], gap = GAP }) {
  const inX = v => clamp(v, EDGE, W - EDGE)
  const inY = v => clamp(v, EDGE, H - EDGE)
  const x0 = inX(box.x0), x1 = inX(box.x1)
  const y0 = inY(box.y0), y1 = inY(box.y1)
  // Each line keeps room for its own label on the far side of it.
  const topY = clamp(box.y0 - gap, EDGE + LABEL_H + 5, H - EDGE)
  const botY = clamp(box.y1 + gap, EDGE, H - EDGE - LABEL_H - 5)
  const rgtX = clamp(box.x1 + gap, EDGE, W - EDGE - widths.y - 7)

  const blocked = [...obstacles]
  const label = (left, top, width) => {
    const p = place(left, top, width, W, H, blocked)
    blocked.push({ left: p.left, top: p.top, right: p.left + width, bottom: p.top + LABEL_H })
    return p
  }
  const midX = (x0 + x1) / 2, midY = (y0 + y1) / 2
  return {
    x0, x1, y0, y1, topY, botY, rgtX,
    labels: {
      x: label(midX - widths.x / 2, topY - LABEL_H - 5, widths.x),
      y: label(rgtX + 7, midY - LABEL_H / 2, widths.y),
      z: label(midX - widths.z / 2, botY + 5, widths.z),
    },
  }
}
