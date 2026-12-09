// Solid shapes for the twelve contact weapons → src/combat/weaponHulls.json.
// Reads the supplied presets once; the browser and the battle server both load
// the result, so a weapon is the same solid object in both.
//   node tools/build-weapon-hulls.mjs
import fs from 'node:fs'
import * as THREE from 'three'
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js'

// Curved or forked parts would become one fat block as a single hull: cut them
// into slices along x, and by side where the part is two-sided.
const CUT = {
  'grabber-claws/claws': [5, 2], 'crusher-jaw/jaw': [4, 1], 'crusher-jaw/lower': [9, 1], 'pickaxe-sting/claw': [4, 1],
  'lifter-forks/forks': [3, 2], 'hammer-saw/arms': [3, 1], 'flipper/frame': [2, 1], 'eggbeater/supports': [1, 2],
  'drum-spinner/cheeks': [1, 2], 'lifter-forks/mounts': [1, 2],
}
const dir = 'public/presets/weapons/', out = {}, mass = {}
for (const f of fs.readdirSync(dir).filter(n => n.startsWith('model-'))) {
  const id = f.slice(6, -5), parts = out[id] = {}
  for (const o of JSON.parse(fs.readFileSync(dir + f)).objects) {
    const role = o.name.split(' - ').pop()
    ;(mass[id] ||= {})[role] = o.physics?.mass ?? 0.1
    const a = o.geometryJSON.data.attributes.position.array
    const [nx, nz] = CUT[`${id}/${role}`] || [1, 1]
    let lo = Infinity, hi = -Infinity
    for (let i = 0; i < a.length; i += 3) { lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]) }
    const w = (hi - lo) / nx, bins = new Map()
    for (let t = 0; t < a.length; t += 9) {
      const xs = [a[t], a[t + 3], a[t + 6]], side = nz > 1 ? (a[t + 2] + a[t + 5] + a[t + 8] >= 0 ? 1 : 0) : 0
      for (let b = 0; b < nx; b++) {
        const x0 = lo + b * w, x1 = x0 + w
        if (Math.max(...xs) < x0 || Math.min(...xs) > x1) continue
        // The triangle clipped to the slice (its corners, plus edge crossings).
        const key = b * 2 + side, pts = bins.get(key) || bins.set(key, []).get(key)
        for (let k = 0; k < 3; k++) {
          const p = [a[t + k * 3], a[t + k * 3 + 1], a[t + k * 3 + 2]], n = (k + 1) % 3
          const q = [a[t + n * 3], a[t + n * 3 + 1], a[t + n * 3 + 2]]
          if (p[0] >= x0 - 1e-4 && p[0] <= x1 + 1e-4) pts.push(new THREE.Vector3(...p))
          for (const c of [x0, x1]) if ((p[0] - c) * (q[0] - c) < 0) { const u = (c - p[0]) / (q[0] - p[0]); pts.push(new THREE.Vector3(c, p[1] + u * (q[1] - p[1]), p[2] + u * (q[2] - p[2]))) }
        }
      }
    }
    parts[role] = []
    for (const pts of bins.values()) {
      const uniq = new Map(); for (const p of pts) { const r = p.toArray().map(v => Math.round(v * 8) / 8); uniq.set(r.join(), new THREE.Vector3(...r)) }
      const list = [...uniq.values()]
      if (list.length < 4) continue
      const set = new Set()
      try { for (const face of new ConvexHull().setFromPoints(list).faces) { let e = face.edge; do { set.add(e.head().point); e = e.next } while (e !== face.edge) } } catch { continue }
      // The jaw's lower tines pass under a robot's belly, between its wheels.
      if (id === 'crusher-jaw' && role === 'lower' && Math.max(...list.map(p => p.x)) < -3.4) continue
      if (set.size >= 4) parts[role].push([...set].flatMap(p => p.toArray()))
    }
  }
}
fs.writeFileSync('src/combat/weaponHulls.json', JSON.stringify(out))
// What each piece weighs, so the server need not take a browser's word for it.
fs.writeFileSync('src/combat/weaponMass.json', JSON.stringify(mass))
for (const [id, p] of Object.entries(out)) console.log(id, Object.entries(p).map(([r, h]) => `${r}:${h.length}h/${h.reduce((n, x) => n + x.length / 3, 0)}v`).join(' '))
console.log(fs.statSync('src/combat/weaponHulls.json').size, 'bytes')
