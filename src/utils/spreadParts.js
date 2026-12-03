// Wiring-view layout: parts stacked at different heights in CAD land on top of one
// another when seen from above. Push overlapping footprints apart, keeping the
// rough arrangement. Pure; the CAD design is not touched.

/**
 * @param {{id:string, minX:number, maxX:number, minZ:number, maxZ:number}[]} rects
 * @returns {Map<string,{x:number,z:number}>} how far to shift each part that has to move
 */
export function spreadParts(rects, gap = 1) {
  const r = rects.map(q => ({
    id: q.id, w: q.maxX - q.minX + gap, d: q.maxZ - q.minZ + gap,
    x: (q.minX + q.maxX) / 2, z: (q.minZ + q.maxZ) / 2,
  }))
  const start = r.map(q => ({ x: q.x, z: q.z }))
  for (let pass = 0; pass < 600; pass++) {
    let moved = false
    for (let i = 0; i < r.length; i++) {
      for (let j = i + 1; j < r.length; j++) {
        const a = r[i], b = r[j]
        const ox = (a.w + b.w) / 2 - Math.abs(b.x - a.x)
        const oz = (a.d + b.d) / 2 - Math.abs(b.z - a.z)
        if (ox <= 1e-3 || oz <= 1e-3) continue
        moved = true
        // Part along the cheaper axis; the smaller part gives way more.
        const axis = ox < oz ? 'x' : 'z'
        const push = (axis === 'x' ? ox : oz) + 1e-3
        const dir = Math.sign(b[axis] - a[axis]) || 1
        const areaA = a.w * a.d, areaB = b.w * b.d
        const shareA = areaB / (areaA + areaB)
        a[axis] -= dir * push * shareA
        b[axis] += dir * push * (1 - shareA)
      }
    }
    if (!moved) break
  }
  const out = new Map()
  r.forEach((q, i) => {
    const x = q.x - start[i].x, z = q.z - start[i].z
    if (x || z) out.set(q.id, { x, z })
  })
  return out
}
